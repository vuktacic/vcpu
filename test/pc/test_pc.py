import cocotb
from cocotb.triggers import RisingEdge, Timer
from cocotb.clock import Clock

async def setup(dut):
    cocotb.start_soon(Clock(dut.clk, 10, units="ns").start())

    dut.reset_n.value = 0
    dut.clear.value = 0
    dut.load_pc.value = 0
    dut.pc_inc.value = 0
    dut.pc_in.value = 0

    for _ in range(2):
        await RisingEdge(dut.clk)

    dut.reset_n.value = 1
    await RisingEdge(dut.clk)
    await Timer(1, units="ns")

@cocotb.test()
async def test_reset(dut):
    await setup(dut)

    dut.load_pc.value = 1
    dut.pc_in.value = 123
    await RisingEdge(dut.clk)
    await Timer(1, units="ns")

    dut.load_pc.value = 0

    # confirm that after reset, all outputs are 0
    dut.reset_n.value = 0
    await RisingEdge(dut.clk)
    await Timer(1, units="ns")

    assert dut.pc_out.value == 0, f"pc_out should be 0 after reset, got {dut.pc_out.value}"

    await RisingEdge(dut.clk)
    dut.reset_n.value = 1
    await Timer(1, units="ns")



@cocotb.test()
async def test_load_pc(dut):
    await setup(dut)

    # test loading a value into pc_out
    for pc in range(256):
        dut.pc_in.value = pc
        dut.load_pc.value = 1
        await RisingEdge(dut.clk)
        await Timer(1, units="ns")
        dut.load_pc.value = 0

        assert dut.pc_out.value == pc, f"pc_out should be {pc} after load, got {dut.pc_out.value}"


@cocotb.test()
async def test_incb(dut):
    await setup(dut)

    # test all values of b_out from 0 to 255 + rollover & z flag
    for pc in range(256):
        dut.pc_in.value = pc
        dut.load_pc.value = 1
        await RisingEdge(dut.clk)
        await Timer(1, units="ns")
        dut.load_pc.value = 0

        dut.pc_inc.value = 1
        await RisingEdge(dut.clk)
        await Timer(1, units="ns")
        dut.pc_inc.value = 0

        expected_pc_out = (pc + 1) % 256
        assert dut.pc_out.value == expected_pc_out, f"pc_out should be {expected_pc_out} after increment, got {dut.pc_out.value}"


@cocotb.test()
async def test_clear(dut):
    await setup(dut)

    for pc in range(256):
        dut.pc_in.value = pc
        dut.load_pc.value = 1
        await RisingEdge(dut.clk)
        await Timer(1, units="ns")
        dut.load_pc.value = 0

        dut.clear.value = 1
        await RisingEdge(dut.clk)
        await Timer(1, units="ns")
        dut.clear.value = 0

        assert dut.pc_out.value == 0, f"pc_out should be 0 after clear, got {dut.pc_out.value}"


@cocotb.test()
async def test_priority(dut):
    await setup(dut)

    # test load_pc has priority over pc_inc
    for pc in range(256):
        dut.pc_in.value = pc
        dut.load_pc.value = 1
        dut.pc_inc.value = 1
        await RisingEdge(dut.clk)
        await Timer(1, units="ns")
        dut.load_pc.value = 0
        dut.pc_inc.value = 0

        assert dut.pc_out.value == pc, f"pc_out should be {pc} after load with increment, got {dut.pc_out.value}"


@cocotb.test()
async def test_hold(dut):
    await setup(dut)

    # test that pc_out holds its value when no control signals are active
    for pc in range(256):
        dut.pc_in.value = pc
        dut.load_pc.value = 1
        await RisingEdge(dut.clk)
        await Timer(1, units="ns")
        dut.load_pc.value = 0

        await RisingEdge(dut.clk)
        await Timer(1, units="ns")

        assert dut.pc_out.value == pc, f"pc_out should hold {pc} when no control signals are active, got {dut.pc_out.value}"