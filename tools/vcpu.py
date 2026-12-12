#!/usr/bin/env python3
import argparse
import math
import os
import re
import select
import sys
from contextlib import suppress
from pathlib import Path
from time import monotonic, sleep

RAM_BYTES = 32
ROOT = Path(__file__).resolve().parents[1]
ASSEMBLED_HEX = ROOT / "runs" / "vcpu-cli" / "assembled.hex"
LABEL = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")
STATUS = re.compile(rb"V,([0-9A-F]{2}),([0-9A-F]),([01])(?:,([0-9A-F]{4}))?")

IMM, DIRECT, REG_B, INDIRECT_B = range(4)
ALU_MODES = (IMM, DIRECT, REG_B, INDIRECT_B)
JUMP_MODES = (IMM, REG_B)

# opcode and valid addressing modes
INSTRUCTIONS = {
    "HLT":  (0x00, ()),
    "LD":   (0x01, ALU_MODES),
    "ADD":  (0x02, ALU_MODES),
    "SUB":  (0x03, ALU_MODES),
    "AND":  (0x04, ALU_MODES),
    "OR":   (0x05, ALU_MODES),
    "XOR":  (0x06, ALU_MODES),
    "SHL":  (0x07, ()),
    "SHR":  (0x08, ()),
    "ST":   (0x09, (DIRECT, INDIRECT_B)),
    "JMP":  (0x0A, JUMP_MODES),
    "JZ":   (0x0B, JUMP_MODES),
    "JC":   (0x0C, JUMP_MODES),
    "CALL": (0x0D, (IMM,)),
    "RET":  (0x0E, ()),
    "TAB":  (0x0F, ()),
    "TBA":  (0x10, ()),
    "INCB": (0x11, ()),
    "DECB": (0x12, ()),
    "NOP":  (0x13, ()),
}
JUMPS = {"JMP", "JZ", "JC", "CALL"}

def operand_mode(operand, mnemonic):
    if operand.startswith("#"):
        return IMM, operand[1:].strip()
    if operand.startswith("[") and operand.endswith("]"):
        address = operand[1:-1].strip()
        if address.upper() == "B":
            return INDIRECT_B, None
        return DIRECT, address
    if operand.upper() == "B":
        return REG_B, None
    if mnemonic in JUMPS:
        return IMM, operand
    raise ValueError("expected #value, [address], B, or [B]")

def byte_value(value, labels):
    name = value.upper()
    if name in labels:
        return labels[name]

    base = 0
    if re.fullmatch(r"[+-]?\d+", value):
        base = 10
    try:
        number = int(value, base)
    except ValueError:
        raise ValueError(f"unknown label or invalid byte {value!r}") from None
    if not 0 <= number <= 255:
        raise ValueError(f"byte out of range {value!r}")
    return number

def instruction_bytes(mnemonic, operand):
    if mnemonic not in INSTRUCTIONS:
        raise ValueError(f"unknown instruction {mnemonic}")
    opcode, modes = INSTRUCTIONS[mnemonic]

    if not modes:
        if operand:
            raise ValueError(f"{mnemonic} takes no operand")
        return [opcode << 2]
    if not operand:
        raise ValueError(f"{mnemonic} requires operand")

    mode, value = operand_mode(operand, mnemonic)
    if mode not in modes:
        raise ValueError(f"invalid addressing mode for {mnemonic}")

    instr = [(opcode << 2) | mode]
    if value is not None:
        instr.append(value)
    return instr

def assemble(source):
    labels = {"IN": 0xFE, "OUT": 0xFF}
    pending = []

    # collect labels and leave operand values for the second pass
    for line_number, raw in enumerate(source.splitlines(), 1):
        line = raw.split(";", 1)[0].strip()
        try:
            if ":" in line:
                name, line = (part.strip() for part in line.split(":", 1))
                if not LABEL.fullmatch(name):
                    raise ValueError(f"invalid label {name!r}")
                name = name.upper()
                if name in labels:
                    raise ValueError(f"duplicate label {name}")
                labels[name] = len(pending)
            if not line:
                continue
            mnemonic, *args = line.split(maxsplit=1)
            mnemonic = mnemonic.upper()
            operand = args[0] if args else ""
            if mnemonic == ".BYTE":
                values = [value.strip() for value in operand.split(",")]
            else:
                values = instruction_bytes(mnemonic, operand)
            for value in values:
                pending.append((line_number, value))

            if len(pending) > RAM_BYTES:
                raise ValueError(f"program exceeds {RAM_BYTES} bytes of RAM")
        except ValueError as error:
            raise ValueError(f"line {line_number}: {error}") from None

    if not pending:
        raise ValueError("empty program")

    # resolve operands once all the label addresses are known
    program = bytearray()
    for line_number, value in pending:
        try:
            if isinstance(value, str):
                value = byte_value(value, labels)
            program.append(value)
        except ValueError as error:
            raise ValueError(f"line {line_number}: {error}") from None
    return bytes(program)

def parse_status(line):
    match = STATUS.fullmatch(line.strip())
    if match:
        output, pc, halted, steps = match.groups()
        status = (int(output, 16), int(pc, 16), int(halted))
        if steps is not None:
            return (*status, int(steps, 16))
        return status

def format_status(value, pc, halt, steps=None):
    status = f"out=0x{value:02X} ({value})  pc[3:0]=0x{pc:X}  halt={halt}"
    if steps is not None:
        return f"step={steps}  {status}"
    return status

def write_hex(program, output):
    program = program.ljust(RAM_BYTES, b"\0")
    content = "".join(f"{byte:02X}\n" for byte in program)
    if not output.exists() or output.read_text() != content:
        output.write_text(content)

def monitor_loop(fd, input_fd, port, once, timeout, stepping=False):
    pending = b""
    last_value = None
    waiting_for_step = False
    halted = False
    deadline = monotonic() + timeout

    while True:
        remaining = deadline - monotonic()
        if remaining <= 0:
            if waiting_for_step:
                raise ValueError("CPU instruction step was not acknowledged")
            raise ValueError(f"no vCPU status on {port} for {timeout:g}s")

        inputs = [fd]
        if input_fd is not None and (not stepping or (last_value is not None and not waiting_for_step)):
            inputs.append(input_fd)
        ready, _, _ = select.select(inputs, [], [], remaining)

        if input_fd in ready:
            line = os.read(input_fd, 4096)
            if not line:
                return
            value = line.decode("ascii", errors="replace").strip().lower()
            if stepping and value in ("", "s", "step"):
                if not halted:
                    os.write(fd, b"S")
                    waiting_for_step = True
                    deadline = monotonic() + timeout
            else:
                try:
                    byte = byte_value(value, {}) if value and value != "clear" else 0
                except ValueError:
                    print("Enter a byte from 0 to 255, or clear to set it to zero.", file=sys.stderr)
                else:
                    command = bytes([byte])
                    if stepping:
                        command = b"I" + command
                    os.write(fd, command)

        if fd not in ready:
            continue
        chunk = os.read(fd, 256)
        if not chunk:
            raise ValueError(f"serial port disconnected: {port}")
        lines = (pending + chunk).split(b"\n")
        pending = lines.pop()[-32:]
        for line in lines:
            status = parse_status(line)
            if status is None:
                continue
            if stepping and len(status) != 4:
                raise ValueError("the FPGA is not running in step mode")
            halted = status[2]
            value = status[3] if stepping else status[0]
            if value != last_value:
                print(format_status(*status), flush=True)
                last_value = value
                waiting_for_step = False
            if not waiting_for_step:
                deadline = monotonic() + timeout
            if once:
                return

def monitor(port, once, timeout, interactive=False, stepping=False):
    import termios
    import tty

    input_fd = None
    if interactive:
        if not sys.stdin.isatty():
            raise ValueError("interactive input needs a terminal")
        input_fd = sys.stdin.fileno()

    access = os.O_RDWR if interactive else os.O_RDONLY
    fd = os.open(port, access | os.O_NOCTTY | os.O_NONBLOCK)
    saved_input = None
    try:
        saved = termios.tcgetattr(fd)
        try:
            tty.setraw(fd)
            settings = termios.tcgetattr(fd)
            settings[0] &= ~(termios.IXON | termios.IXOFF | termios.IXANY)
            settings[2] &= ~(termios.CSTOPB | getattr(termios, "CRTSCTS", 0))
            settings[2] |= termios.CLOCAL | termios.CREAD
            settings[4] = settings[5] = termios.B115200
            termios.tcsetattr(fd, termios.TCSANOW, settings)
            # discard any buffered bytes from the previous bitstream
            sleep(0.2)
            termios.tcflush(fd, termios.TCIFLUSH)

            if input_fd is not None:
                saved_input = termios.tcgetattr(input_fd)
                settings = termios.tcgetattr(input_fd)
                settings[3] &= ~(termios.ECHO | termios.ECHONL)
                termios.tcsetattr(input_fd, termios.TCSANOW, settings)
                if stepping:
                    print("Enter steps one instruction. Type a byte to set input, or clear to set zero. Input is hidden.",
                          flush=True)
                else:
                    print("Enter a decimal or 0x hex byte. Blank Enter clears it. Input is hidden.", flush=True)

            monitor_loop(fd, input_fd, port, once, timeout, stepping)
        finally:
            if saved_input is not None:
                with suppress(termios.error):
                    termios.tcsetattr(input_fd, termios.TCSANOW, saved_input)
            with suppress(termios.error):
                termios.tcsetattr(fd, termios.TCSANOW, saved)
    except termios.error as error:
        raise OSError(f"cannot configure serial port {port}: {error}") from None
    finally:
        os.close(fd)


def main():
    parser = argparse.ArgumentParser(description="Assemble and monitor vCPU programs.")
    commands = parser.add_subparsers(dest="command", required=True)
    assembler = commands.add_parser("assemble", help="assemble a program")
    assembler.add_argument("source", type=Path)
    assembler.add_argument("-o", "--output", type=Path, help="write a padded FPGA hex file")
    serial = commands.add_parser("monitor", help="monitor the board's serial status")
    serial.add_argument("port")
    serial.add_argument("--once", action="store_true", help="exit after one status report")
    serial.add_argument("--interactive", action="store_true", help="send input bytes from the terminal")
    serial.add_argument("--step", action="store_true", help="connect to an FPGA loaded in step mode")
    serial.add_argument("--timeout", type=float, default=3)
    args = parser.parse_args()

    try:
        if args.command == "assemble":
            program = assemble(args.source.read_text())
            if args.output:
                write_hex(program, args.output)
            else:
                print(program.hex(" ").upper())
        else:
            if not math.isfinite(args.timeout) or args.timeout <= 0:
                raise ValueError("timeout must be finite and positive")
            if args.once and args.interactive:
                raise ValueError("choose --once or --interactive")
            interactive = not args.once and (args.interactive or args.step)
            monitor(args.port, args.once, args.timeout, interactive, args.step)
    except (OSError, ValueError) as error:
        parser.exit(1, f"{getattr(args, 'source', 'vcpu')}: {error}\n")
    except KeyboardInterrupt:
        return


if __name__ == "__main__":
    main()
