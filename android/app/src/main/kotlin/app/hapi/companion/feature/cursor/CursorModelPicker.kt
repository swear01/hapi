package app.hapi.companion.feature.cursor

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.res.stringResource
import app.hapi.companion.R
import app.hapi.companion.feature.newsession.OptionDropdown
import app.hapi.companion.feature.newsession.OptionItem
import app.hapi.protocol.wire.CursorModelsResponse

/** The value of every option is an actual runner ID, including when several parameters travel together. */
internal class CursorModelPicker(catalog: CursorModelsResponse, val selected: String, private val live: Boolean = false) {
    private data class Variant(val id: String, val base: String, val params: Map<String, String>, val label: String)
    private val groups: Map<String, List<Variant>>
    val selection: String
    val models: List<OptionItem>
    val fields: Map<String, List<OptionItem>>

    init {
        val acp = catalog.availableModels.orEmpty().map { parse(it.modelId) }.filter { it.base !in defaults }
        val wiresByBase = acp.groupBy { it.base }
        fun advertisedBase(base: String): String = when {
            base in wiresByBase -> base
            base.startsWith("cursor-") -> base.removePrefix("cursor-")
            else -> "cursor-$base"
        }
        val skusByBase = catalog.cliModelSkus.orEmpty().map { parse(it.modelId, it.name ?: it.modelId) }
            .groupBy { advertisedBase(it.base) }
        val parsedSelection = parse(selected)
        val selectedBase = advertisedBase(parsedSelection.base)
        val family = wiresByBase[selectedBase].orEmpty()
        val selectedIsSku = '[' !in selected && family.none { it.id == selected } &&
            (parsedSelection.base != selected || skusByBase[selectedBase].orEmpty().any { it.id == selected })
        val missingWire = live && '[' in selected && family.none { it.id == selected }
        val confirmedWire = family.firstOrNull { it.id == catalog.currentModelId && '[' in it.id }
        val requestedSelection = when {
            !live || confirmedWire == null -> selected
            selectedIsSku && matchesSkuHints(parsedSelection, confirmedWire) -> confirmedWire.id
            missingWire && matchesSavedWire(parsedSelection, confirmedWire) -> confirmedWire.id
            else -> selected
        }
        groups = wiresByBase.mapValues { (base, wires) ->
            val acceptsSkuVariants = if (live) {
                catalog.parameterized == true && wires.any { it.id == base }
            } else {
                catalog.parameterized == true || wires.any { '[' in it.id }
            }
            val offers = if (acceptsSkuVariants) skusByBase[base].orEmpty() else emptyList()
            // Add only SKUs that are distinct from the advertised ACP combinations.
            // At creation, retain an explicitly selected SKU that matches a wire.
            val choices = wires.distinctBy { it.id }.toMutableList()
            for (sku in offers.distinctBy { it.id }) {
                // The parameterized live apply path supports speed and reasoning.
                if (live && "thinking" in sku.params) continue
                val index = wires.indices.singleOrNull { i ->
                    val row = wires[i]
                    val wireParams = row.params.mapKeys { (key, _) ->
                        if (key == "reasoning_effort" || key == "effort") "reasoning" else key
                    }
                    wireParams == sku.params
                }
                val wireIndex = index?.let { i -> choices.indexOfFirst { it.id == wires[i].id } } ?: -1
                if (wireIndex < 0) {
                    if (choices.none { it.id == sku.id }) {
                        choices.add(sku)
                    }
                } else if (!live && sku.id == requestedSelection) {
                    choices[wireIndex] = sku.copy(params = choices[wireIndex].params)
                }
            }
            choices
        }
        val rows = groups[selectedBase].orEmpty()
        selection = if (missingWire && requestedSelection == selected && catalog.parameterized == true) {
            val params = liveSkuParameters(parsedSelection)
            rows.singleOrNull { '[' !in it.id && params != null && liveSkuParameters(it) == params }?.id
                ?: requestedSelection
        } else {
            requestedSelection
        }
        val picked = rows.find { it.id == selection }
        val options = groups.toSortedMap().map { (base, variants) ->
            OptionItem(variants.firstOrNull { it.id == selection }?.id ?: variants.first().id, base)
        }
        models = buildList {
            add(OptionItem("auto", "Auto"))
            if (selection != "auto" && picked == null) {
                add(OptionItem(selection, if (parse(selection).base == "default") "Default" else selection))
            }
            addAll(options)
        }
        fields = when {
            rows.size > 1 && picked != null -> parameters(rows, picked)
            missingWire && picked == null && rows.isNotEmpty() -> mapOf("variant" to variantOptions(rows))
            else -> emptyMap()
        }
    }

    fun variantsForModelChoice(model: String): List<OptionItem> {
        if (!live || model == "auto") return emptyList()
        val variants = groups.values.firstOrNull { rows -> rows.any { it.id == model } } ?: return emptyList()
        if (variants.size <= 1 || variants.any { it.id == selection }) return emptyList()
        return variantOptions(variants)
    }

    private fun variantOptions(variants: List<Variant>): List<OptionItem> {
        val labelCounts = variants.groupingBy { it.label }.eachCount()
        return variants.map { variant ->
            OptionItem(variant.id, if (labelCounts[variant.label] == 1) variant.label else variant.id)
        }
    }

    private fun parameters(rows: List<Variant>, picked: Variant): Map<String, List<OptionItem>> {
        val variants = mapOf("variant" to variantOptions(rows))
        if (rows.any { "context" in it.params } && rows.any { '[' !in it.id }) return variants
        val keys = rows.flatMap { it.params.keys }.distinct().filter { key ->
            rows.map { it.params[key] }.distinct().size > 1
        }
        if (keys.isEmpty() || keys.any { it !in axes } || rows.distinctBy { it.params }.size != rows.size) return variants
        // With a sparse catalog, controls can stay independent when a path
        // exists between every advertised row using one-axis changes only.
        val reached = mutableSetOf(picked)
        val pending = ArrayDeque(listOf(picked))
        while (pending.isNotEmpty()) {
            val current = pending.removeFirst()
            for (candidate in rows) {
                if (candidate !in reached && keys.count { current.params[it] != candidate.params[it] } == 1) {
                    reached.add(candidate)
                    pending.addLast(candidate)
                }
            }
        }
        if (reached.size != rows.size) return variants
        return keys.associateWith { key ->
            rows.filter { row -> keys.all { it == key || row.params[it] == picked.params[it] } }.map { target ->
                val value = target.params[key]
                OptionItem(target.id, value ?: "default")
            }
        }
    }

    companion object {
        private val defaults = setOf("", "auto", "default")
        private val axes = setOf("reasoning", "reasoning_effort", "effort", "thinking", "context", "fast")
        private val suffix = Regex("-(extra-high|xhigh|high|medium|low|none|thinking|fast)$")

        private fun matchesSkuHints(sku: Variant, wire: Variant): Boolean {
            val reasoning = wire.params["reasoning"] ?: wire.params["reasoning_effort"] ?: wire.params["effort"]
            fun normalize(value: String?): String? = if (value == "xhigh") "extra-high" else value
            return sku.params.all { (key, value) ->
                when (key) {
                    "reasoning" -> normalize(reasoning) == normalize(value)
                    "fast" -> (wire.params[key] ?: "false") == value
                    else -> wire.params[key] == value
                }
            }
        }

        private fun matchesSavedWire(saved: Variant, confirmed: Variant): Boolean {
            val requested = normalizedWireParameters(saved.params) ?: return false
            val applied = normalizedWireParameters(confirmed.params) ?: return false
            return requested.isNotEmpty() && requested.all { (key, value) -> applied[key] == value }
        }

        private fun normalizedWireParameters(params: Map<String, String>): Map<String, String>? {
            val reasoning = reasoningKeys.mapNotNull(params::get)
                .map { if (it == "xhigh") "extra-high" else it }.distinct()
            if (reasoning.size > 1) return null
            return buildMap {
                params.filterKeys { it !in reasoningKeys }.forEach { (key, value) -> put(key, value) }
                reasoning.singleOrNull()?.let { put("reasoning", it) }
            }
        }

        private fun liveSkuParameters(row: Variant): Map<String, String>? {
            val params = row.params
            if (params.keys.any { it != "fast" && it !in reasoningKeys }) return null
            return normalizedWireParameters(params)
        }

        private val reasoningKeys = listOf("reasoning", "reasoning_effort", "effort")

        private fun parse(id: String, label: String = id): Variant {
            if ('[' in id && id.endsWith(']')) {
                val pairs = id.substringAfter('[').dropLast(1).split(',').filter { it.isNotBlank() }.associate {
                    it.substringBefore('=').trim() to it.substringAfter('=', "true").trim()
                }
                return Variant(id, id.substringBefore('['), pairs, label)
            }
            var base = id
            val params = mutableMapOf("fast" to "false")
            while (true) {
                val tail = suffix.find(base) ?: break
                val value = tail.groupValues[1]
                if (value == "thinking" || value == "fast") params[value] = "true" else params["reasoning"] = value
                base = base.removeRange(tail.range)
            }
            return Variant(id, base, params, label)
        }

        fun contains(catalog: CursorModelsResponse, model: String): Boolean =
            model == "auto" || CursorModelPicker(catalog, model).groups.values.any { rows -> rows.any { it.id == model } }
    }
}

@Composable
internal fun CursorModelControls(
    catalog: CursorModelsResponse,
    selected: String,
    enabled: Boolean,
    live: Boolean = false,
    onSelect: (String) -> Unit,
) {
    val picker = remember(catalog, selected, live) { CursorModelPicker(catalog, selected, live) }
    var pendingModel by remember(catalog, selected, live) { mutableStateOf<String?>(null) }
    val pendingVariants = pendingModel?.let(picker::variantsForModelChoice).orEmpty()
    val choose = { id: String ->
        pendingModel = null
        if (id != picker.selection) onSelect(id)
    }
    OptionDropdown(
        stringResource(R.string.new_session_model), picker.models, pendingModel ?: picker.selection, enabled,
        onSelect = { model ->
            if (picker.variantsForModelChoice(model).isNotEmpty()) pendingModel = model else choose(model)
        },
    )
    if (pendingVariants.isNotEmpty()) {
        OptionDropdown(stringResource(R.string.cursor_model_variant), pendingVariants, "", enabled, choose)
        return
    }
    for ((axis, options) in picker.fields) {
        val label = when (axis) {
            "reasoning", "reasoning_effort" -> R.string.new_session_reasoning_effort
            "effort" -> R.string.chat_config_effort
            "fast" -> R.string.new_session_fast_mode
            "thinking" -> R.string.cursor_thinking
            "context" -> R.string.cursor_context_window
            else -> R.string.cursor_model_variant
        }
        val localized = options.map {
            val value = when {
                axis == "fast" && it.label == "true" -> stringResource(R.string.new_session_fast_mode_fast)
                axis == "fast" && it.label == "false" -> stringResource(R.string.new_session_fast_mode_standard)
                else -> it.label
            }
            it.copy(label = value)
        }
        OptionDropdown(
            stringResource(label), localized, picker.selection,
            enabled && (localized.size > 1 || localized.none { it.value == picker.selection }), choose,
        )
    }
}
