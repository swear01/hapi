import io
import os
import re
import runpy
import subprocess
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch


run = runpy.run_path(str(Path(__file__).resolve().parents[1] / "boot-and-test.py"))["run"]
START = b"[2026-12-12 01:23:27 +0000] Status=0, isTerminal=NO, Elapsed=00:00.\n"
DONE = b"[2026-12-12 01:24:27 +0000] Status=4294967295, isTerminal=YES, Elapsed=01:00.\n"
COMMAND = ["/Xcode 27/xcodebuild", "test-without-building", "-destination", "platform=iOS Simulator,id=abc"]


class BootAndTestTests(unittest.TestCase):
    def simulate(self, lines, boot_rc=0, test_rc=0, device="ipad"):
        events = []
        output = io.TextIOWrapper(io.BytesIO(), encoding="utf-8", write_through=True)
        boot, tests = MagicMock(), MagicMock()
        boot.__enter__.return_value = boot
        boot.__exit__.side_effect = lambda *_: events.append("boot-exit")
        boot.returncode = boot_rc
        tests.wait.side_effect = lambda: events.append("wait") or test_rc

        def stream():
            for i, line in enumerate(lines):
                events.append(i)
                yield line

        def launch(command, **kwargs):
            if not events:
                self.assertEqual(command, ["xcrun", "simctl", "bootstatus", "abc", "-b"])
                self.assertEqual(kwargs, {"stdout": subprocess.PIPE, "stderr": subprocess.STDOUT})
                return boot
            self.assertEqual(command, COMMAND)
            self.assertEqual(kwargs, {})  # Xcode inherits both output streams.
            events.append("launch")
            return tests

        boot.stdout = stream()
        with patch.dict(os.environ, DEVICE=device), patch("subprocess.Popen", launch), \
                patch("sys.stdout", output), patch("sys.stderr", new_callable=io.StringIO) as errors:
            rc = run("abc", COMMAND)
        data = output.buffer.getvalue()
        for line in set(lines):
            self.assertEqual(data.count(line), lines.count(line))
        text = data.decode(errors="replace")
        marks = re.findall(rf"^TIMING {device}-(\S+) \d{{4}}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{{6}}Z$", text, re.M)
        self.assertEqual(len(marks), text.count("TIMING "))
        self.assertEqual("fallback" in text, boot_rc == 0 and START not in lines)
        if boot_rc:
            self.assertIn(f"bootstatus exited {boot_rc}", errors.getvalue())
            if test_rc:
                self.assertIn(f"xcodebuild exited {test_rc}", errors.getvalue())
        return rc, events, marks

    def test_launch_once_before_next_line_and_keep_draining(self):
        result = self.simulate([b"monitor\xff\n", START, START, DONE], device="iphone-b")
        self.assertEqual(result, (0, [0, 1, "launch", 2, 3, "boot-exit", "wait"],
                                  ["boot-start", "test-invoked", "ready"]))

    def test_fallback_only_after_success(self):
        for lines in ([], [DONE], [DONE.rstrip()], [START.replace(b"Status=0", b"Status=2")]):
            self.assertEqual(self.simulate(lines), (0, [*range(len(lines)), "boot-exit", "launch", "wait"],
                                                    ["boot-start", "ready", "test-invoked"]))

    def test_boot_failure_before_marker_does_not_launch(self):
        self.assertEqual(self.simulate([DONE], 37), (37, [0, "boot-exit"], ["boot-start"]))

    def test_always_wait_and_propagate_failures(self):
        for boot_rc, test_rc, expected in [(37, 0, 37), (0, 65, 65), (37, 65, 65), (0, -15, 143)]:
            marks = ["boot-start", "test-invoked"] + ([] if boot_rc else ["ready"])
            self.assertEqual(self.simulate([START], boot_rc, test_rc),
                             (expected, [0, "launch", "boot-exit", "wait"], marks))
