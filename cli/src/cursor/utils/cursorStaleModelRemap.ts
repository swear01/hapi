import type { CursorModelsResponse } from '@hapi/protocol/apiTypes';
import {
    CURSOR_AUTO_MODEL_ID,
    cursorModelBaseId,
    cursorModelBaseMatches,
    cursorSpawnModelId,
    isCursorAcpWireModelId,
    isCursorAutoModelId,
    parseCursorAvailableModelsFromRejection,
    parseCursorWireParams,
    remapStaleCursorModelId,
    resolveCursorLegacyModelBase
} from '@hapi/protocol';
import { readSharedCursorModelsCache } from '@/modules/common/cursorModelsSharedCache';

export function catalogEntriesFromCursorModelsResponse(
    response: CursorModelsResponse | null | undefined
): { modelId: string }[] {
    if (!response?.success) {
        return [];
    }

    const entries: { modelId: string }[] = [];
    for (const entry of response.availableModels ?? []) {
        const modelId = entry.modelId?.trim();
        if (modelId) {
            entries.push({ modelId });
        }
    }
    for (const entry of response.cliModelSkus ?? []) {
        const modelId = entry.modelId?.trim();
        if (modelId) {
            entries.push({ modelId });
        }
    }
    return entries;
}

export function resolveCursorSpawnModel(
    model: string | null | undefined
): string | null | undefined {
    const pinned = cursorSpawnModelId(model);
    if (!pinned) {
        return model;
    }
    if (pinned === CURSOR_AUTO_MODEL_ID) {
        return CURSOR_AUTO_MODEL_ID;
    }
    const trimmed = pinned;

    const cached = catalogEntriesFromCursorModelsResponse(readSharedCursorModelsCache());
    if (cached.length === 0) {
        return model;
    }

    return remapStaleCursorModelId(trimmed, cached) ?? model;
}

export function isCursorAccountDefaultModel(model: string | null | undefined): boolean {
    const normalized = model?.trim().toLowerCase();
    return normalized === 'default' || normalized === 'default[]';
}

/** Some Cursor families have known requirements even without an ACP catalog. */
export function knownCursorModelWireCompleteness(
    model: string,
    params = parseCursorWireParams(model)
): boolean | undefined {
    const base = cursorModelBaseId(model);
    const hasSpeed = params.fast === 'true' || params.fast === 'false';
    const hasEffort = Boolean(params.effort ?? params.reasoning ?? params.reasoning_effort);
    if (base === 'composer-2.5') return hasSpeed;
    if (cursorModelBaseMatches(base, 'grok-4.6') || cursorModelBaseMatches(base, 'grok-4.5')) {
        return hasSpeed && hasEffort;
    }
    // Opus exposes different combinations across configurations. Only
    // classify it when the readback includes all observed dimensions.
    if (base === 'claude-opus-4-8' && hasSpeed && hasEffort && params.context
        && (params.thinking === 'true' || params.thinking === 'false')) return true;
    return undefined;
}

function cursorParameterDimensions(params: Record<string, string>): Set<string> {
    return new Set(Object.keys(params).map(key =>
        ['reasoning', 'reasoning_effort', 'thought_level'].includes(key) ? 'effort' : key));
}

export function isCursorWireDimensionSubset(model: string, reference: string): boolean {
    if (!cursorModelBaseMatches(cursorModelBaseId(model), cursorModelBaseId(reference))) return false;
    const dimensions = cursorParameterDimensions(parseCursorWireParams(model));
    const referenceDimensions = cursorParameterDimensions(parseCursorWireParams(reference));
    return dimensions.size > 0 && [...dimensions].every(key => referenceDimensions.has(key));
}

export function resolveCursorResumeSpawnModel(
    model: string | null | undefined,
    partialModelId?: string
): string | undefined {
    if (!model?.trim() || isCursorAccountDefaultModel(model)) {
        return undefined;
    }
    if (!isCursorAcpWireModelId(model)) {
        return model;
    }

    const base = cursorModelBaseId(model);
    const params = parseCursorWireParams(model);
    const snapshot = readSharedCursorModelsCache();
    // Try the saved wire unless its provenance or dimensions show it is incomplete.
    const knownCompleteness = knownCursorModelWireCompleteness(model, params);
    const advertisedWires = snapshot?.availableModels?.filter(entry => isCursorAcpWireModelId(entry.modelId)
        && cursorModelBaseMatches(cursorModelBaseId(entry.modelId), base)) ?? [];
    const dimensions = cursorParameterDimensions(params);
    const matchingCoverage = advertisedWires
        .map(({ modelId }) => cursorParameterDimensions(parseCursorWireParams(modelId)))
        .filter(coverage => [...dimensions].every(key => coverage.has(key)));
    const lacksAdvertisedCoverage = matchingCoverage.length > 0
        && matchingCoverage.every(coverage => coverage.size > dimensions.size);
    const knownIncomplete = knownCompleteness !== true
        && (dimensions.size === 0 || lacksAdvertisedCoverage || knownCompleteness === false);
    const advertisedWire = dimensions.size > 0 && snapshot?.parameterized !== true
        && advertisedWires.some(entry => entry.modelId === model);
    if (model !== partialModelId && (advertisedWire || !knownIncomplete)) return model;

    // Partial ACP readbacks are suitable for display and replay, but may not spawn.
    const catalog = catalogEntriesFromCursorModelsResponse(snapshot)
        .filter(({ modelId }) => !isCursorAcpWireModelId(modelId));
    return remapStaleCursorModelId(model, catalog) ?? resolveCursorLegacyModelBase(base);
}

export function tryRemapCursorSpawnModelFromError(
    model: string | null | undefined,
    ...sources: Array<string | null | undefined>
): string | null {
    const trimmed = model?.trim();
    if (!trimmed || isCursorAutoModelId(trimmed)) {
        return null;
    }

    for (const source of sources) {
        if (!source?.trim()) {
            continue;
        }
        const available = parseCursorAvailableModelsFromRejection(source).map((modelId) => ({ modelId }));
        if (available.length === 0) {
            continue;
        }
        const remapped = remapStaleCursorModelId(trimmed, available);
        if (remapped && remapped !== trimmed) {
            return remapped;
        }
    }

    return null;
}

/** Retry stderr remap on the original legacy wire when cache pre-resolution picked a stale SKU. */
export function tryRemapCursorSpawnModelFromConnectError(
    resolvedSpawnModel: string | null | undefined,
    requestedSpawnModel: string | null | undefined,
    ...sources: Array<string | null | undefined>
): string | null {
    return tryRemapCursorSpawnModelFromError(resolvedSpawnModel, ...sources)
        ?? tryRemapCursorSpawnModelFromError(requestedSpawnModel, ...sources);
}
