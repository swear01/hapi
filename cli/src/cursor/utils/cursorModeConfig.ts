import type { PermissionModeOf, Flavors } from '@hapi/protocol/types';
import { cursorCliSkuBaseId, cursorModelBaseId, cursorModelBaseMatches, isCursorAutoModelId, matchCliSkuToAcpWireId, parseCursorSkuParamHints, parseCursorWireParams, resolveCursorLegacyModelBase } from '@hapi/protocol';
import type { AcpSdkBackend } from '@/agent/backends/acp';
import { logger } from '@/ui/logger';

export type CursorAcpMode = 'agent' | 'plan' | 'ask' | 'debug';

export function toCursorAcpMode(mode: PermissionModeOf<typeof Flavors.cursor> | undefined): CursorAcpMode {
    if (mode === 'plan') return 'plan';
    if (mode === 'ask') return 'ask';
    if (mode === 'debug') return 'debug';
    // autoReview / yolo / default map to agent; auto-review is a spawn flag + slash, not ACP mode.
    return 'agent';
}

/**
 * Permission mode to use after the operator accepts a CreatePlan request.
 * Plan/ask are read-only planning modes — leave them for an executable mode so
 * "Yes" means continue the task, not "plan complete, stop".
 */
export function resolveCursorModeAfterPlanApproval(
    mode: PermissionModeOf<typeof Flavors.cursor> | undefined
): PermissionModeOf<typeof Flavors.cursor> {
    if (mode === 'plan' || mode === 'ask' || mode === undefined) {
        return 'default';
    }
    return mode;
}

/** True when HAPI permission mode should spawn/toggle Cursor Auto-review. */
export function isCursorAutoReviewMode(mode: PermissionModeOf<typeof Flavors.cursor> | undefined): boolean {
    return mode === 'autoReview';
}

function resolveAcpModeConfigValue(
    mode: PermissionModeOf<typeof Flavors.cursor> | undefined,
    backend: AcpSdkBackend,
    sessionId: string
): string {
    const acpMode = toCursorAcpMode(mode);
    const modeOption = backend.getConfigOptionByCategory?.(sessionId, 'mode');
    const optionValues = modeOption?.options.map((entry) => entry.value) ?? [];
    if (optionValues.includes(acpMode)) {
        return acpMode;
    }
    if (mode === 'yolo' || mode === 'default' || mode === 'autoReview') {
        if (optionValues.includes('agent')) {
            return 'agent';
        }
    }
    if (mode === 'debug' && optionValues.includes('debug')) {
        return 'debug';
    }
    return acpMode;
}

export async function applyCursorAcpMode(
    backend: AcpSdkBackend,
    sessionId: string,
    mode: PermissionModeOf<typeof Flavors.cursor> | undefined
): Promise<void> {
    const configValue = resolveAcpModeConfigValue(mode, backend, sessionId);

    const modeOption = backend.getConfigOptionByCategory?.(sessionId, 'mode');
    if (modeOption && backend.setConfigOption) {
        try {
            await backend.setConfigOption(sessionId, modeOption.id, configValue);
            return;
        } catch (error) {
            logger.debug('[cursor-acp] session/set_config_option for mode failed, trying set_mode', error);
        }
    }

    try {
        await backend.setMode(sessionId, configValue);
    } catch (error) {
        logger.warn(`[cursor-acp] Failed to set mode ${configValue}`, error);
    }
}

export type ApplyCursorAcpModelResult = {
    applied: boolean;
    partiallyAppliedWireId?: string;
    /** A reported selection omits dimensions known for that same model. */
    incompleteReadback?: true;
    /** Wire id applied via ACP when switching succeeds */
    resolvedWireId?: string;
    /** Original hub/UI request before catalog resolution */
    requestedWireId?: string;
};

type ConfigOption = NonNullable<ReturnType<AcpSdkBackend['getConfigOptionByCategory']>>;
type ParameterizedCursorModelResult = ApplyCursorAcpModelResult | 'unsupported' | 'failed';

/**
 * Wire id stored on session + keepalive.
 * Spawn-safe requested ids (bare / CLI SKU) must stay spawn-safe — do not
 * re-persist ACP parameterized wires after apply (#1428 / #1430).
 */
export function wireIdForCursorSessionState(requested: string, resolved: string): string {
    const trimmedRequested = requested.trim();
    const trimmedResolved = resolved.trim();

    // Bare/SKU request: keep it even when ACP resolved a bracket wire.
    if (trimmedRequested && !trimmedRequested.includes('[')) {
        return trimmedRequested;
    }

    // Prefer a spawn-safe resolved id when the request was a wire.
    if (trimmedResolved && !trimmedResolved.includes('[')) {
        return trimmedResolved;
    }

    if (trimmedRequested.includes('[')) {
        const legacyBase = resolveCursorLegacyModelBase(cursorModelBaseId(trimmedRequested));
        if (legacyBase !== cursorModelBaseId(trimmedRequested)) {
            return trimmedResolved || trimmedRequested;
        }
        // Preserve the user's spelling only if it describes the same variant.
        // A confirmed superset contains settings needed to reopen in the CLI.
        return confirmsCursorWire(trimmedResolved, trimmedRequested)
            && confirmsCursorWire(trimmedRequested, trimmedResolved)
            ? trimmedRequested : trimmedResolved || trimmedRequested;
    }

    return trimmedResolved || trimmedRequested;
}

/**
 * Map a spawn / hub wire id onto a live ACP configOptions entry.
 * Uses exact match, then SKU/wire remap (including non-legacy bracket strip).
 */
export function resolveCursorAcpWireId(
    requested: string,
    available: readonly { modelId: string }[]
): string | null {
    const trimmed = requested.trim();
    if (!trimmed) {
        return null;
    }

    const exact = available.find((entry) => entry.modelId === trimmed);
    if (exact) {
        return exact.modelId;
    }

    return matchCliSkuToAcpWireId(trimmed, available);
}

function findConfigOption(backend: AcpSdkBackend, sessionId: string, key: string): ConfigOption | undefined {
    return backend.getConfigOptionByCategory?.(sessionId, key)
        ?? backend.getSessionConfigOptions?.(sessionId)?.find((option) => option.id === key || option.category === key);
}

function optionHasValue(option: ConfigOption | undefined, value: string): boolean {
    return Boolean(option?.options?.some((entry) => entry.value === value));
}

type CursorModelReadback = { wireId?: string; conflicted?: boolean; synthesizedParameters?: boolean };

/** ACP acknowledgements may be empty. Only use values explicitly refreshed by this request. */
export async function setCursorModelOption(
    backend: AcpSdkBackend, sessionId: string, option: ConfigOption, value: string,
    options?: { requireReadback: boolean }
): Promise<CursorModelReadback> {
    const receipt = await backend.setConfigOption(sessionId, option.id, value);
    if (receipt) {
        return reconcileReportedCursorModel(modelReadback(receipt, option, options?.requireReadback), receipt.options);
    }
    return { wireId: options?.requireReadback ? undefined : value };
}

function reconcileReportedCursorModel(
    readback: CursorModelReadback,
    options: readonly ConfigOption[] | undefined
): CursorModelReadback {
    if (!readback.wireId || !options?.length) return readback;

    const params = reportedModelParameters(readback.wireId, options);
    const wire = modelWireWithParameters(readback.wireId, params);
    return includesWireParameters(readback.wireId, wire)
        ? readback : { ...readback, wireId: wire, synthesizedParameters: true };
}

export function reportedCursorModelReadback(backend: AcpSdkBackend, sessionId: string): CursorModelReadback {
    const currentModelId = backend.getSessionModelsMetadata(sessionId)?.currentModelId ?? undefined;
    const options = backend.getSessionConfigOptions?.(sessionId);
    const model = findConfigOption(backend, sessionId, 'model');
    const readback = model
        ? modelReadback({ currentModelId, options: options ?? [model] }, model)
        : { wireId: currentModelId };
    return reconcileReportedCursorModel(readback, options);
}

function modelReadback(
    receipt: NonNullable<Awaited<ReturnType<AcpSdkBackend['setConfigOption']>>>, option: ConfigOption,
    requireReadback = false
): CursorModelReadback {
    const metadata = receipt.currentModelId?.trim();
    const configured = receipt.options?.find(entry => entry.id === option.id)?.currentValue?.trim();
    if (!metadata || !configured || metadata === configured) return { wireId: metadata || configured };
    if (!isCursorAutoModelId(metadata) && !isCursorAutoModelId(configured)
        && cursorModelBaseMatches(cursorModelBaseId(metadata), cursorModelBaseId(configured))) {
        if (includesWireParameters(configured, metadata)) return { wireId: configured };
        if (includesWireParameters(metadata, configured)) return { wireId: metadata };
    }
    // A literal Auto cannot override a contradictory fresh field.
    return { wireId: requireReadback && configured === 'auto' ? metadata : configured, conflicted: true };
}

function includesWireParameters(actual: string, expected: string): boolean {
    const reported = new Map(Object.entries(parseCursorWireParams(actual)));
    return Object.entries(parseCursorWireParams(expected)).every(([key, value]) =>
        confirmsModelParameter(reported, key, value)
    );
}

export function confirmsCursorWire(actual: string, expected: string): boolean {
    return actual === expected || (actual.includes('[') && expected.includes('[')
        && cursorModelBaseMatches(cursorModelBaseId(actual), cursorModelBaseId(expected))
        && includesWireParameters(actual, expected));
}

function cursorRequestBaseId(modelId: string, modelOption?: ConfigOption): string {
    const raw = modelId.includes('[')
        ? cursorModelBaseId(modelId)
        : cursorCliSkuBaseId(modelId);
    // CLI skus may carry the legacy `cursor-` family prefix (cursor-grok-4.6-high).
    const advertised = modelOption?.options?.find((option) => cursorModelBaseMatches(option.value, raw));
    return advertised?.value ?? raw;
}

/** CLI sku / ACP wire effort values → Cursor config option values (aliases included). */
const EFFORT_OPTION_VALUES: Readonly<Record<string, readonly string[]>> = {
    none: ['none'],
    low: ['low'],
    medium: ['medium'],
    high: ['high'],
    xhigh: ['xhigh', 'extra-high'],
    'extra-high': ['extra-high', 'xhigh'],
    max: ['max']
};

/** Cursor exposes the effort axis under different ids per model family. */
const EFFORT_OPTION_IDS = ['effort', 'reasoning', 'reasoning_effort'] as const;
const MODEL_PARAMETER_KEYS = new Set<string>(['thinking', 'context', 'fast', ...EFFORT_OPTION_IDS]);

function modelParameterKey(option: ConfigOption): string | undefined {
    if (MODEL_PARAMETER_KEYS.has(option.id)) return option.id;
    if (option.category && MODEL_PARAMETER_KEYS.has(option.category)) return option.category;
    if (option.category === 'thought_level') return 'effort';
    return undefined;
}

function isEffortParameter(key: string): boolean {
    return EFFORT_OPTION_IDS.some(id => id === key);
}

function setReportedParameter(params: Map<string, string>, key: string, value: string): void {
    if (isEffortParameter(key)) {
        for (const alias of EFFORT_OPTION_IDS) params.delete(alias);
    }
    params.set(key, value);
}

function reportedModelParameters(wireId: string, options: readonly ConfigOption[] | undefined): Map<string, string> {
    const params = new Map(Object.entries(parseCursorWireParams(wireId)));
    for (const option of options ?? []) {
        const key = modelParameterKey(option);
        if (key === undefined || option.currentValue === undefined) continue;
        // Separate config readback takes precedence over the same setting on the wire.
        setReportedParameter(params, key, option.currentValue);
    }
    return params;
}

function hasReportedModelParameter(params: ReadonlyMap<string, string>, key: string): boolean {
    return params.has(key) || (isEffortParameter(key) && EFFORT_OPTION_IDS.some(alias => params.has(alias)));
}

function confirmsModelParameter(params: ReadonlyMap<string, string>, key: string, value: string): boolean {
    if (!isEffortParameter(key)) return params.get(key) === value;
    const reported = params.get(key) ?? EFFORT_OPTION_IDS.map(alias => params.get(alias)).find(Boolean);
    return reported !== undefined && (EFFORT_OPTION_VALUES[value] ?? [value]).includes(reported);
}

function incompleteCursorWireReadback(
    expected: string,
    reported: string,
    modelOption?: ConfigOption
): { incompleteReadback?: true } {
    if (!reported.includes('[') || optionHasValue(modelOption, reported)
        || !cursorModelBaseMatches(cursorModelBaseId(expected), cursorModelBaseId(reported))) return {};

    const actual = parseCursorWireParams(reported);
    const missing = Object.keys(parseCursorWireParams(expected)).some(key => !(
        key in actual || (isEffortParameter(key) && EFFORT_OPTION_IDS.some(alias => alias in actual))
    ));
    return missing ? { incompleteReadback: true } : {};
}

function keepOpaqueModelParameters(previous: ReadonlyMap<string, string>, next: Map<string, string>): void {
    for (const [key, value] of previous) {
        if (!MODEL_PARAMETER_KEYS.has(key) && !next.has(key)) next.set(key, value);
    }
}

function modelWireWithParameters(modelId: string, params: ReadonlyMap<string, string>): string {
    if (params.size === 0 || isCursorAutoModelId(modelId)) return modelId;
    const keys = new Set([...MODEL_PARAMETER_KEYS, ...params.keys()]);
    const settings = [...keys].filter(key => params.has(key)).map(key => `${key}=${params.get(key)}`);
    return `${cursorModelBaseId(modelId)}[${settings.join(',')}]`;
}

function resolveOptionValue(option: ConfigOption | undefined, candidates: readonly string[]): string | null {
    if (!option?.options?.length) {
        return null;
    }
    for (const candidate of candidates) {
        if (option.options.some((entry) => entry.value === candidate)) {
            return candidate;
        }
    }
    return null;
}

/**
 * Effort config option for the model that is currently selected. Ids are tried first
 * because `thought_level` also covers Claude's separate `thinking` toggle.
 */
function findEffortConfigOption(
    backend: AcpSdkBackend,
    sessionId: string,
    hint: string
): { option: ConfigOption; value: string } | null {
    const candidates = EFFORT_OPTION_VALUES[hint] ?? [hint];
    for (const id of EFFORT_OPTION_IDS) {
        const option = findConfigOption(backend, sessionId, id);
        const value = resolveOptionValue(option, candidates);
        if (option && value) {
            return { option, value };
        }
    }
    const thoughtLevel = backend.getConfigOptionByCategory?.(sessionId, 'thought_level');
    const value = resolveOptionValue(thoughtLevel, candidates);
    return thoughtLevel && value ? { option: thoughtLevel, value } : null;
}

async function applyParameterizedCursorModel(
    backend: AcpSdkBackend,
    sessionId: string,
    requested: string,
    restoreStoredModel: boolean,
    requireStoredParameters: boolean
): Promise<ParameterizedCursorModelResult> {
    const modelOption = findConfigOption(backend, sessionId, 'model');
    if (!modelOption || !backend.setConfigOption) {
        return 'unsupported';
    }

    const baseModel = cursorRequestBaseId(requested, modelOption);
    const explicitWire = requested.includes('[');
    const params = explicitWire ? parseCursorWireParams(requested) : parseCursorSkuParamHints(requested);
    // Parameterized sessions advertise bare bases. A model option holding complete
    // wires belongs to the non-parameterized path, which applies the wire as-is.
    if (!optionHasValue(modelOption, baseModel)) {
        return 'unsupported';
    }

    if (!restoreStoredModel && Object.keys(params).some((key) => !MODEL_PARAMETER_KEYS.has(key))) return 'failed';

    const loadedModel = restoreStoredModel && !requireStoredParameters
        ? backend.getSessionModelsMetadata(sessionId)?.currentModelId : null;

    let partiallyAppliedWireId: string | undefined;
    try {
        const modelReceipt = await backend.setConfigOption(sessionId, modelOption.id, baseModel);
        const readback: CursorModelReadback = modelReceipt ? modelReadback(modelReceipt, modelOption) : { wireId: baseModel };
        const activeWire = readback.wireId;
        if (!activeWire) return 'failed';
        const activeBase = cursorModelBaseId(activeWire);
        if (readback.conflicted || !cursorModelBaseMatches(activeBase, baseModel)) {
            partiallyAppliedWireId = modelWireWithParameters(activeWire, reportedModelParameters(activeWire, modelReceipt?.options));
            throw new Error(`Cursor reported model ${activeWire} after requesting ${baseModel}`);
        }
        let confirmedParams = reportedModelParameters(activeWire, modelReceipt?.options);
        if (loadedModel && cursorModelBaseMatches(cursorModelBaseId(loadedModel), activeBase)) {
            keepOpaqueModelParameters(reportedModelParameters(loadedModel, undefined), confirmedParams);
        }
        partiallyAppliedWireId = modelWireWithParameters(activeBase, confirmedParams);

        // Selecting a base can replace its option list. Resolve each dimension on the
        // active model, including changes caused by an earlier dimension in this request.
        const effort = params.effort ?? params.reasoning ?? params.reasoning_effort;
        const dimensions: Array<[string, string | undefined]> = [
            ['thinking', params.thinking], ['context', params.context], ['fast', params.fast], ['effort', effort]
        ];
        const appliedParams = new Map<string, string>();
        const confirmedWrites = new Map<string, string>();
        for (const [key, wanted] of dimensions) {
            if (wanted === undefined) continue;
            const choice = key === 'effort' ? findEffortConfigOption(backend, sessionId, wanted) : null;
            const option = key === 'effort' ? choice?.option : findConfigOption(backend, sessionId, key);
            const value = choice?.value ?? wanted;
            if (!optionHasValue(option, value) || !option) {
                if (confirmsModelParameter(confirmedParams, key, wanted)) {
                    appliedParams.set(key, wanted);
                    continue;
                }
                // CLI SKUs assume normal speed, including on models without a speed switch.
                if (restoreStoredModel && !requireStoredParameters) continue;
                if (!explicitWire && key === 'fast' && wanted === 'false') continue;
                throw new Error(`Cursor model ${baseModel} does not offer ${key}=${wanted}`);
            }
            const receipt = await backend.setConfigOption(sessionId, option.id, value);
            const parameter = modelParameterKey(option) ?? key;
            appliedParams.set(parameter, value);
            const readback = receipt && modelReadback(receipt, modelOption);
            const confirmedWire = readback?.wireId ?? baseModel;
            const confirmedBase = cursorModelBaseId(confirmedWire);
            // A fresh receipt must confirm every write. An empty legacy
            // acknowledgement is the only case that can fill in the requested value.
            if (receipt) {
                const reportedParams = reportedModelParameters(confirmedWire, receipt.options);
                if (!readback?.conflicted && cursorModelBaseMatches(confirmedBase, baseModel)) {
                    if (requireStoredParameters) {
                        for (const [writtenKey, writtenValue] of confirmedWrites) {
                            if (!hasReportedModelParameter(reportedParams, writtenKey)) {
                                setReportedParameter(reportedParams, writtenKey, writtenValue);
                            }
                        }
                    } else if (restoreStoredModel) {
                        keepOpaqueModelParameters(confirmedParams, reportedParams);
                    }
                }
                confirmedParams = reportedParams;
            } else if (requireStoredParameters) {
                // Only an advertised value actually written during this replay
                // can use a legacy empty ACK. Opaque fields need fresh readback.
                confirmedParams = new Map(confirmedWrites);
                setReportedParameter(confirmedParams, parameter, value);
            } else {
                setReportedParameter(confirmedParams, parameter, value);
            }
            if (readback?.conflicted || !cursorModelBaseMatches(confirmedBase, baseModel)) {
                partiallyAppliedWireId = modelWireWithParameters(confirmedWire, confirmedParams);
                throw new Error(`Cursor changed the active model to ${confirmedWire}`);
            }
            partiallyAppliedWireId = modelWireWithParameters(confirmedBase, confirmedParams);
            if (receipt && [...appliedParams].some(([name, requestedValue]) =>
                !confirmsModelParameter(confirmedParams, name, requestedValue)
            )) {
                throw new Error(`Cursor did not confirm the requested parameters: ${partiallyAppliedWireId}`);
            }
            if (requireStoredParameters) setReportedParameter(confirmedWrites, parameter, value);
        }
        if (requireStoredParameters && Object.entries(params).some(([key, value]) =>
            !confirmsModelParameter(confirmedParams, key, value)
        )) {
            throw new Error(`Cursor did not confirm the stored model settings: ${partiallyAppliedWireId}`);
        }
        const resolved = partiallyAppliedWireId;
        backend.pinSessionModelWireId(sessionId, resolved);
        return { applied: true, resolvedWireId: resolved, requestedWireId: requested,
            ...incompleteCursorWireReadback(requested, resolved, modelOption) };
    } catch (error) {
        logger.debug('[cursor-acp] parameterized model config failed', error);
        if (partiallyAppliedWireId) {
            backend.pinSessionModelWireId(sessionId, partiallyAppliedWireId);
            return { applied: false, partiallyAppliedWireId,
                ...incompleteCursorWireReadback(requested, partiallyAppliedWireId, modelOption) };
        }
        return 'failed';
    }
}

/**
 * Apply a model from the live ACP configOptions list (Zed-style).
 * Only wire ids present in `availableModels` are accepted.
 */
export async function applyCursorAcpModel(
    backend: AcpSdkBackend,
    sessionId: string,
    modelId: string | null | undefined,
    { restoreStoredModel = false, requireStoredParameters = false }:
        { restoreStoredModel?: boolean; requireStoredParameters?: boolean } = {}
): Promise<ApplyCursorAcpModelResult> {
    const trimmed = modelId?.trim();
    if (!trimmed || isCursorAutoModelId(trimmed)) {
        return { applied: false };
    }

    const metadata = backend.getSessionModelsMetadata(sessionId);
    const available = metadata?.availableModels ?? [];
    const modelOption = backend.getConfigOptionByCategory?.(sessionId, 'model');

    const parameterized = await applyParameterizedCursorModel(backend, sessionId, trimmed, restoreStoredModel, requireStoredParameters);
    if (parameterized === 'failed') {
        return { applied: false };
    }
    if (parameterized !== 'unsupported') {
        return parameterized;
    }

    // Prefer the live model-option value list for set_config_option. Merging in
    // metadata bare bases first lets spawn-safe remap return a bare id that the
    // option catalog rejects (wire-only options).
    const optionWireIds = modelOption?.options?.map((option) => ({ modelId: option.value })) ?? [];
    const resolved = (
        optionWireIds.length > 0
            ? resolveCursorAcpWireId(trimmed, optionWireIds)
            : null
    ) ?? resolveCursorAcpWireId(trimmed, [...available, ...optionWireIds]);
    if (!resolved) {
        logger.debug(`[cursor-acp] Model ${trimmed} is not in ACP configOptions; skipping`);
        return { applied: false };
    }
    if (
        modelOption?.options
        && modelOption.options.length > 0
        && !optionHasValue(modelOption, resolved)
    ) {
        logger.debug(`[cursor-acp] Model ${resolved} is not an ACP model option value; skipping`);
        return { applied: false };
    }

    if (!modelOption || !backend.setConfigOption) return { applied: false };

    const exactAdvertisedWire = resolved === trimmed && optionHasValue(modelOption, trimmed);
    for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
            const { wireId: actual, conflicted } = await setCursorModelOption(backend, sessionId, modelOption, resolved, {
                requireReadback: requireStoredParameters && !exactAdvertisedWire
            });
            if (!actual) return { applied: false };
            backend.pinSessionModelWireId(sessionId, actual);
            const expected = requireStoredParameters ? trimmed : resolved;
            if (conflicted || !confirmsCursorWire(actual, expected)) {
                return { applied: false, partiallyAppliedWireId: actual,
                    ...incompleteCursorWireReadback(expected, actual, modelOption) };
            }
            return { applied: true, resolvedWireId: actual, requestedWireId: trimmed };
        } catch (error) {
            logger.debug('[cursor-acp] session/set_config_option failed for model', error);
        }
        if (attempt === 0) {
            await new Promise((resolve) => setTimeout(resolve, 150));
        }
    }

    return { applied: false };
}
