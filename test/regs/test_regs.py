import cocotb
from cocotb.triggers import RisingEdge, Timer
from cocotb.clock import Clock

async def setup(dut):
    cocotb.start_soon(Clock(dut.clk, 10, units="ns").start())

    dut.a_in.value = 0
    dut.b_in.value = 0
    dut.z_in.value = 0
    dut.c_in.value = 0

    dut.reset_n.value = 0
    dut.clear.value = 0
    dut.load_a.value = 0
    dut.load_b.value = 0
    dut.load_z.value = 0
    dut.load_c.value = 0
    dut.b_inc.value = 0
    dut.b_dec.value = 0

    for _ in range(2):
        await RisingEdge(dut.clk)

    dut.reset_n.value = 1
    await RisingEdge(dut.clk)
    await Timer(1, units="ns")

@cocotb.test()
async def test_reset(dut):
    await setup(dut)

    dut.a_in.value = 1
    dut.b_in.value = 1
    dut.z_in.value = 1
    dut.c_in.value = 1

    await RisingEdge(dut.clk)
    await Timer(1, units="ns")

    dut.reset_n.value = 1
    dut.clear.value = 0
    dut.load_a.value = 1
    dut.load_b.value = 1
    dut.load_z.value = 1
    dut.load_c.value = 1
    dut.b_inc.value = 0
    dut.b_dec.value = 0

    await RisingEdge(dut.clk)
    await Timer(1, units="ns")

    dut.load_a.value = 0
    dut.load_b.value = 0
    dut.load_z.value = 0
    dut.load_c.value = 0


    # hold reset_n for a couple edges, then check everything 0. then set all enables 0 and reset_n = 1 before next test.
    dut.reset_n.value = 0

    for _ in range(3):
        await RisingEdge(dut.clk)

    await Timer(1, units="ns")

    assert dut.a_out.value == 0, f"a_out should be 0 after reset, got {dut.a_out.value}"
    assert dut.b_out.value == 0, f"b_out should be 0 after reset, got {dut.b_out.value}"
    assert dut.z_out.value == 0, f"z_out should be 0 after reset, got {dut.z_out.value}"
    assert dut.c_out.value == 0, f"c_out should be 0 after reset, got {dut.c_out.value}"

    dut.reset_n.value = 1


@cocotb.test()
async def test_load_a(dut):
    await setup(dut)

    for a in range(256):
        dut.a_in.value = a
        dut.load_a.value = 1
        await RisingEdge(dut.clk)
        await Timer(1, units="ns")
        
        assert dut.a_out.value == a, f"a_out should be {a} after load, got {dut.a_out.value}"

    dut.a_in.value = 0
    dut.load_a.value = 1
    await RisingEdge(dut.clk)
    await Timer(1, units="ns")
    dut.load_a.value = 0

    for a in range(256):
        dut.a_in.value = a
        dut.load_a.value = 0
        await RisingEdge(dut.clk)
        await Timer(1, units="ns")
        
        assert dut.a_out.value == 0, f"a_out should remain 0 when load_a is 0, got {dut.a_out.value}"

@cocotb.test()
async def test_load_b(dut):
    await setup(dut)

    for b in range(256):
        dut.b_in.value = b
        dut.load_b.value = 1
        await RisingEdge(dut.clk)
        await Timer(1, units="ns")
        
        assert dut.b_out.value == b, f"b_out should be {b} after load, got {dut.b_out.value}"

    dut.b_in.value = 0
    dut.load_b.value = 1
    await RisingEdge(dut.clk)
    await Timer(1, units="ns")
    dut.load_b.value = 0

    for b in range(256):
        dut.b_in.value = b
        dut.load_b.value = 0
        await RisingEdge(dut.clk)
        await Timer(1, units="ns")
        
        assert dut.b_out.value == 0, f"b_out should remain 0 when load_b is 0, got {dut.b_out.value}"


@cocotb.test()
async def test_load_z(dut):
    await setup(dut)

    dut.load_z.value = 1
    dut.z_in.value = 1
    await RisingEdge(dut.clk)
    await Timer(1, units="ns")
    assert dut.z_out.value == 1, f"z_out should be 1 after load, got {dut.z_out.value}"

    dut.load_z.value = 0
    dut.z_in.value = 0
    await RisingEdge(dut.clk)
    await Timer(1, units="ns")
    assert dut.z_out.value == 1, f"z_out should remain 1 when load_z is 0, got {dut.z_out.value}"

    dut.z_in.value = 0
    dut.load_z.value = 1
    await RisingEdge(dut.clk)
    await Timer(1, units="ns")
    assert dut.z_out.value == 0, f"z_out should be 0 after load, got {dut.z_out.value}"




@cocotb.test()
async def test_load_c(dut):
    await setup(dut)

    dut.load_c.value = 1
    dut.c_in.value = 1
    await RisingEdge(dut.clk)
    await Timer(1, units="ns")
    assert dut.c_out.value == 1, f"c_out should be 1 after load, got {dut.c_out.value}"

    dut.load_c.value = 0
    dut.c_in.value = 0
    await RisingEdge(dut.clk)
    await Timer(1, units="ns")
    assert dut.c_out.value == 1, f"c_out should remain 1 when load_c is 0, got {dut.c_out.value}"

    dut.c_in.value = 0
    dut.load_c.value = 1
    await RisingEdge(dut.clk)
    await Timer(1, units="ns")
    assert dut.c_out.value == 0, f"c_out should be 0 after load, got {dut.c_out.value}"


@cocotb.test()
async def test_incb(dut):
    await setup(dut)

    # test all values of b_out from 0 to 255 + rollover & z flag
    for b in range(256):
        dut.b_in.value = b
        dut.load_b.value = 1
        await RisingEdge(dut.clk)
        await Timer(1, units="ns")
        dut.load_b.value = 0

        dut.b_inc.value = 1
        await RisingEdge(dut.clk)
        await Timer(1, units="ns")
        dut.b_inc.value = 0

        expected_b_out = (b + 1) % 256
        assert dut.b_out.value == expected_b_out, f"b_out should be {expected_b_out} after increment, got {dut.b_out.value}"

        if expected_b_out == 0:
            assert dut.z_out.value == 1, f"z_out should be 1 when b_out rolls over to 0, got {dut.z_out.value}"
        else:
            assert dut.z_out.value == 0, f"z_out should be 0 when b_out is not 0, got {dut.z_out.value}"


@cocotb.test()
async def test_decb(dut):
    await setup(dut)

    # test all values of b_out from 0 to 255 + rollover & z flag
    for b in range(256):
        dut.b_in.value = b
        dut.load_b.value = 1
        await RisingEdge(dut.clk)
        await Timer(1, units="ns")
        dut.load_b.value = 0

        dut.b_dec.value = 1
        await RisingEdge(dut.clk)
        await Timer(1, units="ns")
        dut.b_dec.value = 0

        expected_b_out = (b - 1) % 256
        assert dut.b_out.value == expected_b_out, f"b_out should be {expected_b_out} after increment, got {dut.b_out.value}"

        if expected_b_out == 0:
            assert dut.z_out.value == 1, f"z_out should be 1 when b_out rolls over to 0, got {dut.z_out.value}"
        else:
            assert dut.z_out.value == 0, f"z_out should be 0 when b_out is not 0, got {dut.z_out.value}"



@cocotb.test()
async def test_clear(dut):
    await setup(dut)

    dut.a_in.value = 1
    dut.b_in.value = 1
    dut.z_in.value = 1
    dut.c_in.value = 1

    dut.load_a.value = 1
    dut.load_b.value = 1
    dut.load_z.value = 1
    dut.load_c.value = 1

    await RisingEdge(dut.clk)
    await Timer(1, units="ns")

    dut.clear.value = 1
    await RisingEdge(dut.clk)
    await Timer(1, units="ns")
    dut.clear.value = 0

    assert dut.a_out.value == 0, f"a_out should be 0 after clear, got {dut.a_out.value}"
    assert dut.b_out.value == 0, f"b_out should be 0 after clear, got {dut.b_out.value}"
    assert dut.z_out.value == 0, f"z_out should be 0 after clear, got {dut.z_out.value}"
    assert dut.c_out.value == 0, f"c_out should be 0 after clear, got {dut.c_out.value}"


@cocotb.test()
async def test_priority(dut):
    await setup(dut)

    # confirm load_b takes priority over b_inc which takes priority over b_dec
    for b in range(256):
        dut.b_in.value = b
        dut.load_b.value = 1
        dut.b_inc.value = 1
        dut.b_dec.value = 1
        z_before = int(dut.z_out.value)
        await RisingEdge(dut.clk)
        await Timer(1, units="ns")
        dut.load_b.value = 0
        dut.b_inc.value = 0
        dut.b_dec.value = 0

        assert dut.b_out.value == b, f"b_out should be {b} after load_b, got {dut.b_out.value}"
        assert dut.z_out.value == z_before, f"z_out should be {z_before} after load_b, got {dut.z_out.value}"

        # now test b_inc takes priority over b_dec
        dut.b_inc.value = 1
        dut.b_dec.value = 1
        await RisingEdge(dut.clk)
        await Timer(1, units="ns")
        dut.b_inc.value = 0
        dut.b_dec.value = 0
        
        expected_b_out = (b + 1) % 256
        assert dut.b_out.value == expected_b_out, f"b_out should be {expected_b_out} after b_inc, got {dut.b_out.value}"
        assert dut.z_out.value == (1 if expected_b_out == 0 else 0), f"z_out should be {1 if expected_b_out == 0 else 0} after b_inc, got {dut.z_out.value}"