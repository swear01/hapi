"""Check one raw AndroidJUnitRunner response against the original API 36 shard."""
import json
import re
from pathlib import Path
import sys

stem, variant, status, milliseconds = sys.argv[1:]
expected = Path(__file__).with_name("question-shard0-ids.txt").read_text().splitlines()
assert len(expected) == len(set(expected)) == 44
assert expected[16].endswith("QuestionDetailsTest#detailsFollowLiveAnswersWithoutActionsAndKeepSourceAndErrorsAccessible")
raw = Path(stem + ".status").read_text(errors="replace")
log = Path(stem + ".logcat").read_text(errors="replace")
current = {}
started = []
finished = []
errors = []
for line in raw.splitlines():
    field = re.fullmatch(r"INSTRUMENTATION_STATUS: (class|test|current|numtests)=(.+)", line)
    if field:
        current[field[1]] = field[2]
    if not line.startswith("INSTRUMENTATION_STATUS_CODE: "):
        continue
    code = int(line.split(": ")[1])
    identity = current.get("class", "?") + "#" + current.get("test", "?")
    number = current.get("current")
    count = current.get("numtests")
    if code == 1:
        started.append(identity)
        if number != str(len(started)) or count != "44":
            errors.append(f"unexpected index {number}/{count} on {identity}")
    elif code != 2:  # Ignore nonterminal in-progress status messages.
        finished.append((identity, code))
    current = {}
if int(status) != 0 or "INSTRUMENTATION_CODE: -1" not in raw.splitlines():
    errors.append("instrumentation process did not finish successfully")
if started != expected:
    errors.append("start identities/order differ from the 44-case baseline")
if [identity for identity, _ in finished] != expected:
    errors.append("terminal identities/order differ from the 44-case baseline")
failed = [(identity, code) for identity, code in finished if code != 0]
if failed:
    errors.append(f"nonpassing terminals: {failed}")
traces = re.findall(r"HapiTrace\s*:\s*variant=([^ ]+) (ok|error) (.+)", log)
if len(traces) != 1 or traces[0][0] != variant:
    errors.append("missing, duplicate or unexpected scenario trace")
elif traces[0][1] != "ok" or "json=" not in traces[0][2]:
    errors.append("source JSON was not confirmed")
record = {
    "variant": variant, "status": int(status), "elapsed_ms": int(milliseconds),
    "starts": started, "terminals": finished, "errors": errors,
    "prefix_matches": started[:17] == expected[:17], "traces": traces,
}
Path(stem + ".json").write_text(json.dumps(record, indent=2) + "\n")
print(Path(stem).name, milliseconds, "ms", "started", len(started), "finished", len(finished),
      "target and 16 predecessors", record["prefix_matches"], "trace", traces)
if errors:
    print(*errors, sep="\n")
    sys.exit(1)
