import cocotb
from cocotb.triggers import RisingEdge, Timer
from cocotb.clock import Clock

FETCH, DECODE, FETCHOP, MEMREAD, EXEC, HALT, LOADING = range(7)

OUTPUTS = ["clear", "load_a", "load_b", "load_z", "load_c", "b_inc", "b_dec", "load_pc", "pc_inc", "we"]

async def setup(dut):
    cocotb.start_soon(Clock(dut.clk, 10, units="ns").start())

    dut.reset_n.value = 0
    dut.mem_data.value = 0
    dut.z_flag.value = 0
    dut.c_flag.value = 0
    dut.load_exit.value = 0
    dut.dump_exit.value = 0
    dut.active.value = 0

    for _ in range(2):
        await RisingEdge(dut.clk)

    # release reset right after the edge so we start in FETCH
    await Timer(1, units="ns")
    dut.reset_n.value = 1

def instr(opc, src):
    return (opc << 2) | src

def outputs(dut):
    return {name: int(getattr(dut, name).value) for name in OUTPUTS}

async def run(dut, byte, operand=0):
    states = []
    pc_incs = 0
    exec_outs = {}

    while True:
        state = int(dut.state.value)
        states.append(state)

        if state == DECODE:
            dut.mem_data.value = byte
        elif state == FETCHOP:
            dut.mem_data.value = operand
        else:
            dut.mem_data.value = 0

        await Timer(1, units="ns")
        pc_incs += int(dut.pc_inc.value)
        if state == EXEC:
            exec_outs = outputs(dut)

        await RisingEdge(dut.clk)
        await Timer(1, units="ns")

        if state == EXEC:
            return states, pc_incs, exec_outs


@cocotb.test()
async def test_sequence(dut):
    await setup(dut)

    # (instruction, expected states, expected pc_inc count)
    tests = [
        (instr(0x01, 0b10), [FETCH, DECODE, EXEC], 1),                    # LD B
        (instr(0x01, 0b00), [FETCH, DECODE, FETCHOP, EXEC], 2),           # LD #n
        (instr(0x01, 0b01), [FETCH, DECODE, FETCHOP, MEMREAD, EXEC], 2),  # LD [n]
        (instr(0x01, 0b11), [FETCH, DECODE, MEMREAD, EXEC], 1),           # LD [B]
        (instr(0x13, 0b00), [FETCH, DECODE, EXEC], 1),                    # NOP
        (instr(0x09, 0b01), [FETCH, DECODE, FETCHOP, EXEC], 2),           # ST [n]
        (instr(0x09, 0b11), [FETCH, DECODE, EXEC], 1),                    # ST [B]
    ]

    for byte, exp_states, exp_pc in tests:
        states, pc_incs, _ = await run(dut, byte)
        assert states == exp_states, f"Expected states {exp_states} for {byte:#04x}, but got {states}"
        assert pc_incs == exp_pc, f"Expected pc_inc {exp_pc} times for {byte:#04x}, but got {pc_incs}"


@cocotb.test()
async def test_exec(dut):
    await setup(dut)

    # (instruction, outputs that should be 1 in EXEC)
    tests = [
        (instr(0x01, 0b00), ["load_a", "load_z"]),               # LD
        (instr(0x02, 0b00), ["load_a", "load_z", "load_c"]),     # ADD
        (instr(0x03, 0b00), ["load_a", "load_z", "load_c"]),     # SUB
        (instr(0x04, 0b00), ["load_a", "load_z"]),               # AND
        (instr(0x05, 0b00), ["load_a", "load_z"]),               # OR
        (instr(0x06, 0b00), ["load_a", "load_z"]),               # XOR
        (instr(0x07, 0b00), ["load_a", "load_z", "load_c"]),     # SHL
        (instr(0x08, 0b00), ["load_a", "load_z", "load_c"]),     # SHR
        (instr(0x09, 0b01), ["we"]),                             # ST [n]
        (instr(0x09, 0b11), ["we"]),                             # ST [B]
        (instr(0x0A, 0b00), ["load_pc"]),                        # JMP
        (instr(0x0D, 0b00), ["load_b", "load_pc"]),              # CALL
        (instr(0x0E, 0b00), ["load_pc"]),                        # RET
        (instr(0x0F, 0b00), ["load_b"]),                         # TAB
        (instr(0x10, 0b00), ["load_a", "load_z"]),               # TBA
        (instr(0x11, 0b00), ["b_inc"]),                          # INCB
        (instr(0x12, 0b00), ["b_dec"]),                          # DECB
        (instr(0x13, 0b00), []),                                 # NOP
    ]

    for byte, high in tests:
        _, _, outs = await run(dut, byte)
        expected = {name: int(name in high) for name in OUTPUTS}
        assert outs == expected, f"Expected {expected} for {byte:#04x}, but got {outs}"


@cocotb.test()
async def test_jumps(dut):
    await setup(dut)

    # JZ / JC: load_pc follows the flag
    for flag in [0, 1]:
        dut.z_flag.value = flag
        _, _, outs = await run(dut, instr(0x0B, 0b00))
        assert outs["load_pc"] == flag, f"Expected JZ load_pc {flag}, but got {outs['load_pc']}"

        dut.c_flag.value = flag
        _, _, outs = await run(dut, instr(0x0C, 0b00))
        assert outs["load_pc"] == flag, f"Expected JC load_pc {flag}, but got {outs['load_pc']}"


@cocotb.test()
async def test_halt(dut):
    # HLT, ST #n and opcode 0x14: every EXEC output is 0, then HALT
    for byte in [instr(0x00, 0b00), instr(0x09, 0b00), instr(0x14, 0b00)]:
        await setup(dut)

        _, _, outs = await run(dut, byte)
        assert all(v == 0 for v in outs.values()), f"Expected all EXEC outputs 0 for {byte:#04x}, but got {outs}"
        assert dut.state.value == HALT, f"Expected HALT after {byte:#04x}, but got {dut.state.value}"

        # stays halted
        for _ in range(4):
            await RisingEdge(dut.clk)
        await Timer(1, units="ns")
        assert dut.state.value == HALT, f"Expected to stay in HALT, but got {dut.state.value}"
        assert dut.halt.value == 1, f"Expected halt to be 1, but got {dut.halt.value}"


@cocotb.test()
async def test_overrides(dut):
    await setup(dut)

    # active -> LOADING with all outputs 0
    dut.active.value = 1
    for _ in range(4):
        await RisingEdge(dut.clk)
        await Timer(1, units="ns")
        assert dut.state.value == LOADING, f"Expected LOADING, but got {dut.state.value}"
        outs = outputs(dut)
        assert all(v == 0 for v in outs.values()), f"Expected all outputs 0 in LOADING, but got {outs}"

    # load_exit -> clear high, then FETCH
    dut.active.value = 0
    dut.load_exit.value = 1
    await Timer(1, units="ns")
    assert dut.clear.value == 1, f"Expected clear to be 1, but got {dut.clear.value}"

    await RisingEdge(dut.clk)
    await Timer(1, units="ns")
    dut.load_exit.value = 0
    assert dut.state.value == FETCH, f"Expected FETCH after load_exit, but got {dut.state.value}"

    # dump_exit -> HALT
    dut.dump_exit.value = 1
    await RisingEdge(dut.clk)
    await Timer(1, units="ns")
    dut.dump_exit.value = 0
    assert dut.state.value == HALT, f"Expected HALT after dump_exit, but got {dut.state.value}"
