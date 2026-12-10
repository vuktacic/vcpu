from reader import click, click_odb, odb
import grt


PREFIX = "gf180mcu_fd_sc_mcu7t5v0__"
REPAIRS = {
    1: (
        [
            ("wire173", "dlyb_1", "buf_2"),
            ("_3026_", "dffq_1", "dffq_2"),
            ("_1590_", "mux4_1", "mux4_2"),
        ],
        "fanout82",
        ("_1635_", "_1660_", "_1833_"),
        "",
    ),
    2: (
        [("fanout231", "dlyb_1", "buf_2"), ("load_slew264", "buf_1", "buf_2")],
        "fanout94",
        ("_1584_", "_1647_", "_1986_"),
        "_2",
    ),
}


@click.command()
@click.option("--repair-pass", type=click.IntRange(1, 2), required=True)
@click_odb
def cli(reader, repair_pass):
    # Match the clock and nominal library used for the verified layout edits.
    liberty = reader.config["LIB"]["*_tt_025C_3v30"][0]
    reader.design.evalTclString(f"read_liberty {{{liberty}}}")
    reader.design.evalTclString("create_clock -period 100 -name clk [get_ports clk]")
    router = reader.design.getGlobalRouter()
    reader._grt_setup(router)
    incremental = grt.IncrementalGRoute(router, reader.block)

    swaps, driver_name, sink_names, suffix = REPAIRS[repair_pass]
    for name, old, new in swaps:
        inst = reader.block.findInst(name)
        if inst is None or inst.getMaster().getName() != PREFIX + old:
            raise RuntimeError(f"Expected {name} to be {old}; recheck the mapped netlist")
        master = reader.db.findMaster(PREFIX + new)
        if master is None or not inst.swapMaster(master):
            raise RuntimeError(f"Could not change {name} to {new}")
        print(f"Changed {name} from {old} to {new}")
        for pin in inst.getITerms():
            net = pin.getNet()
            if net is not None and net.getSigType() not in ("POWER", "GROUND"):
                router.addDirtyNet(net)

    driver = reader.block.findInst(driver_name)
    original = driver.findITerm("Z").getNet()
    sinks = [reader.block.findInst(name).findITerm("A1") for name in sink_names]
    if any(pin.getNet().getName() != original.getName() for pin in sinks):
        raise RuntimeError(f"Unexpected sinks on {driver_name}/Z; recheck the mapped netlist")

    branch = odb.dbNet.create(reader.block, "eco_ram_select_branch" + suffix)
    buffer = odb.dbInst.create(reader.block, reader.db.findMaster(PREFIX + "buf_4"),
                               "eco_ram_select_buf" + suffix)
    buffer.findITerm("I").connect(original)
    buffer.findITerm("Z").connect(branch)
    for pin in buffer.getITerms():
        signal_type = pin.getSigType()
        if signal_type in ("POWER", "GROUND"):
            supply = next(p for p in driver.getITerms()
                          if p.getSigType() == signal_type and p.getNet() is not None)
            pin.connect(supply.getNet())

    coords = [pin.getInst().getLocation() for pin in sinks]
    buffer.setLocation(*(sum(axis) // len(coords) for axis in zip(*coords)))
    buffer.setPlacementStatus("PLACED")
    for pin in sinks:
        pin.disconnect()
        pin.connect(branch)
    router.addDirtyNet(original)
    router.addDirtyNet(branch)

    site = reader.rows[0].getSite()
    x_limit = reader.design.micronToDBU(reader.config["PL_MAX_DISPLACEMENT_X"])
    y_limit = reader.design.micronToDBU(reader.config["PL_MAX_DISPLACEMENT_Y"])
    reader.design.getOpendp().detailedPlacement(int(x_limit / site.getWidth()),
                                                int(y_limit / site.getHeight()))
    incremental.updateRoutes(True)


if __name__ == "__main__":
    cli()
