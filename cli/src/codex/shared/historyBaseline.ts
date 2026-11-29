import { AGENT_MESSAGE_PAYLOAD_TYPE, type CliMessagesResponse } from '@hapi/protocol';
import { record, string } from './gateway';

export type MatchStoredHistory = (
    threadId: string, turnId: string | undefined, role: 'user' | 'agent', body: Record<string, unknown>
) => boolean;

type StoredItem = { key: string; turnId?: string; used: boolean };

function messageKey(role: 'user' | 'agent', body: Record<string, unknown>): string | undefined {
    if (role === 'user' && body.type === 'text' && typeof body.text === 'string') return `user:${body.text}`;
    if (role !== 'agent') return undefined;
    const type = body.type;
    if ((type === 'message' || type === 'reasoning') && typeof body.message === 'string') return `${type}:${body.message}`;
    if ((type === 'tool-call' || type === 'tool-call-result') && typeof body.callId === 'string') return `${type}:${body.callId}`;
    return undefined;
}

/** Match each stored row at most once. Legacy output can carry native turn IDs
 * while older imports only have ordered rows identified by their local IDs. */
export function matchStoredHistory(rootId: string, rows: CliMessagesResponse['messages']): MatchStoredHistory {
    const sequences = new Map<string, { items: StoredItem[]; index: number }>();
    const exactItems = new Map<string, StoredItem[]>();
    for (const row of rows) {
        if (row.localId?.startsWith('codex:')) continue;
        const message = record(row.content);
        const role = message.role;
        if (role !== 'user' && role !== 'agent') continue;
        const content = record(message.content);
        let threadId = rootId;
        let body = content;
        let turnId: string | undefined;
        if (role === 'user') {
            if (row.invokedAt == null) continue;
        } else {
            if (content.type !== AGENT_MESSAGE_PAYLOAD_TYPE || (row.localId != null && !row.localId.startsWith('codex-desktop:'))) continue;
            const data = record(content.data);
            body = data;
            if (data.type === 'agent-run-trace') {
                const childId = string(data.agentId ?? data.agent_id ?? record(data.scope).threadId);
                if (!childId) continue;
                threadId = childId;
                body = record(data.message);
            }
            turnId = string(body.turn_id ?? data.turn_id);
        }
        const key = messageKey(role, body);
        if (!key) continue;
        const item = { key, turnId, used: false };
        // Legacy tool and reasoning presentations can differ from native
        // replay. They have no place in the ordered user/assistant text.
        if (role === 'user' || body.type === 'message') {
            let sequence = sequences.get(threadId);
            if (!sequence) sequences.set(threadId, sequence = { items: [], index: 0 });
            sequence.items.push(item);
        }
        if (turnId || typeof body.callId === 'string') {
            const identity = JSON.stringify([threadId, turnId, key]);
            const exact = exactItems.get(identity) ?? [];
            exact.push(item);
            exactItems.set(identity, exact);
        }
    }
    return (threadId, turnId, role, body) => {
        const key = messageKey(role, body);
        if (!key) return false;
        const exactKey = JSON.stringify([threadId, turnId, key]);
        const matched = exactItems.get(exactKey)?.find(item => !item.used)
            ?? (typeof body.callId === 'string'
                ? exactItems.get(JSON.stringify([threadId, undefined, key]))?.find(item => !item.used) : undefined);
        if (matched) {
            matched.used = true;
            return true;
        }
        const sequence = sequences.get(threadId);
        if (!sequence) return false;
        while (sequence.items[sequence.index]?.used) sequence.index++;
        const next = sequence.items[sequence.index];
        if (next?.key !== key || next.turnId !== undefined) return false;
        next.used = true;
        sequence.index++;
        return true;
    };
}
