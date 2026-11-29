package app.hapi.companion.feature.cursor

import app.hapi.protocol.wire.CursorModelSummary
import app.hapi.protocol.wire.CursorModelsResponse
import app.hapi.protocol.wire.HapiJson
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class CursorModelPickerTest {
    private fun catalog(vararg ids: String) = CursorModelsResponse(true, ids.map { CursorModelSummary(it) })

    @Test fun changingOneAxisPreservesTheOthers() {
        val standard = "grok-4.7[context=256k,reasoning_effort=high,fast=false]"
        val fast = standard.replace("false", "true")
        val low = standard.replace("high", "low")
        val rows = catalog(standard, fast, low, low.replace("false", "true"))
        val picker = CursorModelPicker(rows, fast)
        assertEquals(listOf("auto", fast), picker.models.map { it.value })
        assertEquals(listOf(standard, fast), picker.fields.getValue("fast").map { it.value })
        assertEquals(listOf(fast, low.replace("false", "true")), picker.fields.getValue("reasoning_effort").map { it.value })
    }

    @Test fun connectedSparseCatalogKeepsAvailableIndependentChoices() {
        val low = "model[effort=low,fast=false]"
        val high = "model[effort=high,fast=false]"
        val fast = "model[effort=high,fast=true]"
        val catalog = catalog(low, high, fast)
        assertEquals(listOf(low), CursorModelPicker(catalog, low).fields.getValue("fast").map { it.value })
        assertEquals(listOf(high, fast), CursorModelPicker(catalog, high).fields.getValue("fast").map { it.value })
    }

    @Test fun coupledCatalogExposesActualCombinations() {
        val a = "model[effort=low,fast=false]"
        val b = "model[effort=high,fast=true]"
        assertEquals(listOf(a, b), CursorModelPicker(catalog(a, b), a).fields.getValue("variant").map { it.value })
    }

    @Test fun selectedCliAliasUsesTheAdvertisedFamilyAndPreservesOtherAxes() {
        for ((wireBase, skuBase) in listOf("grok-4.5" to "cursor-grok-4.5", "cursor-grok-4.5" to "grok-4.5")) {
            val standard = "$wireBase[reasoning_effort=high,fast=false]"
            val fast = standard.replace("false", "true")
            val selected = "$skuBase-high"
            val catalog = catalog(standard, fast).copy(cliModelSkus = listOf(CursorModelSummary(selected)))
            val picker = CursorModelPicker(catalog, selected)
            assertEquals(listOf("auto", selected), picker.models.map { it.value })
            assertEquals(wireBase, picker.models.last().label)
            assertEquals(listOf(selected, fast), picker.fields.getValue("fast").map { it.value })
        }
    }

    @Test fun exactFamilyOwnsTheSkuWhenBothBaseSpellingsAreAdvertised() {
        val first = "grok-4.5[reasoning_effort=high,fast=false]"
        val second = "cursor-$first"
        val selected = "cursor-grok-4.5-high"
        val catalog = catalog(first, second).copy(cliModelSkus = listOf(CursorModelSummary(selected)))
        val picker = CursorModelPicker(catalog, selected)
        assertEquals(listOf("auto", selected, first), picker.models.map { it.value })
    }

    @Test fun parameterizedBareBaseExposesOnlyAdvertisedSkuVariants() {
        val bare = "grok-4.5"
        val high = "cursor-grok-4.5-high"
        val fast = "$high-fast"
        val response = HapiJson.decodeFromString<CursorModelsResponse>(
            """{"success":true,"parameterized":true,"availableModels":[{"modelId":"$bare"}],
               "cliModelSkus":[{"modelId":"$high"},{"modelId":"$fast"}]}""",
        )
        assertTrue(CursorModelPicker.contains(response, fast))
        assertFalse(CursorModelPicker.contains(response, "cursor-grok-4.5-low"))
        for (live in listOf(false, true)) {
            val picker = CursorModelPicker(response, high, live = live)
            assertEquals(listOf("auto", high), picker.models.map { it.value })
            assertEquals(listOf(high, fast), picker.fields.getValue("fast").map { it.value })
        }

        val composer = "composer-2.5"
        val composerFast = "$composer-fast"
        val liveCatalog = catalog(composer).copy(
            parameterized = true,
            cliModelSkus = listOf(CursorModelSummary(composerFast), CursorModelSummary("other-fast")),
        )
        val live = CursorModelPicker(liveCatalog, composer, live = true)
        assertEquals(listOf(composer, composerFast), live.fields.getValue("fast").map { it.value })
        assertTrue(CursorModelPicker(liveCatalog.copy(parameterized = false), composer, live = true).fields.isEmpty())
    }

    @Test fun bareOnlyRunnerAndExplicitAccountDefault() {
        val response = catalog("model", "default[]").copy(cliModelSkus = listOf(CursorModelSummary("model-high")))
        assertFalse(CursorModelPicker.contains(response, "model-high"))
        assertFalse(CursorModelPicker.contains(response.copy(parameterized = false), "model-high"))
        val rows = CursorModelPicker(response, "default[]")
        assertEquals(listOf("auto", "default[]", "model"), rows.models.map { it.value })
    }

    @Test fun wireOnlySessionOffersAdvertisedVariantsAndUsesSkuOnlyAsCurrentAlias() {
        val standard = "gpt-5.5[context=272k,reasoning=medium,fast=false]"
        val wider = standard.replace("272k", "1m")
        val selected = "gpt-5.5-medium"
        val response = catalog(standard, wider).copy(cliModelSkus = listOf(
            CursorModelSummary(selected), CursorModelSummary("gpt-5.5-high-fast"),
        ))
        val fromWire = CursorModelPicker(response, standard, live = true)
        assertEquals(listOf(standard, wider), fromWire.fields.getValue("context").map { it.value })
        assertFalse(fromWire.fields.values.flatten().any { it.value == selected })
    }

    @Test fun confirmedLiveWireSuppliesCurrentContextForStoredSku() {
        val standard = "gpt-5.5[context=272k,reasoning=medium,fast=false]"
        val fast = standard.replace("false", "true")
        val wider = standard.replace("272k", "1m")
        val selected = "gpt-5.5-medium"
        val response = catalog(standard, fast, wider).copy(
            cliModelSkus = listOf(CursorModelSummary(selected)),
            currentModelId = standard,
        )
        val picker = CursorModelPicker(response, selected, live = true)
        assertEquals(standard, picker.selection)
        assertEquals(listOf("auto", standard), picker.models.map { it.value })
        assertEquals(listOf(standard, fast), picker.fields.getValue("fast").map { it.value })
        assertEquals(listOf(standard, wider), picker.fields.getValue("context").map { it.value })
        assertEquals(standard, CursorModelPicker(response.copy(cliModelSkus = null), selected, live = true).selection)
        assertTrue(CursorModelPicker(response.copy(currentModelId = "other[]"), selected, live = true).fields.isEmpty())
    }

    @Test fun ignoresStaleCurrentWireWhenTheConfirmedSkuChanges() {
        val medium = "gpt-5.5[context=272k,reasoning=medium,fast=false]"
        val high = medium.replace("medium", "high")
        val highFast = high.replace("false", "true")
        val response = catalog(medium, high, highFast).copy(currentModelId = medium)

        val stale = CursorModelPicker(response, "gpt-5.5-high", live = true)
        assertEquals("gpt-5.5-high", stale.selection)
        assertTrue(stale.fields.isEmpty())
        val refreshed = CursorModelPicker(response.copy(currentModelId = high), "gpt-5.5-high", live = true)
        assertEquals(listOf(high, highFast), refreshed.fields.getValue("fast").map { it.value })
    }

    @Test fun liveFamilyChangeRequiresAnExactVariantWhenSeveralAreAdvertised() {
        val from = "grok[fast=false]"
        val standard = "gpt[context=272k,fast=false]"
        val fast = standard.replace("false", "true")
        val solo = "composer"
        val response = catalog(from, standard, fast, solo)

        val live = CursorModelPicker(response, from, live = true)
        assertEquals(listOf(standard, fast), live.variantsForModelChoice(standard).map { it.value })
        assertTrue(live.variantsForModelChoice(from).isEmpty())
        assertTrue(live.variantsForModelChoice("auto").isEmpty())
        assertTrue(live.variantsForModelChoice(solo).isEmpty())
        assertTrue(CursorModelPicker(response, from).variantsForModelChoice(standard).isEmpty())
        val parameterized = catalog("grok", "gpt").copy(
            parameterized = true,
            cliModelSkus = listOf(CursorModelSummary("gpt-fast", "GPT"), CursorModelSummary("gpt-high", "GPT")),
        )
        val choices = CursorModelPicker(parameterized, "grok", live = true).variantsForModelChoice("gpt")
        assertEquals(listOf("gpt", "gpt-fast", "gpt-high"), choices.map { it.label })
    }

    @Test fun liveParameterizedPickerOmitsThinkingSkusAndKeepsAdvertisedThinkingWires() {
        val bare = "gpt"
        val response = catalog(bare).copy(
            parameterized = true,
            cliModelSkus = listOf(CursorModelSummary("gpt-fast"), CursorModelSummary("gpt-thinking-high-fast")),
        )
        val live = CursorModelPicker(response, bare, live = true)
        assertEquals(listOf(bare, "gpt-fast"), live.fields.getValue("fast").map { it.value })
        assertTrue(CursorModelPicker.contains(response, "gpt-thinking-high-fast"))

        val standard = "gpt[thinking=false]"
        val thinking = "gpt[thinking=true]"
        val wires = CursorModelPicker(catalog(standard, thinking), standard, live = true)
        assertEquals(listOf(standard, thinking), wires.fields.getValue("thinking").map { it.value })
    }

    @Test fun savedLiveWireUsesTheEquivalentOfferedSku() {
        val base = "composer-2.5"
        val fast = "$base-fast"
        val response = catalog(base).copy(parameterized = true, cliModelSkus = listOf(CursorModelSummary(fast)))
        val picker = CursorModelPicker(response, "$base[fast=true]", live = true)

        assertEquals(fast, picker.selection)
        assertEquals(listOf(base, fast), picker.fields.getValue("fast").map { it.value })
        val withContext = "$base[context=1m,fast=true]"
        val ambiguous = CursorModelPicker(response, withContext, live = true)
        assertEquals(withContext, ambiguous.selection)
        assertEquals(listOf(base, fast), ambiguous.fields.getValue("variant").map { it.value })
    }

    @Test fun restoresPartialLiveWireFromACompatibleConfirmedOffer() {
        val family = "claude-opus-4-8"
        val saved = "$family[effort=high]"
        val high = "$family[thinking=true,context=300k,reasoning_effort=high,fast=false]"
        val fast = high.replace("false", "true")
        val low = high.replace("high", "low")
        val response = catalog(high, fast, low).copy(currentModelId = high)

        val picker = CursorModelPicker(response, saved, live = true)
        assertEquals(high, picker.selection)
        assertEquals(listOf(high, fast), picker.fields.getValue("fast").map { it.value })

        for (otherCurrent in listOf(low, "other[effort=high]", null)) {
            val ambiguous = CursorModelPicker(response.copy(currentModelId = otherCurrent), saved, live = true)
            assertEquals(saved, ambiguous.selection)
            assertEquals(listOf(high, fast, low), ambiguous.fields.getValue("variant").map { it.value })
        }
    }

    @Test fun machineSkuWithUnspecifiedContextStaysSeparateFromThe272kWire() {
        val wire = "gpt-5.5[context=272k,reasoning=medium,fast=false]"
        val sku = "gpt-5.5-medium"
        val response = catalog(wire).copy(cliModelSkus = listOf(CursorModelSummary(sku, "GPT-5.5 1M")))
        assertTrue(CursorModelPicker.contains(response, sku))
        val choices = CursorModelPicker(response, wire).fields.getValue("variant")
        assertEquals(listOf(wire, sku), choices.map { it.value })
        assertEquals("GPT-5.5 1M", choices.last().label)
    }
}
