import { AGENT_MESSAGE_PAYLOAD_TYPE, type CliMessagesResponse } from '@hapi/protocol';
import { resolveCodexSlashCommand } from '../utils/slashCommands';
import { record, string } from './gateway';

export type MatchStoredHistory = (
    threadId: string, turnId: string | undefined, role: 'user' | 'agent', body: Record<string, unknown>, followingReply?: string
) => boolean;

type StoredItem = { key: string; turnId?: string; used: boolean; precedingReasoning?: StoredReasoning[] };
type StoredReasoning = { key: string; items: StoredItem[] };
type StoredSequence = {
    items: StoredItem[];
    index: number;
    reasoning: StoredReasoning[];
    reasoningCalls: Map<string, { title: string; item: StoredItem }>;
};
type StoredHistoryEntry = {
    row: CliMessagesResponse['messages'][number];
    role: 'user' | 'agent';
    threadId: string;
    turnId?: string;
    body: Record<string, unknown>;
    key: string;
};

function messageKey(role: 'user' | 'agent', body: Record<string, unknown>): string | undefined {
    if (role === 'user' && body.type === 'text' && typeof body.text === 'string') return `user:${body.text}`;
    if (role !== 'agent') return undefined;
    const type = body.type;
    if ((type === 'message' || type === 'reasoning') && typeof body.message === 'string') return `${type}:${body.message}`;
    if ((type === 'tool-call' || type === 'tool-call-result') && typeof body.callId === 'string') return `${type}:${body.callId}`;
    return undefined;
}

function readStoredEntries(rootId: string, rows: CliMessagesResponse['messages']): StoredHistoryEntry[] {
    const entries: StoredHistoryEntry[] = [];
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
        entries.push({ row, role, threadId, turnId, body, key });
    }
    return entries;
}

function matchesLocalCommandReply(text: string, reply: string): boolean {
    const command = /^\s*\/([a-z0-9:_-]+)(?:\s+([\s\S]*))?$/i.exec(text);
    if (!command) return false;
    const resolved = resolveCodexSlashCommand(text, { permissionMode: 'default', collaborationMode: 'default' });
    if (resolved.kind !== 'handled') return false;

    const name = command[1]!.toLowerCase();
    const argument = command[2]?.trim() ?? '';
    // These two replies predate the permission mode rename.
    if (name === 'permissions' || name === 'permission') {
        if (argument === 'safe-yolo') return reply === 'Codex permission mode set to safe-yolo';
        if (argument === 'autoReview') return reply === 'Unknown Codex permission mode: autoReview';
    }
    if (resolved.message === reply) return true;
    // Query replies include settings that cannot be recovered from the command.
    switch (name) {
        case 'status':
            return /^\*\*Codex status\*\*\n\n- permission: `[^`\n]+`\n- collaboration: `[^`\n]+`\n- model: `[^`\n]+`\n- reasoning: `[^`\n]+`\n- personality: `[^`\n]+`$/.test(reply);
        case 'model':
            return !argument && /^Codex model: .+$/.test(reply);
        case 'reasoning':
        case 'effort':
            return !argument && /^Codex reasoning effort: [a-z-]+$/.test(reply);
        case 'personality':
            return !argument && /^Codex personality: (friendly|pragmatic|none)$/.test(reply);
        case 'permissions':
        case 'permission':
            return !argument && /^Codex permission mode: (default|read-only|safe-yolo|yolo)$/.test(reply);
        case 'agent':
            return (!argument && reply === 'Codex proactive multi-agent mode disabled')
                || (argument.toLowerCase() === 'status' && reply === 'Codex proactive multi-agent mode: on');
        case 'fast':
            return argument.toLowerCase() === 'status' && reply === 'Codex Fast mode: on';
        case 'help':
            return resolved.message.replace('read-only|autoReview|yolo', 'read-only|safe-yolo|yolo') === reply;
        default:
            return false;
    }
}

function nativeTranscript(rootId: string, rows: CliMessagesResponse['messages']): StoredHistoryEntry[] {
    const entries = readStoredEntries(rootId, rows);
    const skipped = new Set<StoredHistoryEntry>();
    const pendingCommands: StoredHistoryEntry[] = [];
    // The launcher wrote each local reply before acknowledging its command.
    // Pair in insertion order so invocation sorting can't separate them.
    for (const entry of entries) {
        if (entry.threadId !== rootId) continue;
        if (entry.role === 'user') {
            if (!entry.row.localId?.startsWith('codex-desktop:') && String(entry.body.text).trimStart().startsWith('/')) {
                pendingCommands.push(entry);
            }
            continue;
        }
        if (entry.body.type !== 'message') continue;
        const reply = string(entry.body.message);
        const index = reply && !entry.turnId && entry.row.localId == null
            ? pendingCommands.findIndex(command => matchesLocalCommandReply(String(command.body.text), reply))
            : -1;
        if (index < 0) {
            pendingCommands.length = 0;
            continue;
        }
        const [command] = pendingCommands.splice(index, 1);
        skipped.add(command!);
        skipped.add(entry);
    }
    return entries.filter(entry => !skipped.has(entry)).sort(({ row: a }, { row: b }) =>
        (a.invokedAt ?? a.createdAt) - (b.invokedAt ?? b.createdAt) || a.seq - b.seq);
}

function titledReasoningKey(title: string, content: string): string {
    return JSON.stringify([title, content.trim()]);
}

function legacyReasoningKey(text: string): string {
    const titleEnd = text.startsWith('**') ? text.indexOf('**', 2) : -1;
    return titleEnd < 0 ? `reasoning:${text}` : titledReasoningKey(text.slice(2, titleEnd), text.slice(titleEnd + 2));
}

/** Match each stored row at most once. Legacy output can carry native turn IDs
 * while older imports only have ordered rows identified by their local IDs. */
export function matchStoredHistory(rootId: string, rows: CliMessagesResponse['messages']): MatchStoredHistory {
    const sequences = new Map<string, StoredSequence>();
    const exactItems = new Map<string, StoredItem[]>();
    for (const { threadId, role, turnId, body, key } of nativeTranscript(rootId, rows)) {
        const item: StoredItem = { key, turnId, used: false };
        const callId = string(body.callId);
        if (role === 'user' || body.type === 'message' || (!turnId && (body.type === 'reasoning' || callId))) {
            let sequence = sequences.get(threadId);
            if (!sequence) sequences.set(threadId, sequence = { items: [], index: 0, reasoning: [], reasoningCalls: new Map() });
            if (role === 'user' || body.type === 'message') {
                if (body.type === 'message' && sequence.reasoning.length) item.precedingReasoning = sequence.reasoning;
                sequence.reasoning = [];
                sequence.reasoningCalls.clear();
                sequence.items.push(item);
            } else if (body.type === 'reasoning' && typeof body.callId !== 'string' && typeof body.message === 'string') {
                sequence.reasoning.push({ key: legacyReasoningKey(body.message), items: [item] });
            } else if (callId && body.type === 'tool-call' && body.name === 'CodexReasoning') {
                const title = string(record(body.input).title);
                if (title) sequence.reasoningCalls.set(callId, { title, item });
            } else if (callId && body.type === 'tool-call-result') {
                const call = sequence.reasoningCalls.get(callId);
                sequence.reasoningCalls.delete(callId);
                const output = record(body.output);
                if (call && output.status === 'completed' && typeof output.content === 'string') {
                    sequence.reasoning.push({ key: titledReasoningKey(call.title, output.content), items: [call.item, item] });
                }
            }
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
        if (body.type === 'reasoning' && typeof body.message === 'string' && followingReply && next?.key === `message:${followingReply}`
            && (next.turnId === undefined || next.turnId === turnId) && next.precedingReasoning) {
            const reasoningKey = legacyReasoningKey(body.message);
            const matched = next.precedingReasoning.find(candidate =>
                candidate.key === reasoningKey && candidate.items.every(item => !item.used));
            if (!matched) return false;
            for (const item of matched.items) item.used = true;
            return true;
        }
        if (next?.key !== key || next.turnId !== undefined) return false;
        next.used = true;
        sequence.index++;
        return true;
    };
}
