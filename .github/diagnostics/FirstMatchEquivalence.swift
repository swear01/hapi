// swiftc -swift-version 6 -strict-concurrency=complete ArrayFirstMatchResult.swift FirstMatchEquivalence.swift -o verify
import Foundation

@MainActor
private final class Node {
    let accessibilityIdentifier: String?
    let subviews: [Node]
    let isHidden: Bool

    init(_ identifier: String? = nil, _ children: [Node] = [], hidden: Bool = false) {
        accessibilityIdentifier = identifier
        subviews = children
        isHidden = hidden
    }
}

@MainActor
private final class Probe {
    var calls = 0

    func previous(_ id: String, in view: Node) -> Node? {
        calls += 1
        guard !view.isHidden else { return nil }
        if view.accessibilityIdentifier == id { return view }
        return view.subviews.lazy.compactMap { self.previous(id, in: $0) }.first
    }

    func findView(_ id: String, in view: Node) -> Node? {
        calls += 1
        guard !view.isHidden else { return nil }
        if view.accessibilityIdentifier == id { return view }
        return view.subviews.firstMatchResult { self.findView(id, in: $0) }
    }

    func findTarget(_ view: Node) -> Node? {
        guard !view.isHidden else { return nil }
        if view.accessibilityIdentifier == "target" { return view }
        return view.subviews.firstMatchResult(findTarget)
    }

    func verifyArrays() {
        var visited = [Int]()
        func match(_ value: Int) -> String? {
            visited.append(value)
            return value.isMultiple(of: 2) ? String(value) : nil
        }
        precondition([Int]().firstMatchResult(match) == nil && visited.isEmpty)
        precondition([1, 3, 5].firstMatchResult(match) == nil && visited == [1, 3, 5])
        visited.removeAll()
        precondition([1, 2, 4].firstMatchResult(match) == "2" && visited == [1, 2])
        visited.removeAll()
        precondition([2, 2, 4].firstMatchResult(match) == "2" && visited == [2])
    }

    func verifyTrees() {
        let target = Node("target")
        let cases: [(Node, Node?)] = [
            (Node("target", [target], hidden: true), nil),
            (Node("other", [Node("target", [], hidden: true), target]), target),
            (Node("other", [Node("other", [target]), Node("target")]), target),
            (Node("other", [Node("other", [target], hidden: true), Node("other")]), nil),
            (Node("other", [Node(nil), Node("other", [Node(nil), target]), Node("target")]), target),
            (Node("other", [target, Node("target")]), target),
            (target, target),
        ]
        for (tree, expected) in cases {
            precondition(previous("target", in: tree) === expected)
            precondition(findView("target", in: tree) === expected)
            precondition(findTarget(tree) === expected)
            precondition([tree].firstMatchResult(findTarget) === expected)
        }

        print("depth,old_calls,new_calls,old_seconds,new_seconds,missing_old,missing_new")
        for depth in [0, 1, 2, 3, 5, 8, 10, 12, 15, 17, 18, 19] {
            let root = (0..<depth).reduce(target) { child, _ in Node(nil, [child]) }
            calls = 0
            let t1 = ProcessInfo.processInfo.systemUptime
            precondition(previous("target", in: root) === target)
            let t2 = ProcessInfo.processInfo.systemUptime
            let old = calls
            calls = 0
            precondition(findView("target", in: root) === target)
            let t3 = ProcessInfo.processInfo.systemUptime
            let direct = calls
            precondition(direct == depth + 1)
            calls = 0
            precondition(previous("other", in: root) == nil)
            let miss = calls
            calls = 0
            precondition(findView("other", in: root) == nil)
            precondition(calls == miss && calls == depth + 1)
            print("\(depth),\(old),\(direct),\(t2 - t1),\(t3 - t2),\(miss),\(calls)")
        }
    }
}

@main
enum Verify {
    @MainActor static func main() {
        let probe = Probe()
        probe.verifyArrays()
        probe.verifyTrees()
    }
}
