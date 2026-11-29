import type { CursorSeparateParameterEdit, CursorVariantEdit } from '@hapi/protocol/apiTypes';
import type { PermissionModeOf, Flavors } from '@hapi/protocol/types';
import { cursorCliSkuBaseId, cursorModelBaseId, cursorModelBaseMatches, isCursorAutoModelId, matchCliSkuToAcpWireId, parseCursorSkuParamHints, parseCursorWireParams, resolveCursorLegacyModelBase, sameCursorVariant } from '@hapi/protocol';
import type { AcpSdkBackend } from '@/agent/backends/acp';
import { logger } from '@/ui/logger';
import { findCursorConfigOption as findConfigOption, findCursorEffortOption } from './cursorAcpModelsSnapshot';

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
        return trimmedRequested;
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

function optionHasValue(option: ConfigOption | undefined, value: string): boolean {
    return Boolean(option?.options?.some((entry) => entry.value === value));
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
const EFFORT_OPTION_IDS = ['effort', 'reasoning', 'reasoning_effort', 'thought_level'] as const;

function effortHintForCursorSkuOrWire(modelId: string): string | null {
    const params = modelId.includes('[')
        ? parseCursorWireParams(modelId)
        : parseCursorSkuParamHints(modelId);
    const hint = params.effort ?? params.reasoning ?? params.reasoning_effort ?? params.thought_level;
    return hint?.trim() || null;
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
    return null;
}

async function applyParameterizedCursorModel(
    backend: AcpSdkBackend,
    sessionId: string,
    requested: string
): Promise<ParameterizedCursorModelResult> {
    const modelOption = findConfigOption(backend, sessionId, 'model');
    if (!modelOption || !backend.setConfigOption) {
        return 'unsupported';
    }

    const baseModel = cursorRequestBaseId(requested, modelOption);
    const explicitWire = requested.includes('[');
    const saved = explicitWire ? parseCursorWireParams(requested) : {};
    // Prefer an exact advertised complete wire when it exists. Separate options
    // restore saved settings when the backend only advertises a bare base.
    if (!optionHasValue(modelOption, baseModel) || (explicitWire && optionHasValue(modelOption, requested))) {
        return 'unsupported';
    }
    if (Object.keys(saved).some(key => !['thinking', 'context', 'fast', ...EFFORT_OPTION_IDS].includes(key))) {
        return 'failed';
    }

    let partiallyAppliedWireId: string | undefined;
    try {
        const baseReceipt = await backend.setConfigOption(sessionId, modelOption.id, baseModel);
        const reportedBase = baseReceipt?.currentModelId
            ?? baseReceipt?.options?.find(option => option.id === modelOption.id)?.currentValue;
        partiallyAppliedWireId = reportedBase ?? baseModel;
        if (reportedBase && !cursorModelBaseMatches(cursorModelBaseId(reportedBase), baseModel)) {
            throw new Error(`Cursor reported model ${reportedBase} after requesting ${baseModel}`);
        }

        // Each write can replace the live option list. Resolve the next setting
        // on the active model, and require all explicit settings in saved wires.
        const applied = new Map<string, string>();
        const dimensions = [
            ['thinking', saved.thinking],
            ['context', saved.context],
            ['fast', explicitWire ? saved.fast : requested.toLowerCase().includes('-fast') ? 'true' : 'false'],
            ['effort', effortHintForCursorSkuOrWire(requested)]
        ] as const;
        const wire = () => applied.size
            ? `${baseModel}[${[...applied].map(([axis, value]) => `${axis}=${value}`).join(',')}]`
            : baseModel;
        for (const [key, wanted] of dimensions) {
            if (!wanted) continue;
            const choice = key === 'effort' ? findEffortConfigOption(backend, sessionId, wanted) : null;
            const option = key === 'effort' ? choice?.option : findConfigOption(backend, sessionId, key);
            const value = choice?.value ?? wanted;
            if (!option || !optionHasValue(option, value)) {
                const explicitlyRequested = key === 'effort'
                    ? EFFORT_OPTION_IDS.some(id => saved[id] !== undefined)
                    : saved[key] !== undefined;
                if (explicitlyRequested) throw new Error(`Cursor model ${baseModel} does not offer ${key}=${wanted}`);
                continue;
            }

            const receipt = await backend.setConfigOption(sessionId, option.id, value, true);
            const actualModel = receipt?.currentModelId
                ?? receipt?.options?.find(entry => entry.id === modelOption.id)?.currentValue;
            if (actualModel && !cursorModelBaseMatches(cursorModelBaseId(actualModel), baseModel)) {
                partiallyAppliedWireId = actualModel;
                throw new Error(`Cursor changed the active model to ${actualModel}`);
            }

            const reported = readReceiptCursorParameters(receipt, actualModel);
            const reportedValue = cursorParameterReadbackValue(reported, key);
            const expectedValue = cursorParameterReadbackValue({ [key]: value }, key);
            let confirmed = !receipt || reportedValue === expectedValue;
            for (const [axis, setting] of applied) {
                const current = cursorParameterReadbackValue(reported, axis);
                const expected = cursorParameterReadbackValue({ [axis]: setting }, axis);
                if (current !== undefined && current !== expected) {
                    applied.set(axis, current);
                    confirmed = false;
                }
            }
            if (!receipt || reportedValue === expectedValue) {
                applied.set(key, value);
            } else if (reportedValue !== undefined) {
                applied.set(key, reportedValue);
            }
            partiallyAppliedWireId = wire();
            if (!confirmed) throw new Error(`Cursor did not confirm ${key}=${wanted}`);
        }
        const resolved = wire();
        backend.pinSessionModelWireId(sessionId, resolved);
        return { applied: true, resolvedWireId: resolved, requestedWireId: requested };
    } catch (error) {
        logger.debug('[cursor-acp] parameterized model config failed', error);
        if (partiallyAppliedWireId) {
            backend.pinSessionModelWireId(sessionId, partiallyAppliedWireId);
            return { applied: false, partiallyAppliedWireId };
        }
        return 'failed';
    }
}

/** Select an advertised complete wire only while its original settings are still active. */
export async function applyCursorAcpVariantEdit(
    backend: AcpSdkBackend,
    sessionId: string,
    { expectedModelId, variant: { expectedWireId, targetWireId } }: CursorVariantEdit
): Promise<ApplyCursorAcpModelResult> {
    const findWritableModelOption = () => {
        const model = findConfigOption(backend, sessionId, 'model');
        const reported = backend.getSessionModelsMetadata(sessionId)?.currentModelId;
        const currentWire = reported?.includes('[') ? reported : model?.currentValue ?? reported;
        if (!currentWire || !sameCursorVariant(currentWire, expectedWireId)
            || (reported && !cursorModelBaseMatches(cursorCliSkuBaseId(reported), expectedModelId))
            || (model?.currentValue && !cursorModelBaseMatches(cursorCliSkuBaseId(model.currentValue), expectedModelId))) {
            throw new Error('Cursor model or parameters changed before the variant edit');
        }
        return model && optionHasValue(model, targetWireId)
            && cursorModelBaseMatches(cursorModelBaseId(currentWire), expectedModelId)
            && cursorModelBaseMatches(cursorModelBaseId(targetWireId), expectedModelId)
            ? model : undefined;
    };

    const modelOption = findWritableModelOption();
    if (!modelOption) return { applied: false };

    const receipt = await backend.setConfigOption(sessionId, modelOption.id, targetWireId, false, () => {
        if (findWritableModelOption()?.id !== modelOption.id) {
            throw new Error('Cursor model or parameters changed before the variant edit');
        }
    });
    const reportedWire = receipt?.currentModelId;
    const optionWire = receipt?.options?.find(option => option.id === modelOption.id)?.currentValue;
    const readback = reportedWire && (reportedWire.includes('[')
        || !cursorModelBaseMatches(cursorModelBaseId(reportedWire), expectedModelId))
        ? reportedWire
        : optionWire ?? reportedWire;
    const appliedWire = receipt ? readback : targetWireId;
    if (!appliedWire) return { applied: false };
    if (sameCursorVariant(appliedWire, targetWireId)) {
        backend.pinSessionModelWireId(sessionId, targetWireId);
        return { applied: true, resolvedWireId: targetWireId };
    }
    backend.pinSessionModelWireId(sessionId, appliedWire);
    return { applied: false, partiallyAppliedWireId: appliedWire };
}

/** Apply a single live option without selecting a model or changing other options. */
export async function applyCursorAcpParameterEdit(
    backend: AcpSdkBackend,
    sessionId: string,
    { expectedModelId, key, value }: CursorSeparateParameterEdit
): Promise<ApplyCursorAcpModelResult> {
    const readTarget = () => {
        const model = findConfigOption(backend, sessionId, 'model');
        const base = model?.currentValue;
        const previous = backend.getSessionModelsMetadata(sessionId)?.currentModelId;
        if (!model || !base || base !== expectedModelId || base.includes('[') || isCursorAutoModelId(base)
            || (previous && !cursorModelBaseMatches(cursorCliSkuBaseId(previous), base))) {
            throw new Error('Cursor model changed before the parameter edit');
        }
        const option = key === 'effort'
            ? findCursorEffortOption(backend, sessionId)
            : findConfigOption(backend, sessionId, key);
        return { model, base, previous, option: optionHasValue(option, value) ? option : undefined };
    };

    const { model, base, option } = readTarget();
    if (!option) return { applied: false };

    let modelConfigId = model.id;
    let before: Record<string, string> = {};
    const receipt = await backend.setConfigOption(sessionId, option.id, value, true, () => {
        const current = readTarget();
        if (current.option?.id !== option.id) {
            throw new Error('Cursor parameter options changed before the parameter edit');
        }
        modelConfigId = current.model.id;
        before = overlayCursorParameters(
            current.previous ? parseCursorWireParams(current.previous) : {},
            readCurrentCursorParameters(backend, sessionId)
        );
    });
    const actualModel = receipt?.currentModelId
        ?? receipt?.options?.find(candidate => candidate.id === modelConfigId || candidate.category === 'model')?.currentValue;
    if (actualModel && !cursorModelBaseMatches(cursorModelBaseId(actualModel), base)) {
        backend.pinSessionModelWireId(sessionId, actualModel);
        return { applied: false, partiallyAppliedWireId: actualModel };
    }
    // A genuinely empty reply is the legacy ACP acknowledgement. A populated
    // reply must confirm this edit, even if it reports only a model wire ID.
    const confirmed = receipt ? readReceiptCursorParameters(receipt, actualModel) : { [key]: value };
    const after = overlayCursorParameters(before, confirmed);
    const unchanged = Object.keys(before).every(axis =>
        cursorParameterAxis(axis) === key
        || cursorParameterReadbackValue(after, axis) === cursorParameterReadbackValue(before, axis)
    );
    const settings = Object.entries(after).map(([axis, current]) => `${axis}=${current}`);
    const resolved = settings.length ? `${base}[${settings.join(',')}]` : base;
    backend.pinSessionModelWireId(sessionId, resolved);
    return unchanged && cursorParameterReadbackValue(confirmed, key) === cursorParameterReadbackValue({ [key]: value }, key)
        ? { applied: true, resolvedWireId: resolved }
        : { applied: false, partiallyAppliedWireId: resolved };
}

function cursorParameterAxis(axis: string): string {
    return EFFORT_OPTION_IDS.some(alias => alias === axis) ? 'effort' : axis;
}

function cursorParameterReadbackValue(parameters: Record<string, string>, axis: string): string | undefined {
    if (cursorParameterAxis(axis) !== 'effort') return parameters[axis];
    const effort = parameters.effort ?? parameters.reasoning ?? parameters.reasoning_effort ?? parameters.thought_level;
    return effort === 'extra-high' ? 'xhigh' : effort;
}

function overlayCursorParameters(previous: Record<string, string>, fresh: Record<string, string>): Record<string, string> {
    const parameters = { ...previous };
    if (cursorParameterReadbackValue(fresh, 'effort') !== undefined) {
        for (const alias of EFFORT_OPTION_IDS) {
            if (fresh[alias] === undefined) delete parameters[alias];
        }
    }
    return Object.assign(parameters, fresh);
}

function readReceiptCursorParameters(
    receipt: Awaited<ReturnType<AcpSdkBackend['setConfigOption']>>,
    actualModel: string | undefined
): Record<string, string> {
    const reportedOptions = readCurrentCursorParameters({
        getConfigOptionByCategory: (_sessionId, key) =>
            receipt?.options?.find(option => option.id === key || option.category === key)
    }, '');
    return overlayCursorParameters(actualModel ? parseCursorWireParams(actualModel) : {}, reportedOptions);
}

function readCurrentCursorParameters(
    backend: Parameters<typeof findConfigOption>[0],
    sessionId: string
): Record<string, string> {
    const parameters: Record<string, string> = {};
    for (const key of ['context', 'thinking', 'fast'] as const) {
        const value = findConfigOption(backend, sessionId, key)?.currentValue;
        if (value !== undefined) parameters[key] = value;
    }
    const effort = findCursorEffortOption(backend, sessionId)?.currentValue;
    if (effort !== undefined) parameters.effort = effort;
    return parameters;
}

/**
 * Apply a model from the live ACP configOptions list (Zed-style).
 * Only wire ids present in `availableModels` are accepted.
 */
export async function applyCursorAcpModel(
    backend: AcpSdkBackend,
    sessionId: string,
    modelId: string | null | undefined
): Promise<ApplyCursorAcpModelResult> {
    const trimmed = modelId?.trim();
    if (!trimmed || isCursorAutoModelId(trimmed)) {
        return { applied: false };
    }

    const metadata = backend.getSessionModelsMetadata(sessionId);
    const available = metadata?.availableModels ?? [];
    const modelOption = backend.getConfigOptionByCategory?.(sessionId, 'model');

    const parameterized = await applyParameterizedCursorModel(backend, sessionId, trimmed);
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

    const trySetConfigOption = async (): Promise<boolean> => {
        if (!modelOption || !backend.setConfigOption) {
            return false;
        }
        try {
            await backend.setConfigOption(sessionId, modelOption.id, resolved);
            return true;
        } catch (error) {
            logger.debug('[cursor-acp] session/set_config_option failed, trying set_model', error);
            return false;
        }
    };

    for (let attempt = 0; attempt < 2; attempt += 1) {
        if (await trySetConfigOption()) {
            backend.pinSessionModelWireId(sessionId, resolved);
            return { applied: true, resolvedWireId: resolved, requestedWireId: trimmed };
        }
        if (attempt === 0) {
            await new Promise((resolve) => setTimeout(resolve, 150));
        }
    }

    return { applied: false };
}
