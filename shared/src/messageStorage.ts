/** Per-string cap inside stored agent messages. */
export const TRUNCATE_STRING_LIMIT = 64 * 1024
const TRUNCATE_HEAD = 48 * 1024
const TRUNCATE_TAIL = 12 * 1024

export function normalizeStoredAgentString(value: string): string {
    if (value.length <= TRUNCATE_STRING_LIMIT) return value
    const removed = value.length - TRUNCATE_HEAD - TRUNCATE_TAIL
    // Head, tail, and marker stay below the cap, so normalization is idempotent.
    return `${value.slice(0, TRUNCATE_HEAD)}\n…[hapi: truncated ${removed} chars]…\n${value.slice(value.length - TRUNCATE_TAIL)}`
}
