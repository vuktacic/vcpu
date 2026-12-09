import cocotb
from cocotb.triggers import RisingEdge, Timer
from cocotb.clock import Clock

async def setup(dut):
    cocotb.start_soon(Clock(dut.clk, 10, units="ns").start())

    dut.reset_n.value = 1
    dut.load.value = 0
    dut.strobe.value = 0
    dut.dump.value = 0

    await RisingEdge(dut.clk)
    await Timer(1, units="ns")

    dut.reset_n.value = 0

    await RisingEdge(dut.clk)
    await Timer(1, units="ns")

    dut.reset_n.value = 1

    await RisingEdge(dut.clk)
    await Timer(1, units="ns")

async def pulse_strobe(dut):
    we_count = 0
    dut.strobe.value = 1

    for _ in range(4):
        await RisingEdge(dut.clk)
        await Timer(1, units="ns")
        if dut.we.value == 1:
            we_count += 1

    await Timer(1, units="ns")
    dut.strobe.value = 0

    for _ in range(4):
        await RisingEdge(dut.clk)
        await Timer(1, units="ns")
        if dut.we.value == 1:
            we_count += 1

    await Timer(1, units="ns")

    return we_count


@cocotb.test()
async def test_strobe(dut):
    await setup(dut)

    dut.load.value = 1
    
    for _ in range(4):
        await RisingEdge(dut.clk)

    await Timer(1, units="ns")

    # pulse 10 times, test cycles with we.value = 1 should be 10, and addr should be 10
    we_count = 0
    for _ in range(10):
        we_count += await pulse_strobe(dut)


    # check addr
    assert dut.addr.value == 10, f"Expected addr to be 10, but got {dut.addr.value}"

    # check we
    assert we_count == 10, f"Expected we to be 10, but got {we_count}"


@cocotb.test()
async def test_strobe_hold(dut):
    await setup(dut)

    # hold strobe for 20 cycles and test only 1 we and 1 increment
    dut.load.value = 1

    for _ in range(4):
        await RisingEdge(dut.clk)

    await Timer(1, units="ns")

    dut.strobe.value = 1

    we_count = 0
    for _ in range(20):
        await RisingEdge(dut.clk)
        await Timer(1, units="ns")
        if dut.we.value == 1:
            we_count += 1

    dut.strobe.value = 0
    await RisingEdge(dut.clk)
    await Timer(1, units="ns")

    # check addr
    assert dut.addr.value == 1, f"Expected addr to be 1, but got {dut.addr.value}"

    # check we
    assert we_count == 1, f"Expected we to be 1, but got {we_count}"


@cocotb.test()
async def test_load(dut):
    await setup(dut)

    dut.load.value = 1
    for _ in range(4):
        await RisingEdge(dut.clk)

    await Timer(1, units="ns")

    for _ in range(10):
        await pulse_strobe(dut)

    await Timer(1, units="ns")

    assert dut.addr.value == 10, f"Expected addr to be 10, but got {dut.addr.value}"

    dut.load.value = 0
    for _ in range(4):
        await RisingEdge(dut.clk)
    await Timer(1, units="ns")
    dut.load.value = 1
    for _ in range(4):
        await RisingEdge(dut.clk)
    await Timer(1, units="ns")

    # check addr
    assert dut.addr.value == 0, f"Expected addr to be 0, but got {dut.addr.value}"


@cocotb.test()
async def test_dump(dut):
    # DUMP never writes: run DUMP with strobes. we stays 0 and addr still increments.

    await setup(dut)

    dut.dump.value = 1
    for _ in range(4):
        await RisingEdge(dut.clk)

    await Timer(1, units="ns")

    we_count = 0
    for _ in range(10):
        we_count += await pulse_strobe(dut)

    await Timer(1, units="ns")

    assert dut.addr.value == 10, f"Expected addr to be 10, but got {dut.addr.value}"
    assert we_count == 0, f"Expected we to be 0, but got {we_count}"


@cocotb.test()
async def test_exit(dut):
    await setup(dut)

    # Exit pulses: LOAD on → off gives load_exit high for exactly one cycle. The same for DUMP and dump_exit.

    dut.load.value = 1

    for _ in range(4):
        await RisingEdge(dut.clk)

    await Timer(1, units="ns")

    dut.load.value = 0

    cycles = 0
    for _ in range(4):
        await RisingEdge(dut.clk)
        await Timer(1, units="ns")
        if dut.load_exit.value == 1:
            cycles += 1
    
    assert cycles == 1, f"Expected load_exit to be high for 1 cycle, but got {cycles}"

    # now dump

    dut.dump.value = 1
    for _ in range(4):
        await RisingEdge(dut.clk)
    await Timer(1, units="ns")

    dut.dump.value = 0

    cycles = 0
    for _ in range(4):
        await RisingEdge(dut.clk)
        await Timer(1, units="ns")
        if dut.dump_exit.value == 1:
            cycles += 1

    assert cycles == 1, f"Expected dump_exit to be high for 1 cycle, but got {cycles}"


@cocotb.test()
async def test_gating(dut):
    await setup(dut)

    # Gating: with LOAD and DUMP both on, turn DUMP off. dump_exit should never go high.

    dut.load.value = 1
    dut.dump.value = 1

    for _ in range(4):
        await RisingEdge(dut.clk)

    await Timer(1, units="ns")

    dut.dump.value = 0

    cycles = 0
    for _ in range(4):
        await RisingEdge(dut.clk)
        await Timer(1, units="ns")
        if dut.dump_exit.value == 1:
            cycles += 1

    assert cycles == 0, f"Expected dump_exit to be high for 0 cycles, but got {cycles}"

    dut.load.value = 0
    for _ in range(4):
        await RisingEdge(dut.clk)
        await Timer(1, units="ns")
        if dut.load_exit.value == 1:
            cycles += 1

    assert cycles == 1, f"Expected load_exit to be high for 0 cycles, but got {cycles}"