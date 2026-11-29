import { cursorCliSkuBaseId, cursorModelBaseId, cursorModelBaseMatches, isCursorAcpWireModelId, parseCursorSkuParamHints, parseCursorWireParams, sameCursorVariant } from '@hapi/protocol'
import type { CursorParameterEdit } from '@hapi/protocol/apiTypes'
import { buildCursorModelCatalog, resolveDefaultCursorVariantWire } from '@/lib/cursorModelOptions'
import type { CursorModelsResponse, CursorModelSummary } from '@/types/api'
import {
    buildCursorPickerState,
    type CursorPickerState
} from '@/lib/cursorPickerState'

export function resolveSessionCursorBaseSelectValue(picker: CursorPickerState): string | null {
    return picker.mode === 'dual' ? picker.baseKey ?? picker.wireId : picker.wireId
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
    if (kind === 'parameter') {
        const edit = resolveSessionCursorParameterEdit(picker, value)
        if (!edit) return null
        return 'variant' in edit
            ? edit.variant.targetWireId
            : `${edit.expectedModelId}[${edit.key}=${edit.value}]`
    }
    return value
}

export function resolveSessionCursorParameterEdit(picker: CursorPickerState, value: string): CursorParameterEdit | undefined {
    const current = picker.wireId
    if (!current || current === value || !picker.baseKey || picker.catalog.wireToBase.get(value) !== picker.baseKey) return
    const expectedModelId = picker.liveParameterBase ?? picker.baseKey
    if (!picker.liveParameterBase) {
        if (!isCursorAcpWireModelId(value)) return
        return { expectedModelId, variant: { expectedWireId: current, targetWireId: value } }
    }
    const previous = parseCursorWireParams(current)
    const changed = Object.entries(parseCursorWireParams(value))
        .filter(([key, next]) => previous[key] !== next)
    if (changed.length !== 1) return
    const [[key, next]] = changed
    if (key === 'fast' || key === 'effort' || key === 'thinking' || key === 'context') {
        return { expectedModelId, key, value: next }
    }
    return undefined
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
    const equivalent = effortOptions.filter(({ value }) =>
        isCursorAcpWireModelId(value) && sameCursorVariant(trimmed, value))
    if (equivalent.length > 0) return equivalent.length === 1 ? equivalent[0].value : null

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
    selectableModelIds?: readonly string[]
    cliModelSkus?: readonly CursorModelSummary[]
    activeModelParameters?: CursorModelsResponse['activeModelParameters']
    sessionModel: string | null | undefined
    sessionCurrentModelId: string | null
    autoRestartLabel?: string
    accountDefaultLabel?: string
}): CursorPickerState {
    const requested = args.sessionModel ?? args.sessionCurrentModelId
    let currentWireId = requested
    const advertisedParameters = args.activeModelParameters
    const editable = requested && advertisedParameters
        && cursorModelBaseMatches(cursorCliSkuBaseId(requested), advertisedParameters.modelId)
        ? advertisedParameters : undefined
    let liveParameterBase: string | undefined
    // The selected bare config option owns its parameter controls. Bracket
    // rows for that family may only be metadata and cannot be written.
    const metadata = new Map(args.sessionModels.map(row => [row.modelId, row]))
    const availableRows = args.selectableModelIds?.map(modelId => metadata.get(modelId) ?? { modelId })
        ?? args.sessionModels
    const selectableRows = availableRows.filter(row => !editable || !isCursorAcpWireModelId(row.modelId)
        || !cursorModelBaseMatches(cursorModelBaseId(row.modelId), editable.modelId))
    const completeFamilies = selectableRows
        .filter(row => isCursorAcpWireModelId(row.modelId))
        .map(row => cursorModelBaseId(row.modelId))
    const liveRows = selectableRows.filter(row => isCursorAcpWireModelId(row.modelId)
        || !completeFamilies.some(family => cursorModelBaseMatches(family, row.modelId)))

    if (requested && editable) {
        const bare = liveRows.findIndex(row => row.modelId === editable.modelId)
        if (bare >= 0) {
            const confirmed = parseCursorWireParams(requested)
            const axes = [
                ['effort', editable.effort, confirmed.effort ?? confirmed.reasoning ?? confirmed.reasoning_effort ?? confirmed.thought_level],
                ['fast', editable.fast ? { currentValue: editable.fast, choices: ['false', 'true'] } : undefined, confirmed.fast],
                ['thinking', editable.thinking, confirmed.thinking],
                ['context', editable.context, confirmed.context]
            ] as const
            const current = Object.fromEntries(axes.flatMap(([key, axis, savedValue]) => {
                const value = axis?.currentValue ?? savedValue
                return value === undefined ? [] : [[key, value] as const]
            }))
            const wire = (params: Record<string, string>) => {
                const values = Object.entries(params).map(([key, value]) => `${key}=${value}`)
                return values.length ? `${editable.modelId}[${values.join(',')}]` : editable.modelId
            }
            currentWireId = wire(current)
            const neighbors = axes.flatMap(([key, axis]) => axis?.choices
                .filter(value => value !== current[key])
                .map(value => ({ modelId: wire({ ...current, [key]: value }) })) ?? [])
            liveRows.splice(bare, 1, { ...liveRows[bare], modelId: currentWireId }, ...neighbors)
            liveParameterBase = editable.modelId
        }
    }
    const catalog = buildCursorModelCatalog(liveRows)
    const live = args.sessionCurrentModelId
    const liveMatchesFamily = live && currentWireId
        && cursorModelBaseMatches(cursorCliSkuBaseId(currentWireId), cursorCliSkuBaseId(live))
    // A complete confirmation can add settings or supersede a saved variant
    // after a Cursor-side change. Separate controls use their own readback.
    if (live && !liveParameterBase && currentWireId !== 'auto' && liveMatchesFamily && isCursorAcpWireModelId(live)) {
        currentWireId = live
    }
    if (currentWireId && !catalog.wireToBase.has(currentWireId) && currentWireId !== 'auto') {
        const candidate = live && liveMatchesFamily && !isCursorAcpWireModelId(currentWireId) ? live : currentWireId
        const advertised = [...catalog.wireToBase.keys()]
            .filter(value => isCursorAcpWireModelId(value) || value === candidate)
            .map(value => ({ value }))
        const matched = resolveSessionCursorVariantSelectValue(candidate, advertised)
        if (matched) {
            currentWireId = matched
        } else if (!isCursorAcpWireModelId(currentWireId) && args.cliModelSkus?.some(row => row.modelId === currentWireId)) {
            const alias = currentWireId
            const matches = liveRows.filter(row => resolveSessionCursorVariantSelectValue(row.modelId, [{ value: alias }]))
            if (matches.length === 1) currentWireId = matches[0].modelId
        }
    }
    const picker = buildCursorPickerState({ catalog, currentWireId })
    picker.liveParameterBase = liveParameterBase
    // Prefer the hub selection, including explicit CLI Auto. Otherwise the
    // running session's reported account default keeps CLI Auto available.
    const reported = requested?.trim()
    if (!reported) {
        picker.wireId = null
    } else if (reported === 'default' || reported === 'default[]') {
        picker.wireId = reported
        picker.baseKey = reported
        picker.modelOptions.push({ value: reported, label: args.accountDefaultLabel ?? 'Default' })
    } else {
        const selected = resolveSessionCursorBaseSelectValue(picker)
        if (selected && !picker.modelOptions.some(option => option.value === selected)) {
            picker.modelOptions.push({ value: selected, label: selected })
        }
    }
    const autoRestartLabel = args.autoRestartLabel
    if (autoRestartLabel && !availableRows.some(model => model.modelId.trim() === 'auto')) {
        picker.modelOptions = picker.modelOptions.map(option => option.value === 'auto'
            ? { ...option, label: autoRestartLabel }
            : option)
    }
    return picker
}
