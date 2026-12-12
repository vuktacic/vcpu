import unittest
from contextlib import redirect_stdout
from io import StringIO
from unittest.mock import call, patch

from vcpu import assemble, format_status, monitor_loop, parse_status

class AssemblerTests(unittest.TestCase):
    def test_add_example(self):
        program = assemble("LD #7\nADD #5\nST [OUT]\nHLT")
        expected = bytes.fromhex("04 07 08 05 25 FF 00")
        assert program == expected, f"Expected {expected.hex(' ')}, but got {program.hex(' ')}"

    def test_labels_data_and_addressing_modes(self):
        source = """
            JMP run
            value: .byte 0b1010
            run: LD [value]
            ADD B
            ST [B]
            CALL run
        """
        program = assemble(source)
        expected = bytes.fromhex("28 03 0A 05 02 0A 27 34 03")
        assert program == expected, f"Expected {expected.hex(' ')}, but got {program.hex(' ')}"

    def test_reports_invalid_source(self):
        tests = [
            ("LD #256", "line 1: byte out of range"),
            ("CALL B", "line 1: invalid addressing mode"),
            ("HLT #1", "line 1: HLT takes no operand"),
            ("JMP missing", "line 1: unknown label"),
            ("out: HLT", "line 1: duplicate label"),
            ("NOP\n" * 33, "line 33: program exceeds 32 bytes"),
        ]
        for source, message in tests:
            with self.subTest(source=source):
                with self.assertRaisesRegex(ValueError, message):
                    assemble(source)

    def test_serial_report(self):
        status = parse_status(b"V,0C,7,1")
        assert status == (12, 7, 1)
        assert format_status(*status) == "out=0x0C (12)  pc[3:0]=0x7  halt=1"
        assert parse_status(b"V,0C,17,1") is None
        assert parse_status(b"debug boot message") is None

    def test_step_report(self):
        status = parse_status(b"V,0C,7,1,000A")
        assert status == (12, 7, 1, 10)
        assert format_status(*status) == "step=10  out=0x0C (12)  pc[3:0]=0x7  halt=1"

    def test_monitor_input_and_output_changes(self):
        serial_fd, input_fd = 10, 11
        ready = [serial_fd, input_fd, serial_fd, serial_fd, input_fd, serial_fd, input_fd]
        chunks = [b"V,00,0,0\n", b"0xA5\n", b"V,A5,2,0\n", b"V,A5,4,0\n",
                  b"\n", b"V,00,1,0\n", b""]
        output = StringIO()

        with patch("vcpu.select.select", side_effect=[([fd], [], []) for fd in ready]), \
             patch("vcpu.os.read", side_effect=chunks), \
             patch("vcpu.os.write") as write, redirect_stdout(output):
            monitor_loop(serial_fd, input_fd, "test port", once=False, timeout=1)

        assert write.call_args_list == [call(serial_fd, b"\xA5"), call(serial_fd, b"\x00")]
        assert output.getvalue().splitlines() == [
            "out=0x00 (0)  pc[3:0]=0x0  halt=0",
            "out=0xA5 (165)  pc[3:0]=0x2  halt=0",
            "out=0x00 (0)  pc[3:0]=0x1  halt=0",
        ]

    def test_monitor_steps_with_unchanged_output(self):
        serial_fd, input_fd = 10, 11
        ready = [serial_fd, input_fd, input_fd, input_fd, serial_fd, serial_fd, input_fd, input_fd]
        chunks = [b"V,00,0,0,0000\n", b"0x53\n", b"clear\n", b"\n",
                  b"V,00,0,0,0000\n", b"V,00,1,1,0001\n", b"\n", b""]
        output = StringIO()

        with patch("vcpu.select.select", side_effect=[([fd], [], []) for fd in ready]) as select, \
             patch("vcpu.os.read", side_effect=chunks), \
             patch("vcpu.os.write") as write, redirect_stdout(output):
            monitor_loop(serial_fd, input_fd, "test port", once=False, timeout=1, stepping=True)

        assert write.call_args_list == [call(serial_fd, b"IS"), call(serial_fd, b"I\x00"), call(serial_fd, b"S")]
        assert [args[0] for args, _ in select.call_args_list] == [
            [serial_fd], [serial_fd, input_fd], [serial_fd, input_fd], [serial_fd, input_fd],
            [serial_fd], [serial_fd], [serial_fd, input_fd], [serial_fd, input_fd],
        ]
        assert output.getvalue().splitlines() == [
            "step=0  out=0x00 (0)  pc[3:0]=0x0  halt=0",
            "step=1  out=0x00 (0)  pc[3:0]=0x1  halt=1",
        ]


if __name__ == "__main__":
    unittest.main()
