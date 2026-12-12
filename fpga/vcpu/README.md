# vCPU on the Tang Nano 20K

From the repo root, assemble and load the example.

```sh
python assemble
python load
```

Put your programs in `assembly/`. Run `python assemble my-program` to select `assembly/my-program.asm`, or pass a source path directly. With no target, `python assemble` uses `assembly/add.asm`. `python load` builds and loads the last successful assembly, then opens the monitor if it finds the Sipeed serial port. Use `python load --port /dev/ttyUSB1` to specify a port or `python load --once` to print one line and exit.

## Interactive input

```sh
python assemble echo
python load
```

Type a decimal byte or a hex byte like `0xA5` and press Enter. The FPGA holds that value at `[IN]` until you enter a new one. Press Enter on an empty line to set it to zero. The terminal hides typed input so pressing Enter on its own leaves no extra line. The monitor prints the initial output and then one line per observed output change. Press `Ctrl+C` to exit.

The individual commands are also available for simulation and continuous monitoring.

```sh
rtk proxy python3 tools/vcpu.py assemble assembly/add.asm
rtk make -C fpga/vcpu sim
rtk make -C fpga/vcpu prog
rtk proxy python3 tools/vcpu.py monitor /dev/ttyUSB1 --once
```

Use your board's serial port in the last command. It may appear under `/dev/serial/by-id/` or as a `/dev/ttyUSB*` or `/dev/ttyACM*` device. The monitor uses 115200 baud, 8N1. Use `monitor /dev/ttyUSB1 --interactive` to reconnect with input enabled. Close the monitor before programming the board again.

The LEDs show the low six bits of the output. UART sends roughly ten snapshots per second of the full output byte, the low four PC bits, and HALT. A snapshot may miss changes between reports. The CPU input starts at zero.

## Step through instructions

```sh
python assemble multiply
python load --step
```

The CPU starts paused at PC zero. Press Enter on an empty line to execute one instruction. The monitor prints the output, PC, HALT, and instruction count after every step. Type a byte and press Enter to set `[IN]`, or type `clear` to set it to zero. Either command leaves the CPU paused. Press `Ctrl+C` to exit.

For `multiply`, type the first number and press Enter, then press Enter on an empty line to execute the first `LD [IN]`. Type the second number and press Enter. Keep pressing Enter on empty lines to save the first number, read the second, and run the multiplication. The program outputs the low byte of the product and halts. Run `python load --step` again for a new pair.

Use `python tools/vcpu.py monitor /dev/ttyUSB1 --step` to reconnect in step mode. Use `python load` to go back to running at full speed.

## Run your own program

```asm
    JMP start
amount: .byte 7
start:
    LD [amount]
    ADD #5
    ST [OUT]
    HLT
```

```sh
rtk make -C fpga/vcpu sim PROGRAM="$PWD/my-program.asm" EXPECT=0C
rtk make -C fpga/vcpu prog PROGRAM="$PWD/my-program.asm"
```

The assembler supports the [vCPU instruction set](../../docs/ISA.md), forward labels, `.byte`, and `;` comments. `IN` and `OUT` stand for `0xFE` and `0xFF`. Code and data share a 32-byte limit. The build assembles the program into the bitstream and loads it through LOAD and STROBE at startup. Rebuild and program SRAM to switch programs.

`sim` loads the same assembled bytes and decodes the first UART report. The optional `EXPECT` checks a hex result, HALT, and the corresponding LEDs. Run `rtk make -C fpga/vcpu sim PROGRAM=../../assembly/echo.asm SIM_ARGS=+echo` to test input, persistence, and clearing. The simulator uses Icarus Verilog. The board build uses Yosys, nextpnr-himbaechel, gowin_pack, and openFPGALoader. The CLI uses Python's standard library on Linux.
