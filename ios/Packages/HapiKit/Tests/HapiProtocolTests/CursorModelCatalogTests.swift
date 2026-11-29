import Foundation
import HapiProtocol
import Testing

@Suite("Cursor model parameters")
struct CursorModelCatalogTests {
    private func catalog(_ acp: [String] = [], skus: [String] = []) -> CursorModelCatalog {
        CursorModelCatalog(response: AgentModelsResponse(success: true,
            availableModels: acp.map { AgentModelSummary(modelId: $0) },
            cliModelSkus: skus.map { AgentModelSummary(modelId: $0) }))
    }

    @Test func choosesAdvertisedWiresPreservingOtherParameters() throws {
        let ids = [
            "a[context=64k,thinking=true,reasoning_effort=high,fast=false]",
            "a[fast=true,reasoning_effort=high,context=64k,thinking=true]",
            "a[context=64k,thinking=false,reasoning_effort=high,fast=false]",
            "a[context=32k,thinking=true,reasoning_effort=high,fast=false]",
            "a[context=64k,thinking=true,reasoning_effort=low,fast=false]",
        ]
        let catalog = catalog(ids)
        let fields = catalog.fields(for: ids[0])
        #expect(catalog.defaultWire(for: "a") == ids[0])
        #expect(fields.map(\.title) == ["Reasoning effort", "Thinking", "Context window", "Fast mode"])
        for (field, wire) in zip(fields, [ids[4], ids[2], ids[3], ids[1]]) {
            #expect(field.choices.map(\.wire) == [ids[0], wire])
        }
        let sparse = try #require(catalog.fields(for: ids[1]).first { $0.title == "Thinking" })
        #expect(sparse.choices.map(\.wire) == [ids[1], nil])
    }

    @Test func skuParametersUseOnlyAdvertisedSuffixesAndMaintainFamily() {
        let catalog = catalog(skus: [
            "cursor-grok-medium", "cursor-grok-high", "cursor-grok-high-fast",
        ])
        #expect(catalog.families == ["cursor-grok"])
        #expect(!catalog.contains("grok-high"))
        #expect(!catalog.contains("grok-low"))
        let fields = catalog.fields(for: "cursor-grok-medium")
        #expect(fields.map(\.title) == ["Reasoning effort", "Fast mode"])
        #expect(fields[1].choices.map(\.wire) == ["cursor-grok-medium", nil])
        #expect(catalog.fields(for: "cursor-grok-high")[1].choices.last?.wire == "cursor-grok-high-fast")

        let named = self.catalog(skus: ["thinking-machine-high", "thinking-machine-low"])
        #expect(named.fields(for: "thinking-machine-low").map(\.title) == ["Reasoning effort"])
        #expect(named.defaultWire(for: "thinking-machine") == "thinking-machine-high")
    }

    @Test func mixedCatalogKeepsCompleteVariantsWhenSKUsCannotConfirmContext() {
        let current = "a[context=272k,reasoning=medium,fast=false]"
        let skus = ["a-low", "a-medium", "a-medium-fast"]
        for alternative in [
            "a",
            "a[context=272k,reasoning=high,fast=false]",
            "a[context=1m,reasoning=medium,fast=false]",
            "a[custom=unknown,reasoning=medium,fast=false]",
        ] {
            let all = [current, alternative] + skus
            let mixed = catalog([current, alternative], skus: skus)
            for selection in [alternative, "a-low", current] {
                let fields = mixed.fields(for: selection)
                #expect(fields.map(\.title) == ["Variant"])
                #expect(fields.first?.choices.compactMap(\.wire) == all)
            }
        }
    }

    @Test func bareACPBaseRetainsUnsetParameterAlongsideExplicitWireChoices() {
        let ids = ["a", "a[fast=false]", "a[fast=true]"]
        let fields = catalog(ids).fields(for: "a[fast=false]")
        #expect(fields.map(\.title) == ["Fast mode"])
        #expect(fields.first?.choices.map(\.label) == ["Default", "Standard", "Fast"])
        #expect(fields.first?.choices.compactMap(\.wire) == ids)
    }

    @Test func wholeVariantsRetainCoupledUnknownAndAmbiguousCombinations() {
        for ids in [
            ["a[effort=low,fast=true]", "a[effort=high,fast=false]"],
            ["a[effort=low,custom=X]", "a[effort=low,custom=Y]"],
            ["a[effort=low,fast=true]", "a[fast=true,effort=low]"],
        ] {
            let fields = catalog(ids).fields(for: ids[0])
            #expect(fields.map(\.title) == ["Variant"])
            #expect(fields.first?.choices.compactMap(\.wire) == ids)
        }
        let effort = catalog(["a[effort=low]", "a[effort=high]"])
        #expect(effort.fields(for: "a[effort=low]").map(\.title) == ["Effort"])
    }

    @Test func autoAndStaleStateNeverCreateSelectableCatalogRows() {
        let catalog = catalog(["default", "default[]", "auto", "a[fast=true]", "a[fast=true]"])
        #expect(catalog.options.map(\.modelId) == ["a[fast=true]"])
        #expect(catalog.contains("auto"))
        #expect(!catalog.contains("default[]"))
        #expect(!catalog.contains("a"))
        #expect(catalog.family(for: "a[fast=false]") == nil)
        #expect(CursorModelCatalog.selectionValue("default[]") == "default")
        #expect(CursorModelCatalog.selectionValue("auto") == "auto")
        #expect(CursorModelCatalog(response: AgentModelsResponse(success: false,
            cliModelSkus: [AgentModelSummary(modelId: "stale")])).options.isEmpty)
    }

    @Test func wireOnlySessionsOfferExactACPCombinationsAndRecognizeAConfirmedAlias() {
        let standard = "a[context=272k,reasoning=medium,fast=false]"
        let fast = "a[reasoning=medium,fast=true]"
        let catalog = CursorModelCatalog(response: AgentModelsResponse(
            success: true, availableModels: [.init(modelId: standard), .init(modelId: fast)],
            cliModelSkus: [.init(modelId: "a-medium"), .init(modelId: "a-medium-fast")],
            currentModelId: standard
        ), live: true)
        #expect(catalog.displayWire(for: "a-medium") == standard)
        #expect(catalog.options.map(\.modelId) == [standard, fast])
        #expect(catalog.displayWire(for: "a-medium-fast") == "a-medium-fast")
        #expect(!catalog.contains("a-medium-fast"))
        #expect(!catalog.contains("a-medium"))
    }

    @Test func liveParameterizedCatalogOffersMatchingSKUsAndShowsConfirmedParameters() throws {
        var response = try JSONDecoder().decode(AgentModelsResponse.self, from: Data(#"""
        {
          "success": true, "parameterized": true, "currentModelId": "composer-2.5",
          "liveModelCapabilities": {"modelId": "composer-2.5", "fast": [true, false], "efforts": ["high"]},
          "availableModels": [{"modelId": "composer-2.5"}, {"modelId": "other[fast=true]"}],
          "cliModelSkus": [{"modelId": "composer-2.5-fast"}, {"modelId": "other-fast"}, {"modelId": "missing-fast"}]
        }
        """#.utf8))
        let bare = CursorModelCatalog(response: response, live: true)
        #expect(bare.contains("composer-2.5-fast"))
        #expect(!bare.contains("other-fast"))
        #expect(!bare.contains("missing-fast"))
        #expect(bare.fields(for: "composer-2.5").first?.choices.compactMap(\.wire) == ["composer-2.5", "composer-2.5-fast"])
        #expect(bare.displayWire(for: "composer-2.5-fast") == "composer-2.5")

        response.currentModelId = "composer-2.5[fast=true]"
        let fast = CursorModelCatalog(response: response, live: true)
        #expect(fast.displayWire(for: "composer-2.5-fast") == "composer-2.5-fast")

        let selected = "composer-2.5-high-fast"
        response.cliModelSkus?.append(.init(modelId: selected))
        response.currentModelId = "composer-2.5[fast=true,thought_level=high]"
        #expect(CursorModelCatalog(response: response, live: true).displayWire(for: selected) == selected)

        let contextWire = "composer-2.5[fast=true,reasoning=high,context=272k]"
        response.currentModelId = contextWire
        response.availableModels?.append(.init(modelId: contextWire))
        let context = CursorModelCatalog(response: response, live: true)
        #expect(context.displayWire(for: selected) == contextWire)
        #expect(context.displayWire(for: "composer-2.5-fast") == "composer-2.5")
        #expect(context.fields(for: contextWire).first?.choices.contains { $0.wire == selected } == true)
    }

    @Test func liveCapabilitiesOnlyAllowChoicesForTheirConfirmedActiveFamily() throws {
        var response = try JSONDecoder().decode(AgentModelsResponse.self, from: Data(#"""
        {
          "success": true, "parameterized": true, "currentModelId": "gpt",
          "availableModels": [{"modelId": "gpt"}, {"modelId": "other"}, {"modelId": "gpt[fast=false]"}],
          "cliModelSkus": [{"modelId": "gpt-fast"}, {"modelId": "gpt-high"}, {"modelId": "gpt-xhigh"}, {"modelId": "other-fast"}]
        }
        """#.utf8))
        #expect(response.liveModelCapabilities == nil)
        let old = CursorModelCatalog(response: response, live: true)
        #expect(old.options.map(\.modelId) == ["gpt", "other", "gpt[fast=false]"])
        #expect(CursorModelCatalog(response: response).contains("gpt-fast"))

        response.liveModelCapabilities = .init(modelId: "gpt", fast: [], efforts: ["extra-high"])
        let noSpeed = CursorModelCatalog(response: response, live: true)
        #expect(!noSpeed.contains("gpt-fast"))
        #expect(!noSpeed.contains("gpt-high"))
        #expect(noSpeed.contains("gpt-xhigh"))

        response.liveModelCapabilities = .init(modelId: "gpt", fast: [true], efforts: ["high"])
        let fastOnly = CursorModelCatalog(response: response, live: true)
        #expect(fastOnly.contains("gpt-fast"))
        #expect(!fastOnly.contains("gpt-high")) // A speed reset to Standard cannot be sent.

        response.liveModelCapabilities = .init(modelId: "other", fast: [true, false], efforts: ["high"])
        let stale = CursorModelCatalog(response: response, live: true)
        #expect(stale.options.map(\.modelId) == old.options.map(\.modelId))

        response.currentModelId = "other[fast=true]"
        let matched = CursorModelCatalog(response: response, live: true)
        #expect(matched.contains("other-fast"))
        #expect(!matched.contains("gpt-fast"))
    }

    @Test func liveResumedWireUsesOnlyAnUnambiguousConfirmedSKU() {
        let base = "composer-2.5"
        let saved = base + "[fast=true]"
        let fast = base + "-fast"
        var response = AgentModelsResponse(
            success: true,
            availableModels: [.init(modelId: base)],
            cliModelSkus: [.init(modelId: fast)],
            parameterized: true,
            liveModelCapabilities: .init(modelId: base, fast: [true, false], efforts: []),
            currentModelId: saved
        )
        let confirmed = CursorModelCatalog(response: response, live: true)
        #expect(confirmed.displayWire(for: saved) == fast)
        #expect(!confirmed.contains(saved))
        #expect(confirmed.fields(for: fast).first?.choices.compactMap(\.wire) == [base, fast])

        response.currentModelId = base
        let unconfirmed = CursorModelCatalog(response: response, live: true)
        #expect(unconfirmed.displayWire(for: saved) == saved)
        #expect(unconfirmed.family(for: saved) == base)
        #expect(unconfirmed.fields(for: saved).first?.choices.compactMap(\.wire) == [base, fast])

        let alternative = "cursor-" + fast
        response.currentModelId = saved
        response.cliModelSkus?.append(.init(modelId: alternative))
        let ambiguous = CursorModelCatalog(response: response, live: true)
        #expect(ambiguous.displayWire(for: saved) == saved)
        #expect(ambiguous.fields(for: saved).first?.choices.compactMap(\.wire) == [base, fast, alternative])

        let context = base + "[fast=true,context=272k]"
        response.currentModelId = context
        response.cliModelSkus = [.init(modelId: fast)]
        let missingContext = CursorModelCatalog(response: response, live: true)
        #expect(missingContext.displayWire(for: context) == context)
        #expect(missingContext.fields(for: context).first?.choices.compactMap(\.wire) == [base, fast])
        response.availableModels?.append(.init(modelId: context))
        let offeredContext = CursorModelCatalog(response: response, live: true)
        #expect(offeredContext.displayWire(for: context) == context)
        #expect(offeredContext.fields(for: context).first?.choices.compactMap(\.wire) == [base, context, fast])
    }

    @Test func liveOmitsThinkingSKUsButKeepsSpawnChoicesAndExplicitWires() {
        let base = "claude-opus-4-8"
        let thinkingSKU = base + "-thinking-high-fast"
        let supportedSKU = base + "-high-fast"
        let thinkingWire = base + "[thinking=true]"
        let response = AgentModelsResponse(
            success: true,
            availableModels: [.init(modelId: base), .init(modelId: thinkingWire), .init(modelId: "thinking-machine")],
            cliModelSkus: [.init(modelId: thinkingSKU), .init(modelId: supportedSKU), .init(modelId: "thinking-machine-high")],
            parameterized: true,
            liveModelCapabilities: .init(modelId: base, fast: [true, false], efforts: ["high"]),
            currentModelId: base
        )
        let live = CursorModelCatalog(response: response, live: true)
        #expect(live.variants(forFamily: base).compactMap(\.wire) == [base, thinkingWire, supportedSKU])
        #expect(!live.contains(thinkingSKU))
        #expect(!live.contains("thinking-machine-high"))
        #expect(CursorModelCatalog(response: response).contains(thinkingSKU))

        var thinkingBaseResponse = response
        thinkingBaseResponse.currentModelId = "thinking-machine"
        thinkingBaseResponse.liveModelCapabilities = .init(modelId: "thinking-machine", fast: [], efforts: ["high"])
        #expect(CursorModelCatalog(response: thinkingBaseResponse, live: true).contains("thinking-machine-high"))
    }

    @Test func liveBareModelsWithoutPerModelOptionsDoNotOfferSKUs() {
        let available: [AgentModelSummary] = [.init(modelId: "a")]
        let skus: [AgentModelSummary] = [.init(modelId: "a-fast"), .init(modelId: "a-thinking")]
        let cached = AgentModelsResponse(success: true, availableModels: available, cliModelSkus: skus)
        #expect(CursorModelCatalog(response: cached, live: true).options.map(\.modelId) == ["a"])
    }
}
