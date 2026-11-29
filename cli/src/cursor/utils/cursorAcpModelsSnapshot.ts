import type { AcpSdkBackend } from '@/agent/backends/acp';
import { isCursorAutoModelId } from '@hapi/protocol';
import type { CursorModelsResponse, CursorModelSummary } from '@hapi/protocol/apiTypes';

export type CursorModelsSnapshot = {
    availableModels: CursorModelSummary[];
    currentModelId: string | null;
    /** ACP advertised the parameterized picker (bare bases + fast/thought_level options). */
    parameterized?: boolean;
    selectableModelIds?: CursorModelsResponse['selectableModelIds'];
    activeModelParameters?: CursorModelsResponse['activeModelParameters'];
};

type CursorOptionsBackend = Pick<AcpSdkBackend, 'getConfigOptionByCategory'>
    & Partial<Pick<AcpSdkBackend, 'getSessionConfigOptions'>>;
type CursorAcpModelSnapshotBackend = CursorOptionsBackend & Pick<AcpSdkBackend, 'getSessionModelsMetadata'>;

export function findCursorConfigOption(
    backend: CursorOptionsBackend,
    sessionId: string,
    key: string
) {
    return backend.getConfigOptionByCategory?.(sessionId, key)
        ?? backend.getSessionConfigOptions?.(sessionId)?.find((option) => option.id === key || option.category === key);
}

const EFFORT_KEYS = ['effort', 'reasoning', 'reasoning_effort', 'thought_level'] as const;
const EFFORT_LEVELS = new Set(['none', 'off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'extra-high', 'max', 'ultra']);

export function findCursorEffortOption(backend: CursorOptionsBackend, sessionId: string) {
    for (const key of EFFORT_KEYS) {
        const option = findCursorConfigOption(backend, sessionId, key);
        if (option?.currentValue && EFFORT_LEVELS.has(option.currentValue)) return option;
    }
    return undefined;
}

function selectableParameter(
    option: ReturnType<typeof findCursorConfigOption>,
    allowed?: ReadonlySet<string>
): { currentValue: string; choices: string[] } | undefined {
    const currentValue = option?.currentValue;
    const choices = [...new Set(option?.options.map(choice => choice.value).filter(value => !allowed || allowed.has(value)))];
    return currentValue && choices.length > 1 && choices.includes(currentValue)
        ? { currentValue, choices } : undefined;
}

function mergeModelEntries(
    target: Map<string, CursorModelSummary>,
    entries: Iterable<{ modelId: string; name?: string | null }>
): void {
    for (const entry of entries) {
        const modelId = entry.modelId.trim();
        if (!modelId) continue;

        const name = entry.name?.trim();
        const existing = target.get(modelId);
        if (!existing) {
            target.set(modelId, name && name !== modelId ? { modelId, name } : { modelId });
            continue;
        }
        if (!existing.name && name && name !== modelId) {
            target.set(modelId, { modelId, name });
        }
    }
}

/**
 * Zed-style Cursor catalog: `configOptions` model category lists every model id;
 * `availableModels` alone is often one variant per base family.
 *
 * Cursor's parameterized picker advertises bare model bases plus separate
 * `fast` / `thought_level` config options. Cursor rejects every bracket id whose
 * parameter set is not that model's complete set, and those per-model sets are not
 * derivable from the options, so no wire ids are ever synthesized here: the
 * advertised values are kept verbatim (bare bases are accepted by `--model`, with
 * defaults applied) and the requested parameters are applied over ACP config
 * options by `applyParameterizedCursorModel`.
 */
export function buildCursorModelsSnapshotFromAcp(
    backend: CursorAcpModelSnapshotBackend,
    sessionId: string
): CursorModelsSnapshot | null {
    const metadata = backend.getSessionModelsMetadata(sessionId);
    const modelOption = findCursorConfigOption(backend, sessionId, 'model');

    if (!metadata && !modelOption) {
        return null;
    }

    const merged = new Map<string, CursorModelSummary>();
    const selectableModelIds = modelOption
        ? [...new Set(modelOption.options.map(option => option.value.trim()).filter(Boolean))]
        : undefined;

    if (modelOption?.options?.length) {
        mergeModelEntries(merged, modelOption.options.map((option) => ({
            modelId: option.value,
            name: option.name
        })));
    }

    if (metadata?.availableModels?.length) {
        mergeModelEntries(merged, metadata.availableModels);
    }

    if (merged.size === 0) {
        return null;
    }

    const parameterized = Boolean(
        modelOption?.options?.length
        && modelOption.options.every((option) => {
            const value = option.value.trim();
            return value.length > 0 && !value.includes('[');
        })
    );
    const selectedBase = modelOption?.currentValue;
    const bareSelection = selectedBase && !selectedBase.includes('[')
        && !isCursorAutoModelId(selectedBase) && merged.has(selectedBase);
    const fastOption = bareSelection ? findCursorConfigOption(backend, sessionId, 'fast') : undefined;
    const fastValue = fastOption?.currentValue;
    const fast = (fastValue === 'false' || fastValue === 'true')
        && fastOption?.options?.some(option => option.value === 'false')
        && fastOption.options.some(option => option.value === 'true')
        ? fastValue : undefined;
    const effort = bareSelection ? selectableParameter(findCursorEffortOption(backend, sessionId), EFFORT_LEVELS) : undefined;
    const thinking = bareSelection ? selectableParameter(findCursorConfigOption(backend, sessionId, 'thinking')) : undefined;
    const context = bareSelection ? selectableParameter(findCursorConfigOption(backend, sessionId, 'context')) : undefined;
    const activeModelParameters: CursorModelsSnapshot['activeModelParameters'] =
        selectedBase && bareSelection && (fast || effort || thinking || context)
            ? { modelId: selectedBase, fast, effort, ...(thinking && { thinking }), ...(context && { context }) }
            : undefined;

    return {
        availableModels: [...merged.values()],
        currentModelId: metadata?.currentModelId ?? modelOption?.currentValue ?? null,
        ...(parameterized ? { parameterized: true } : {}),
        ...(selectableModelIds && { selectableModelIds }),
        ...(activeModelParameters && { activeModelParameters })
    };
}
