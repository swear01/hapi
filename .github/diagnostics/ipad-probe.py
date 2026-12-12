"""Diagnostic branch only. Both arms get identical phase marks. No wait or assertion changes."""
import re
import sys
from pathlib import Path

variant, = sys.argv[1:]
if variant not in ("normal", "detach"):
    raise SystemExit("expected normal or detach")
target = Path("ios/HapiTests/SessionSplitPresentationTests.swift")
source = target.read_text()
result = []
phase_count = 0
for line_no, line in enumerate(source.splitlines(), 1):
    if 84 <= line_no <= 328 and re.search(r'^    func test[^(]+\(', line):
        result.append(line)
        result.append("        var marks = [String]()")
        result.append('        func stamp(_ line: Int) { marks.append("\\(line)=\\(Date().timeIntervalSince1970)") }')
        result.append('        defer { print("IPAD_CHECKPOINTS " + marks.joined(separator: " ")) }')
        result.append(f"        stamp({line_no})")
        phase_count += 1
        continue
    if 84 <= line_no <= 328 and re.search(r'^\s*(?:let \(window, host\)|try await settle|try nativeBack|try await finishCompactTransition|host.overrideUserInterfaceStyle|model.pendingOpenSessionId = |firstHub.sessionStore.applySessionEvent|model.switchHub|navigation\.(?:open|remove|columnVisibility = )|resize\(window|try capture|try await Task.sleep)',line):
        indent = line[:len(line)-len(line.lstrip())]
        result.append(indent+f"stamp({line_no})")
    if 'defer { window.isHidden = true' in line and line_no < 329:
        line = line.replace('defer { window.isHidden = true', 'defer { stamp(-1); dispose(window); stamp(-2)')
    result.append(line)
method = '''
    private func dispose(_ window: UIWindow) {
        window.isHidden = true
    }
'''
if variant == 'detach':
    method = '''
    private func dispose(_ window: UIWindow) {
        window.endEditing(true)
        window.isHidden = true
        window.rootViewController = nil
        window.windowScene = nil
        CATransaction.flush()
    }
'''
output = '\n'.join(result)+'\n'
output = output.replace('    private func settle(',method+'\n    private func settle(')
if phase_count != 4 or output.count('dispose(window)') != 4:
    raise SystemExit("unexpected number of windows or tests")
def retained(src):
    return [s.strip() for s in src.splitlines() if re.search(r'XCT|try await |^    func test',s)]
if retained(output) != retained(source):
    raise SystemExit("diagnostic changed a check")
target.write_text(output)
