import { cursorCliSkuBaseId, cursorModelBaseId, cursorModelBaseMatches, isCursorAcpWireModelId, parseCursorSkuParamHints, parseCursorWireParams } from '@hapi/protocol'
import { buildCursorModelCatalog, resolveDefaultCursorVariantWire } from '@/lib/cursorModelOptions'
import type { CursorModelsResponse, CursorModelSummary } from '@/types/api'
import {
    buildCursorPickerState,
    type CursorPickerState
} from '@/lib/cursorPickerState'

export function resolveSessionCursorBaseSelectValue(picker: CursorPickerState): string {
    return (picker.mode === 'dual' ? picker.baseKey : picker.wireId) ?? 'auto'
}

/** Return the advertised model to apply, or null for an unchanged or stale selection. */
export function resolveSessionCursorModelChange(
    picker: CursorPickerState,
    kind: 'model' | 'parameter',
    value: string | null
): string | null {
    if (kind === 'model') {
        const base = value ?? 'auto'
        if (base === resolveSessionCursorBaseSelectValue(picker)) return null
        if (base === 'auto') return 'auto'
        if (picker.mode === 'dual') return resolveDefaultCursorVariantWire(base, picker.catalog)
    }
    if (!value || value === picker.wireId || !picker.catalog.wireToBase.has(value)) return null
    if (kind === 'parameter' && picker.catalog.wireToBase.get(value) !== picker.baseKey) return null
    return value
}

export function resolveSessionCursorVariantSelectValue(
    sessionModel: string | null | undefined,
    effortOptions: readonly { value: string }[]
): string | null {
    if (!sessionModel || effortOptions.length === 0) {
        return null
    }

    const trimmed = sessionModel.trim()
    const exact = effortOptions.find((option) => option.value === trimmed)
    if (exact) {
        return exact.value
    }

    if (!isCursorAcpWireModelId(trimmed)) return null
    const params = parseCursorWireParams(trimmed)
    if (Object.keys(params).some(key => !['reasoning', 'reasoning_effort', 'effort', 'fast', 'thinking', 'context'].includes(key))) return null
    const effort = params.reasoning ?? params.reasoning_effort ?? params.effort
    if (!effort && !params.fast && !params.thinking) return null

    // A nearest SKU is useful when choosing a default, but a selected row
    // represents the confirmed session and must agree with its settings.
    const matching = effortOptions.filter(({ value }) => {
        const base = cursorCliSkuBaseId(value)
        if (isCursorAcpWireModelId(value) || !cursorModelBaseMatches(base, cursorModelBaseId(trimmed))) return false
        const hints = parseCursorSkuParamHints(value.slice(base.length))
        return (effort === 'xhigh' ? 'extra-high' : effort) === hints.reasoning
            && (params.fast ?? 'false') === hints.fast
            && (params.thinking ?? 'false') === (hints.thinking ?? 'false')
    })
    return matching.length === 1 ? matching[0].value : null
}

export function buildSessionCursorPickerState(args: {
    sessionModels: readonly CursorModelSummary[]
    cliModelSkus?: readonly CursorModelSummary[]
    activeFastMode?: CursorModelsResponse['activeFastMode']
    sessionModel: string | null | undefined
    sessionCurrentModelId: string | null
    autoRestartLabel?: string
    accountDefaultLabel?: string
}): CursorPickerState {
    const requested = args.sessionModel ?? args.sessionCurrentModelId
    let currentWireId = requested
    const splitFast = args.activeFastMode
    const completeFamilies = args.sessionModels
        .filter(row => isCursorAcpWireModelId(row.modelId))
        .map(row => cursorModelBaseId(row.modelId))
    const hasCompleteWires = (base: string) => completeFamilies.some(family => cursorModelBaseMatches(family, base))
    const liveRows = args.sessionModels.filter(row =>
        isCursorAcpWireModelId(row.modelId) || !hasCompleteWires(row.modelId)
    )

    if (requested && splitFast && !hasCompleteWires(splitFast.modelId)
        && cursorModelBaseMatches(cursorCliSkuBaseId(requested), splitFast.modelId)) {
        const bare = liveRows.findIndex(row => row.modelId === splitFast.modelId)
        if (bare >= 0) {
            // These are actions for the Fast option on the current ACP model.
            // They are never sent to the CLI as spawn model IDs.
            liveRows.splice(bare, 1, ...['false', 'true'].map(value => ({
                modelId: `${splitFast.modelId}[fast=${value}]`
            })))
            currentWireId = `${splitFast.modelId}[fast=${splitFast.currentValue}]`
        }
    }
    const catalog = buildCursorModelCatalog(liveRows)
    if (currentWireId && !catalog.wireToBase.has(currentWireId) && currentWireId !== 'auto') {
        const live = args.sessionCurrentModelId
        if (live && catalog.wireToBase.has(live)
            && cursorModelBaseMatches(cursorCliSkuBaseId(currentWireId), cursorCliSkuBaseId(live))) {
            currentWireId = live
        } else if (args.cliModelSkus?.some(row => row.modelId === currentWireId)) {
            const alias = currentWireId
            const matches = liveRows.filter(row => resolveSessionCursorVariantSelectValue(row.modelId, [{ value: alias }]))
            if (matches.length === 1) currentWireId = matches[0].modelId
        }
    }
    const picker = buildCursorPickerState({ catalog, currentWireId })
    // A default catalog hint is common on startup, including when launched with
    // --model auto. An explicit default reported in the session state is distinct:
    // show it as the current model and keep the Auto action available to retry.
    const reported = args.sessionModel?.trim()
    if (reported === 'default' || reported === 'default[]') {
        picker.wireId = reported
        picker.baseKey = reported
        picker.modelOptions.push({ value: reported, label: args.accountDefaultLabel ?? 'Default' })
    } else {
        const selected = resolveSessionCursorBaseSelectValue(picker)
        if (!picker.modelOptions.some(option => option.value === selected)) {
            picker.modelOptions.push({ value: selected, label: selected })
        }
    }
    const autoRestartLabel = args.autoRestartLabel
    if (autoRestartLabel && !args.sessionModels.some(model => model.modelId.trim() === 'auto')) {
        picker.modelOptions = picker.modelOptions.map(option => option.value === 'auto'
            ? { ...option, label: autoRestartLabel }
            : option)
    }
    return picker
}
