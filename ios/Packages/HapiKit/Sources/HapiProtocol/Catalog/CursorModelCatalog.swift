import Foundation

/// Cursor's picker sends exact catalog IDs. Parsed parameters are used only to find
/// a published neighbor, never to construct an ID for the CLI or ACP.
public struct CursorModelCatalog: Equatable, Sendable {
    public struct Field: Equatable, Sendable {
        public struct Choice: Equatable, Sendable {
            public let label: String
            /// Nil when the combination with the other current settings is unavailable.
            public let wire: String?
        }

        public let title: String
        public let choices: [Choice]
    }

    public let options: [AgentModelSummary]
    private let cliWires: Set<String>
    private let byFamily: [String: [AgentModelSummary]]
    private let currentAliases: [String: String]
    private let liveParameterizedFamilies: Set<String>
    public let families: [String]

    public init(response: AgentModelsResponse?, live: Bool = false) {
        var groups: [String: [AgentModelSummary]] = [:]
        var rows: [AgentModelSummary] = []
        var skuIDs = Set<String>()
        var aliases: [String: String] = [:]
        var parameterizedFamilies = Set<String>()
        var seen = Set<String>()
        func add(_ row: AgentModelSummary, family: String) {
            guard !family.isEmpty, seen.insert(row.modelId).inserted else { return }
            groups[family, default: []].append(row)
            rows.append(row)
        }
        if let response, response.success {
            for row in response.availableModels ?? [] {
                let id = row.modelId
                guard Self.selectionValue(id) != "auto", Self.selectionValue(id) != "default", AgentModelCatalog.isCursorCatalogModelId(id),
                      id == id.trimmingCharacters(in: .whitespacesAndNewlines) else { continue }
                if let bracket = id.firstIndex(of: "[") {
                    guard id.last == "]" else { continue }
                    add(row, family: String(id[..<bracket]))
                } else {
                    add(row, family: id)
                }
            }
            let acpGroups = groups
            if live, response.parameterized == true {
                parameterizedFamilies = Set(acpGroups.compactMap { family, wires in
                    wires.contains(where: { $0.modelId == family }) ? family : nil
                })
            }
            let current = response.currentModelId
            let currentFamily = current.map { Self.bracketedFamily(for: $0) ?? $0 }
            let capabilities = response.liveModelCapabilities.flatMap { capabilities in
                parameterizedFamilies.contains(capabilities.modelId) && currentFamily == capabilities.modelId
                    ? capabilities : nil
            }
            for row in response.cliModelSkus ?? [] {
                let id = row.modelId
                guard Self.selectionValue(id) != "auto", Self.selectionValue(id) != "default", !id.contains("["), !id.contains("]"),
                      id == id.trimmingCharacters(in: .whitespacesAndNewlines), !seen.contains(id) else { continue }
                let base = AgentModelCatalog.cursorCliSkuBaseId(id)
                let alias = base.hasPrefix("cursor-") ? String(base.dropFirst(7)) : "cursor-" + base
                let family = acpGroups[base] != nil || acpGroups[alias] == nil ? base : alias
                if live {
                    let hints = Self.parameters(id)
                    // ACP live model changes do not apply the separate thinking toggle.
                    guard hints["thinking"] != "true" else { continue }
                    let wires = acpGroups[family] ?? []
                    let confirmedWire = wires.first { $0.modelId == current }?.modelId
                    let confirmedSKU = current.map {
                        $0.hasPrefix(family + "[") && $0.last == "]"
                            && Self.matchingSKU(for: $0, cli: [row]) == id
                    } == true
                    if let capabilities, capabilities.modelId == family,
                       Self.supportsSKU(hints, capabilities: capabilities) {
                        // The session can retain its requested SKU even when ACP skipped an option.
                        let hasContext = current.map { Self.parameters($0)["context"] != nil } == true
                        aliases[id] = confirmedSKU ? (confirmedWire ?? (hasContext ? family : id)) : family
                    } else {
                        if confirmedSKU, let confirmedWire { aliases[id] = confirmedWire }
                        continue
                    }
                }
                skuIDs.insert(id)
                add(row, family: family)
            }
            if let current = response.currentModelId, !seen.contains(current),
               let family = Self.bracketedFamily(for: current), parameterizedFamilies.contains(family),
               Self.parameters(current)["context"] == nil {
                // A resumed wire may only have a selectable SKU in the live catalog.
                let skus = (groups[family] ?? []).filter { skuIDs.contains($0.modelId) }
                aliases[current] = Self.matchingSKU(for: current, cli: skus)
            }
        }
        liveParameterizedFamilies = parameterizedFamilies
        cliWires = skuIDs
        currentAliases = aliases
        options = rows
        byFamily = groups
        families = groups.keys.sorted()
    }

    /// Keep a reported ACP default distinct from the explicit CLI Auto action.
    public static func selectionValue(_ selection: String?) -> String {
        let trimmed = selection?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        switch trimmed.lowercased() {
        case "", "auto": return "auto"
        case "default", "default[]": return "default"
        default: return trimmed
        }
    }

    public func contains(_ wire: String) -> Bool {
        wire == "auto" || options.contains { $0.modelId == wire }
    }

    public func displayWire(for selection: String?) -> String {
        let wire = Self.selectionValue(selection)
        return currentAliases[wire] ?? wire
    }

    public func family(for wire: String) -> String? {
        if let family = families.first(where: { byFamily[$0]?.contains { $0.modelId == wire } == true }) {
            return family
        }
        return Self.bracketedFamily(for: wire).flatMap { liveParameterizedFamilies.contains($0) ? $0 : nil }
    }

    private static func bracketedFamily(for wire: String) -> String? {
        guard let bracket = wire.firstIndex(of: "["), wire.last == "]" else { return nil }
        return String(wire[..<bracket])
    }

    public func label(for family: String) -> String {
        let rows = byFamily[family] ?? []
        let base = rows.first { $0.modelId == family } ?? (rows.count == 1 ? rows.first : nil)
        guard let name = base?.name, !name.isEmpty else { return family }
        return name
    }

    public func defaultWire(for family: String) -> String? {
        byFamily[family]?.first?.modelId
    }

    /// Exact catalog choices for browsing a family without selecting its first row.
    public func variants(forFamily family: String) -> [Field.Choice] {
        Self.variantChoices(byFamily[family] ?? [])
    }

    private static let axes = [
        ("reasoning", "Reasoning effort"), ("reasoning_effort", "Reasoning effort"),
        ("effort", "Effort"), ("thinking", "Thinking"), ("context", "Context window"), ("fast", "Fast mode"),
    ]

    private static func parameters(_ id: String) -> [String: String] {
        if let bracket = id.firstIndex(of: "[") {
            var values: [String: String] = [:]
            for part in id[id.index(after: bracket)...].dropLast().split(separator: ",") {
                let pair = part.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
                let key = pair[0].trimmingCharacters(in: .whitespaces)
                values[key] = pair.count == 2 ? pair[1].trimmingCharacters(in: .whitespaces) : "true"
            }
            return values
        }
        // Only inspect the recognized suffix, so a model's name cannot imply an effort.
        let suffix = id.dropFirst(AgentModelCatalog.cursorCliSkuBaseId(id).count)
        let tokens = suffix.split(separator: "-")
        var values = ["fast": tokens.contains("fast") ? "true" : "false"]
        if suffix.contains("-extra-high") || tokens.contains("xhigh") {
            values["reasoning"] = "extra-high"
        } else {
            values["reasoning"] = tokens.first { ["none", "low", "medium", "high"].contains($0) }.map(String.init)
        }
        if tokens.contains("thinking") { values["thinking"] = "true" }
        return values
    }

    /// Independent fields are safe only if every published variant is reachable by
    /// changing one parameter at a time. Otherwise expose each complete variant.
    public func fields(for wire: String) -> [Field] {
        guard let family = family(for: wire), let all = byFamily[family] else { return [] }
        guard let current = all.firstIndex(where: { $0.modelId == wire }) else { return Self.variantMenu(all) }
        guard all.count > 1 else { return [] }
        let skuCount = all.filter { cliWires.contains($0.modelId) }.count
        if skuCount > 0, skuCount < all.count {
            // SKU suffixes do not encode all settings, including context. List
            // complete choices so a parameter edit never substitutes a SKU.
            return Self.variantMenu(all)
        }
        let params = all.map { row in
            // A bare ACP base publishes no parameters. Only the CLI SKU naming
            // convention gives the absence of "-fast" an explicit false value.
            cliWires.contains(row.modelId) || row.modelId.contains("[") ? Self.parameters(row.modelId) : [:]
        }
        let keys = Set(params.flatMap(\.keys)).filter { key in params.contains { $0[key] != params[0][key] } }
        let axes = Self.axes.filter { keys.contains($0.0) }
        guard !axes.isEmpty, axes.count == keys.count, Set(params).count == all.count else {
            return Self.variantMenu(all)
        }
        var visited: Set<Int> = [current]
        var pending = [current]
        while let index = pending.popLast() {
            for other in params.indices where !visited.contains(other) {
                if keys.filter({ params[index][$0] != params[other][$0] }).count == 1 {
                    visited.insert(other)
                    pending.append(other)
                }
            }
        }
        guard visited.count == all.count else { return Self.variantMenu(all) }
        return axes.map { axis, title in
            var seen = Set<String?>()
            let choices: [Field.Choice] = params.compactMap { row in
                let value = row[axis]
                guard seen.insert(value).inserted else { return nil }
                let target = params.firstIndex { candidate in
                    candidate[axis] == value && keys.allSatisfy { $0 == axis || candidate[$0] == params[current][$0] }
                }
                let label: String
                switch (axis, value) {
                case ("thinking", "true"): label = "On"
                case ("thinking", "false"): label = "Off"
                case ("fast", "true"): label = "Fast"
                case ("fast", "false"): label = "Standard"
                default: label = value ?? "Default"
                }
                return .init(label: label, wire: target.map { all[$0].modelId })
            }
            return Field(title: title, choices: choices)
        }
    }

    private static func supportsSKU(_ hints: [String: String], capabilities: CursorLiveModelCapabilities) -> Bool {
        let fast = hints["fast"] == "true"
        // A SKU without Fast can use a model with no speed axis at all.
        let supportsSpeed = capabilities.fast.contains(fast) || (!fast && capabilities.fast.isEmpty)
        return supportsSpeed && (hints["reasoning"].map(capabilities.efforts.contains) ?? true)
    }

    private static func matchingSKU(for wire: String, cli: [AgentModelSummary]) -> String? {
        let params = parameters(wire)
        let known = Set(axes.map { $0.0 }).union(["thought_level"])
        guard params.keys.allSatisfy(known.contains) else { return nil }
        let efforts = ["effort", "reasoning", "reasoning_effort", "thought_level"].compactMap { key in
            params[key].map { $0 == "xhigh" ? "extra-high" : $0 }
        }
        guard Set(efforts).count <= 1,
              !efforts.isEmpty || params["fast"] != nil || params["thinking"] != nil else { return nil }
        let effort = efforts.first
        let matches = cli.filter { row in
            let hints = parameters(row.modelId)
            return hints["reasoning"] == effort
                && hints["fast"] == (params["fast"] ?? "false")
                && (hints["thinking"] ?? "false") == (params["thinking"] ?? "false")
        }
        return matches.count == 1 ? matches[0].modelId : nil
    }

    private static func variantMenu(_ variants: [AgentModelSummary]) -> [Field] {
        [Field(title: "Variant", choices: variantChoices(variants))]
    }

    private static func variantChoices(_ variants: [AgentModelSummary]) -> [Field.Choice] {
        variants.map { variant in
            let id = variant.modelId
            let label: String
            if let opening = id.firstIndex(of: "[") {
                let suffix = String(id[id.index(after: opening)...].dropLast())
                label = suffix.isEmpty ? "Default" : suffix
            } else if let name = variant.name, !name.isEmpty,
                      variants.filter({ $0.name == name }).count == 1 {
                label = name
            } else {
                label = id
            }
            return .init(label: label, wire: id)
        }
    }
}
