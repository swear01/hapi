import { randomUUID } from 'node:crypto';
import type { CursorTodoSnapshot } from '@hapi/protocol/schemas';
import type { ApiSessionClient } from '@/api/apiSession';

// Backends can be replaced before the previous agent-state write is acknowledged.
export const cursorTodosBySession = new WeakMap<ApiSessionClient, {
    revision?: string;
    items?: CursorTodoSnapshot;
    partial?: boolean;
}>();

export function getCursorTodoBaseline(session: ApiSessionClient) {
    const cached = cursorTodosBySession.get(session);
    if (cached) return cached;
    const saved = session.getAgentStateSnapshot?.();
    return {
        revision: saved?.cursorTodoRevision,
        items: saved?.cursorTodoSnapshot,
        partial: saved?.cursorTodoSnapshotPartial
    };
}

export function invalidateCursorTodoSnapshot(session: ApiSessionClient): void {
    const revision = randomUUID();
    cursorTodosBySession.set(session, { revision });
    session.updateAgentState(state => ({
        ...state, cursorTodoRevision: revision, cursorTodoSnapshot: undefined, cursorTodoSnapshotPartial: undefined
    }));
}
