import cocotb
from cocotb.triggers import RisingEdge, Timer
from cocotb.clock import Clock

async def setup(dut):
    cocotb.start_soon(Clock(dut.clk, 10, units="ns").start())

    dut.we.value = 1
    dut.data_in.value = 0

    for i in range(32):
        dut.addr.value = i
        await RisingEdge(dut.clk)

    dut.we.value = 0
    await RisingEdge(dut.clk)
    await Timer(1, units="ns")

@cocotb.test()
async def test_mem(dut):
    await setup(dut)


    for i in range(256):
        # write phase
        dut.we.value = 1
        await RisingEdge(dut.clk)
        await Timer(1, units="ns")

        for j in range(32):
            dut.addr.value = j
            dut.data_in.value = (i + j) % 256
            await RisingEdge(dut.clk)
            await Timer(1, units="ns")

        dut.we.value = 0
        await RisingEdge(dut.clk)
        await Timer(1, units="ns")

        # read phase
        for j in range(32):
            dut.addr.value = j
            await RisingEdge(dut.clk)
            await Timer(1, units="ns")
            assert dut.data_out.value == (i + j) % 256, f"Read {dut.data_out.value} but expected {(i + j) % 256} at address {j}"


@cocotb.test()
async def test_we(dut):
    await setup(dut)

    for i in range(32):
        for j in range(256):
            dut.addr.value = i
            dut.data_in.value = (i + j) % 256
            await RisingEdge(dut.clk)
            await Timer(1, units="ns")
            # check NOT changed
            assert dut.data_out.value == 0, f"Read {dut.data_out.value} but expected 0 at address {i} when we=0"

@cocotb.test()
async def test_alias(dut):
    await setup(dut)

    # check that addr = addr + 32 = addr + 64 = ...
    for i in range(32):
        dut.addr.value = i
        dut.data_in.value = i
        dut.we.value = 1
        await RisingEdge(dut.clk)
        await Timer(1, units="ns")

        dut.we.value = 0
        await RisingEdge(dut.clk)
        await Timer(1, units="ns")

        for j in range(1, 8):
            dut.addr.value = i + j * 32
            await RisingEdge(dut.clk)
            await Timer(1, units="ns")
            assert dut.data_out.value == i, f"Read {dut.data_out.value} but expected {i} at address {i + j * 32}"

    # now test write aliasing
    for i in range(32):
        for j in range(1, 8):
            dut.addr.value = i + j * 32
            dut.data_in.value = (i + j) % 256
            dut.we.value = 1
            await RisingEdge(dut.clk)
            await Timer(1, units="ns")

            dut.we.value = 0
            await RisingEdge(dut.clk)
            await Timer(1, units="ns")

            # check that all aliases have the same value
            for k in range(8):
                dut.addr.value = i + k * 32
                await RisingEdge(dut.clk)
                await Timer(1, units="ns")
                assert dut.data_out.value == (i + j) % 256, f"Read {dut.data_out.value} but expected {(i + j) % 256} at address {i + k * 32}"


@cocotb.test()
async def test_read_on_write(dut):
    await setup(dut)

    # should be old value, then new value
    for i in range(32):
        dut.addr.value = i
        dut.data_in.value = i
        dut.we.value = 1
        await RisingEdge(dut.clk)
        await Timer(1, units="ns")

        dut.we.value = 0
        await RisingEdge(dut.clk)
        await Timer(1, units="ns")

        # write new value and read old value
        dut.addr.value = i
        dut.data_in.value = i + 32
        dut.we.value = 1
        await RisingEdge(dut.clk)
        await Timer(1, units="ns")
        assert dut.data_out.value == i, f"Read {dut.data_out.value} but expected {i} at address {i} when writing new value"

        dut.we.value = 0
        await RisingEdge(dut.clk)
        await Timer(1, units="ns")
        assert dut.data_out.value == i + 32, f"Read {dut.data_out.value} but expected {i + 32} at address {i} after writing new value"