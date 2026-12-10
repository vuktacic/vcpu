# vCPU
an 8-bit cpu designed by someone with no prior knowledge


## Introduction
I first learned about this project from Selena, and I thought it would be amazing if I actually built my own CPU. I had absolutely zero knowledge (I haven't even touched assembly), so I knew it was going to be painful.

I first started by working through Nand2Tetris (projects 1-3) to understand how HDL works, and then did a bunch of exercises on HDLbits to properly learn verilog.

## Arcitecture
vCPU is accumulator based and has:
- 20 instructions with four addressing modes
- two 8-bit registers (A and B)
- 32 bytes of memory*
- an 8-bit program counter
- zero and carry flags
- memory loading


\* = pending space & gds

vCPU is controlled by a finite state machine, which fetches instructions, decodes, then executes. Register A is the accumulator while B is the operand.

Each instruction is a 6 bit opcode and a 2 bit addressing mode, with an optional second byte for a value or address.


## Execution

| state | address | loads | next |
|---|---|---|---|
| fetch | PC | PC++ | decode |
| decode | PC | IR = mem data | special |
| fetchop | none | OP = mem data, PC++ | ST/src 00 -> exec, src 01 -> memread |
| memread | src 01 -> OP, src 11 -> B | none | exec |
| exec | var | check src -> var | fetch/halt |
| halt | none | none | halt |

#### special (in order)
| case | next |
|---|---|
| instruction w/ no src (SHL, SHR, RET, TAB, TBA, INCB, DECB, HLT, NOP, invalid) | exec |
| ST w/ src 11 | exec |
| src 00/01 | fetchop |
| src 10 | exec |
| src 11 | memread |


The four addressing modes are:


### notation

| symbol | meaning |
|---|---|
| `#n` | the number n itself (immediate) |
| `[n]` | the value stored at memory address n |
| `n` | an address to jump to (jumps only) |
| `B` | the value in register B |
| `[B]` | the value stored at the address held in B |
| `src` | any of: `#n`, `[n]`, `B`, `[B]` |

### encoding

byte 1: `[ opcode (6 bits) | src (2 bits) ]`

| src bits | meaning | operand byte? |
|---|---|---|
| 00 | #n | yes |
| 01 | [n] | yes |
| 10 | B | no |
| 11 | [B] | no |

Opcode descriptions & more can be found in the ISA.

## Programming interface
Programs are loaded by holding LOAD and asserting STROBE for each byte. When LOAD is set low, the CPU clears and starts reading instructions from 0. There is also a DUMP mode which allows you to read the memory by asserting STROBE while it's held high.

## Verilog -> Silicon
Used the tinytapeout tools. Ran faster on my laptop than github (3min vs ~6min). Had a lot of issues with slew rates, but fixed them by changing the margin & removing delay buffers.

It was painful. Especially with submissing deadline.

## ALU
Does math.
Add, subtract, and, or, xor, shift left, shift right. All done on register A. Also handles zero and carry flags. The ALU is combinational, but does not change A until the next cycle.


## Example
```
LD  #7
ADD #5
ST  [0xFF]
HLT
```

Its machine-code representation is:

`04 07 08 05 25 FF 00`

The program first loads 7 into the accumulator, adds 5, writes the result to the external output register, and halts.