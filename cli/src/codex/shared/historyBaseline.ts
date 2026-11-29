import { AGENT_MESSAGE_PAYLOAD_TYPE, type CliMessagesResponse } from '@hapi/protocol';
import { record, string } from './gateway';

export type MatchStoredHistory = (
    threadId: string, turnId: string | undefined, role: 'user' | 'agent', body: Record<string, unknown>, followingReply?: string
) => boolean;

type StoredItem = { key: string; turnId?: string; used: boolean; legacyStatus?: true; precedingReasoning?: string[] };
type StoredSequence = { items: StoredItem[]; index: number; reasoning: string[] };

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
    const sequences = new Map<string, StoredSequence>();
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
        const item: StoredItem = { key, turnId, used: false };
        // Titled legacy reasoning was projected as a tool. Untitled
        // reasoning can be matched by its text and the reply it precedes.
        const legacyReasoning = body.type === 'reasoning' && !turnId && typeof body.callId !== 'string';
        if (role === 'user' || body.type === 'message' || legacyReasoning) {
            let sequence = sequences.get(threadId);
            if (!sequence) sequences.set(threadId, sequence = { items: [], index: 0, reasoning: [] });
            if (legacyReasoning) {
                sequence.reasoning.push(key);
                continue;
            }
            if (threadId === rootId && role === 'user' && !row.localId?.startsWith('codex-desktop:')
                && /^user:\s*\/status(?:\s|$)/i.test(key)) {
                item.legacyStatus = true;
            }
            // The legacy launcher stored this pair even though /status
            // was answered by HAPI without creating a native turn.
            if (threadId === rootId && body.type === 'message' && !turnId && row.localId == null
                && key.startsWith('message:**Codex status**\n\n- permission: `')
                && sequence.items.at(-1)?.legacyStatus) {
                sequence.items.pop();
                sequence.reasoning = [];
                continue;
            }
            if (body.type === 'message' && sequence.reasoning.length) item.precedingReasoning = sequence.reasoning;
            sequence.reasoning = [];
            sequence.items.push(item);
        }
        if (turnId || typeof body.callId === 'string') {
            const identity = JSON.stringify([threadId, turnId, key]);
            const exact = exactItems.get(identity) ?? [];
            exact.push(item);
            exactItems.set(identity, exact);
        }
    }
    return (threadId, turnId, role, body, followingReply) => {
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
        if (body.type === 'reasoning' && followingReply && next?.key === `message:${followingReply}`
            && (next.turnId === undefined || next.turnId === turnId) && next.precedingReasoning) {
            const index = next.precedingReasoning.indexOf(key);
            if (index < 0) return false;
            next.precedingReasoning.splice(index, 1);
            return true;
        }
        if (next?.key !== key || next.turnId !== undefined) return false;
        next.used = true;
        sequence.index++;
        return true;
    };
}
