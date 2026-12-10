<!---

This file is used to generate your project datasheet. Please fill in the information below and delete any unused
sections.

You can also include images in this folder and reference them in the markdown. Each image must be less than
512 kb in size, and the combined size of all images must be less than 1 MB.
-->

## How it works

vcpu is an 8-bit CPU with two registers and 32 bytes of shared program and data RAM.

- `ui[7:0]` loads program bytes and is readable at address `0xFE` during run.
- `uo[7:0]` echoes input during LOAD, shows the latched byte during DUMP, and shows the value written to `0xFF` during run.
- `uio[2:0]` are STROBE, DUMP, and LOAD. `uio[6:3]` shows the low four PC bits. `uio[7]` is HALT.

## How to test

1. Clock the CPU at 10 MHz. Start with the three control pins low and hold reset low for at least four clock cycles.
2. Release reset and assert LOAD. Wait four clock cycles before the first STROBE.
3. Load bytes `04 12 08 30 25 FF 00` in order. Set each byte on `ui[7:0]` before taking STROBE high. Keep the byte stable while STROBE is high for four clocks, then hold STROBE low for four clocks.
4. Deassert LOAD. The program adds `0x12` and `0x30`, writes `0x42` to the output, then asserts HALT.
5. To read back RAM, assert DUMP with LOAD low. Wait four clocks, then use one STROBE pulse per byte. Read `uo[7:0]` after the high part of each pulse. The first pulse returns address 0.

## External hardware

A host drives the data and control pins to load programs and read the output.
