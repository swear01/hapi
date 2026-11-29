import type { CursorModelsSnapshot } from './cursorAcpModelsSnapshot';

let snapshot: CursorModelsSnapshot | null = null;

export function setCursorAcpModelsSnapshot(value: CursorModelsSnapshot | null): void {
    snapshot = value;
}

export function getCursorAcpModelsSnapshot(): CursorModelsSnapshot | null {
    return snapshot;
}
