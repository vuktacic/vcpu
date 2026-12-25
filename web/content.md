<!-- strip -->
An 8-bit CPU I designed. It’s being fabricated as part of a shuttle sponsored by DeepAI.

<!-- how -->
## What is this?

vcpu is a small computer processor. It works on 8-bit numbers (0 to 255), has two registers to hold them, and 32 bytes of memory for both programs and data. This entire 3d model is 0.33mm by 0.33mm.

### Fetch, decode, execute

For every instruction the chip first **fetches** the next byte from memory, then **decodes** it, finding the correct instruction. Some instructions need a second byte or a number from memory. Then it **executes**: adds, stores, jumps, or whatever the instruction asks it to do. That takes three to five ticks, and then it starts over.

### How it was made

I wrote the design in Verilog, and turned it into a layout with the [Tiny Tapeout](https://tinytapeout.com) tools for the GF180 manufacturing process. It was tested on a Tang Nano 20K FPGA and is currently being fabricated as part of a shuttle sponsored by [DeepAI](https://deepai.org/). A shuttle is one manufacturing run shared by many designs, which splits the cost.

[Read the writeup](https://github.com/vuktacic/vcpu/blob/main/docs/WRITEUP.md) and the [full list of instructions](https://github.com/vuktacic/vcpu/blob/main/docs/ISA.md#instructions).

<!-- credits -->
Built on Tiny Tapeout's [layout viewer](https://github.com/TinyTapeout/tinytapeout_gds_viewer). [Licenses](/licenses.txt)

<!-- chip-alu -->
## ALU + A

Every calculation goes through the ALU and spits out the number to register A.


<!-- chip-b -->
## Register B

A second register to store numbers for later use.

<!-- chip-pc -->
## Program counter

This holds the address of the next byte to fetch. Jumping/goto just changes this number.

<!-- chip-control -->
## Control

Decodes the current instruction and tells the rest of the chip what to do.

<!-- chip-ram -->
## RAM

32 bytes of memory for both the program and its data. 1 is lit, 0 is unlit.

<!-- chip-output -->
## Output

The program places results here, and the wires take it to the chip's output pins.

<!-- chip-loader -->
## Loader

The loader copies programs into RAM one byte at a time.

<!-- program-fibonacci -->
## Fibonacci

<!-- program-add -->
## Add two numbers

<!-- program-countdown -->
## Countdown

<!-- program-counter -->
## Counter

<!-- program-multiply -->
## multiply, shift & add

<!-- program-naive-multiply -->
## multiply, naively

<!-- program-divide -->
## Divide

<!-- program-echo -->
## Echo

<!-- view-failed -->
3D view didn’t load.

<!-- view-slow -->
3D view was running slowly so you were switched to 2D.

<!-- view-no-webgl -->
Your browser can't draw 3D so you were switched to 2D.
