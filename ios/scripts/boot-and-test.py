#!/usr/bin/env python3
"""Start Xcode as soon as simctl reports that the simulator is booting."""
import os
import re
import subprocess
import sys
from datetime import datetime, timezone


def mark(event):
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")
    print(f"TIMING {os.environ['DEVICE']}-{event} {stamp}", flush=True)


def start_tests(command):
    mark("test-invoked")
    return subprocess.Popen(command)


def run(udid, command):
    tests = None
    test_rc = 0
    mark("boot-start")
    try:
        with subprocess.Popen(["xcrun", "simctl", "bootstatus", udid, "-b"],
                              stdout=subprocess.PIPE, stderr=subprocess.STDOUT) as boot:
            for line in boot.stdout:
                sys.stdout.buffer.write(line)
                if not line.endswith(b"\n"):
                    sys.stdout.buffer.write(b"\n")
                sys.stdout.buffer.flush()
                if tests is None and re.search(rb"\bStatus=0,\s*isTerminal=NO\b", line):
                    tests = start_tests(command)

        if boot.returncode == 0:
            mark("ready")
            if tests is None:
                print("bootstatus fallback: no start marker, running tests after ready", flush=True)
                tests = start_tests(command)
    finally:
        if tests is not None:
            test_rc = tests.wait()

    if boot.returncode:
        detail = f", xcodebuild exited {test_rc}" if tests is not None else ""
        print(f"bootstatus exited {boot.returncode}{detail}", file=sys.stderr)
    rc = test_rc or boot.returncode
    return 128 - rc if rc < 0 else rc


if __name__ == "__main__":
    if len(sys.argv) < 3:
        sys.exit("usage: boot-and-test.py DEVICE_ID XCODEBUILD [ARGS...]")
    sys.exit(run(sys.argv[1], sys.argv[2:]))
