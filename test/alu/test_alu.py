import cocotb
from cocotb.triggers import Timer



@cocotb.test()
async def test_load(dut):
    dut.op.value = 1

    for b in range(256):
        dut.b.value = b

        await Timer(1, unit="ns")

        expected_result = b

        expected_carry = 0  # Load operation does not produce carry

        expected_zero = 1 if expected_result == 0 else 0

        assert dut.result.value == expected_result, f"Test failed for b={b}: expected {expected_result}, got {dut.result.value}"
        assert dut.carry.value == expected_carry, f"Test failed for b={b}: expected {expected_carry}, got {dut.carry.value}"
        assert dut.zero.value == expected_zero, f"Test failed for b={b}: expected {expected_zero}, got {dut.zero.value}"


@cocotb.test()
async def test_add(dut):
    dut.op.value = 2

    for a in range(256):
        for b in range(256):
            dut.a.value = a
            dut.b.value = b

            await Timer(1, unit="ns")

            expected_result = (a + b) & 0xFF

            expected_carry = 1 if a + b > 255 else 0

            expected_zero = 1 if expected_result == 0 else 0

            assert dut.result.value == expected_result, f"Test failed for a={a}, b={b}: expected {expected_result}, got {dut.result.value}"
            assert dut.carry.value == expected_carry, f"Test failed for a={a}, b={b}: expected {expected_carry}, got {dut.carry.value}"
            assert dut.zero.value == expected_zero, f"Test failed for a={a}, b={b}: expected {expected_zero}, got {dut.zero.value}"

@cocotb.test()
async def test_sub(dut):
    dut.op.value = 3

    for a in range(256):
        for b in range(256):
            dut.a.value = a
            dut.b.value = b

            await Timer(1, unit="ns")

            expected_result = (a - b) & 0xFF

            expected_carry = 1 if a < b else 0

            expected_zero = 1 if expected_result == 0 else 0

            assert dut.result.value == expected_result, f"Test failed for a={a}, b={b}: expected {expected_result}, got {dut.result.value}"
            assert dut.carry.value == expected_carry, f"Test failed for a={a}, b={b}: expected {expected_carry}, got {dut.carry.value}"
            assert dut.zero.value == expected_zero, f"Test failed for a={a}, b={b}: expected {expected_zero}, got {dut.zero.value}"


@cocotb.test()
async def test_and(dut):
    dut.op.value = 4

    for a in range(256):
        for b in range(256):
            dut.a.value = a
            dut.b.value = b

            await Timer(1, unit="ns")

            expected_result = a & b

            expected_carry = 0  # AND operation does not produce carry

            expected_zero = 1 if expected_result == 0 else 0

            assert dut.result.value == expected_result, f"Test failed for a={a}, b={b}: expected {expected_result}, got {dut.result.value}"
            assert dut.carry.value == expected_carry, f"Test failed for a={a}, b={b}: expected {expected_carry}, got {dut.carry.value}"
            assert dut.zero.value == expected_zero, f"Test failed for a={a}, b={b}: expected {expected_zero}, got {dut.zero.value}"


@cocotb.test()
async def test_or(dut):
    dut.op.value = 5

    for a in range(256):
        for b in range(256):
            dut.a.value = a
            dut.b.value = b

            await Timer(1, unit="ns")

            expected_result = a | b

            expected_carry = 0  # AND operation does not produce carry

            expected_zero = 1 if expected_result == 0 else 0

            assert dut.result.value == expected_result, f"Test failed for a={a}, b={b}: expected {expected_result}, got {dut.result.value}"
            assert dut.carry.value == expected_carry, f"Test failed for a={a}, b={b}: expected {expected_carry}, got {dut.carry.value}"
            assert dut.zero.value == expected_zero, f"Test failed for a={a}, b={b}: expected {expected_zero}, got {dut.zero.value}"


@cocotb.test()
async def test_xor(dut):
    dut.op.value = 6

    for a in range(256):
        for b in range(256):
            dut.a.value = a
            dut.b.value = b

            await Timer(1, unit="ns")

            expected_result = a ^ b

            expected_carry = 0  # AND operation does not produce carry

            expected_zero = 1 if expected_result == 0 else 0

            assert dut.result.value == expected_result, f"Test failed for a={a}, b={b}: expected {expected_result}, got {dut.result.value}"
            assert dut.carry.value == expected_carry, f"Test failed for a={a}, b={b}: expected {expected_carry}, got {dut.carry.value}"
            assert dut.zero.value == expected_zero, f"Test failed for a={a}, b={b}: expected {expected_zero}, got {dut.zero.value}"


@cocotb.test()
async def test_shl(dut):
    dut.op.value = 7

    for a in range(256):
        dut.a.value = a

        await Timer(1, unit="ns")

        expected_result = a << 1 & 0xFF

        expected_carry = 1 if a & 0x80 else 0  # Check if the highest bit is set before shift

        expected_zero = 1 if expected_result == 0 else 0

        assert dut.result.value == expected_result, f"Test failed for a={a}: expected {expected_result}, got {dut.result.value}"
        assert dut.carry.value == expected_carry, f"Test failed for a={a}: expected {expected_carry}, got {dut.carry.value}"
        assert dut.zero.value == expected_zero, f"Test failed for a={a}: expected {expected_zero}, got {dut.zero.value}"



@cocotb.test()
async def test_shr(dut):
    dut.op.value = 8

    for a in range(256):
        dut.a.value = a

        await Timer(1, unit="ns")

        expected_result = a >> 1 & 0xFF

        expected_carry = 1 if a & 0x01 else 0  # Check if the lowest bit is set before shift

        expected_zero = 1 if expected_result == 0 else 0

        assert dut.result.value == expected_result, f"Test failed for a={a}: expected {expected_result}, got {dut.result.value}"
        assert dut.carry.value == expected_carry, f"Test failed for a={a}: expected {expected_carry}, got {dut.carry.value}"
        assert dut.zero.value == expected_zero, f"Test failed for a={a}: expected {expected_zero}, got {dut.zero.value}"