# /// script
# requires-python = ">=3.11"
# dependencies = ["gdstk==1.0.3", "numpy"]
# ///
"""Turn one hardening run into the data the site ships.

    uv run web/scripts/extract.py --pdk <gf180mcuD dir>

The run directory is gitignored, so the output in web/src/data and
web/public/chip is committed. Any mismatch between the netlist, the placement,
the routing and the published layout stops the script.
"""
import argparse
import json
import re
import shutil
import sys
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor
from multiprocessing import get_context
from pathlib import Path

import gdstk
import numpy as np

REPO = Path(__file__).resolve().parents[2]
WEB = REPO / "web"
RUN = REPO / "runs/slew-cts8-targeted2-20261209-223747"
TOP = "tt_um_vuktacic_vcpu"
LIB = "gf180mcu_fd_sc_mcu7t5v0"
FILLER = re.compile(r"(fill_\d+|fillcap_\d+|filltie|endcap)$")

# layout layer number for each routing layer in the DEF
GDS_LAYER = {"Metal1": 34, "Via1": 35, "Metal2": 36, "Via2": 38, "Metal3": 42, "Via3": 40, "Metal4": 46}
WIRE_LAYERS = list(GDS_LAYER)
UNROUTED = 0xFFFF  # net number of power wires, which never light up

REGIONS = ["alu", "b", "pc", "control", "ram", "output", "loader"]
# flip-flop name -> region; last_addr is shared wiring
FLOP_REGION = [
    (r"alu_inst\.a\[|fsm_inst\.[zc]_flag", "alu"),
    (r"regs_b_out\[", "b"),
    (r"pc_inst\.", "pc"),
    (r"fsm_inst\.(ir|op|state)\[|fsm_halt", "control"),
    (r"mem_inst\.mem\[|mem_data_out\[", "ram"),
    (r"(out|dump)_reg\[", "output"),
    (r"loader_inst\.", "loader"),
    (r"last_addr\[", "shared"),
]


def fail(message):
    sys.exit(f"extract: {message}")


def clean(name):
    return name.strip().lstrip("\\").replace("\\", "").strip()


def read_netlist(path):
    text = path.read_text()
    cells = {}
    pattern = re.compile(rf"^\s*{LIB}__(\w+)\s+(\\\S+ |\w+)\s*\((.*?)\);", re.S | re.M)
    for kind, name, body in pattern.findall(text):
        pins = {p: clean(n) for p, n in re.findall(r"\.(\w+)\s*\(([^()]*)\)", body)}
        cells[clean(name)] = (kind, pins)
    assigns = {clean(a): clean(b) for a, b in re.findall(r"^\s*assign (.*?) = (.*?);", text, re.M)}
    return cells, assigns


def read_lef(path):
    sizes, outputs = {}, defaultdict(list)
    macro = pin = None
    for line in path.read_text().splitlines():
        words = line.split()
        if not words:
            continue
        if words[0] == "MACRO":
            macro = words[1].removeprefix(LIB + "__")
        elif words[0] == "SIZE" and macro:
            sizes[macro] = (float(words[1]), float(words[3]))
        elif words[0] == "PIN":
            pin = words[1]
        elif words[0] == "DIRECTION" and words[1] == "OUTPUT":
            outputs[macro].append(pin)
    return sizes, outputs


def read_tech_vias(path):
    """name -> [(layer, x0, y0, x1, y1)] in microns"""
    vias, name, layer = {}, None, None
    for line in path.read_text().splitlines():
        words = line.split("#")[0].split()
        if not words:
            continue
        if words[0] == "VIA" and len(words) > 1:
            name = words[1]
            vias[name] = []
        elif words[0] == "END":
            if len(words) > 1 and words[1] == name:
                name = None
        elif name and words[0] == "LAYER":
            layer = words[1]
        elif name and words[0] == "RECT":
            vias[name].append((layer, *map(float, words[1:5])))
    return vias


class Def:
    def __init__(self, path):
        text = path.read_text()
        self.dbu = int(re.search(r"UNITS DISTANCE MICRONS (\d+)", text)[1])
        self.die = tuple(map(int, re.search(r"DIEAREA \( 0 0 \) \( (\d+) (\d+) \)", text).groups()))
        section = lambda s: re.search(rf"^{s} \d+ ;\n(.*?)^END {s}$", text, re.S | re.M)[1]
        items = lambda s: re.split(r"^\s+- ", section(s), flags=re.M)[1:]
        self.components = {}
        for item in items("COMPONENTS"):
            name, kind = item.split()[:2]
            x, y, orient = re.search(r"(?:PLACED|FIXED) \( (-?\d+) (-?\d+) \) (\w+)", item).groups()
            self.components[clean(name)] = (kind.removeprefix(LIB + "__"), int(x), int(y), orient)
        self.vias = {}
        for item in items("VIAS"):
            self.vias[item.split()[0]] = self.generated_via(item)
        self.pins, self.nets, self.special = items("PINS"), items("NETS"), items("SPECIALNETS")

    def generated_via(self, item):
        nums = lambda key, n: list(map(int, re.search(rf"\+ {key}((?: -?\d+){{{n}}})", item)[1].split()))
        cw, ch = nums("CUTSIZE", 2)
        sx, sy = nums("CUTSPACING", 2)
        bx, by, tx, ty = nums("ENCLOSURE", 4)
        rows, cols = nums("ROWCOL", 2)
        bottom, cut, top = re.search(r"\+ LAYERS (\w+) (\w+) (\w+)", item).groups()
        w, h = cols * cw + (cols - 1) * sx, rows * ch + (rows - 1) * sy
        rects = [(bottom, -w / 2 - bx, -h / 2 - by, w / 2 + bx, h / 2 + by),
                 (top, -w / 2 - tx, -h / 2 - ty, w / 2 + tx, h / 2 + ty)]
        for r in range(rows):
            for c in range(cols):
                x, y = -w / 2 + c * (cw + sx), -h / 2 + r * (ch + sy)
                rects.append((cut, x, y, x + cw, y + ch))
        return rects


def routing(statement, widths, vias, special):
    """Yield (layer, x0, y0, x1, y1) in database units for one net."""
    statement = re.sub(r"\+ (USE|SOURCE|NONDEFAULTRULE|WEIGHT|PROPERTY) [^+\n]*", " ", statement)
    parts = re.split(r"\+ ROUTED|\bNEW\b", statement)[1:]
    for part in parts:
        tokens = part.replace(";", " ").split()
        layer = tokens.pop(0)
        width = int(tokens.pop(0)) if special else widths[layer]
        extend = 0 if special else width / 2
        points, i = [], 0
        while i < len(tokens):
            token = tokens[i]
            if token == "TAPER":
                i += 1
            elif token == "+" and tokens[i + 1] == "SHAPE":
                i += 3
            elif token == "(":
                end = tokens.index(")", i)
                x, y, *ext = tokens[i + 1:end]
                previous = points[-1] if points else None
                x = previous[0] if x == "*" else int(x)
                y = previous[1] if y == "*" else int(y)
                points.append((x, y, int(ext[0]) if ext else extend))
                if previous:
                    (ax, ay, ae), (bx, by, be) = sorted([previous, points[-1]])
                    if ay == by:
                        yield layer, ax - ae, ay - width / 2, bx + be, ay + width / 2
                    elif ax == bx:
                        yield layer, ax - width / 2, ay - ae, ax + width / 2, by + be
                    else:
                        fail(f"diagonal wire on {layer}")
                i = end + 1
            elif token == "RECT":
                x0, y0, x1, y1 = map(int, tokens[i + 2:i + 6])
                x, y, _ = points[-1]
                yield layer, x + x0, y + y0, x + x1, y + y1
                i += 7
            elif token in vias:
                x, y, _ = points[-1]
                for via_layer, x0, y0, x1, y1 in vias[token]:
                    yield via_layer, x + x0, y + y0, x + x1, y + y1
                i += 1
            else:
                fail(f"unexpected routing token {token!r}")


def pin_shapes(item):
    """Shapes of one top-level pin, in database units."""
    name = clean(re.search(r"\+ NET (\S+)", item)[1])
    rects, out = [], []
    for match in re.finditer(r"\+ LAYER (\w+) \( (-?\d+) (-?\d+) \) \( (-?\d+) (-?\d+) \)"
                             r"|\+ (?:PLACED|FIXED) \( (-?\d+) (-?\d+) \) (\w+)", item):
        if match[1]:
            rects.append((match[1], *map(int, match.groups()[1:5])))
        else:
            if match[8] != "N":
                fail(f"pin {name} has orientation {match[8]}")
            x, y = int(match[6]), int(match[7])
            out += [(layer, x + a, y + b, x + c, y + d) for layer, a, b, c, d in rects]
            rects = []
    return name, out


def drop_covered(rects):
    """Remove rectangles that sit entirely inside another one."""
    rects = sorted(set(rects), key=lambda r: -(r[2] - r[0]) * (r[3] - r[1]))
    kept = np.empty((len(rects), 4))
    n = 0
    for r in rects:
        k = kept[:n]
        if n and np.any((k[:, 0] <= r[0]) & (k[:, 1] <= r[1]) & (k[:, 2] >= r[2]) & (k[:, 3] >= r[3])):
            continue
        kept[n] = r
        n += 1
    return kept[:n]


def layout_key(kind, x, y, orient, sizes, dbu):
    """Where a DEF placement puts the cell's origin in the layout file."""
    w, h = sizes[kind]
    x, y = x / dbu, y / dbu
    x, y, rotation, flip = {
        "N": (x, y, 0, 0), "FS": (x, y + h, 0, 1),
        "S": (x + w, y + h, 2, 0), "FN": (x + w, y, 2, 1),
    }[orient]
    return kind, round(x * 1000), round(y * 1000), rotation, flip


def layout_refs(cell):
    keys = Counter()
    for ref in cell.references:
        for ox, oy in ([(0, 0)] if ref.repetition.size == 0 else ref.repetition.offsets):
            quarter = round(ref.rotation / (np.pi / 2)) % 4
            keys[(ref.cell.name.removeprefix(LIB + "__"), round((ref.origin[0] + ox) * 1000),
                  round((ref.origin[1] + oy) * 1000), quarter, int(ref.x_reflection))] += 1
    return keys


def polygons(cell, layer):
    return cell.get_polygons(depth=0, layer=layer, datatype=0)


def outlines(shapes):
    """Each polygon as its corners, starting from the lowest one."""
    result = Counter()
    for shape in shapes:
        points = [tuple(p) for p in np.round(shape.points * 1e4).astype(int)]
        start = points.index(min(points))
        result[tuple(points[start:] + points[:start])] += 1
    return result


def difference_area(a, b):
    if outlines(a) == outlines(b):
        return 0.0
    return sum(p.area() for p in gdstk.boolean(a, b, "xor", precision=1e-4) or [])


def check_wires(job):
    """Compare one layer's boxes (microns) with the published layout."""
    layer, boxes, oas = job
    top = next(c for c in gdstk.read_oas(oas).cells if c.name == TOP)
    theirs = polygons(top, GDS_LAYER[layer])
    area = difference_area([gdstk.rectangle(b[:2], b[2:]) for b in boxes], theirs)
    return layer, len(boxes), area, sum(p.area() for p in theirs)


def compare_layouts(published, built):
    a = {c.name: c for c in published.cells}
    b = {c.name: c for c in built.cells}
    if a.keys() != b.keys():
        fail(f"published and built layouts have different cells: {a.keys() ^ b.keys()}")
    shapes = 0
    for name in a:
        if layout_refs(a[name]) != layout_refs(b[name]):
            fail(f"{name}: published layout places cells differently")
        tags = {(p.layer, p.datatype) for c in (a[name], b[name]) for p in c.get_polygons(depth=0)}
        for layer, datatype in tags:
            pa, pb = (c[name].get_polygons(depth=0, layer=layer, datatype=datatype) for c in (a, b))
            shapes += len(pa)
            if (area := difference_area(pa, pb)) > 1e-3:
                fail(f"{name} layer {layer}/{datatype}: published layout differs by {area:.4f} um2")
    print(f"published .oas equals the run's .gds: {len(a)} cells, {shapes} shapes")


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--pdk", type=Path, required=True, help="the gf180mcuD directory")
    parser.add_argument("--run", type=Path, default=RUN)
    parser.add_argument("--oas", type=Path, required=True, help="the published tinytapeout.oas")
    args = parser.parse_args()

    ref = args.pdk / "libs.ref" / LIB
    sizes, outputs = read_lef(next(ref.glob(f"lef/{LIB}.lef")))
    tech = next(ref.glob("techlef/*nom.tlef"))
    cells, assigns = read_netlist(args.run / f"final/nl/{TOP}.nl.v")
    d = Def(args.run / f"final/def/{TOP}.def")
    dbu = d.dbu
    if {n: k for n, (k, _) in cells.items()} != {n: c[0] for n, c in d.components.items()}:
        fail("netlist and DEF disagree about the cells")
    working = sorted(n for n, (k, _) in cells.items() if not FILLER.match(k))
    print(f"{len(cells)} cells, {len(working)} working")

    # nets, drivers
    net_ids, driver = {}, {}
    def net(name):
        return net_ids.setdefault(name, len(net_ids))
    pins_of = {}
    for name in working:
        kind, pins = cells[name]
        outs = outputs[kind]
        if len(outs) != 1:
            fail(f"{kind} has outputs {outs}")
        pins.setdefault(outs[0], f"{name}.{outs[0]}")  # unconnected: loads that balance the clock tree
        inputs = sorted(p for p in pins if p != outs[0])
        pins_of.setdefault(re.sub(r"_\d+$", "", kind), inputs)
        for p in inputs:
            net(pins[p])
        out = net(pins[outs[0]])
        if out in driver:
            fail(f"net {pins[outs[0]]} has two drivers")
        driver[out] = name
    bus = lambda n, w: [net(assigns.get(f"{n}[{i}]", f"{n}[{i}]")) for i in range(w)]
    ports = {"clk": net("clk"), "rst_n": net("rst_n"), "ui_in": bus("ui_in", 8), "uio_in": bus("uio_in", 8),
             "uo_out": bus("uo_out", 8), "uio_out": bus("uio_out", 8), "uio_oe": bus("uio_oe", 8)}
    given = {ports["clk"], ports["rst_n"], *ports["ui_in"], *ports["uio_in"]}
    names = list(net_ids)
    for i, name in enumerate(names):
        if i not in driver and i not in given:
            fail(f"net {name} has no driver")

    kind_of = {n: re.sub(r"_\d+$", "", cells[n][0]) for n in working}
    out_net = {n: net_ids[cells[n][1][outputs[cells[n][0]][0]]] for n in working}
    in_nets = {n: [net_ids[cells[n][1][p]] for p in pins_of[kind_of[n]]] for n in working}
    flops = [n for n in working if kind_of[n].startswith("dff")]
    flop_pin = pins_of["dffq"].index
    fed_by = defaultdict(list)
    for n in working:
        for i in in_nets[n]:
            fed_by[i].append(n)

    # the clock tree: everything between the clk pin and the flip-flops
    clock_nets, clock_cells, queue = set(), set(), [ports["clk"]]
    while queue:
        n = queue.pop()
        clock_nets.add(n)
        for c in fed_by[n]:
            if kind_of[c] == "dffq":
                if in_nets[c][flop_pin("CLK")] != n or in_nets[c][flop_pin("D")] == n:
                    fail(f"clock reaches the data pin of {c}")
            elif kind_of[c] in ("clkbuf", "buf"):
                clock_cells.add(c)
                queue.append(out_net[c])
            elif kind_of[c] in ("clkinv", "inv") and not fed_by[out_net[c]]:
                clock_cells.add(c)  # a dangling load that only balances the tree
                clock_nets.add(out_net[c])
            else:
                fail(f"clock passes through {kind_of[c]} {c}")
    if any(in_nets[f][flop_pin("CLK")] not in clock_nets for f in flops):
        fail("a flip-flop is not on the main clock")

    # dependency order for the logic
    ready = given | {out_net[f] for f in flops}
    logic = [n for n in working if kind_of[n] != "dffq" and n not in clock_cells]
    waiting = {n: len({i for i in in_nets[n] if i not in ready}) for n in logic}
    logic_set = set(logic)
    order = [n for n in logic if waiting[n] == 0]
    for n in order:
        for c in dict.fromkeys(fed_by[out_net[n]]):
            if c in logic_set:
                waiting[c] -= 1
                if waiting[c] == 0:
                    order.append(c)
    if len(order) != len(logic):
        fail(f"logic has a loop: ordered {len(order)} of {len(logic)}")

    # regions
    region = {}
    for f in flops:
        q = names[out_net[f]]
        match = [r for pattern, r in FLOP_REGION if re.match(pattern, q)]
        if len(match) != 1:
            fail(f"flip-flop {q} belongs to {match or 'no region'}")
        region[f] = match[0]
    reaches = {}
    for n in reversed(order):
        found = set()
        for c in fed_by[out_net[n]]:
            found |= {region[c]} if c in region else reaches[c]
        reaches[n] = found
    several = [n for n in order if len(reaches[n]) > 1]
    nothing = [n for n in working if n in clock_cells or (n in reaches and not reaches[n])]
    final_region = {n: "shared" for n in working} | region
    final_region |= {n: next(iter(r)) for n, r in reaches.items() if len(r) == 1}
    print(f"regions: {dict(Counter(final_region.values()))}; {len(several)} feed several, {len(nothing)} feed none")

    # match every working cell to the published layout
    published, built = gdstk.read_oas(args.oas), gdstk.read_gds(args.run / f"final/gds/{TOP}.gds")
    compare_layouts(published, built)
    top = next(c for c in published.cells if c.name == TOP)
    refs = layout_refs(top)
    keys = {n: layout_key(*d.components[n], sizes, dbu) for n in cells}
    if Counter(keys.values()) != refs:
        fail(f"{sum((Counter(keys.values()) - refs).values())} cells are not where the layout has them")
    print(f"all {len(keys)} placements match the published layout")

    # wires
    vias = {n: [(l, *(v * dbu for v in r)) for l, *r in rects] for n, rects in read_tech_vias(tech).items()}
    vias |= d.vias
    widths, layer = {}, None
    for line in tech.read_text().splitlines():
        words = line.split()
        if words[:1] == ["LAYER"] and len(words) == 2:
            layer = words[1]
        elif words[:1] == ["WIDTH"] and layer not in widths:
            widths[layer] = float(words[1]) * dbu
    rects = defaultdict(list)
    routed = set()
    for special, items in ((True, d.special), (False, d.nets)):
        for item in items:
            name = clean(item.split()[0])
            number = UNROUTED if name in ("VPWR", "VGND") else net_ids.get(name)
            for layer, *box in routing(item, widths, vias, special):
                if number is None:
                    fail(f"net {name} is routed but not in the netlist")
                rects[(layer, number)].append(tuple(box))
                routed.add(name)
    for item in d.pins:
        name, shapes = pin_shapes(item)
        name = assigns.get(name, name)
        number = net_ids.get(name, UNROUTED)  # unused pins such as ena
        for layer, *box in shapes:
            rects[(layer, number)].append(tuple(box))
    print(f"{len(routed)} routed nets")

    kept = {key: drop_covered(boxes) for key, boxes in rects.items()}
    jobs = [(layer, [tuple(v / dbu for v in box) for (l, _), boxes in kept.items() if l == layer for box in boxes],
             args.oas) for layer in WIRE_LAYERS]
    with ProcessPoolExecutor(4, mp_context=get_context("fork")) as pool:
        for layer, count, area, total in pool.map(check_wires, jobs):
            print(f"  {layer}: {count} boxes, differs from the layout by {area:.4f} um2", flush=True)
            if area > max(0.01, total * 1e-4):
                fail(f"{layer} wires do not match the layout")

    # 10 nm units fit 16 bits; the check above ran on exact coordinates
    unit = 100
    rows = [(*(round(v * unit / dbu) for v in box), number, WIRE_LAYERS.index(layer))
            for (layer, number), boxes in kept.items() for box in boxes]
    if min(min(r[:4]) for r in rows) < 0 or max(max(r[:4]) for r in rows) > 0xFFFF:
        fail("wire coordinates do not fit in 16 bits")
    rows.sort(key=lambda r: (r[5], r[4]))
    table = np.array([r[:5] for r in rows], dtype="<u2")
    layer_counts = Counter(r[5] for r in rows)

    # boxes around the middle 80% of each region
    centre = {n: ((d.components[n][1] / dbu + sizes[cells[n][0]][0] / 2),
                  (d.components[n][2] / dbu + sizes[cells[n][0]][1] / 2)) for n in working}
    bounds = {}
    for r in REGIONS:
        pts = np.array([centre[n] for n in working if final_region[n] == r])
        x0, y0 = np.percentile(pts, 10, axis=0)
        x1, y1 = np.percentile(pts, 90, axis=0)
        bounds[r] = [round(float(v), 1) for v in (x0, y0, x1, y1)]
        print(f"  {r}: x {x0:.0f}-{x1:.0f}, y {y0:.0f}-{y1:.0f}")

    word = lambda pattern, w: [net_ids[pattern.format(i)] for i in range(w)]
    signals = {
        "a": word("alu_inst.a[{}]", 8), "b": word("regs_b_out[{}]", 8), "pc": word("pc_inst.pc_out[{}]", 8),
        "z": net_ids["fsm_inst.z_flag"], "c": net_ids["fsm_inst.c_flag"],
        "ir": word("fsm_inst.ir[{}]", 8), "op": word("fsm_inst.op[{}]", 8),
        "lastAddr": word("last_addr[{}]", 8), "outReg": word("out_reg[{}]", 8),
        "ram": [word(f"mem_inst.mem[{a}][{{}}]", 8) for a in range(32)],
        # synthesis gave each state its own flip-flop, numbered its own way, and
        # dropped the one for "loading": that is the state where no other is set
        "state": {"fetch": net_ids["fsm_inst.state[0]"], "decode": net_ids["fsm_inst.state[4]"],
                  "operand": net_ids["fsm_inst.state[2]"], "memory": net_ids["fsm_inst.state[6]"],
                  "execute": net_ids["fsm_inst.state[1]"], "halt": net_ids["fsm_halt"]},
    }

    index = {n: i for i, n in enumerate(working)}
    kinds = sorted(pins_of)
    data = WEB / "src/data"
    data.mkdir(parents=True, exist_ok=True)
    dump = lambda path, value: path.write_text(json.dumps(value, separators=(",", ":")) + "\n")
    dump(data / "netlist.json", {
        "kinds": kinds, "pins": [pins_of[k] for k in kinds], "nets": names, "ports": ports, "signals": signals,
        "cellKind": [kinds.index(kind_of[n]) for n in working],
        "cellOut": [out_net[n] for n in working], "cellIn": [in_nets[n] for n in working],
        "order": [index[n] for n in order], "flops": [index[n] for n in flops],
        "clockNets": sorted(clock_nets),
    })
    groups = [*REGIONS, "shared"]
    dump(data / "layout.json", {
        "source": args.run.name, "die": [d.die[0] / dbu, d.die[1] / dbu],
        "regions": groups, "bounds": bounds,
        "cellRegion": [groups.index(final_region[n]) for n in working],
        # x, y, width, height in nm; then the origin, quarter turns and flip used by the layout file
        "cellBox": [[round(v) for v in (d.components[n][1] * 1000 / dbu, d.components[n][2] * 1000 / dbu,
                                        sizes[cells[n][0]][0] * 1000, sizes[cells[n][0]][1] * 1000)] for n in working],
        "cellRef": [f"{k}:{x}:{y}:{r}:{f}" for k, x, y, r, f in (keys[n] for n in working)],
        "wireLayers": WIRE_LAYERS, "wireUnit": 1 / unit,
        # wires.bin is x0, y0, x1, y1, net, each a run of 16-bit values, sorted by layer
        "wireCounts": [layer_counts[i] for i in range(len(WIRE_LAYERS))], "totalCells": len(cells),
    })
    chip = WEB / "public/chip"
    chip.mkdir(parents=True, exist_ok=True)
    (chip / "wires.bin").write_bytes(table.T.tobytes())
    shutil.copyfile(args.oas, chip / "vcpu.oas")
    print(f"{len(rows)} wire boxes, {len(names)} nets, {len(clock_nets)} clock nets, "
          f"{len(order)} logic cells, {len(flops)} flip-flops")


if __name__ == "__main__":
    main()
