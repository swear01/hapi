import { AGENT_MESSAGE_PAYLOAD_TYPE, normalizeStoredAgentString, type CliMessagesResponse } from '@hapi/protocol';
import { AttachmentMetadataSchema } from '@hapi/protocol/schemas';
import { formatMessageWithAttachments } from '@/utils/attachmentFormatter';
import { buildUserInputFromMessage } from '../utils/appServerConfig';
import { MAX_CODEX_GOAL_OBJECTIVE_CHARS, resolveCodexSlashCommand } from '../utils/slashCommands';
import { record, string } from './gateway';

const storedAttachmentsSchema = AttachmentMetadataSchema.array().optional();
// The legacy launcher minted registry IDs with randomUUID().
const legacyImageIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const legacyStartFailure = 'Process exited unexpectedly';

export type HistoryAssistantText = { id: string; text: string; legacyText?: string };
type NativeAssistantItems = ReadonlyMap<string, HistoryAssistantText | null>;
export type HistoryPromptEvidence = {
    text: string; input: unknown; replies: HistoryAssistantText[]; clientId?: string; turnId?: string;
};
type HistoryMatchContext = {
    followingReply?: HistoryAssistantText;
    promptEvidence?: HistoryPromptEvidence;
    nativePrompts?: readonly HistoryPromptEvidence[];
    nativeInput?: unknown;
    repeatedPrompt?: boolean;
    legacyAssistantText?: string;
    nativeAssistantItemId?: string;
    nativeAssistantItemIds?: ReadonlySet<string>;
    nativeAssistantItems?: NativeAssistantItems;
    clientId?: string;
    nativeClientIds: ReadonlySet<string>;
    storedBefore?: number;
};

export type MatchStoredHistory = (
    threadId: string, turnId: string | undefined, role: 'user' | 'agent', body: Record<string, unknown>,
    context: HistoryMatchContext
) => boolean | string;

type StoredItem = {
    key: string; order: number; storedAt: number; turnId?: string; used: boolean;
    precedingReasoning?: StoredReasoning[]; compactionId?: string; assistantItemId?: string; importedIndex?: number;
};
type StoredPrompt = StoredItem & {
    text: string; invokedAt: number; localId?: string; storedLocalId?: string;
    expansion?: { argument: string; attachmentHeader: string };
};
type StoredReasoning = { key: string; items: StoredItem[] };
type StoredSequence = {
    items: Array<StoredItem | StoredPrompt>;
    index: number;
    promptPositions: Map<string, number>;
    firstPromptByTurn: Map<string, number>;
    ambiguousPrompts: Map<number, number | undefined>;
    turn?: { id?: string; index: number; promptMatched?: boolean };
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
    status?: true;
    expansionArgument?: string;
};

function messageKey(role: 'user' | 'agent', body: Record<string, unknown>): string | undefined {
    if (role === 'user' && body.type === 'text' && typeof body.text === 'string') return `user:${body.text}`;
    if (role !== 'agent') return undefined;
    const type = body.type;
    if (type === 'message' && typeof body.message === 'string') return `message:${normalizeStoredAgentString(body.message)}`;
    if (type === 'reasoning' && typeof body.message === 'string') return `reasoning:${normalizeStoredAgentString(body.message)}`;
    if (type === 'context_compacted') return type;
    if (type === 'generated-image' && string(body.sourceImageId)) return `generated-image:${body.sourceImageId}`;
    if ((type === 'tool-call' || type === 'tool-call-result') && typeof body.callId === 'string') return `${type}:${body.callId}`;
    return undefined;
}

function readStoredEntries(
    rootId: string, rows: CliMessagesResponse['messages'], storedTurns: Readonly<Record<string, string>>
): StoredHistoryEntry[] {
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
            if (row.localId && Object.hasOwn(storedTurns, row.localId)) turnId = storedTurns[row.localId];
        } else {
            if (content.type === 'event' && row.localId == null) {
                body = record(content.data);
                if (body.type === 'message' && typeof body.message === 'string') {
                    entries.push({ row, role, threadId, body, key: '', status: true });
                }
                continue;
            }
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
            if (body.type === 'context_compacted') {
                const scopedThread = string(body.thread_id ?? body.threadId ?? record(body.scope).threadId ?? record(data.scope).threadId);
                if (scopedThread && scopedThread !== threadId) continue;
            }
            if (body.type === 'generated-image') {
                // The legacy runner wrote image cards without a local ID.
                // Desktop-imported rows may come from a different native thread.
                if (row.localId != null) continue;
                const scopes = [body.thread_id, body.threadId, record(body.scope).threadId,
                    data.thread_id, data.threadId, record(data.scope).threadId];
                if (scopes.some(value => string(value) !== undefined && value !== threadId)) continue;
            }
        }
        const key = messageKey(role, body);
        if (!key) continue;
        entries.push({ row, role, threadId, turnId, body, key });
    }
    return entries;
}

function matchLocalCommandReply(text: string, reply: string): boolean | string | { expandedArgument: string } {
    const command = /^\s*\/([a-z0-9:_-]+)(?:\s+([\s\S]*))?$/i.exec(text);
    if (!command) return false;
    const name = command[1]!.toLowerCase();
    const argument = command[2]?.trim() ?? '';
    const expansionPrefix = 'Expanded /';
    if (reply.startsWith(expansionPrefix) && reply.slice(expansionPrefix.length).toLowerCase() === name) {
        return { expandedArgument: argument };
    }
    const resolved = resolveCodexSlashCommand(text, { permissionMode: 'default', collaborationMode: 'default' });
    if (resolved.kind === 'replace') {
        // The legacy built-in /plan handler recorded this note and sent
        // only the prompt to the native turn.
        return name === 'plan' && resolved.message === reply ? resolved.text : false;
    }
    if (resolved.kind !== 'handled') return false;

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

function matchesLocalCommandStatus(text: string, status: string): boolean {
    const command = text.trim();
    if (command === '/compact') {
        return status === 'Nothing to compact' || status === 'Compaction started'
            || status === 'Compaction completed' || status.startsWith('Compaction failed: ');
    }
    if (command === '/clear') return status === 'Context was reset';
    if (command.startsWith('/compact ')) return status === '/compact does not accept arguments';
    if (command.startsWith('/clear ')) return status === '/clear does not accept arguments';
    const goal = /^\/goal(?:\s+([\s\S]*))?$/i.exec(command);
    if (!goal) return false;
    const argument = goal[1]?.trim() ?? '';
    if ([...argument].length > MAX_CODEX_GOAL_OBJECTIVE_CHARS) {
        return status === `Goal objective must be at most ${MAX_CODEX_GOAL_OBJECTIVE_CHARS} characters.`;
    }
    if (status === 'Codex goals are not supported by this Codex runtime. Upgrade Codex or enable features.goals.'
        || status.startsWith('Goal failed: ')) return true;
    if (!argument && status === 'Usage: /goal <objective>') return true;
    if (argument.toLowerCase() === 'clear') return status === 'Goal cleared' || status === 'No goal to clear';
    return /^Goal (active|paused|limited by budget|complete)( · \d+(?:\/\d+)? tokens)?$/.test(status);
}

function nativeTranscript(
    rootId: string, rows: CliMessagesResponse['messages'], storedTurns: Readonly<Record<string, string>>
): StoredHistoryEntry[] {
    const entries = readStoredEntries(rootId, rows, storedTurns);
    const skipped = new Set<StoredHistoryEntry>();
    const pendingCommands: StoredHistoryEntry[] = [];
    let reset: { statusAt: number; statusSeq: number; commandSeq: number } | undefined;
    // The launcher wrote each local reply before acknowledging its command.
    // Pair in insertion order so invocation sorting can't separate them.
    for (const entry of entries) {
        if (entry.threadId !== rootId) continue;
        if (entry.role === 'user') {
            if (!entry.turnId && !entry.row.localId?.startsWith('codex-desktop:') && String(entry.body.text).trimStart().startsWith('/')) {
                pendingCommands.push(entry);
            }
            continue;
        }
        if (entry.body.type !== 'message') continue;
        const reply = string(entry.body.message);
        let index = -1;
        let forwardedText: string | undefined;
        let expansionArgument: string | undefined;
        if (reply && !entry.turnId && entry.row.localId == null) {
            index = pendingCommands.findIndex(command => {
                const text = String(command.body.text);
                // The legacy special-command handler emitted status after dequeue ACK.
                const match = entry.status
                    ? entry.row.createdAt >= command.row.invokedAt! && matchesLocalCommandStatus(text, reply)
                    : matchLocalCommandReply(text, reply);
                if (typeof match === 'string' || typeof match === 'object') {
                    if (entry.row.createdAt > command.row.invokedAt!) return false;
                    if (typeof match === 'string') forwardedText = match;
                    else expansionArgument = match.expandedArgument;
                }
                return Boolean(match);
            });
        }
        if (index < 0) {
            if (!entry.status) {
                // Inputs may be inserted while the previous native turn is
                // running. Its reply doesn't settle a command still queued.
                for (let i = pendingCommands.length - 1; i >= 0; i--) {
                    if (pendingCommands[i]!.row.invokedAt! <= entry.row.createdAt) pendingCommands.splice(i, 1);
                }
            }
            continue;
        }
        const command = pendingCommands.splice(index, 1)[0]!;
        if (entry.status && reply === 'Context was reset' && String(command.body.text).trim() === '/clear') {
            reset = { statusAt: entry.row.createdAt, statusSeq: entry.row.seq, commandSeq: command.row.seq };
        }
        if (forwardedText !== undefined) {
            command.body = { ...command.body, text: forwardedText };
            command.key = `user:${forwardedText}`;
        } else if (expansionArgument !== undefined) {
            command.expansionArgument = expansionArgument;
        } else {
            skipped.add(command);
        }
        skipped.add(entry);
    }
    return entries.filter(entry => {
        if (skipped.has(entry) || (entry.status && entry.body.message !== legacyStartFailure)) return false;
        if (!reset || entry.threadId !== rootId) return true;
        // The old launcher retained the Hub transcript across /clear.
        // Only compare rows from the root's replacement native thread.
        const at = entry.row.invokedAt ?? entry.row.createdAt;
        if (at !== reset.statusAt) return at > reset.statusAt;
        // A prompt could already be queued before the status was inserted.
        return entry.row.seq > (entry.role === 'user' ? reset.commandSeq : reset.statusSeq);
    }).sort(({ row: a }, { row: b }) =>
        (a.invokedAt ?? a.createdAt) - (b.invokedAt ?? b.createdAt) || a.seq - b.seq);
}

function titledReasoningKey(title: string, content: string): string {
    return JSON.stringify([normalizeStoredAgentString(title), normalizeStoredAgentString(content.trim())]);
}

function legacyReasoningKey(text: string): string {
    const titleEnd = text.startsWith('**') ? text.indexOf('**', 2) : -1;
    return titleEnd < 0 ? `reasoning:${normalizeStoredAgentString(text)}` : titledReasoningKey(text.slice(2, titleEnd), text.slice(titleEnd + 2));
}

function matchesAssistantKey(key: string, reply: HistoryAssistantText): boolean {
    return key === `message:${normalizeStoredAgentString(reply.text)}`
        || (reply.legacyText !== undefined && key === `message:${normalizeStoredAgentString(reply.legacyText)}`);
}

/** Reverse the legacy builder's text/mention split without changing Hub display text. */
function mentionInput(input: unknown): { text: string; parts: string } | undefined {
    if (!Array.isArray(input)) return;
    const parts: Array<['text' | 'mention', string]> = [];
    for (const value of input) {
        const part = record(value);
        if (part.type === 'text' && typeof part.text === 'string') parts.push(['text', part.text]);
        else if (part.type === 'mention' && typeof part.path === 'string' && part.path) parts.push(['mention', part.path]);
        else return;
    }
    if (!parts.some(([type]) => type === 'mention')) return;
    return {
        text: parts.map(([type, value]) => type === 'text' ? value : `@"${value.replace(/[\\"]/g, '\\$&')}"`).join(''),
        parts: JSON.stringify(parts),
    };
}

function storedAssistantSegment(sequence: StoredSequence, end: number, turnId: string | undefined) {
    const storedReplies: StoredItem[] = [];
    for (let index = end; index < sequence.items.length; index++) {
        const item = sequence.items[index]!;
        if ('text' in item) return { storedReplies, nextPrompt: index };
        if (item.key === legacyStartFailure || (item.turnId !== undefined && item.turnId !== turnId)) break;
        if (!item.used && item.key.startsWith('message:')) storedReplies.push(item);
    }
    return { storedReplies, nextPrompt: undefined };
}

function verifiedAssistantItem(item: StoredItem, nativeItems: NativeAssistantItems | undefined): boolean {
    const reply = item.assistantItemId ? nativeItems?.get(item.assistantItemId) : undefined;
    return Boolean(reply && matchesAssistantKey(item.key, reply));
}

function matchesStoredReply(
    stored: StoredItem, reply: HistoryAssistantText, turnId: string | undefined, nativeItems: NativeAssistantItems | undefined
): boolean {
    return (stored.turnId === undefined || stored.turnId === turnId)
        && (stored.assistantItemId === reply.id || !verifiedAssistantItem(stored, nativeItems))
        && matchesAssistantKey(stored.key, reply);
}

function matchesAssistantSegment(
    storedReplies: readonly StoredItem[], evidence: HistoryPromptEvidence | undefined,
    nativeItems: NativeAssistantItems | undefined, allowMissing = false
): boolean {
    if (!evidence || !storedReplies.length) return false;
    let index = 0;
    let matchedText = false;
    for (const reply of evidence.replies) {
        const stored = storedReplies[index];
        if (stored && matchesStoredReply(stored, reply, evidence.turnId, nativeItems)) {
            index++;
            matchedText ||= Boolean(reply.text);
        } else if (reply.text && !allowMissing) return false;
    }
    return matchedText && index === storedReplies.length;
}

function matchesExpansion(text: string, { argument, attachmentHeader }: NonNullable<StoredPrompt['expansion']>): boolean {
    if (attachmentHeader && !text.startsWith(`${attachmentHeader}\n\n`)) return false;
    const expansion = attachmentHeader ? text.slice(attachmentHeader.length + 2) : text;
    const suffix = argument ? `\n\nUser arguments: ${argument}` : '';
    return suffix ? expansion.endsWith(suffix) && Boolean(expansion.slice(0, -suffix.length).trim()) : Boolean(expansion.trim());
}

/** The old queue acknowledged the whole same-invocation batch before turn/start. */
function afterFailedSubmission(sequence: StoredSequence, index: number, nativeClientIds: ReadonlySet<string>): number | undefined {
    const first = sequence.items[index];
    if (!first || !('text' in first)) return;
    let end = index;
    while (true) {
        const item = sequence.items[end];
        if (!item || !('text' in item)) break;
        if (item.used || !item.localId || nativeClientIds.has(item.localId) || item.turnId || item.invokedAt !== first.invokedAt) return;
        end++;
    }
    return sequence.items[end]?.key === legacyStartFailure ? end + 1 : undefined;
}

function consumeStoredPrompt(
    sequence: StoredSequence, index: number, turnId: string | undefined, text: string,
    { clientId, nativeClientIds, repeatedPrompt, promptEvidence, nativePrompts, nativeInput, nativeAssistantItems, storedBefore }: HistoryMatchContext,
    requireComplete = false
): { end: number; storedLocalId?: string } | undefined {
    const identity = clientId !== undefined ? sequence.promptPositions.get(clientId)
        : turnId ? sequence.firstPromptByTurn.get(turnId) : undefined;
    const identifiedPosition = identity !== undefined && !sequence.items[identity]?.used ? identity : undefined;
    const position = identifiedPosition ?? index;
    const first = sequence.items[position];
    if (!first || !('text' in first) || first.used || (first.turnId !== undefined && first.turnId !== turnId)) return;
    if (storedBefore !== undefined && (identifiedPosition === undefined || first.storedAt >= storedBefore)) return;
    let end = position + 1;
    const displayText = text;
    const mention = mentionInput(nativeInput);
    if (mention) text = mention.text;
    // Reserve rows with a proven native identity for that prompt, even
    // when an earlier native-only turn repeats its text.
    if (identifiedPosition === undefined && ((first.localId && (clientId || nativeClientIds.has(first.localId))) || first.turnId)) return;
    if (identifiedPosition === undefined && first.expansion) {
        const expansion = first.expansion;
        if (!matchesExpansion(text, expansion)) return;
        const { storedReplies, nextPrompt } = storedAssistantSegment(sequence, end, turnId);
        if (!matchesAssistantSegment(storedReplies, promptEvidence, nativeAssistantItems)) return;
        let candidates = 0;
        for (const candidate of nativePrompts ?? []) {
            if (matchesExpansion(mentionInput(candidate.input)?.text ?? candidate.text, expansion)
                && matchesAssistantSegment(storedReplies, candidate, nativeAssistantItems) && ++candidates > 1) {
                sequence.ambiguousPrompts.set(position, nextPrompt);
                return;
            }
        }
        if (candidates !== 1) return;
    } else if (first.text !== text && first.localId && !first.expansion && text.startsWith(first.text)) {
        // One dequeue ACK stamps all queued members with the same time. The
        // old launcher submitted their exact newline-joined text.
        let offset = first.text.length;
        for (let candidateIndex = end; text[offset] === '\n'; candidateIndex++) {
            const candidate = sequence.items[candidateIndex];
            if (!candidate || !('text' in candidate) || candidate.used || !candidate.localId || candidate.expansion
                || nativeClientIds.has(candidate.localId) || candidate.invokedAt !== first.invokedAt
                || (storedBefore !== undefined && candidate.storedAt >= storedBefore)
                || (candidate.turnId !== undefined && (identifiedPosition === undefined || candidate.turnId !== turnId))
                || !text.startsWith(candidate.text, offset + 1)) break;
            offset += candidate.text.length + 1;
            if (offset === text.length) {
                end = candidateIndex + 1;
                break;
            }
        }
    }
    if (!first.expansion && (identifiedPosition === undefined || end > position + 1)) {
        if (end === position + 1 && first.text !== text) return;
        if (mention || text.includes('@"')) {
            const expected = mentionInput(buildUserInputFromMessage(text));
            if (expected?.parts !== mention?.parts) {
                if (identifiedPosition === undefined) return;
                end = position + 1;
            }
        }
    }
    if (identifiedPosition === undefined && (repeatedPrompt || requireComplete) && !first.expansion) {
        const { storedReplies, nextPrompt } = storedAssistantSegment(sequence, end, turnId);
        if (!storedReplies.length) {
            if (repeatedPrompt && nextPrompt !== undefined) sequence.ambiguousPrompts.set(position, nextPrompt);
            return;
        }
        const complete = matchesAssistantSegment(storedReplies, promptEvidence, nativeAssistantItems);
        if (requireComplete && !complete) return;
        // The desktop importer numbers a same-thread transcript from its
        // beginning. A complete initial segment can prove the first turn.
        const importedPrefix = complete && !requireComplete && position === 0 && end === 1
            && first.importedIndex === 0 && nativePrompts?.[0] === promptEvidence
            && storedReplies.every((reply, index) => reply.importedIndex === index + 1);
        if (!importedPrefix) {
            if (!promptEvidence || !nativePrompts) return;
            // Even a complete reply sequence may also fit another turn.
            const couldMatch = (candidate: HistoryPromptEvidence) => {
                if (candidate.text !== displayText) return false;
                if (candidate.clientId) {
                    if (first.localId || sequence.promptPositions.has(candidate.clientId)) return false;
                } else if (candidate.turnId && sequence.firstPromptByTurn.has(candidate.turnId)) {
                    return false;
                }
                return mentionInput(candidate.input)?.parts === mention?.parts
                    && matchesAssistantSegment(storedReplies, candidate, nativeAssistantItems, true);
            };
            if (!couldMatch(promptEvidence)) return;
            if (nativePrompts.some(candidate => candidate !== promptEvidence && couldMatch(candidate))) {
                sequence.ambiguousPrompts.set(position, nextPrompt);
                return;
            }
        }
    }
    for (let index = position; index < end; index++) sequence.items[index]!.used = true;
    return { end, storedLocalId: first.storedLocalId };
}

/** Match each stored row at most once. Legacy output can carry native turn IDs
 * while older imports only have ordered rows identified by their local IDs. */
export function matchStoredHistory(
    rootId: string, rows: CliMessagesResponse['messages'], storedTurns: Readonly<Record<string, string>> = {}
): MatchStoredHistory {
    const sequences = new Map<string, StoredSequence>();
    const exactItems = new Map<string, StoredItem[]>();
    const images = new Map<string, { id: string; storedAt: number } | null>();
    const imageOwners = new Map<string, string | null>();
    for (const [order, { row, threadId, role, turnId, body, key, status, expansionArgument }] of nativeTranscript(rootId, rows, storedTurns).entries()) {
        const storedAt = Math.max(row.createdAt, row.invokedAt ?? row.createdAt);
        if (body.type === 'generated-image') {
            const imageId = string(body.imageId);
            if (imageId && legacyImageIdPattern.test(imageId)) {
                const identity = JSON.stringify([threadId, key]);
                const image = images.get(identity);
                const owner = imageOwners.get(imageId);
                if (image === undefined || (image?.id === imageId && image.storedAt > storedAt)) {
                    images.set(identity, { id: imageId, storedAt });
                } else if (image?.id !== imageId) {
                    images.set(identity, null);
                }
                imageOwners.set(imageId, owner === undefined || owner === identity ? identity : null);
            }
            continue;
        }
        const importPrefix = `codex-desktop:${threadId}:`;
        const importedIndex = row.localId?.startsWith(importPrefix) ? row.localId.slice(importPrefix.length) : undefined;
        const item: StoredItem = {
            key: status ? legacyStartFailure : key, order, storedAt, turnId, used: status === true,
            ...(body.type === 'context_compacted' ? { compactionId: string(body.id) } : {}),
            ...(role === 'agent' && body.type === 'message' && row.localId == null
                ? { assistantItemId: string(body.id) } : {}),
            ...(importedIndex !== undefined && /^\d+$/.test(importedIndex) ? { importedIndex: Number(importedIndex) } : {}),
        };
        const callId = string(body.callId);
        if (role === 'user' || body.type === 'message' || body.type === 'context_compacted'
            || (!turnId && (body.type === 'reasoning' || callId))) {
            let sequence = sequences.get(threadId);
            if (!sequence) sequences.set(threadId, sequence = {
                items: [], index: 0, promptPositions: new Map(), firstPromptByTurn: new Map(),
                ambiguousPrompts: new Map(), reasoning: [], reasoningCalls: new Map(),
            });
            if (role === 'user' || body.type === 'message') {
                if (body.type === 'message' && sequence.reasoning.length) item.precedingReasoning = sequence.reasoning;
                sequence.reasoning = [];
                sequence.reasoningCalls.clear();
                if (role === 'user') {
                    const localId = row.localId?.startsWith('codex-desktop:') ? undefined : row.localId ?? undefined;
                    if (localId) sequence.promptPositions.set(localId, sequence.items.length);
                    if (turnId && !sequence.firstPromptByTurn.has(turnId)) sequence.firstPromptByTurn.set(turnId, sequence.items.length);
                    const text = String(body.text);
                    const parsed = storedAttachmentsSchema.safeParse(body.attachments);
                    const attachments = parsed.success ? parsed.data : undefined;
                    const formatted = formatMessageWithAttachments(text, attachments);
                    sequence.items.push({
                        ...item,
                        text: formatted.includes('@"') ? mentionInput(buildUserInputFromMessage(formatted))?.text ?? formatted : formatted,
                        invokedAt: row.invokedAt!, localId, storedLocalId: row.localId ?? undefined,
                        ...(expansionArgument === undefined ? {} : {
                            expansion: { argument: expansionArgument, attachmentHeader: formatMessageWithAttachments('', attachments) },
                        }),
                    });
                } else {
                    sequence.items.push(item);
                }
            } else if (body.type === 'context_compacted') {
                sequence.items.push(item);
            } else if (body.type === 'reasoning' && typeof body.callId !== 'string' && typeof body.message === 'string') {
                sequence.reasoning.push({ key: legacyReasoningKey(normalizeStoredAgentString(body.message)), items: [item] });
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
        if (role === 'agent' && (turnId || item.assistantItemId || typeof body.callId === 'string')) {
            const identity = JSON.stringify([threadId, turnId, key]);
            const exact = exactItems.get(identity) ?? [];
            exact.push(item);
            exactItems.set(identity, exact);
        }
    }
    return (threadId, turnId, role, body, context) => {
        const { followingReply, legacyAssistantText, nativeAssistantItemId, nativeAssistantItemIds, nativeAssistantItems, storedBefore } = context;
        const key = messageKey(role, body);
        if (!key) return false;
        if (body.type === 'generated-image') {
            const identity = JSON.stringify([threadId, key]);
            const image = images.get(identity);
            if (!image || imageOwners.get(image.id) !== identity || (storedBefore !== undefined && image.storedAt >= storedBefore)) return false;
            images.delete(identity);
            return image.id;
        }
        const compaction = key === 'context_compacted';
        const legacyKey = role === 'agent' && body.type === 'message' && legacyAssistantText !== undefined
            ? `message:${normalizeStoredAgentString(legacyAssistantText)}` : undefined;
        const available = (item: StoredItem) => !item.used && (storedBefore === undefined || item.storedAt < storedBefore);
        const firstUnused = (scope: string | undefined, eligible: (item: StoredItem) => boolean) => {
            const exact = exactItems.get(JSON.stringify([threadId, scope, key]));
            const legacy = legacyKey ? exactItems.get(JSON.stringify([threadId, scope, legacyKey])) : undefined;
            const currentText = exact?.find(item => available(item) && eligible(item));
            const legacyText = legacy?.find(item => available(item) && eligible(item));
            return legacyText && (!currentText || legacyText.order < currentText.order) ? legacyText : currentText;
        };
        // Older notifications also used random display IDs. With no turn
        // scope, verify both item identity and text in this native thread.
        const identified = nativeAssistantItemId
            ? (turnId ? firstUnused(turnId, item => item.assistantItemId === nativeAssistantItemId) : undefined)
                ?? firstUnused(undefined, item => item.assistantItemId === nativeAssistantItemId && verifiedAssistantItem(item, nativeAssistantItems))
            : undefined;
        const matched = identified
            ?? firstUnused(turnId, item => !item.assistantItemId || (turnId !== undefined && !nativeAssistantItemIds?.has(item.assistantItemId)))
            ?? (typeof body.callId === 'string'
                ? exactItems.get(JSON.stringify([threadId, undefined, key]))?.find(available) : undefined);
        if (matched && !compaction) {
            matched.used = true;
            return true;
        }
        const sequence = sequences.get(threadId);
        if (!sequence) return false;
        let turn = sequence.turn;
        if (!turn || turn.id !== turnId) sequence.turn = turn = { id: turnId, index: sequence.index };
        while (sequence.items[turn.index]?.used) turn.index++;
        if (compaction) {
            const next = sequence.items[turn.index];
            const ordered = storedBefore === undefined && next?.key === key && (next.turnId === undefined
                ? turn.promptMatched === true : next.turnId === turnId);
            const boundary = ordered ? next : matched;
            if (!boundary) return false;
            boundary.used = true;
            if (ordered) {
                turn.index++;
                sequence.index = Math.max(sequence.index, turn.index);
            }
            return boundary.compactionId ?? true;
        }
        // Missing or unscoped legacy markers must not stop text alignment.
        let index = turn.index;
        while (sequence.items[index]?.used || sequence.items[index]?.key === 'context_compacted') index++;
        if (role === 'user' && typeof body.text === 'string') {
            let recoveryIndex = index;
            let afterFailure: number | undefined;
            while (storedBefore === undefined && (afterFailure = afterFailedSubmission(sequence, recoveryIndex, context.nativeClientIds)) !== undefined) {
                recoveryIndex = afterFailure;
            }
            // A transport failure can also follow native acceptance. Only
            // move past its submission with independent prompt/reply proof.
            const recovered = recoveryIndex === index ? undefined
                : consumeStoredPrompt(sequence, recoveryIndex, turnId, body.text, context, true);
            let matched = recovered ?? consumeStoredPrompt(sequence, index, turnId, body.text, context);
            // Leave ambiguous rows unclaimed. An independently proven
            // later prompt can still resume the ordered comparison.
            let nextPrompt = sequence.ambiguousPrompts.get(index);
            while (storedBefore === undefined && !matched && nextPrompt !== undefined) {
                matched = consumeStoredPrompt(sequence, nextPrompt, turnId, body.text, context, true);
                nextPrompt = sequence.ambiguousPrompts.get(nextPrompt);
            }
            turn.promptMatched = matched !== undefined;
            if (!matched) return false;
            // A known prompt can also recover its assistant segment when the
            // Hub's invocation order differs from the native turn order.
            turn.index = matched.end;
            sequence.index = Math.max(sequence.index, matched.end);
            return matched.storedLocalId ?? true;
        }
        if (turn.promptMatched === false) return false;
        const next = sequence.items[index];
        if (body.type === 'reasoning' && typeof body.message === 'string' && followingReply && next
            && matchesStoredReply(next, followingReply, turnId, nativeAssistantItems) && next.precedingReasoning
            && (storedBefore === undefined || (available(next) && (next.turnId !== undefined || verifiedAssistantItem(next, nativeAssistantItems))))) {
            const reasoningKey = legacyReasoningKey(body.message);
            // A plain row stores one string. CodexReasoning stores the
            // title and trimmed body in separate fields.
            const plainKey = legacyReasoningKey(normalizeStoredAgentString(body.message));
            const matched = next.precedingReasoning.find(candidate =>
                (candidate.key === reasoningKey || candidate.key === plainKey) && candidate.items.every(available));
            if (!matched) return false;
            for (const item of matched.items) item.used = true;
            return true;
        }
        if (storedBefore !== undefined || !next || (next.key !== key && next.key !== legacyKey) || next.turnId !== undefined
            || verifiedAssistantItem(next, nativeAssistantItems)) return false;
        next.used = true;
        turn.index = index + 1;
        sequence.index = Math.max(sequence.index, turn.index);
        return true;
    };
}
