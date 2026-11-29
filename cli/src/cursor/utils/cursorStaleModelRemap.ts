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

export function resolveCursorResumeSpawnModel(model: string | null | undefined): string | undefined {
    if (!model?.trim() || isCursorAccountDefaultModel(model)) {
        return undefined;
    }
    if (!isCursorAcpWireModelId(model)) {
        return model;
    }

    const base = cursorModelBaseId(model);
    const params = parseCursorWireParams(model);
    const snapshot = readSharedCursorModelsCache();
    // Cursor's legacy catalog advertises complete wires. With no catalog, retain
    // the complete forms known to work with the CLI (#1818).
    const hasSpeed = params.fast === 'true' || params.fast === 'false';
    const isComplete = cursorModelBaseMatches(base, 'grok-4.6')
        ? Boolean(params.effort && hasSpeed)
        : (base === 'composer-2.5' && hasSpeed)
            || (Object.keys(params).length > 0 && snapshot?.parameterized !== true
                && snapshot?.availableModels?.some(entry => entry.modelId === model));
    if (isComplete) return model;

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
