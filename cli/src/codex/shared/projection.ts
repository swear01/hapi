import { CodexRoundDuration } from '../utils/roundDuration';
import { CodexGenerationLedger } from '../utils/codexGenerationLedger';
import { createHash } from 'node:crypto';
import type { ApiSessionClient } from '@/api/apiSession';
import { normalizeSessionDisplayTitle } from '@/agent/sessionDisplayRename';
import { registerGeneratedImageFromPath } from '@/modules/common/generatedImages';
import { AppServerEventConverter, extractItemText } from '../utils/appServerEventConverter';
import { codexAssistantText } from '../utils/assistantText';
import { record, string } from './gateway';
import { codexPlanProposalId } from './plan';
import { CodexCompactionSummaryLookup } from '../utils/codexCompactionSummary';
import { asyncQuestionReplies, asyncQuestionsForItem } from './asyncQuestions';
import type { HistoryAssistantText, HistoryPromptEvidence, MatchStoredHistory } from './historyBaseline';

export function inputText(input: unknown): string {
    if (!Array.isArray(input)) return '';
    return input.map(part => {
        const value = record(part);
        return string(value.text) ?? (value.type === 'mention' ? `@"${value.path}"` : value.type === 'skill' ? `$${value.name}`
            : value.type === 'localImage' ? `[Image: ${value.path}]` : value.type === 'image' ? '[Image]' : '');
    }).filter(Boolean).join('\n');
}

/** Hub-visible text for a native userMessage item: the exact display text
 *  `sendUserMessage` commits, so an empty result emits no hub row at all. */
export function userMessageDisplayText(item: Record<string, unknown>): string {
    const text = inputText(item.content);
    const replies = asyncQuestionReplies(text);
    return replies.length ? replies.map(reply => [reply.question, reply.answer].filter(Boolean).join('\n')).join('\n\n') : text;
}

function historyAssistantReply(turn: Record<string, unknown>, item: Record<string, unknown>): HistoryAssistantText | undefined {
    const id = string(item.id);
    if (!id || (turn.status === 'inProgress' && item.status !== 'completed')) return;
    const raw = extractItemText(item);
    if (!raw) return;
    const text = codexAssistantText(raw, item.phase);
    // Older launchers stored the same interim item with its footer.
    return text === raw ? { id, text } : { id, text, legacyText: raw };
}

function requestedTitle(item: Record<string, unknown>): string | undefined {
    if (item.type !== 'mcpToolCall' || item.server !== 'hapi' || item.tool !== 'change_title') return;
    return normalizeSessionDisplayTitle(string(record(item.arguments).title)) ?? undefined;
}

function successfulTitle(item: Record<string, unknown>, pending?: string): string | undefined {
    if (item.type !== 'mcpToolCall' || (item.status !== undefined && item.status !== 'completed')
        || item.error != null || item.result == null) return;
    const result = record(item.result);
    if ('Err' in result || result.isError === true || record(result.Ok).isError === true) return;
    return requestedTitle(item) ?? pending;
}

function metadataHasDisplayTitle(metadata: { name?: string; summary?: { text: string } } | null | undefined): boolean {
    return Boolean(metadata?.name?.trim() || metadata?.summary?.text?.trim());
}

/** `before` (Unix seconds, with fractions on new captures) bounds legacy matching. */
export type HistoryBaseline = {
    turns: Set<string>;
    messageIds: Set<string>;
    before: number;
    compactionIds?: Map<string, string>;
    imageIds?: Map<string, string>;
    promptIds?: Map<string, string>;
};
export type HistoryReplayScope = 'all' | 'latest' | 'none';
type SuppressHistoryMessage = (
    id: string, role: 'user' | 'agent', body: Record<string, unknown>, clientId?: string, nativeInput?: unknown
) => boolean | string;

function storedHistoryMatch(baseline: HistoryBaseline | undefined, id: string): boolean | string {
    if (!baseline?.messageIds.has(id)) return false;
    return baseline.compactionIds?.get(id) ?? baseline.imageIds?.get(id) ?? baseline.promptIds?.get(id) ?? true;
}

/** Canonical V2 stream only. Stable message IDs also deduplicate snapshot replay at the hub. */
export class SharedCodexProjection {
    private converter = new AppServerEventConverter();
    private readonly roundDuration = new CodexRoundDuration();
    private readonly generation = new CodexGenerationLedger();
    private readonly emitted = new Set<string>();
    private readonly turns = new Map<string, string>();
    private readonly turnModels = new Map<string, string>();
    // Unlike transcript emission, title side effects survive reset/replay.
    private readonly pendingTitles = new Map<string, string>();
    private readonly completedTitles = new Set<string>();
    private titleRevision = 0;
    private readonly compactionSummaries: CodexCompactionSummaryLookup;
    private summaryThread: unknown;
    private historyBaseline?: HistoryBaseline;
    constructor(private readonly session: ApiSessionClient, readonly threadId: string,
        private readonly committed: (id: string, content?: unknown) => Promise<void | Array<{ id: string; input: unknown }>>,
        private readonly parentThreadId?: string, private readonly readSummaryThread?: () => Promise<unknown>,
        private readonly observeItem?: (threadId: string, item: unknown) => void) {
        this.compactionSummaries = new CodexCompactionSummaryLookup(threadId);
        if (!parentThreadId) for (const [id, turn] of Object.entries(session.getMetadata()?.conversationHistoryTurns ?? {})) this.turns.set(id, turn);
    }

    turnFor(id: string): string | undefined { return this.turns.get(id); }
    reset(): void { this.converter = new AppServerEventConverter(); this.emitted.clear(); this.generation.reset(); }

    /**
     * Hub-only reconnect variant: replay final history with stable IDs, but
     * the native turn keeps running without a new turn/started, so the
     * active round's ledger identity, baseline and windows must survive.
     * Only an app-server reconnect may drop the ledger (reset), because the
     * resumed turn re-announces itself and re-measures from its own start.
     */
    resetAfterHubReconnect(): void { this.converter = new AppServerEventConverter(); this.emitted.clear(); }
    private send(body: Record<string, unknown>, key: string, suppress?: SuppressHistoryMessage): void {
        if (this.emitted.has(key)) return;
        this.emitted.add(key);
        const id = `codex:${this.threadId}:${key}`;
        if (suppress?.(id, 'agent', body)) return;
        this.session.sendAgentMessage(this.parentThreadId && !String(body.type).startsWith('agent-run-') ? {
            type: 'agent-run-trace', agentId: this.threadId, cardId: `codex-agent:${this.threadId}`, message: { ...body, id }, id,
            scope: { role: 'child', threadId: this.threadId, parentThreadId: this.parentThreadId }, scope_role: 'child'
        } : { ...body, id }, id);
    }

    private applyDisplayRename(title: string, revision: number): void {
        this.session.updateMetadata(metadata => {
            if (revision !== this.titleRevision || metadata.titleLocked) return metadata;
            const normalized = normalizeSessionDisplayTitle(title);
            if (!normalized || metadata.name?.trim() === normalized) return metadata;
            return { ...metadata, name: normalized };
        });
    }

    async notification(method: string, params: unknown, modelAtReceipt?: string, receivedAt = Date.now()): Promise<void> {
        const p = record(params);
        const item = record(p.item);
        if (!this.parentThreadId && p.threadId === this.threadId && string(item.id)) {
            const key = `${string(p.turnId) ?? 'thread'}:${item.id}`;
            if (!this.completedTitles.has(key)) {
                const title = requestedTitle(item);
                if (method === 'item/started' && title) this.pendingTitles.set(key, title);
                if (method === 'item/completed') {
                    const completedTitle = successfulTitle(item, this.pendingTitles.get(key));
                    this.pendingTitles.delete(key);
                    if (completedTitle) {
                        this.completedTitles.add(key);
                        const revision = ++this.titleRevision;
                        this.applyDisplayRename(completedTitle, revision);
                    }
                }
            }
        }
        await this.project(method, params, modelAtReceipt, false, receivedAt);
        if (p.threadId === this.threadId && !this.parentThreadId) {
            const turn = record(p.turn);
            const turnId = string(turn.id);
            if (method === 'turn/started') {
                this.roundDuration.start(turnId, receivedAt);
                this.generation.startTurn(turnId, receivedAt);
            }
            if (method === 'turn/completed') {
                const completed = turn.status === 'completed';
                const duration = this.roundDuration.finish(turnId, receivedAt, completed);
                const generation = this.generation.settle(turnId, receivedAt, completed);
                if (duration) this.send({ ...duration, ...(generation ?? {}) }, `duration:${turnId}`);
            }
        }
    }

    private async project(
        method: string, params: unknown, modelAtReceipt?: string, fromHistory = false, receivedAt = Date.now(),
        suppress?: SuppressHistoryMessage, captureOnly = false
    ): Promise<void> {
        if (method.startsWith('codex/event/')) return;
        const p = record(params);
        const item = record(p.item);
        const turnId = string(p.turnId) ?? string(record(p.turn).id);
        const send = (body: Record<string, unknown>, key: string) => {
            const payload = { ...body, ...(turnId ? { turn_id: turnId } : {}) };
            if (captureOnly) {
                suppress?.(`codex:${this.threadId}:${key}`, 'agent', payload);
            } else {
                this.send(payload, key, suppress);
            }
        };
        const asyncQuestions = asyncQuestionsForItem(this.threadId, item);
        if (asyncQuestions.length) {
            if (method === 'item/completed') {
                for (const question of asyncQuestions) {
                    send({ type: 'tool-call', name: 'request_user_input', callId: question.id, input: question.input }, question.id);
                }
                if (!captureOnly) this.observeItem?.(this.threadId, item);
            }
            return;
        }
        if (!captureOnly && method === 'item/completed') this.observeItem?.(this.threadId, item);
        // Settings may already describe the next turn by the time queued
        // notifications are projected. Never attribute usage to that model.
        if (turnId && method === 'turn/started' && modelAtReceipt && !this.turnModels.has(turnId)) {
            this.turnModels.set(turnId, modelAtReceipt);
        }
        if (turnId && method === 'model/rerouted' && string(p.toModel)) {
            this.turnModels.set(turnId, string(p.toModel)!);
        }
        const itemId = string(item.id) ?? string(p.itemId);
        if (!this.parentThreadId && (method === 'item/started' || method === 'item/completed') && item.type === 'userMessage') {
            const clientId = string(item.clientId ?? item.clientUserMessageId);
            const id = clientId ?? (itemId ? `codex:${this.threadId}:user:${itemId}` : undefined);
            if (id && captureOnly) {
                const displayText = userMessageDisplayText(item);
                if (displayText) suppress?.(id, 'user', { type: 'text', text: displayText }, clientId, item.content);
            } else if (id) {
                const aliases = await this.committed(id, item.content);
                for (const member of aliases ?? [{ id, input: item.content }]) {
                    const text = inputText(member.input);
                    const replies = asyncQuestionReplies(text);
                    const displayText = replies.length ? replies.map(reply => [reply.question, reply.answer].filter(Boolean).join('\n')).join('\n\n') : text;
                    const matched = displayText ? suppress?.(member.id, 'user', { type: 'text', text: displayText },
                        aliases ? member.id : clientId, member.input) : undefined;
                    if (displayText && !matched) {
                        this.session.sendUserMessage(displayText, undefined, member.id);
                    }
                    const hubId = typeof matched === 'string' ? matched : member.id;
                    const firstInTurn = turnId ? [...this.turns].find(([, value]) => value === turnId)?.[0] : undefined;
                    const replaced = turnId !== undefined && hubId !== member.id && this.turns.get(member.id) === turnId;
                    if (replaced) this.turns.delete(member.id);
                    if (turnId) this.turns.set(hubId, turnId);
                    const pointId = turnId && (!firstInTurn || firstInTurn === member.id || firstInTurn === hubId) ? hubId : undefined;
                    this.session.updateMetadata(metadata => {
                        const history = { ...metadata, conversationHistoryTurns: Object.fromEntries(this.turns) };
                        if (!pointId && !replaced) return history;
                        const points = { ...metadata.conversationHistoryPoints };
                        if (replaced) delete points[member.id];
                        if (pointId) points[pointId] = true;
                        return { ...history, conversationHistoryPoints: points };
                    });
                }
            }
        }
        if (this.parentThreadId && (method === 'turn/started' || method === 'turn/completed')) {
            send({ type: 'agent-run-update', agentId: this.threadId, cardId: `codex-agent:${this.threadId}`,
                status: method === 'turn/started' ? 'running' : record(p.turn).status === 'completed' ? 'completed' : 'failed'
            }, `lifecycle:${turnId}:${method}`);
        }
        const events = this.converter.handleNotification(method, params);
        // Only a live root-turn feed reaches the generation ledger: history
        // replays re-project old items, and child threads summarize nowhere.
        const liveRound = !fromHistory && !this.parentThreadId;
        for (const event of events) {
            if (liveRound) this.observeGenerationEvent(event, receivedAt);
            const callId = string(event.call_id);
            const key = `${turnId ?? 'thread'}:${itemId ?? callId ?? createHash('sha256').update(JSON.stringify(event)).digest('hex')}:${event.type}`;
            if (event.type === 'agent_message') send({ type: 'message', message: event.message }, key);
            else if (event.type === 'agent_reasoning') send({ type: 'reasoning', message: event.text }, key);
            else if (event.type === 'exec_command_begin' && callId) {
                send({ type: 'tool-call', name: 'CodexBash', callId, input: event }, key);
            } else if (event.type === 'exec_command_end' && callId) {
                const failed = ['failed', 'cancelled', 'canceled', 'declined', 'interrupted'].includes(String(event.status))
                    || (typeof event.exit_code === 'number' && event.exit_code !== 0)
                    || Boolean(event.error);
                send({ type: 'tool-call-result', callId, output: { ...event, stdout: event.output }, is_error: failed }, key);
            } else if (event.type === 'patch_apply_begin' && callId) {
                send({ type: 'tool-call', name: 'CodexPatch', callId, input: { changes: event.changes, auto_approved: event.auto_approved } }, key);
            } else if (event.type === 'patch_apply_end' && callId) {
                send({ type: 'tool-call-result', callId, output: { stdout: event.stdout, stderr: event.stderr, success: event.success } }, key);
            } else if (event.type === 'mcp_tool_call_begin' && callId) {
                const invocation = record(event.invocation);
                send({ type: 'tool-call', name: `mcp__${invocation.server}__${invocation.tool}`, callId, input: invocation.arguments ?? {} }, key);
            } else if (event.type === 'mcp_tool_call_end' && callId) {
                const result = record(event.result);
                send({ type: 'tool-call-result', callId, output: result.Ok ?? result.Err ?? event.result, is_error: 'Err' in result }, key);
            } else if (event.type === 'codex_tool_call_begin' && callId) {
                send({ type: 'tool-call', name: event.name, callId, input: event.input ?? event.arguments }, key);
            } else if (event.type === 'codex_tool_call_end' && callId) {
                send({ type: 'tool-call-result', callId, output: event.output, is_error: event.is_error }, key);
            } else if (event.type === 'compaction_started') {
                // History replay re-projects every completed item's start;
                // a finished compaction must not announce a live status.
                if (fromHistory) continue;
                if (this.parentThreadId) {
                    send({ type: 'compaction_started', statusText: '📦 Compaction started' }, key);
                } else {
                    // Status UI listens on session events; an agent message
                    // would render as a normal assistant bubble instead.
                    // Dedup is in-memory only (this.emitted set).
                    if (this.emitted.has(key)) continue;
                    this.emitted.add(key);
                    this.session.sendSessionEvent({ type: 'message', message: '📦 Compaction started' });
                }
            } else if (event.type === 'context_compacted') {
                const boundaryId = `codex:${this.threadId}:${key}`;
                const boundary = {
                    ...event, flavor: 'codex', scope: { role: 'parent', threadId: this.threadId }, scope_role: 'parent',
                    thread_id: this.threadId, ...(turnId ? { turn_id: turnId } : {}),
                };
                const stored = suppress ? suppress(boundaryId, 'agent', boundary)
                    : storedHistoryMatch(this.historyBaseline, boundaryId);
                if (captureOnly) continue;
                if (stored) this.emitted.add(key);
                if (stored === true) continue;
                if (!fromHistory && this.readSummaryThread) {
                    try { this.summaryThread = await this.readSummaryThread(); } catch { this.summaryThread = undefined; }
                }
                const compact = turnId && itemId ? await this.compactionSummaries.find(this.summaryThread, turnId, itemId, fromHistory ? { attempts: 1 } : undefined) : null;
                if (compact) {
                    // The summary has a stable delivery ID and names the
                    // existing boundary so the clients fold them together.
                    send({ type: 'compact-summary', ...compact, summary: compact.summary ?? '', compactionId: stored || boundaryId }, `${key}:summary`);
                } else if (!stored) {
                    this.send(boundary, key);
                }
            } else if (event.type === 'token_count' || event.type.startsWith('thread_goal_')) {
                const model = event.type === 'token_count' && turnId ? this.turnModels.get(turnId) : undefined;
                send({ ...event, ...(model ? { model } : {}), flavor: 'codex', scope: { role: 'parent', threadId: this.threadId }, scope_role: 'parent', thread_id: this.threadId }, key);
            } else if (event.type === 'proposed_plan' && turnId && itemId) {
                const planId = codexPlanProposalId(this.threadId, turnId, itemId);
                send({ type: 'tool-call', name: 'ExitPlanMode', callId: planId, input: { plan: event.plan } }, key);
                // A proposal is durable content, not a native approval request.
                send({ type: 'tool-call-result', callId: planId, output: null }, `${key}:result`);
            } else if (event.type === 'plan_update') {
                const callId = turnId ? `codex-plan-state:${turnId}` : 'codex-plan-state';
                send({ type: 'tool-call', name: 'update_plan', callId, input: { plan: event.plan, source: 'codex' } }, key);
                send({ type: 'tool-call-result', callId, output: { plan: event.plan, source: 'codex', status: 'updated' } }, `${key}:result`);
            } else if (event.type === 'generated_image' && typeof event.saved_path === 'string') {
                const messageId = `codex:${this.threadId}:${key}`;
                const sourceImageId = string(event.image_id);
                const stored = suppress ? suppress(messageId, 'agent', { type: 'generated-image', sourceImageId })
                    : storedHistoryMatch(this.historyBaseline, messageId);
                if (captureOnly || stored === true) continue;
                const image = await registerGeneratedImageFromPath({
                    path: event.saved_path,
                    id: stored || createHash('sha256').update(`${this.threadId}:${key}`).digest('hex'),
                    fileName: string(event.file_name),
                    preserveExisting: typeof stored === 'string',
                });
                if (stored) continue;
                if (image) send({ type: 'generated-image', imageId: image.id, fileName: image.fileName, mimeType: image.mimeType }, key);
            } else if (event.type === 'viewed_image' && !captureOnly && typeof event.path === 'string') {
                const image = await registerGeneratedImageFromPath({ path: event.path, id: createHash('sha256').update(`${this.threadId}:${key}`).digest('hex') });
                if (image) send({
                    type: 'generated-image', imageId: image.id, fileName: image.fileName, mimeType: image.mimeType,
                    source: { ingress: 'tool_result', flavor: 'codex', toolName: 'view_image', ...(callId ? { toolCallId: callId } : {}) }
                }, key);
            } else if (event.type === 'task_failed') {
                send({ type: 'message', message: `Codex error: ${event.error ?? event.message ?? 'Turn failed'}` }, key);
            }
        }
        if (item.type === 'collabAgentToolCall') {
            const states = record(item.agentsStates);
            for (const [agentId, state] of Object.entries(states)) {
                const status = string(record(state).status) ?? 'running';
                send({ type: 'agent-run-update', agentId, cardId: `codex-agent:${agentId}`,
                    status: status === 'completed' ? 'completed' : status === 'errored' ? 'failed' : 'running',
                    summary: record(state).message, input: item, scope: { role: 'child', threadId: agentId, parentThreadId: this.threadId }, scope_role: 'child', thread_id: agentId
                }, `agent:${agentId}:${itemId}:${method}:${JSON.stringify(state)}`);
            }
        }
    }

    /**
     * Feeds one converted live event into the generation ledger: tool item
     * lifecycles become excluded windows (Codex's own durations win), and
     * token usage updates the thread-cumulative output total.
     */
    private observeGenerationEvent(event: Record<string, unknown>, receivedAt: number): void {
        const callId = string(event.call_id);
        const positiveInt = (value: unknown): number | null => {
            const parsed = typeof value === 'number' && Number.isSafeInteger(value) ? value : null;
            return parsed !== null && parsed > 0 ? parsed : null;
        };
        switch (event.type) {
            case 'exec_command_begin':
            case 'mcp_tool_call_begin':
            case 'patch_apply_begin':
            case 'codex_tool_call_begin':
                if (callId) this.generation.beginTool(callId, positiveInt(event.started_at_ms) ?? receivedAt);
                return;
            case 'exec_command_end':
            case 'mcp_tool_call_end':
            case 'patch_apply_end':
            case 'codex_tool_call_end':
                if (callId) this.generation.endTool(callId, positiveInt(event.completed_at_ms) ?? receivedAt,
                    typeof event.duration_ms === 'number' ? event.duration_ms : undefined);
                return;
            case 'token_count': {
                const info = record(event.info);
                const total = record(info.total ?? info.totalTokenUsage ?? info.total_token_usage);
                const raw: unknown = total.outputTokens ?? total.output_tokens;
                const output = typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0 ? raw : null;
                if (output !== null) this.generation.noteTokenUsage(output);
                return;
            }
        }
    }

    /** The host's approval hooks: a wait for the user is not generation time. */
    beginUserWait(startedAt: number): (endedAt: number) => void {
        return this.generation.beginUserWait(startedAt);
    }

    /**
     * Seeds a thread this process created (thread/start) to zero cumulative
     * usage, making its first turn measurable. Call exactly once right
     * after the thread is created and before any turn: resumed and forked
     * threads must not be seeded, because their totals arrive through the
     * app-server's attach-time usage replay and already include inherited
     * history.
     */
    seedFreshUsage(): void {
        this.generation.noteTokenUsage(0);
    }

    async history(
        thread: unknown, baseline?: HistoryBaseline, matchStored?: MatchStoredHistory, replay: HistoryReplayScope = 'all'
    ): Promise<void> {
        this.historyBaseline = baseline ?? this.historyBaseline;
        if (record(thread).id === this.threadId) this.summaryThread = thread;
        const turns = record(thread).turns;
        if (!Array.isArray(turns)) return;
        const nativeClientIds = new Set<string>();
        const repeatedPrompts = new Set<string>();
        const promptEvidence = new Map<unknown, HistoryPromptEvidence>();
        const nativePrompts: HistoryPromptEvidence[] = [];
        const nativeAssistantItems = new Map<string, HistoryAssistantText | null>();
        if (matchStored) {
            const promptTurns = new Map<string, number>();
            for (const [turnIndex, value] of turns.entries()) {
                const turn = record(value);
                if (!Array.isArray(turn.items)) continue;
                const turnId = string(turn.id);
                const eligible = !(turnId && baseline?.turns.has(turnId))
                    && !(baseline && typeof turn.startedAt === 'number' && turn.startedAt > baseline.before);
                let evidence: HistoryPromptEvidence | undefined;
                for (const value of turn.items) {
                    const item = record(value);
                    if (item.type === 'agentMessage') {
                        const reply = historyAssistantReply(turn, item);
                        if (reply) {
                            nativeAssistantItems.set(reply.id, nativeAssistantItems.has(reply.id) ? null : reply);
                            evidence?.replies.push(reply);
                        }
                        continue;
                    }
                    if (this.parentThreadId || item.type !== 'userMessage') continue;
                    evidence = undefined;
                    const clientId = string(item.clientId ?? item.clientUserMessageId);
                    if (clientId) nativeClientIds.add(clientId);
                    const text = userMessageDisplayText(item);
                    if (!text) continue;
                    if (eligible) {
                        evidence = { text, input: item.content, replies: [], clientId, turnId };
                        promptEvidence.set(value, evidence);
                        nativePrompts.push(evidence);
                    }
                    const previousTurn = promptTurns.get(text);
                    if (previousTurn === undefined) promptTurns.set(text, turnIndex);
                    else if (previousTurn !== turnIndex) repeatedPrompts.add(text);
                }
            }
        }
        const titleRevision = this.titleRevision;
        let latestTitle: string | undefined;
        for (const [index, value] of turns.entries()) {
            const turn = record(value);
            const items = turn.items;
            if (!Array.isArray(items)) continue;
            const turnId = string(turn.id);
            const startedAt = typeof turn.startedAt === 'number' ? turn.startedAt : undefined;
            const skip = Boolean(turnId && baseline?.turns.has(turnId));
            const captureOnly = replay === 'none' || (replay === 'latest' && index < turns.length - 1);
            const followingReplies: Array<HistoryAssistantText | undefined> = [];
            const legacyReplies: Array<HistoryAssistantText | undefined> = [];
            const nativeAssistantItemIds = new Set<string>();
            if (matchStored && !skip) {
                let reply: HistoryAssistantText | undefined;
                for (let itemIndex = items.length - 1; itemIndex >= 0; itemIndex--) {
                    const item = record(items[itemIndex]);
                    if (item.type === 'reasoning') followingReplies[itemIndex] = reply;
                    else if (item.type === 'userMessage') reply = undefined;
                    else if (item.type === 'agentMessage') {
                        const id = string(item.id);
                        if (id) nativeAssistantItemIds.add(id);
                        reply = historyAssistantReply(turn, item);
                        if (reply?.legacyText !== undefined) legacyReplies[itemIndex] = reply;
                    }
                }
            }
            let itemIndex = 0;
            const suppress: SuppressHistoryMessage | undefined = baseline && ((id, role, body, clientId, nativeInput) => {
                const previous = storedHistoryMatch(baseline, id);
                if (previous) return previous;
                if (!matchStored || (startedAt !== undefined && startedAt > baseline.before)) return false;
                const item = record(items[itemIndex]);
                // Native turn times are in seconds. At the boundary, only
                // an identified Hub row already present at the cutoff counts.
                const storedBefore = startedAt !== undefined && Math.floor(startedAt) === Math.floor(baseline.before)
                    ? Math.round(baseline.before * 1_000) : undefined;
                const stored = matchStored(this.threadId, turnId, role, body, {
                    clientId, nativeClientIds, storedBefore, followingReply: followingReplies[itemIndex],
                    legacyAssistantText: legacyReplies[itemIndex]?.legacyText,
                    repeatedPrompt: role === 'user' && typeof body.text === 'string' && repeatedPrompts.has(body.text),
                    promptEvidence: promptEvidence.get(items[itemIndex]), nativeInput, nativePrompts,
                    nativeAssistantItemIds, nativeAssistantItems,
                    nativeAssistantItemId: body.type === 'message' && item.type === 'agentMessage' ? string(item.id) : undefined,
                });
                if (!stored) return false;
                baseline.messageIds.add(id);
                if (typeof stored === 'string' && (role !== 'user' || stored !== id)) {
                    const aliases = role === 'user' ? (baseline.promptIds ??= new Map())
                        : body.type === 'generated-image' ? (baseline.imageIds ??= new Map())
                            : (baseline.compactionIds ??= new Map());
                    aliases.set(id, stored);
                }
                return stored;
            });
            for (const [nativeItemIndex, item] of items.entries()) {
                itemIndex = nativeItemIndex;
                const params = { threadId: this.threadId, turnId: turn.id, item };
                const titleKey = `${string(turn.id) ?? 'thread'}:${record(item).id}`;
                const pendingTitle = requestedTitle(record(item));
                if (!captureOnly && !this.parentThreadId && string(record(item).id) && pendingTitle && !this.completedTitles.has(titleKey)) {
                    this.pendingTitles.set(titleKey, pendingTitle);
                }
                // Stored before stable ids: emit nothing, but keep title repair
                // and prove acceptance so a redelivered input never runs twice.
                const clientId = string(record(item).clientId ?? record(item).clientUserMessageId);
                if (!skip) await this.project('item/started', params, undefined, true, undefined, suppress, captureOnly);
                else if (!captureOnly && !this.parentThreadId && record(item).type === 'userMessage' && clientId) await this.committed(clientId);
                // Active snapshots can contain partial assistant text. Do not
                // settle it under the final stable id and suppress completion.
                if (turn.status !== 'inProgress' || record(item).status === 'completed' || record(item).type === 'userMessage'
                    || asyncQuestionsForItem(this.threadId, item).length > 0) {
                    if (!captureOnly && !this.parentThreadId) {
                        const title = successfulTitle(record(item));
                        if (title && string(record(item).id)) {
                            latestTitle = title;
                            this.completedTitles.add(titleKey);
                        }
                        this.pendingTitles.delete(titleKey);
                    }
                    if (!skip) {
                        await this.project('item/completed', params, undefined, true, undefined, suppress, captureOnly);
                        if (legacyReplies[itemIndex]?.text === '') {
                            // The current converter emits nothing for a footer-only item.
                            const id = `codex:${this.threadId}:${turnId ?? 'thread'}:${record(item).id}:agent_message`;
                            suppress?.(id, 'agent', { type: 'message', message: '' });
                        }
                    }
                }
            }
        }
        // Repair sessions created while remote title projection was missing.
        // Recheck inside the metadata lock: live updates may still be queued,
        // and a replay must never replace an existing or newer display title.
        if (latestTitle && titleRevision === this.titleRevision && !metadataHasDisplayTitle(this.session.getMetadata())) {
            const title = latestTitle;
            this.session.updateMetadata(metadata => {
                if (titleRevision !== this.titleRevision || metadataHasDisplayTitle(metadata)) {
                    return metadata;
                }
                const normalized = normalizeSessionDisplayTitle(title);
                if (!normalized) return metadata;
                return { ...metadata, name: normalized };
            });
        }
    }
}
