"""Record reference behaviour from the chip kit's Verilog into web/test/fixtures.

    python3 web/scripts/references.py --pdk <gf180mcuD dir>

truth-tables.json: every output of every logic cell the chip uses.
gate-changes.json: which nets change on each tick of a gate-level simulation.
"""
import argparse
import json
import re
import subprocess
import tempfile
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
WEB = REPO / "web"
RUN = REPO / "runs/slew-cts8-targeted2-20261209-223747"
TOP = "tt_um_vuktacic_vcpu"
LIB = "gf180mcu_fd_sc_mcu7t5v0"
LOAD, STROBE = 1, 4


def simulate(work, name, sources, bench):
    path = work / f"{name}.v"
    path.write_text(bench)
    out = work / f"{name}.vvp"
    subprocess.run(["iverilog", "-g2012", "-gno-specify", "-DFUNCTIONAL", "-s", "bench", "-o", out, path, *sources],
                   check=True, timeout=60)
    return subprocess.run(["vvp", out], check=True, capture_output=True, text=True, timeout=60, cwd=work).stdout


def truth_tables(work, models, netlist):
    text = (RUN / f"final/nl/{TOP}.nl.v").read_text()
    blocks, body = [], []
    for kind, pins in zip(netlist["kinds"], netlist["pins"]):
        if kind == "dffq":
            continue
        # check every drive strength the chip uses, not just one per kind
        for size in sorted(set(re.findall(rf"{LIB}__{kind}_(\d+)\b", text)) or {""}):
            cell = f"{kind}_{size}" if size else kind
            output = "Z" if re.search(rf"module {LIB}__{cell}\([^)]*\bZ\b", models[1].read_text()) else "ZN"
            ports = ", ".join([f".{output}(o_{cell})"] + [f".{p}(v[{i}])" for i, p in enumerate(pins)])
            blocks.append(f"wire o_{cell}; {LIB}__{cell} u_{cell} ({ports});")
            body.append(f'$write("{cell} "); for (i = 0; i < {1 << len(pins)}; i = i + 1) begin v = i; #1 '
                        f'$write("%b", o_{cell}); end $write("\\n");')
    bench = f"module bench; reg [7:0] v; integer i; {' '.join(blocks)} initial begin {' '.join(body)} end endmodule"
    rows = dict(line.split() for line in simulate(work, "gates", models, bench).splitlines())
    if any(set(r) - {"0", "1"} for r in rows.values()):
        raise SystemExit("references: a cell returned an unknown value")
    return rows


def pins(program, inputs, run_ticks):
    """(ui_in, uio_in, rst_n) for each tick: load twice so all RAM is known, then run."""
    ticks = [(0, 0, 0)] * 4
    for _ in range(2):
        ticks += [(0, LOAD, 1)] * 4
        for byte in program.ljust(32, b"\0"):
            ticks += [(byte, LOAD | STROBE, 1)] * 4 + [(byte, LOAD, 1)] * 4
        ticks += [(inputs, 0, 1)] * (4 if _ == 0 else run_ticks)
    return ticks


def gate_changes(work, models, netlist, program, inputs, run_ticks):
    ticks = pins(program, inputs, run_ticks)
    text = (RUN / f"final/nl/{TOP}.nl.v").read_text()
    # extract.py proved the clock tree is only buffers; clock every flip-flop
    # directly so a zero-delay simulation has no races
    text = re.sub(r"\.CLK\([^()]*\)", ".CLK(clk)", text)
    (work / "chip.v").write_text(text)
    (work / "pins.hex").write_text("\n".join(f"{u:02x}{m:02x}{r:02x}" for u, m, r in ticks))
    names = [n if re.fullmatch(r"\w+", n) or re.fullmatch(r"(ui_in|uio_in|uo_out|uio_out|uio_oe)\[\d\]", n)
             else f"\\{n} " for n in netlist["nets"]]
    wires = ", ".join(f"chip.{n}" for n in reversed(names) if not re.search(r"\.ZN?\s*$", n))
    bench = f"""module bench;
      reg clk = 0, rst_n; reg [7:0] ui, uio; wire [7:0] uo, uioo, oe; reg [23:0] m[0:{len(ticks) - 1}]; integer t;
      {TOP} chip (.clk(clk), .ena(1'b1), .rst_n(rst_n), .ui_in(ui), .uio_in(uio), .uio_oe(oe), .uio_out(uioo), .uo_out(uo));
      initial begin $readmemh("pins.hex", m);
        for (t = 0; t < {len(ticks)}; t = t + 1) begin
          ui = m[t][23:16]; uio = m[t][15:8]; rst_n = m[t][0]; #5 clk = 1; #5 $display("%b", {{{wires}}}); clk = 0; #1; end end
    endmodule"""
    rows = simulate(work, "chip_bench", [work / "chip.v", *models], bench).split()
    kept = [i for i, n in enumerate(netlist["nets"]) if not re.search(r"\.ZN?$", n)]
    skip = set(netlist["clockNets"])
    first = len(ticks) - run_ticks - 24  # the end of the second load, then the run
    changes = []
    for t in range(first, len(ticks)):
        now, before = rows[t][::-1], rows[t - 1][::-1]
        if any(now[i] not in "01" for i, n in enumerate(kept) if n not in skip):
            raise SystemExit(f"references: unknown value on tick {t}")
        changes.append([n for i, n in enumerate(kept) if n not in skip and now[i] != before[i]])
    return {"pins": ticks, "first": first, "changes": changes}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--pdk", type=Path, required=True)
    args = parser.parse_args()
    verilog = args.pdk / "libs.ref" / LIB / "verilog"
    models = [verilog / "primitives.v", verilog / f"{LIB}.v"]
    netlist = json.loads((WEB / "src/data/netlist.json").read_text())
    fixtures = WEB / "test/fixtures"
    import sys
    sys.path.insert(0, str(REPO))
    from tools.vcpu import assemble
    source = lambda name: assemble((REPO / f"assembly/{name}.asm").read_text())
    with tempfile.TemporaryDirectory(dir=Path.home() / ".cache") as folder:
        work = Path(folder)
        tables = truth_tables(work, models, netlist)
        (fixtures / "truth-tables.json").write_text(json.dumps(tables, indent=1) + "\n")
        print(f"{len(tables)} cells")
        runs = {"fibonacci": gate_changes(work, models, netlist, source("fibonacci"), 0, 70),
                "multiply": gate_changes(work, models, netlist, source("multiply"), 6, 70)}
        (fixtures / "gate-changes.json").write_text(json.dumps(runs, separators=(",", ":")) + "\n")
        for name, run in runs.items():
            counts = [len(c) for c in run["changes"]]
            print(f"{name}: {len(counts)} ticks, {min(counts)}-{max(counts)} nets change")


if __name__ == "__main__":
    main()
