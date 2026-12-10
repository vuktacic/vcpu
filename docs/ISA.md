# ISA

Instruction Set Architecture.

## on-chip vs external ram?

external NO. needs large state machine

on-chip -> realistically 16-32 bytes. shared common sram?
sram might not ship. make it work with 16-32 bytes, with a potential connector to the 512B sram.


## instruction width & encoding

3+5
4+5 (harvard)
variable-length

3+5 is super limited
4+5 is hard to work with b/c of separate program and data memory.
variable it is.
different opcodes take different number of operands. this is flexible b/c of the sram uncertainty and it barely uses more space.

64 opcodes 2 flags 256 operands

## registers
A vs. A + B

lwk from claude:
Program	A only	A + B
Count up or down, output each value	fits	fits
Add or subtract two numbers, output the result	fits	fits
Fibonacci (two live values: previous and current)	tight, shuffles through memory	fits
Multiply by repeated addition (counter + product)	tight	fits
Sum or max of a small array	needs self-modifying code*	fits if B is an index (LDA [B])
Bit tricks (count set bits, parity)	tight	fits

looks like A + B won't have much more complexity, but it will take space from RAM. i'm okay with that.

## opcodes

xxxxxxyy 1B inst

xxxxxx: 2^6 = 64 opcodes
yy: 2^2 = 4 source field options

opcodes:
HLT
LD
ST
ADD
SUB
AND
OR
XOR
JMP
JZ
JC
TAB
TBA
INCB
DECB
SHL
SHR
CALL
RET
NOP


## flags

Z:
zero when result is zero

C:
carry bit. needs to be defined for operands.


ZC allows for comparisons unlike only Z.


## program loading

ui_in. autoincremented.

ui_in ALWAYS input. 8 bits for program input. same 8 bits for data input during run.
uio[1:0] are LOAD and DUMP. uio[7:3] is permanently output. uio[2] is STROBE.

start from address 0. 

## pinout
<!-- markdown table -->
| pin | direction | function |
|-----|-----------|----------|
| ui_in[7:0]   | in     | load data (LOAD), program input (RUN) |
| uo_out[7:0]     | out     | program output (RUN), echo (LOAD), mem[addr] (DUMP) |
| uio[0]     | in     | LOAD |
| uio[1]     | in     | DUMP |
| uio[2]     | in     | STROBE |
| uio[7:3]     | out     | HALT + 4 bits programcounter |



## every single instruction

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


### instructions

| instruction | opcode | valid src | description | bytes |
|---|---|---|---|---|
| HLT | 0x00 | none | stop, set HALT flag | 1 |
| LD | 0x01 | all | A = src | 1-2 |
| ADD | 0x02 | all | A += src | 1-2 |
| SUB | 0x03 | all | A -= src | 1-2 |
| AND | 0x04 | all | A &= src | 1-2 |
| OR | 0x05 | all | A \|= src | 1-2 |
| XOR | 0x06 | all | A ^= src | 1-2 |
| SHL | 0x07 | none | A <<= 1 (0) | 1 |
| SHR | 0x08 | none | A >>= 1 (0) | 1 |
| ST | 0x09 | [n], [B] | mem[dst] = A | 1-2 |
| JMP | 0x0A | #n, B | PC = src | 1-2 |
| JZ | 0x0B | #n, B | if Z = 1, PC = src | 1-2 |
| JC | 0x0C | #n, B | if C = 1, PC = src | 1-2 |
| CALL | 0x0D | #n | B = addr + 2, PC = n | 2 |
| RET | 0x0E | none | PC = B | 1 |
| TAB | 0x0F | none | B = A | 1 |
| TBA | 0x10 | none | A = B | 1 |
| INCB | 0x11 | none | B++ | 1 |
| DECB | 0x12 | none | B-- | 1 |
| NOP | 0x13 | none | do nothing | 1 |
| invalid opcode/src, or src != 0 | 0x14-0x3F | none | HLT | 1 |


### flags
| instruction | Z | C |
|---|---|---|
| ADD | result == 0 | carry out bit |
| SUB | result == 0 | borrow if A < src |
| SHL | result == 0 | shifted out bit (7) |
| SHR | result == 0 | shifted out bit (0) |
| LD, AND, OR, XOR, TBA | result == 0 | none |
| INCB, DECB | B == 0 | none |
| else | none | none |


### memory
| address | read | write |
|---|---|---|
| 0x00-0x1F | memory | memory |
| 0x20-0xFD | 0 | nothing |
| 0xFE | ui_in[7:0] | nothing |
| 0xFF | uo_out[7:0] | uo_out[7:0] |

### halting & resetting
HLT stops the cpu.
load & reset clear halt flag. sets PC, A, B, Z, C, Halt = 0. FSM = fetch.

### loading
in LOAD, every rising STROBE writes ui_in to mem[addr], then increments addr. in DUMP mode, every rising STROBE latches mem[addr] to uo_out, then increments addr.
addr = 0 when entering LOAD or DUMP. LOAD has priority when both are on.
leaving LOAD clears PC, A, B, Z, C, Halt. the CPU starts from address 0 if DUMP is off.
DUMP holds the last latched byte (0 after reset) until the next STROBE.


## instruction states
### shared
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

### individual
| instruction | address | loads | next |
|---|---|---|---|
| HLT | none | HALT = 1 | halt |
| LD | none | A = src, Z | fetch |
| ADD | none | A += src, ZC | fetch |
| SUB | none | A -= src, ZC | fetch |
| AND | none | A &= src, Z | fetch |
| OR | none | A \|= src, Z | fetch |
| XOR | none | A ^= src, Z | fetch |
| SHL | none | A <<= 1, C = old A[7], Z | fetch |
| SHR | none | A >>= 1, C = old A[0], Z | fetch |
| JMP | none | PC = src | fetch |
| JZ | none | if Z = 1, PC = src | fetch |
| JC | none | if C = 1, PC = src | fetch |
| CALL | none | B = PC, PC = n | fetch |
| RET | none | PC = B | fetch |
| TAB | none | B = A | fetch |
| TBA | none | A = B | fetch |
| ST | src 01/11 -> OP, B | mem[dst] = A | fetch |
| INCB | none | B++, Z | fetch |
| DECB | none | B--, Z | fetch |
| NOP | none | none | fetch |
| invalid | none | HALT = 1 | halt |
| LOAD | addr | on STROBE, mem[addr] = ui_in | LOAD while on -> fetch when off |
| DUMP | addr | on STROBE, uo_out = mem[addr] | DUMP while on -> halt while off |
