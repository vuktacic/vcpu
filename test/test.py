# SPDX-FileCopyrightText: © 2024 Tiny Tapeout
# SPDX-License-Identifier: Apache-2.0

import cocotb
from cocotb.clock import Clock
from cocotb.triggers import ClockCycles, FallingEdge

LOAD = 0x01
DUMP = 0x02
STROBE = 0x04
HALT = 7


async def ticks(dut, cycles=4):
    await ClockCycles(dut.clk, cycles)
    await FallingEdge(dut.clk)


async def setup(dut):
    cocotb.start_soon(Clock(dut.clk, 100, unit="ns").start())
    dut.ena.value = 1
    dut.ui_in.value = 0
    dut.uio_in.value = 0
    dut.rst_n.value = 0
    await ticks(dut)
    dut.rst_n.value = 1
    dut.uio_in.value = LOAD
    await ticks(dut)


async def pulse_strobe(dut, mode):
    dut.uio_in.value = mode | STROBE
    await ticks(dut)
    dut.uio_in.value = mode
    await ticks(dut)


async def load_byte(dut, byte, mode=LOAD):
    dut.ui_in.value = byte
    await pulse_strobe(dut, mode)


async def run(dut):
    dut.uio_in.value = 0
    await ticks(dut)
    for _ in range(60):
        if dut.uio_out.value[HALT] == 1:
            return
        await ticks(dut, 1)
    assert False, "CPU did not halt"


@cocotb.test()
async def test_run_and_dump(dut):
    await setup(dut)
    assert dut.uio_oe.value == 0xF8

    # LD #12, ADD #30, ST [FF], HLT
    program = [0x04, 0x12, 0x08, 0x30, 0x25, 0xFF, 0x00]
    for byte in program:
        await load_byte(dut, byte)
        assert dut.uo_out.value == byte

    await run(dut)
    assert dut.uo_out.value == 0x42

    dut.uio_in.value = DUMP
    await ticks(dut)
    assert dut.uo_out.value == 0
    for byte in program:
        await pulse_strobe(dut, DUMP)
        assert dut.uo_out.value == byte

    dut.uio_in.value = 0
    await ticks(dut)
    assert dut.uio_out.value[HALT] == 1
    assert dut.uo_out.value == 0x42


@cocotb.test()
async def test_load_priority(dut):
    await setup(dut)
    await load_byte(dut, 0xAA)

    dut.uio_in.value = LOAD | DUMP
    await ticks(dut)
    await load_byte(dut, 0xBB, LOAD | DUMP)

    # Leaving LOAD while DUMP is already asserted starts DUMP at address 0.
    dut.uio_in.value = DUMP
    await ticks(dut)
    assert dut.uio_out.value == 0
    await pulse_strobe(dut, DUMP)
    assert dut.uo_out.value == 0xAA
    await pulse_strobe(dut, DUMP)
    assert dut.uo_out.value == 0xBB


@cocotb.test()
async def test_unmapped_read(dut):
    await setup(dut)

    # LD [20], ST [FF], HLT. An aliased read would return the opcode at [00].
    for byte in [0x05, 0x20, 0x25, 0xFF, 0x00]:
        await load_byte(dut, byte)

    await run(dut)
    assert dut.uo_out.value == 0
