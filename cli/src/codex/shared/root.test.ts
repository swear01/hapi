import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ApiClient } from '@/api/api';
import type { ApiSessionClient } from '@/api/apiSession';
import type { AgentState, Metadata } from '@/api/types';
import type { SessionBootstrapResult } from '@/agent/sessionFactory';
import { clearGeneratedImages, getGeneratedImage } from '@/modules/common/generatedImages';
import { SharedCodexRoot, latestCompletedForkCutoff, legacyHistoryCapture, type RootHost } from './root';
import { codexPlanProposalId } from './plan';
import { AGENT_MESSAGE_PAYLOAD_TYPE, normalizeStoredAgentString, TRUNCATE_STRING_LIMIT } from '@hapi/protocol';
import { RPC_METHODS } from '@hapi/protocol/rpcMethods';
import { asyncQuestionsForItem } from './asyncQuestions';
import { CodexAppServerClient } from '../codexAppServerClient';
import { buildHapiMcpBridge } from '../utils/buildHapiMcpBridge';

type NativeTurn = { id: string; status: string; items: unknown[]; startedAt?: number };
type NativeRequest = { id: string | number; method: string; params: unknown };

vi.mock('../codexAppServerClient', () => ({
    CodexAppServerClient: class {
        initialized = false;
        thread = { id: 'thread', turns: [] as NativeTurn[], historyMode: undefined as 'paginated' | undefined };
        children: Record<string, NativeTurn[]> = {};
        failReads = false;
        failChildren = false;
        disconnectOnChildRead?: string;
        settings: Record<string, unknown> = { model: 'mock', collaborationMode: { mode: 'default' } };
        queue: Array<{ id: string; clientUserMessageId: unknown; input: unknown }> = [];
        notify?: (method: string, params: unknown) => void;
        abandoned?: () => void;
        serverRequest?: (request: NativeRequest) => void;
        responses: Array<{ id: string | number; result: unknown }> = [];
        setNotificationHandler(handler: typeof this.notify) { this.notify = handler; }
        setTransportAbandonedHandler(handler: (() => void) | null) { this.abandoned = handler ?? undefined; }
        setServerRequestHandler(handler: (request: NativeRequest) => void) { this.serverRequest = handler; }
        respond(id: string | number, result: unknown) { this.responses.push({ id, result }); }
        async connect() {}
        async initialize() { this.initialized = true; }
        isInitialized() { return this.initialized; }
        async disconnect() { this.initialized = false; }
        async request(method: string, params: Record<string, unknown> = {}) {
            const childId = typeof params.threadId === 'string' ? params.threadId : undefined;
            const child = childId ? this.children[childId] : undefined;
            if (method === 'thread/read' && params.includeTurns && this.failReads && !child) throw new Error('read failed');
            if (method === 'thread/read' && child && params.includeTurns && childId === this.disconnectOnChildRead) {
                this.initialized = false;
                this.abandoned?.();
                throw new Error('Shared Codex connection closed');
            }
            if (method === 'thread/read' && child && params.includeTurns && this.failChildren) throw new Error('child read failed');
            if ((method === 'thread/read' || method === 'thread/resume') && child) {
                return { thread: { id: childId, parentThreadId: 'thread', turns: structuredClone(child) } };
            }
            if (method === 'thread/read' || method === 'thread/resume') return { ...this.settings, thread: structuredClone(this.thread) };
            if (method === 'thread/turns/list') {
                const turns = [...this.thread.turns];
                const ordered = params.sortDirection === 'desc' ? turns.reverse() : turns;
                return { data: typeof params.limit === 'number' ? ordered.slice(0, params.limit) : ordered };
            }
            if (method === 'thread/list') return { data: Object.keys(this.children).map(id => ({ id, parentThreadId: 'thread' })) };
            if (method === 'thread/loaded/list') return { data: [] };
            if (method === 'thread/queue/list') return { data: this.queue };
            if (method === 'thread/settings/update') {
                this.settings = { ...this.settings, ...params };
                this.notify?.('thread/settings/updated', { threadId: 'thread', threadSettings: this.settings });
                return {};
            }
            if (method === 'thread/queue/update') {
                const entry = this.queue.find(item => item.id === params.queuedSubmissionId);
                if (!entry) throw new Error('queued submission not found');
                entry.input = params.input;
                return { queuedSubmission: entry };
            }
            if (method === 'thread/queue/add') {
                const entry = { id: `queued-${this.queue.length}`, clientUserMessageId: params.clientUserMessageId, input: params.input };
                this.queue.push(entry);
                return { queuedSubmission: entry };
            }
            throw new Error(`Unexpected request: ${method}`);
        }
    },
    isIndeterminateError: () => false
}));
vi.mock('../utils/buildHapiMcpBridge', () => ({ buildHapiMcpBridge: vi.fn(async () => ({
    mcpServers: {}, server: { stop() {} }
})) }));

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
    try { for (const cleanup of cleanups.splice(0)) await cleanup(); }
    finally { vi.useRealTimers(); }
});

type NativeSetup = {
    turns?: NativeTurn[]; children?: Record<string, NativeTurn[]>; historyMode?: 'paginated'; failReads?: boolean; failChildren?: boolean;
    disconnectOnChildRead?: string;
};
type StoredMessages = Awaited<ReturnType<ApiClient['getSessionMessages']>>;
/** What bootstrapping a pre-shared launcher row produces. */
const legacy = (): Partial<Metadata> => ({ codexSessionId: 'thread', ...legacyHistoryCapture({ path: '/repo', host: 'test', codexSessionId: 'thread' }) });

async function fixture(opts?: { hubArchived?: boolean; end?: RootHost['end']; create?: RootHost['create'];
    attached?: boolean; beforeSubscribe?: RootHost['beforeSubscribe']; validateHistory?: RootHost['validateHistory']; initialState?: AgentState;
    resumeSettings?: Record<string, unknown>; metadata?: Partial<Metadata>; native?: NativeSetup; bindMayFail?: boolean;
    storedMessages?: StoredMessages; duringStoredRead?: (reconnect: () => void) => Promise<void>;
    prepareDirectory?: (directory: string) => Promise<void> }) {
    const directory = await mkdtemp(join(tmpdir(), 'hapi-shared-root-'));
    let state: AgentState = opts?.initialState ?? { steeringActive: true };
    let metadata: Metadata = { path: directory, host: 'test', flavor: 'codex', ...opts?.metadata };
    if (opts?.attached) metadata.codexRuntime = { kind: 'attached', bindingId: '11111111-1111-4111-8111-111111111111', state: 'attached' };
    let reconnect: (() => void) | null = null;
    let userMessage: Parameters<ApiSessionClient['onUserMessage']>[0] | undefined;
    let retryMessage: Parameters<ApiSessionClient['onRetryQueuedMessage']>[0] | undefined;
    const updateState = vi.fn((fn: (value: AgentState) => AgentState) => { state = fn(state); });
    const rpc = new Map<string, (raw: unknown) => Promise<unknown>>();
    const send = vi.fn();
    const sendUser = vi.fn();
    const events = vi.fn();
    const consumed = vi.fn();
    const uncertain = vi.fn();
    const sessionReady = vi.fn();
    const hubArchivedListeners: Array<() => void> = [];
    const session = {
        sessionId: 'sid', getMetadata: () => metadata,
        hubArchived: opts?.hubArchived ?? false,
        updateMetadata: (fn: (value: Metadata) => Metadata) => { metadata = fn(metadata); },
        updateAgentState: updateState, keepAlive() {},
        onUserMessage: (callback: Parameters<ApiSessionClient['onUserMessage']>[0]) => { userMessage = callback; },
        onCancelQueuedMessage() {},
        onRetryQueuedMessage: (callback: Parameters<ApiSessionClient['onRetryQueuedMessage']>[0]) => { retryMessage = callback; },
        onReconnect: (fn: (() => void) | null) => { reconnect = fn; },
        on(event: string, listener: () => void) {
            if (event === 'hub-archived') hubArchivedListeners.push(listener);
        },
        rpcHandlerManager: { registerHandler: (name: string, handler: (raw: unknown) => Promise<unknown>) => rpc.set(name, handler) },
        sendSessionEvent: events, sendAgentMessage: send, emitSessionReady: sessionReady,
        sendUserMessage: sendUser, emitMessagesConsumed: consumed, emitSteerIndeterminate: uncertain, syncNativeQueuedMessage() {},
        sendSessionDeath() {}, async flush() {}, close() {}
    } as unknown as ApiSessionClient;
    const end = opts?.end ?? (async () => { throw new Error('Unexpected root archive'); });
    const api = { getSessionMessages: async () => {
        await opts?.duringStoredRead?.(() => reconnect?.());
        return opts?.storedMessages ?? [];
    } } as unknown as ApiClient;
    const root = new SharedCodexRoot({ session, api, sessionInfo: { agentState: state }, workingDirectory: directory, metadata } as SessionBootstrapResult, {
        directory, generation: 'test', endpoint: 'mock', settingsFor: () => undefined,
        create: opts?.create ?? (async () => { throw new Error('Unexpected root creation'); }),
        attached: opts?.attached, beforeSubscribe: opts?.beforeSubscribe, validateHistory: opts?.validateHistory,
        end
    } satisfies RootHost);
    cleanups.push(async () => { await root.close(false); await rm(directory, { recursive: true, force: true }); });
    await opts?.prepareDirectory?.(directory);
    await root.prepare();
    const native = root.client as unknown as {
        initialized: boolean;
        thread: { id: string; turns: NativeTurn[]; historyMode?: 'paginated' };
        children: Record<string, NativeTurn[]>;
        failReads: boolean;
        failChildren: boolean;
        disconnectOnChildRead?: string;
        queue: Array<{ id: string; clientUserMessageId: string; input: unknown }>;
        notify(method: string, params: unknown): void;
        abandoned(): void;
        serverRequest(request: NativeRequest): void;
        responses: Array<{ id: string | number; result: unknown }>;
    };
    native.thread.turns = opts?.native?.turns ?? [];
    native.thread.historyMode = opts?.native?.historyMode;
    native.children = opts?.native?.children ?? {};
    native.failReads = opts?.native?.failReads ?? false;
    native.failChildren = opts?.native?.failChildren ?? false;
    native.disconnectOnChildRead = opts?.native?.disconnectOnChildRead;
    let bindError: unknown;
    await root.bind('thread', { model: 'mock', thread: { turns: [] }, ...opts?.resumeSettings }, opts?.attached ?? false)
        .catch(error => {
            if (!opts?.bindMayFail) throw error;
            bindError = error;
        });
    return {
        session, root, native, rpc, send, sendUser, events, consumed, uncertain, sessionReady, bindError,
        ledger: async () => JSON.parse(await readFile(join(directory, 'sid.queue.json'), 'utf8')),
        retry: (id: string) => retryMessage?.(id),
        submit: (text: string, id: string) => userMessage?.({ role: 'user', content: { type: 'text', text } }, id), metadata: () => metadata, state: () => state, updateState,
        drain: () => (root as unknown as { notifications: Promise<void> }).notifications,
        reconnect: () => reconnect?.(),
        emitHubArchived: () => { for (const listener of hubArchivedListeners) listener(); },
        hubArchivedListenerCount: () => hubArchivedListeners.length,
        end,
    };
}

describe('shared root startup collaboration mode', () => {
    it.each(['default', 'plan'] as const)('keeps the reported %s mode without sending another update', async mode => {
        const f = await fixture({ resumeSettings: { collaborationMode: { mode } } });
        const request = vi.spyOn(f.root.client, 'request');
        await f.root.activate({ collaborationMode: mode });
        expect(request.mock.calls.some(([method]) => method === 'thread/settings/update')).toBe(false);
        expect(f.sessionReady).toHaveBeenCalledOnce();
    });

    it.each(['plan', null])('requests Default when the resume response reports %s', async mode => {
        const f = await fixture({ resumeSettings: { collaborationMode: mode ? { mode } : null } });
        const request = vi.spyOn(f.root.client, 'request');
        await f.root.activate({ collaborationMode: 'default' });
        expect(request).toHaveBeenCalledWith('thread/settings/update', expect.objectContaining({
            collaborationMode: expect.objectContaining({ mode: 'default' })
        }));
        expect(f.sessionReady).toHaveBeenCalledOnce();
    });
});

describe('legacy history baseline (#2086)', () => {
    function storedUser(seq: number, text: string, localId?: string): StoredMessages[number] {
        return { id: String(seq), seq, createdAt: 1, invokedAt: 1, localId,
            content: { role: 'user', content: { type: 'text', text } } };
    }

    function storedAgent(seq: number, text: string, options: { localId?: string; turnId?: string; childId?: string; itemId?: string } = {}): StoredMessages[number] {
        const message = { type: 'message', message: text, turn_id: options.turnId, id: options.itemId };
        const data = options.childId ? { type: 'agent-run-trace', agentId: options.childId, message } : message;
        return { id: String(seq), seq, createdAt: 1, invokedAt: 1, localId: options.localId ?? null,
            content: { role: 'agent', content: { type: AGENT_MESSAGE_PAYLOAD_TYPE, data } } };
    }

    it('does not replay turns stored before stable ids, then replays a later turn with the same text', async () => {
        const text = 'stored without local id';
        const old = { id: 'old', status: 'completed', items: [{ id: 'a', type: 'agentMessage', text }] };
        const offline = { id: 'offline', status: 'completed', items: [{ id: 'b', type: 'agentMessage', text }] };
        const f = await fixture({ metadata: legacy(), native: { turns: [old, offline] },
            storedMessages: [storedAgent(1, text, { turnId: 'old' })] });
        expect(f.send.mock.calls.map(([, localId]) => localId)).toEqual(['codex:thread:offline:b:agent_message']);
        expect(f.metadata().codexHistoryBaseline).toMatchObject({ messageIds: ['codex:thread:old:a:agent_message'], pending: [] });
        f.native.thread.turns.push({ id: 'new', status: 'completed', items: [{ id: 'c', type: 'agentMessage', text }] });
        await f.root.refresh();
        expect(f.send.mock.calls.map(([body]) => body.message)).toEqual([text, text]);
    });

    it.each([true, false])('requires pre-cutoff native identity in the bootstrap second (precise=%s)', async precise => {
        const startedAt = 1_700_000_000;
        const captureAt = startedAt * 1_000 + 500;
        const now = vi.spyOn(Date, 'now').mockReturnValue(captureAt);
        const metadata = legacy();
        now.mockRestore();
        const baseline = metadata.codexHistoryBaseline!;
        if (!precise) baseline.before = startedAt;
        const beforeAt = precise ? captureAt - 100 : startedAt * 1_000 - 100;
        const afterAt = captureAt + 100;
        const turns = ['pre-bind', 'unscoped', 'post-bind'].map(id => ({
            id, startedAt, status: 'completed', items: [
                { id: `${id}-u`, type: 'userMessage', clientId: id === 'unscoped' ? undefined : `${id}-input`,
                    content: [{ type: 'text', text: `${id} prompt` }] },
                { id: `${id}-a`, type: 'agentMessage', text: `${id} reply` },
            ],
        }));
        const f = await fixture({ metadata, native: { turns }, storedMessages: [
            { ...storedUser(1, 'pre-bind prompt', 'pre-bind-input'), createdAt: beforeAt, invokedAt: beforeAt },
            { ...storedAgent(2, 'pre-bind reply', { itemId: 'pre-bind-a' }), createdAt: beforeAt + 1, invokedAt: null },
            { ...storedUser(3, 'unscoped prompt'), createdAt: beforeAt + 2, invokedAt: beforeAt + 2 },
            { ...storedAgent(4, 'unscoped reply'), createdAt: beforeAt + 3, invokedAt: null },
            { ...storedUser(5, 'post-bind prompt', 'post-bind-input'), createdAt: beforeAt + 4, invokedAt: afterAt },
            { ...storedAgent(6, 'post-bind reply', { turnId: 'post-bind', itemId: 'post-bind-a' }), createdAt: afterAt + 1, invokedAt: null },
        ] });

        expect(f.metadata().codexHistoryBaseline).toMatchObject({
            before: precise ? captureAt / 1_000 : startedAt,
            messageIds: ['pre-bind-input', 'codex:thread:pre-bind:pre-bind-a:agent_message'],
        });
        expect(new Set(f.sendUser.mock.calls.map(([, , id]) => id))).toEqual(new Set([
            'codex:thread:user:unscoped-u', 'post-bind-input',
        ]));
        expect(f.send.mock.calls.map(([, id]) => id)).toEqual([
            'codex:thread:unscoped:unscoped-a:agent_message', 'codex:thread:post-bind:post-bind-a:agent_message',
        ]);
    });

    it.each([
        { storedId: 'second', turnId: 'turn', missing: 'first', preserved: 'second' },
        { storedId: 'second', turnId: undefined, missing: 'first', preserved: 'second' },
        { storedId: '88249229-767e-43d7-af3a-c632c6569201', turnId: 'turn', missing: 'second', preserved: 'first' },
    ])('reserves identical assistant replies only for a verified native item ID ($storedId, $turnId)',
        async ({ storedId, turnId, missing, preserved }) => {
        const text = 'Same reply';
        const turn: NativeTurn = { id: 'turn', status: 'completed', items: [
            { id: 'first', type: 'agentMessage', text },
            { id: 'second', type: 'agentMessage', text },
        ] };
        const f = await fixture({ metadata: legacy(), native: { turns: [turn] },
            storedMessages: [storedAgent(1, text, { turnId, itemId: storedId })] });

        expect(f.send.mock.calls.map(([, id]) => id)).toEqual([`codex:thread:turn:${missing}:agent_message`]);
        expect(f.metadata().codexHistoryBaseline?.messageIds).toEqual([`codex:thread:turn:${preserved}:agent_message`]);
    });

    it.each([undefined, 'stored-reply'])('uses identity to distinguish complete repeated turns with assistant item %s', async itemId => {
        const turns = ['offline', 'stored', 'later'].map(id => ({
            id, status: 'completed', items: [
                { id: `${id}-input`, type: 'userMessage', content: [{ type: 'text', text: id === 'later' ? 'follow-up' : 'repeat' }] },
                { id: `${id}-reply`, type: 'agentMessage', text: id === 'later' ? 'continued' : 'same reply' },
            ],
        }));
        const f = await fixture({ metadata: legacy(), native: { turns }, storedMessages: [
            storedUser(1, 'repeat', 'legacy-repeat'), storedAgent(2, 'same reply', { itemId }),
            storedUser(3, 'follow-up', 'legacy-follow-up'), storedAgent(4, 'continued'),
        ] });

        expect(new Set(f.sendUser.mock.calls.map(([, , id]) => id))).toEqual(new Set([
            'codex:thread:user:offline-input', ...(itemId ? [] : ['codex:thread:user:stored-input']),
        ]));
        expect(f.send.mock.calls.map(([, id]) => id)).toEqual([
            'codex:thread:offline:offline-reply:agent_message', ...(itemId ? [] : ['codex:thread:stored:stored-reply:agent_message']),
        ]);
        expect(f.metadata().codexHistoryBaseline?.promptIds).toEqual({
            ...(itemId ? { 'codex:thread:user:stored-input': 'legacy-repeat' } : {}),
            'codex:thread:user:later-input': 'legacy-follow-up',
        });
    });

    it.each([undefined, null, 1])('replays a repeated native suffix with import label %s during reconnect', async (codexImportedAt) => {
        const turns = ['imported', 'native'].map(id => ({ id, status: 'completed', items: [
            { id: `${id}-user`, type: 'userMessage', content: [{ type: 'text', text: 'again' }] },
            { id: `${id}-agent`, type: 'agentMessage', text: 'same reply' }
        ] }));
        const storedMessages = [
            storedUser(1, 'again', 'codex-desktop:thread:0'),
            storedAgent(2, 'same reply', { localId: 'codex-desktop:thread:1' })
        ];
        const f = await fixture({ metadata: { ...legacy(), codexImportedAt }, native: { turns }, storedMessages,
            duringStoredRead: async (reconnect) => { reconnect(); await new Promise<void>(resolve => setImmediate(resolve)); } });
        expect(f.metadata().codexHistoryBaseline).toMatchObject({
            messageIds: ['codex:thread:user:imported-user', 'codex:thread:imported:imported-agent:agent_message'], pending: []
        });
        expect(new Set(f.sendUser.mock.calls.map(([, , localId]) => localId))).toEqual(new Set(['codex:thread:user:native-user']));
        const nativeReply = 'codex:thread:native:native-agent:agent_message';
        expect(f.send.mock.calls.map(([, localId]) => localId)).toEqual([nativeReply, nativeReply]);
    });

    it('matches imported rows on both sides of an interrupted turn and replays its unmatched output', async () => {
        const turns: NativeTurn[] = [
            { id: 'stopped', status: 'interrupted', items: [
                { id: 'stopped-user', type: 'userMessage', content: [{ type: 'text', text: 'before' }] },
                { id: 'stored', type: 'agentMessage', text: 'stored answer' },
                { id: 'missing', type: 'agentMessage', text: 'not stored' }
            ] },
            { id: 'later', status: 'completed', items: [
                { id: 'later-user', type: 'userMessage', content: [{ type: 'text', text: 'after' }] },
                { id: 'later-agent', type: 'agentMessage', text: 'later answer' }
            ] }
        ];
        const storedMessages = [
            storedUser(1, 'before', 'codex-desktop:thread:0'),
            storedAgent(2, 'stored answer', { localId: 'codex-desktop:thread:1' }),
            storedUser(3, 'after', 'codex-desktop:thread:2'),
            storedAgent(4, 'later answer', { localId: 'codex-desktop:thread:3' })
        ];
        const f = await fixture({ metadata: legacy(), native: { turns }, storedMessages });
        expect(f.sendUser).not.toHaveBeenCalled();
        expect(f.send.mock.calls.map(([, localId]) => localId)).toEqual(['codex:thread:stopped:missing:agent_message']);
        expect(f.metadata().codexHistoryBaseline?.messageIds).toEqual([
            'codex:thread:user:stopped-user', 'codex:thread:stopped:stored:agent_message',
            'codex:thread:user:later-user', 'codex:thread:later:later-agent:agent_message'
        ]);
    });

    it('matches queued inputs in invocation order', async () => {
        const f = await fixture({ metadata: legacy(), storedMessages: [
            { ...storedUser(1, 'first input'), createdAt: 10, invokedAt: 11 },
            { ...storedUser(2, 'queued input'), createdAt: 20, invokedAt: 40 },
            { ...storedAgent(3, 'first reply'), createdAt: 30, invokedAt: null },
            { ...storedAgent(4, 'second reply'), createdAt: 50, invokedAt: null },
        ], native: { turns: [
            { id: 'first', status: 'completed', items: [
                { id: 'u1', type: 'userMessage', content: [{ type: 'text', text: 'first input' }] },
                { id: 'a1', type: 'agentMessage', text: 'first reply' },
            ] },
            { id: 'second', status: 'completed', items: [
                { id: 'u2', type: 'userMessage', content: [{ type: 'text', text: 'queued input' }] },
                { id: 'a2', type: 'agentMessage', text: 'second reply' },
            ] },
        ] } });
        expect(f.sendUser).not.toHaveBeenCalled();
        expect(f.send).not.toHaveBeenCalled();
        expect(f.metadata().codexHistoryBaseline?.messageIds).toEqual([
            'codex:thread:user:u1', 'codex:thread:first:a1:agent_message',
            'codex:thread:user:u2', 'codex:thread:second:a2:agent_message',
        ]);
    });

    it.each([
        { status: 'Process exited unexpectedly', reply: 'Completed', recovers: true },
        { status: 'Aborted by user', reply: 'Completed', recovers: false },
        { status: 'Process exited unexpectedly', reply: 'Conflicting reply', recovers: false },
    ])('matches after a failed legacy start only with corroborating evidence ($status, $reply)', async ({ status, reply, recovers }) => {
        const turns = ['before', 'successful', 'follow-up'].map((id, index) => ({
            id, status: 'completed', items: [
                { id: `${id}-input`, type: 'userMessage', content: [{ type: 'text', text: id }] },
                { id: `${id}-reply`, type: 'agentMessage', text: ['Before reply', reply, 'Follow-up reply'][index] },
            ],
        }));
        const f = await fixture({ metadata: legacy(), native: { turns }, storedMessages: [
            { ...storedUser(1, 'before', 'legacy-before'), createdAt: 10, invokedAt: 11 },
            { ...storedAgent(2, 'Before reply'), createdAt: 20, invokedAt: null },
            { ...storedUser(3, 'Rejected first submission', 'legacy-rejected-one'), createdAt: 24, invokedAt: 31 },
            { ...storedUser(4, 'Rejected second submission', 'legacy-rejected-two'), createdAt: 25, invokedAt: 31 },
            { ...storedUser(5, 'successful', 'legacy-success'), createdAt: 29, invokedAt: 50 },
            { id: '6', seq: 6, localId: null, createdAt: 40, invokedAt: null,
                content: { role: 'agent', content: { type: 'event', data: { type: 'message', message: status } } } },
            { ...storedAgent(7, 'Completed'), createdAt: 60, invokedAt: null },
            { ...storedUser(8, 'follow-up', 'legacy-follow-up'), createdAt: 65, invokedAt: 70 },
            { ...storedAgent(9, 'Follow-up reply'), createdAt: 80, invokedAt: null },
        ] });

        expect(f.metadata().codexHistoryBaseline?.promptIds).toEqual({
            'codex:thread:user:before-input': 'legacy-before',
            ...(recovers ? {
                'codex:thread:user:successful-input': 'legacy-success',
                'codex:thread:user:follow-up-input': 'legacy-follow-up',
            } : {}),
        });
        expect(new Set(f.sendUser.mock.calls.map(([, , id]) => id))).toEqual(new Set(recovers ? [] : [
            'codex:thread:user:successful-input', 'codex:thread:user:follow-up-input',
        ]));
        expect(f.send.mock.calls.map(([, id]) => id)).toEqual(recovers ? [] : [
            'codex:thread:successful:successful-reply:agent_message',
            'codex:thread:follow-up:follow-up-reply:agent_message',
        ]);
    });

    it.each(['native client ID', 'stored turn link'] as const)('reserves a repeated web turn by its %s', async (identity) => {
        const turnLink = identity === 'stored turn link' ? { 'web-prompt': 'web' } : undefined;
        const turns = ['native', 'web', 'unmatched'].map(id => ({
            id, status: 'completed', items: [
                { id: `${id}-user`, type: 'userMessage',
                    ...(id === 'web' && !turnLink ? { clientId: 'web-prompt' } : {}),
                    content: [{ type: 'text', text: 'same question' }] },
                { id: `${id}-reply`, type: 'agentMessage', text: 'same reply' },
            ],
        }));
        const f = await fixture({ metadata: { ...legacy(), conversationHistoryTurns: turnLink }, native: { turns },
            storedMessages: [storedUser(1, 'same question', 'web-prompt'), storedAgent(2, 'same reply')] });

        expect(new Set(f.sendUser.mock.calls.map(([, , id]) => id))).toEqual(new Set([
            'codex:thread:user:native-user', 'codex:thread:user:unmatched-user',
        ]));
        expect(f.send.mock.calls.map(([, id]) => id)).toEqual([
            'codex:thread:native:native-reply:agent_message',
            'codex:thread:unmatched:unmatched-reply:agent_message',
        ]);
        expect(f.metadata().codexHistoryBaseline?.messageIds).toEqual([
            turnLink ? 'codex:thread:user:web-user' : 'web-prompt', 'codex:thread:web:web-reply:agent_message',
        ]);
    });

    it.each(['commentary', 'final'] as const)('finds the stored turn among repeated ID-less prompts using its %s', async difference => {
        const progress = (id: string) => difference === 'commentary' ? `${id} progress` : 'Working…';
        const final = (id: string) => difference === 'final' ? `${id} final` : 'Same final reply';
        const turns = ['earlier-offline', 'stored', 'later-offline'].map(id => ({
            id, status: 'completed', items: [
                { id: `${id}-input`, type: 'userMessage', content: [{ type: 'text', text: 'same prompt' }] },
                { id: `${id}-progress`, type: 'agentMessage', phase: 'commentary', text: progress(id) },
                { id: `${id}-final`, type: 'agentMessage', phase: 'final_answer', text: final(id) },
            ],
        }));
        const f = await fixture({ metadata: legacy(), native: { turns }, storedMessages: [
            storedUser(1, 'same prompt', 'legacy-prompt'), storedAgent(2, progress('stored')), storedAgent(3, final('stored')),
        ] });

        expect(new Set(f.sendUser.mock.calls.map(([, , id]) => id))).toEqual(new Set([
            'codex:thread:user:earlier-offline-input', 'codex:thread:user:later-offline-input',
        ]));
        expect(f.send.mock.calls.map(([, id]) => id)).toEqual([
            'codex:thread:earlier-offline:earlier-offline-progress:agent_message',
            'codex:thread:earlier-offline:earlier-offline-final:agent_message',
            'codex:thread:later-offline:later-offline-progress:agent_message',
            'codex:thread:later-offline:later-offline-final:agent_message',
        ]);
        expect(f.metadata().codexHistoryBaseline?.promptIds).toEqual({ 'codex:thread:user:stored-input': 'legacy-prompt' });
    });

    it.each([
        { otherReply: 'Offline final', otherClientId: undefined, hasStoredReply: true, unique: true, followUp: 'Continued' },
        { otherReply: 'Stored final', otherClientId: 'other-native-id', hasStoredReply: true, unique: true, followUp: 'Continued' },
        { otherReply: 'Stored final', otherClientId: undefined, hasStoredReply: true, unique: false, followUp: 'Continued' },
        { otherReply: 'Stored final', otherClientId: undefined, hasStoredReply: true, unique: false, followUp: 'Different reply' },
        { otherReply: 'Offline final', otherClientId: undefined, hasStoredReply: false, unique: false, followUp: 'Continued' },
        { otherReply: 'Offline final', otherClientId: undefined, hasStoredReply: false, unique: false, followUp: 'Different reply' },
    ])('reconciles independently proven turns around a repeated prompt ($otherReply, $otherClientId, stored reply=$hasStoredReply, $followUp)',
        async ({ otherReply, otherClientId, hasStoredReply, unique, followUp }) => {
            const repeated = (id: string, reply: string, clientId?: string): NativeTurn => ({
                id, status: 'completed', items: [
                    { id: `${id}-input`, type: 'userMessage', clientId, content: [{ type: 'text', text: 'repeat' }] },
                    { id: `${id}-progress`, type: 'agentMessage', phase: 'commentary', text: `${id} progress` },
                    { id: `${id}-reply`, type: 'agentMessage', phase: 'final_answer', text: reply },
                ],
            });
            const turns: NativeTurn[] = [repeated('stored', 'Stored final'), repeated('other', otherReply, otherClientId), {
                id: 'follow-up', status: 'completed', items: [
                    { id: 'follow-up-input', type: 'userMessage', content: [{ type: 'text', text: 'continue' }] },
                    { id: 'follow-up-reply', type: 'agentMessage', text: followUp },
                ],
            }];
            const f = await fixture({ metadata: legacy(), native: { turns }, storedMessages: [
                storedUser(1, 'repeat', 'legacy-prompt'),
                ...(hasStoredReply ? [storedAgent(2, 'Stored final')] : []),
                storedUser(3, 'continue', 'legacy-follow-up'), storedAgent(4, 'Continued'),
            ] });

            const preserveFollowUp = followUp === 'Continued';
            expect(new Set(f.sendUser.mock.calls.map(([, , id]) => id))).toEqual(new Set([
                ...(unique ? [] : ['codex:thread:user:stored-input']),
                otherClientId ?? 'codex:thread:user:other-input',
                ...(preserveFollowUp ? [] : ['codex:thread:user:follow-up-input']),
            ]));
            expect(f.send.mock.calls.map(([, id]) => id)).toEqual([
                'codex:thread:stored:stored-progress:agent_message',
                ...(unique ? [] : ['codex:thread:stored:stored-reply:agent_message']),
                'codex:thread:other:other-progress:agent_message',
                'codex:thread:other:other-reply:agent_message',
                ...(preserveFollowUp ? [] : ['codex:thread:follow-up:follow-up-reply:agent_message']),
            ]);
            expect(f.metadata().codexHistoryBaseline?.promptIds).toEqual(unique || preserveFollowUp ? {
                ...(unique ? { 'codex:thread:user:stored-input': 'legacy-prompt' } : {}),
                ...(preserveFollowUp ? { 'codex:thread:user:follow-up-input': 'legacy-follow-up' } : {}),
            } : undefined);
        });

    it('matches the legacy inline file mention through its native text and mention parts', async () => {
        const prompt = 'Inspect @"src/index.ts" please';
        const turns: NativeTurn[] = [
            { id: 'literal', status: 'completed', items: [
                { id: 'literal-input', type: 'userMessage', content: [{ type: 'text', text: prompt }] },
                { id: 'literal-reply', type: 'agentMessage', text: 'File inspected' },
            ] },
            { id: 'mentioned', status: 'completed', items: [
                { id: 'mention-input', type: 'userMessage', content: [
                    { type: 'text', text: 'Inspect ' },
                    { type: 'mention', path: 'src/index.ts', name: 'index.ts' },
                    { type: 'text', text: ' please' },
                ] },
                { id: 'mention-reply', type: 'agentMessage', text: 'File inspected' },
            ] },
            { id: 'later', status: 'completed', items: [
                { id: 'later-input', type: 'userMessage', content: [{ type: 'text', text: 'follow-up' }] },
                { id: 'later-reply', type: 'agentMessage', text: 'Follow-up answered' },
            ] },
        ];
        const f = await fixture({ metadata: legacy(), native: { turns }, storedMessages: [
            storedUser(1, prompt, 'legacy-mention'), storedAgent(2, 'File inspected'),
            storedUser(3, 'follow-up', 'legacy-later'), storedAgent(4, 'Follow-up answered'),
        ] });

        expect(new Set(f.sendUser.mock.calls.map(([, , id]) => id))).toEqual(new Set(['codex:thread:user:literal-input']));
        expect(f.send.mock.calls.map(([, id]) => id)).toEqual(['codex:thread:literal:literal-reply:agent_message']);
        expect(f.metadata().codexHistoryBaseline?.promptIds).toEqual({
            'codex:thread:user:mention-input': 'legacy-mention',
            'codex:thread:user:later-input': 'legacy-later',
        });
    });

    it.each(['', ' beta'] as const)('matches an expanded legacy project command with historical arguments %j', async argument => {
        const expansion = 'Historical project command';
        const text = argument ? `${expansion}\n\nUser arguments: ${argument.trim()}` : expansion;
        const turns: NativeTurn[] = [
            { id: 'offline', status: 'completed', items: [
                { id: 'offline-input', type: 'userMessage', content: [{ type: 'text', text: 'other prompt' }] },
                { id: 'offline-reply', type: 'agentMessage', text: 'Other reply' },
            ] },
            { id: 'expanded', status: 'completed', items: [
                { id: 'expanded-input', type: 'userMessage', content: [{ type: 'text', text }] },
                { id: 'expanded-reply', type: 'agentMessage', text: 'Historical command completed' },
            ] },
            { id: 'later', status: 'completed', items: [
                { id: 'later-input', type: 'userMessage', content: [{ type: 'text', text: 'follow-up' }] },
                { id: 'later-reply', type: 'agentMessage', text: 'Follow-up answered' },
            ] },
        ];
        const f = await fixture({ metadata: legacy(), native: { turns }, prepareDirectory: async directory => {
            const commands = join(directory, '.codex', 'prompts');
            await mkdir(commands, { recursive: true });
            await writeFile(join(commands, 'project-check.md'), 'Current project command with different instructions');
        }, storedMessages: [
            { ...storedUser(1, `/project-check${argument}`, 'legacy-command'), createdAt: 10, invokedAt: 30 },
            { ...storedAgent(2, 'Expanded /project-check'), createdAt: 20, invokedAt: null },
            { ...storedAgent(3, 'Historical command completed'), createdAt: 40, invokedAt: null },
            { ...storedUser(4, 'follow-up', 'legacy-later'), createdAt: 50, invokedAt: 55 },
            { ...storedAgent(5, 'Follow-up answered'), createdAt: 60, invokedAt: null },
        ] });

        expect(new Set(f.sendUser.mock.calls.map(([, , id]) => id))).toEqual(new Set(['codex:thread:user:offline-input']));
        expect(f.send.mock.calls.map(([, id]) => id)).toEqual(['codex:thread:offline:offline-reply:agent_message']);
        expect(f.metadata().codexHistoryBaseline?.promptIds).toEqual({
            'codex:thread:user:expanded-input': 'legacy-command',
            'codex:thread:user:later-input': 'legacy-later',
        });
    });

    it.each([
        { otherArgument: 'alpha', otherCommentary: 'Other progress', unique: true },
        { otherArgument: 'alpha', otherCommentary: 'Stored progress', unique: true },
        { otherArgument: 'beta', otherCommentary: 'Other progress', unique: true },
        { otherArgument: 'beta', otherCommentary: 'Stored progress', unique: false },
    ])('checks complete expansion evidence when final replies match ($otherArgument, $otherCommentary)',
        async ({ otherArgument, otherCommentary, unique }) => {
            const expanded = (id: string, argument: string, commentary: string): NativeTurn => ({
                id, status: 'completed', items: [
                    { id: `${id}-input`, type: 'userMessage',
                        content: [{ type: 'text', text: `Historical body\n\nUser arguments: ${argument}` }] },
                    { id: `${id}-progress`, type: 'agentMessage', phase: 'commentary', text: commentary },
                    { id: `${id}-reply`, type: 'agentMessage', phase: 'final_answer', text: 'Done' },
                ],
            });
            const turns: NativeTurn[] = [expanded('offline', otherArgument, otherCommentary),
                expanded('stored', 'beta', 'Stored progress'),
                { id: 'follow-up', status: 'completed', items: [
                    { id: 'follow-up-input', type: 'userMessage', content: [{ type: 'text', text: 'continue' }] },
                    { id: 'follow-up-reply', type: 'agentMessage', text: 'Continued' },
                ] },
            ];
            const f = await fixture({ metadata: legacy(), native: { turns }, storedMessages: [
                { ...storedUser(1, '/project-check beta', 'legacy-command'), createdAt: 10, invokedAt: 30 },
                { ...storedAgent(2, 'Expanded /project-check'), createdAt: 20, invokedAt: null },
                { ...storedAgent(3, 'Stored progress'), createdAt: 35, invokedAt: null },
                { ...storedAgent(4, 'Done'), createdAt: 40, invokedAt: null },
                { ...storedUser(5, 'continue', 'legacy-follow-up'), createdAt: 50, invokedAt: 55 },
                { ...storedAgent(6, 'Continued'), createdAt: 60, invokedAt: null },
            ] });

            expect(new Set(f.sendUser.mock.calls.map(([, , id]) => id))).toEqual(new Set([
                'codex:thread:user:offline-input',
                ...(unique ? [] : ['codex:thread:user:stored-input']),
            ]));
            expect(f.send.mock.calls.map(([, id]) => id)).toEqual([
                'codex:thread:offline:offline-progress:agent_message', 'codex:thread:offline:offline-reply:agent_message',
                ...(unique ? [] : ['codex:thread:stored:stored-progress:agent_message', 'codex:thread:stored:stored-reply:agent_message']),
            ]);
            expect(f.metadata().codexHistoryBaseline?.promptIds).toEqual({
                ...(unique ? { 'codex:thread:user:stored-input': 'legacy-command' } : {}),
                'codex:thread:user:follow-up-input': 'legacy-follow-up',
            });
        });

    it.each([true, false])('uses the first client ID and exact text for a legacy batch (shared ACK=%s)', async (sharedAck) => {
        const turn = (id: string, text: string, reply: string, clientId: string): NativeTurn => ({
            id, status: 'completed', items: [
                { id: `${id}-u`, type: 'userMessage', clientId, content: [{ type: 'text', text }] },
                { id: `${id}-a`, type: 'agentMessage', text: reply },
            ],
        });
        const f = await fixture({ metadata: legacy(), storedMessages: [
            { ...storedUser(1, 'initial question', 'initial-id'), createdAt: 10, invokedAt: 11 },
            { ...storedUser(2, 'one', 'batch-first'), createdAt: 20, invokedAt: 40 },
            { ...storedUser(3, 'two\nmore', 'batch-second'), createdAt: 21, invokedAt: sharedAck ? 40 : 41 },
            { ...storedAgent(4, 'initial reply'), createdAt: 30, invokedAt: null },
            { ...storedAgent(5, 'batch reply'), createdAt: 50, invokedAt: null },
            { ...storedUser(6, 'subsequent question', 'subsequent-id'), createdAt: 55, invokedAt: 60 },
            { ...storedAgent(7, 'subsequent reply'), createdAt: 70, invokedAt: null },
        ], native: { turns: [
            turn('initial', 'initial question', 'initial reply', 'initial-id'),
            turn('batch', 'one\ntwo\nmore', 'batch reply', 'batch-first'),
            turn('subsequent', 'subsequent question', 'subsequent reply', 'subsequent-id'),
            turn('offline', 'subsequent question', 'subsequent reply', 'offline-id'),
        ] } });

        expect(new Set(f.sendUser.mock.calls.map(([, , id]) => id))).toEqual(new Set(['offline-id']));
        expect(f.send.mock.calls.map(([, id]) => id)).toEqual([
            ...(sharedAck ? [] : ['codex:thread:batch:batch-a:agent_message']),
            'codex:thread:offline:offline-a:agent_message',
        ]);
        expect(f.metadata().codexHistoryBaseline?.messageIds).toEqual([
            'initial-id', 'codex:thread:initial:initial-a:agent_message', 'batch-first',
            ...(sharedAck ? ['codex:thread:batch:batch-a:agent_message'] : []),
            'subsequent-id', 'codex:thread:subsequent:subsequent-a:agent_message',
        ]);
    });

    it.each([true, false])('validates a legacy batch without native identities (shared ACK=%s)', async (sharedAck) => {
        const f = await fixture({ metadata: legacy(), storedMessages: [
            { ...storedUser(1, 'one', 'queued-one'), invokedAt: 10 },
            { ...storedUser(2, 'two\nmore', 'queued-two'), invokedAt: sharedAck ? 10 : 11 },
            { ...storedAgent(3, 'batch reply'), createdAt: 20, invokedAt: null },
            { ...storedUser(4, 'after', 'next-input'), invokedAt: 30 },
            { ...storedAgent(5, 'next reply'), createdAt: 40, invokedAt: null },
        ], native: { turns: [
            { id: 'batch', status: 'completed', items: [
                { id: 'batch-input', type: 'userMessage', content: [{ type: 'text', text: 'one\ntwo\nmore' }] },
                { id: 'first-reply', type: 'agentMessage', text: 'batch reply' },
            ] },
            { id: 'next', status: 'completed', items: [
                { id: 'next-user', type: 'userMessage', content: [{ type: 'text', text: 'after' }] },
                { id: 'next-reply', type: 'agentMessage', text: 'next reply' },
            ] },
        ] } });

        if (sharedAck) {
            expect(f.sendUser).not.toHaveBeenCalled();
            expect(f.send).not.toHaveBeenCalled();
            expect(f.metadata().codexHistoryBaseline?.messageIds).toEqual([
                'codex:thread:user:batch-input', 'codex:thread:batch:first-reply:agent_message',
                'codex:thread:user:next-user', 'codex:thread:next:next-reply:agent_message',
            ]);
        } else {
            expect(f.sendUser).toHaveBeenCalledWith('one\ntwo\nmore', undefined, 'codex:thread:user:batch-input');
            expect(f.send).toHaveBeenCalledWith(expect.objectContaining({ message: 'batch reply' }), 'codex:thread:batch:first-reply:agent_message');
        }
    });

    it.each(['ordinary prompt', 'attachment only', 'queued batch'] as const)(
        'matches attachment paths from the original Hub metadata in a legacy %s', async kind => {
            const path = '/missing/legacy/report with spaces.txt';
            const text = kind === 'attachment only' ? '' : 'Summarize this';
            const attachments = [{ id: 'attachment', filename: 'report with spaces.txt', mimeType: 'text/plain', size: 10, path }];
            const batch = kind === 'queued batch';
            const attachedText = text ? `@${path}\n\n${text}` : `@${path}`;
            const f = await fixture({ metadata: legacy(), storedMessages: [
                { ...storedUser(1, text, 'attachment-input'), invokedAt: 10,
                    content: { role: 'user', content: { type: 'text', text, attachments } } },
                ...(batch ? [{ ...storedUser(2, 'Check the totals', 'second-input'), invokedAt: 10 }] : []),
                { ...storedAgent(3, 'report reply'), createdAt: 20, invokedAt: null },
                { ...storedUser(4, 'plain question', 'plain-input'), invokedAt: 30 },
                { ...storedAgent(5, 'plain reply'), createdAt: 40, invokedAt: null },
            ], native: { turns: [
                { id: 'attachment', status: 'completed', items: [
                    { id: 'attached-u', type: 'userMessage', content: [{ type: 'text',
                        text: batch ? `${attachedText}\nCheck the totals` : attachedText }] },
                    { id: 'attached-a', type: 'agentMessage', text: 'report reply' },
                ] },
                { id: 'plain', status: 'completed', items: [
                    { id: 'plain-u', type: 'userMessage', content: [{ type: 'text', text: 'plain question' }] },
                    { id: 'plain-a', type: 'agentMessage', text: 'plain reply' },
                ] },
            ] } });

            expect(f.sendUser).not.toHaveBeenCalled();
            expect(f.send).not.toHaveBeenCalled();
            expect(f.metadata().codexHistoryBaseline?.messageIds).toEqual([
                'codex:thread:user:attached-u', 'codex:thread:attachment:attached-a:agent_message',
                'codex:thread:user:plain-u', 'codex:thread:plain:plain-a:agent_message',
            ]);
        }
    );

    it('matches older replies past a legacy reasoning tool with no native call ID', async () => {
        const legacyReasoning = (seq: number, data: Record<string, unknown>): StoredMessages[number] => ({
            id: String(seq), seq, createdAt: 1, invokedAt: 1, localId: null,
            content: { role: 'agent', content: { type: AGENT_MESSAGE_PAYLOAD_TYPE, data } }
        });
        const storedMessages = [
            legacyReasoning(1, { type: 'tool-call', name: 'CodexReasoning', callId: 'legacy-call', input: { title: 'Looking ahead' } }),
            legacyReasoning(2, { type: 'tool-call-result', callId: 'legacy-call', output: 'First step' }),
            storedAgent(3, 'stored reply')
        ];
        const f = await fixture({ metadata: legacy(), storedMessages, native: { turns: [
            { id: 'stored', status: 'completed', items: [{ id: 'a', type: 'agentMessage', text: 'stored reply' }] },
            { id: 'offline', status: 'completed', items: [{ id: 'b', type: 'agentMessage', text: 'new reply' }] }
        ] } });
        expect(f.send.mock.calls.map(([, id]) => id)).toEqual(['codex:thread:offline:b:agent_message']);
        expect(f.metadata().codexHistoryBaseline?.messageIds).toEqual(['codex:thread:stored:a:agent_message']);
    });

    it.each([
        ['/status', [
            '**Codex status**', '',
            '- permission: `default`', '- collaboration: `default`', '- model: `auto`',
            '- reasoning: `default`', '- personality: `unset`',
        ].join('\n')],
        ['/model', 'Codex model: gpt-5'],
        ['/model auto', 'Codex model set to auto'],
    ])('matches native history past a legacy HAPI-only %s exchange', async (command, reply) => {
        const f = await fixture({ metadata: legacy(), storedMessages: [
            { ...storedUser(1, command, 'hapi-command'), createdAt: 10, invokedAt: 40 },
            { ...storedUser(2, 'look here', 'stored-user'), createdAt: 20, invokedAt: 50 },
            { ...storedAgent(3, reply), createdAt: 30, invokedAt: null },
            { ...storedAgent(4, 'stored reply'), createdAt: 60, invokedAt: null },
        ], native: { turns: [
            { id: 'stored', status: 'completed', items: [
                { id: 'user', type: 'userMessage', content: [{ type: 'text', text: 'look here' }] },
                { id: 'a', type: 'agentMessage', text: 'stored reply' }
            ] },
            { id: 'offline', status: 'completed', items: [{ id: 'b', type: 'agentMessage', text: 'new reply' }] },
        ] } });

        expect(f.sendUser).not.toHaveBeenCalled();
        expect(f.send.mock.calls.map(([, id]) => id)).toEqual(['codex:thread:offline:b:agent_message']);
        expect(f.metadata().codexHistoryBaseline?.messageIds).toEqual([
            'codex:thread:user:user', 'codex:thread:stored:a:agent_message',
        ]);
    });

    it.each([false, true])('matches the prompt forwarded by a legacy /plan with attachments=%s', async attached => {
        const path = '/missing/legacy/design.md';
        const prompt = 'Draft the migration';
        const attachments = attached ? [{ id: 'design', filename: 'design.md', mimeType: 'text/markdown', size: 10, path }] : undefined;
        const f = await fixture({ metadata: legacy(), storedMessages: [
            { ...storedUser(1, `/plan ${prompt}`, 'legacy-plan'), createdAt: 10, invokedAt: 30,
                content: { role: 'user', content: { type: 'text', text: `/plan ${prompt}`, attachments } } },
            { ...storedAgent(2, 'Codex plan mode enabled'), createdAt: 20, invokedAt: null },
            { ...storedAgent(3, 'the migration plan'), createdAt: 40, invokedAt: null },
            { ...storedUser(4, 'ordinary follow-up', 'legacy-follow-up'), createdAt: 45, invokedAt: 50 },
            { ...storedAgent(5, 'next reply'), createdAt: 60, invokedAt: null },
        ], native: { turns: [
            { id: 'plan', status: 'completed', items: [
                { id: 'plan-input', type: 'userMessage', content: [{ type: 'text', text: attached ? `@${path}\n\n${prompt}` : prompt }] },
                { id: 'plan-reply', type: 'agentMessage', text: 'the migration plan' },
            ] },
            { id: 'ordinary', status: 'completed', items: [
                { id: 'ordinary-input', type: 'userMessage', content: [{ type: 'text', text: 'ordinary follow-up' }] },
                { id: 'ordinary-reply', type: 'agentMessage', text: 'next reply' },
            ] },
        ] } });

        expect(f.sendUser).not.toHaveBeenCalled();
        expect(f.send).not.toHaveBeenCalled();
        expect(f.metadata().codexHistoryBaseline?.messageIds).toEqual([
            'codex:thread:user:plan-input', 'codex:thread:plan:plan-reply:agent_message',
            'codex:thread:user:ordinary-input', 'codex:thread:ordinary:ordinary-reply:agent_message',
        ]);
    });

    it('matches stored turns on both sides of a legacy /compact with only status events', async () => {
        const status = (seq: number, message: string): StoredMessages[number] => ({
            ...storedAgent(seq, ''), createdAt: seq * 10, invokedAt: null,
            content: { role: 'agent', content: { type: 'event', data: { type: 'message', message } } },
        });
        const f = await fixture({ metadata: legacy(), storedMessages: [
            { ...storedUser(1, 'before', 'before-input'), invokedAt: 10 },
            { ...storedUser(2, '/compact', 'compact-input'), createdAt: 15, invokedAt: 30 },
            { ...storedAgent(3, 'first reply'), createdAt: 20, invokedAt: null },
            { ...storedUser(4, 'after', 'after-input'), createdAt: 35, invokedAt: 70 },
            status(5, 'Compaction started'), status(6, 'Compaction completed'),
            { ...storedAgent(7, 'second reply'), createdAt: 80, invokedAt: null },
        ], native: { turns: [
            { id: 'before', status: 'completed', items: [
                { id: 'u1', type: 'userMessage', content: [{ type: 'text', text: 'before' }] },
                { id: 'a1', type: 'agentMessage', text: 'first reply' },
            ] },
            { id: 'manual-compact', status: 'completed', items: [{ id: 'c', type: 'contextCompaction' }] },
            { id: 'after', status: 'completed', items: [
                { id: 'u2', type: 'userMessage', content: [{ type: 'text', text: 'after' }] },
                { id: 'a2', type: 'agentMessage', text: 'second reply' },
            ] },
            { id: 'offline', status: 'completed', items: [{ id: 'a3', type: 'agentMessage', text: 'new reply' }] },
        ] } });

        expect(f.sendUser).not.toHaveBeenCalled();
        expect(f.send.mock.calls.map(([, id]) => id)).toEqual([
            'codex:thread:manual-compact:c:context_compacted', 'codex:thread:offline:a3:agent_message',
        ]);
        expect(f.metadata().codexHistoryBaseline?.messageIds).toEqual([
            'codex:thread:user:u1', 'codex:thread:before:a1:agent_message',
            'codex:thread:user:u2', 'codex:thread:after:a2:agent_message',
        ]);
    });

    it('aligns the replacement thread after the latest confirmed /clear in the same HAPI transcript', async () => {
        const reset = (seq: number, createdAt: number): StoredMessages[number] => ({
            ...storedAgent(seq, ''), createdAt, invokedAt: null,
            content: { role: 'agent', content: { type: 'event', data: { type: 'message', message: 'Context was reset' } } },
        });
        const f = await fixture({ metadata: legacy(), storedMessages: [
            { ...storedUser(1, 'oldest question', 'oldest-input'), invokedAt: 10 },
            { ...storedAgent(2, 'oldest answer'), createdAt: 20, invokedAt: null },
            { ...storedUser(3, '/clear', 'first-clear'), invokedAt: 30 },
            reset(4, 40),
            { ...storedUser(5, 'previous question', 'previous-input'), invokedAt: 50 },
            { ...storedAgent(6, 'previous answer'), createdAt: 60, invokedAt: null },
            { ...storedUser(7, '/clear', 'second-clear'), invokedAt: 70 },
            { ...storedUser(8, 'replacement question', 'replacement-input'), createdAt: 75, invokedAt: 80 },
            reset(9, 80),
            { ...storedAgent(10, 'replacement answer'), createdAt: 90, invokedAt: null },
            // An unpaired status must not hide the matched replacement.
            reset(11, 100),
        ], native: { turns: [
            { id: 'replacement', status: 'completed', items: [
                { id: 'u', type: 'userMessage', content: [{ type: 'text', text: 'replacement question' }] },
                { id: 'a', type: 'agentMessage', text: 'replacement answer' },
            ] },
            { id: 'offline', status: 'completed', items: [
                { id: 'new', type: 'agentMessage', text: 'not stored' },
            ] },
        ] } });

        expect(f.sendUser).not.toHaveBeenCalled();
        expect(f.send.mock.calls.map(([, id]) => id)).toEqual(['codex:thread:offline:new:agent_message']);
        expect(f.metadata().codexHistoryBaseline?.messageIds).toEqual([
            'codex:thread:user:u', 'codex:thread:replacement:a:agent_message',
        ]);
    });

    it.each([
        ['/goal', 'Usage: /goal <objective>'],
        ['/goal pause', 'Goal paused · 22/30 tokens'],
    ])('matches stored turns around an acknowledged legacy %s', async (command, message) => {
        const f = await fixture({ metadata: legacy(), storedMessages: [
            { ...storedUser(1, 'before'), invokedAt: 10 },
            { ...storedUser(2, command, 'goal-command'), createdAt: 15, invokedAt: 30 },
            { ...storedAgent(3, 'first reply'), createdAt: 20, invokedAt: null },
            { ...storedAgent(4, ''), createdAt: 40, invokedAt: null,
                content: { role: 'agent', content: { type: 'event', data: { type: 'message', message } } } },
            { ...storedUser(5, 'after'), createdAt: 45, invokedAt: 50 },
            { ...storedAgent(6, 'second reply'), createdAt: 60, invokedAt: null },
        ], native: { turns: ['before', 'after'].map((id, index) => ({ id, status: 'completed', items: [
            { id: `u${index}`, type: 'userMessage', content: [{ type: 'text', text: id }] },
            { id: `a${index}`, type: 'agentMessage', text: index ? 'second reply' : 'first reply' },
        ] })) } });

        expect(f.sendUser).not.toHaveBeenCalled();
        expect(f.send).not.toHaveBeenCalled();
        expect(f.metadata().codexHistoryBaseline?.messageIds).toHaveLength(4);
    });

    it('matches Hub-truncated assistant text and the following reply in the same legacy turn', async () => {
        const full = `Start ${'作者'.repeat(TRUNCATE_STRING_LIMIT)} end`;
        const reasoning = 'Look closely';
        const f = await fixture({ metadata: legacy(), storedMessages: [
            storedUser(1, 'question'),
            { ...storedAgent(2, ''), content: { role: 'agent', content: { type: AGENT_MESSAGE_PAYLOAD_TYPE,
                data: { type: 'reasoning', message: reasoning } } } },
            storedAgent(3, normalizeStoredAgentString(full)), storedAgent(4, 'second reply'),
        ], native: { turns: [
            { id: 'stored', status: 'completed', items: [
                { id: 'u', type: 'userMessage', content: [{ type: 'text', text: 'question' }] },
                { id: 'r', type: 'reasoning', text: reasoning },
                { id: 'long', type: 'agentMessage', text: full },
                { id: 'short', type: 'agentMessage', text: 'second reply' },
            ] },
            { id: 'offline', status: 'completed', items: [{ id: 'new', type: 'agentMessage', text: 'new reply' }] },
        ] } });

        expect(f.send.mock.calls.map(([, id]) => id)).toEqual(['codex:thread:offline:new:agent_message']);
        expect(f.metadata().codexHistoryBaseline?.messageIds).toEqual([
            'codex:thread:user:u', 'codex:thread:stored:r:agent_reasoning',
            'codex:thread:stored:long:agent_message', 'codex:thread:stored:short:agent_message',
        ]);
    });

    it.each([
        ['commentary', 'Still working.'],
        ['partial_answer', 'An interim answer.'],
        ['commentary', ''],
    ])('matches legacy %s with its original notification footer (%j)', async (phase, text) => {
        const footer = 'AGENT_NOTIFY_SUMMARY {"status":"working","summary":"Checking progress"}';
        const raw = text ? `${text}\n${footer}` : footer;
        const f = await fixture({ metadata: legacy(), storedMessages: [
            storedUser(1, 'question'), storedAgent(2, raw), storedAgent(3, 'final reply'),
        ], native: { turns: [
            { id: 'stored', status: 'completed', items: [
                { id: 'u', type: 'userMessage', content: [{ type: 'text', text: 'question' }] },
                { id: 'p', type: 'agentMessage', phase, text: raw },
                { id: 'a', type: 'agentMessage', phase: 'final_answer', text: 'final reply' },
            ] },
            { id: 'offline', status: 'completed', items: [{ id: 'new', type: 'agentMessage', text: 'new reply' }] },
        ] } });

        expect(f.send.mock.calls.map(([, id]) => id)).toEqual(['codex:thread:offline:new:agent_message']);
        expect(f.metadata().codexHistoryBaseline?.messageIds).toEqual([
            'codex:thread:user:u', 'codex:thread:stored:p:agent_message', 'codex:thread:stored:a:agent_message',
        ]);
    });

    it('keeps matched legacy compactions in occurrence order and leaves an unmatched boundary replayable', async () => {
        const storedCompact = (seq: number, id: string, thread_id: string, turn_id?: string): StoredMessages[number] => ({
            ...storedAgent(seq, ''),
            content: { role: 'agent', content: { type: AGENT_MESSAGE_PAYLOAD_TYPE,
                data: { type: 'context_compacted', id, thread_id, turn_id } } },
        });
        const turns: NativeTurn[] = [
            { id: 'offline', status: 'completed', items: [
                { id: 'new', type: 'contextCompaction' },
            ] },
            { id: 'stored', status: 'completed', items: [
                { id: 'u', type: 'userMessage', content: [{ type: 'text', text: 'question' }] },
                { id: 'first', type: 'contextCompaction' },
                { id: 'second', type: 'contextCompaction' },
                { id: 'a', type: 'agentMessage', text: 'answer' },
            ] },
        ];
        const f = await fixture({ metadata: legacy(), native: { turns }, storedMessages: [
            storedCompact(1, 'other-thread-boundary', 'other', 'offline'),
            storedUser(2, 'question'), storedCompact(3, 'legacy-first', 'thread'),
            storedCompact(4, 'legacy-second', 'thread', 'stored'), storedAgent(5, 'answer'),
        ] });
        const expected = ['codex:thread:offline:new:context_compacted'];
        expect(f.send.mock.calls.map(([, id]) => id)).toEqual(expected);
        expect(f.metadata().codexHistoryBaseline?.compactionIds).toEqual({
            'codex:thread:stored:first:context_compacted': 'legacy-first',
            'codex:thread:stored:second:context_compacted': 'legacy-second',
        });
        const restarted = await fixture({ metadata: f.metadata(), native: { turns } });
        expect(restarted.send.mock.calls.map(([, id]) => id)).toEqual(expected);
    });

    it('re-registers the original generated image after restart only for the same thread and source item', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'hapi-legacy-image-'));
        const path = join(directory, 'diagram.png');
        const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        const legacyId = 'd0397431-b4ee-424b-8acf-c6c0dcb2c6e2';
        const foreignId = '5f5a87e8-25b2-4732-ba4c-aba95f695bd7';
        const importedId = '2a600dfb-f98e-4815-8562-079fb40a46ac';
        const storedImage = (seq: number, data: Record<string, unknown>): StoredMessages[number] => ({
            ...storedAgent(seq, ''),
            content: { role: 'agent', content: { type: AGENT_MESSAGE_PAYLOAD_TYPE, data: { type: 'generated-image', ...data } } },
        });
        const turns: NativeTurn[] = [{ id: 'turn', status: 'completed', items: [
            { type: 'imageGeneration', savedPath: path, id: 'native-image' },
            { type: 'imageGeneration', savedPath: path, id: 'foreign-image' },
            { type: 'imageGeneration', savedPath: path, id: 'unsafe-image' },
            { type: 'imageGeneration', savedPath: path, id: 'imported-image' },
        ] }];
        cleanups.push(async () => { clearGeneratedImages(); await rm(directory, { recursive: true, force: true }); });
        await writeFile(path, png);

        const f = await fixture({ metadata: legacy(), native: { turns }, storedMessages: [
            storedImage(1, { imageId: legacyId, sourceImageId: 'native-image' }),
            storedImage(2, { imageId: foreignId, sourceImageId: 'foreign-image', thread_id: 'other' }),
            storedImage(3, { imageId: 'unsafe-alias', sourceImageId: 'unsafe-image' }),
            { ...storedImage(4, { imageId: importedId, sourceImageId: 'imported-image' }), localId: 'codex-desktop:other:4' },
        ] });
        const expected = ['foreign-image', 'unsafe-image', 'imported-image'].map(id => `codex:thread:turn:${id}:generated_image`);
        expect(f.send.mock.calls.map(([, id]) => id)).toEqual(expected);
        expect(getGeneratedImage(legacyId)?.content).toEqual(png);
        expect(getGeneratedImage(foreignId)).toBeNull();
        expect(getGeneratedImage(importedId)).toBeNull();
        expect(getGeneratedImage('unsafe-alias')).toBeNull();
        expect(f.metadata().codexHistoryBaseline?.imageIds).toEqual({ 'codex:thread:turn:native-image:generated_image': legacyId });

        clearGeneratedImages();
        const restarted = await fixture({ metadata: f.metadata(), native: { turns } });
        expect(restarted.send.mock.calls.map(([, id]) => id)).toEqual(expected);
        expect(getGeneratedImage(legacyId)?.content).toEqual(png);
    });

    it.each(['short', 'truncated', 'truncated with title'] as const)('matches %s plain legacy reasoning alongside its verified reply', async length => {
        const long = `Check the plan in detail. ${'x'.repeat(TRUNCATE_STRING_LIMIT)} Last step.`;
        const text = length === 'short' ? 'Check the plan' : length === 'truncated' ? long : `**Check the plan**\n\n ${long}`;
        const reasoning = { id: 'r', type: 'reasoning', text };
        const storedReasoning: StoredMessages[number] = {
            ...storedAgent(1, reasoning.text),
            content: { role: 'agent', content: { type: AGENT_MESSAGE_PAYLOAD_TYPE,
                data: { type: 'reasoning', message: normalizeStoredAgentString(text) } } },
        };
        const f = await fixture({ metadata: legacy(), storedMessages: [storedReasoning, storedAgent(2, 'stored reply')], native: { turns: [
            { id: 'partial', status: 'interrupted', items: [reasoning] },
            { id: 'stored', status: 'completed', items: [
                { ...reasoning, id: 'stored-r' }, { id: 'a', type: 'agentMessage', text: 'stored reply' },
            ] },
            { id: 'offline', status: 'completed', items: [
                { ...reasoning, id: 'offline-r' }, { id: 'b', type: 'agentMessage', text: 'new reply' },
            ] },
        ] } });

        expect(f.send.mock.calls.map(([, id]) => id)).toEqual([
            'codex:thread:partial:r:agent_reasoning',
            'codex:thread:offline:offline-r:agent_reasoning',
            'codex:thread:offline:b:agent_message',
        ]);
        expect(f.metadata().codexHistoryBaseline?.messageIds).toEqual([
            'codex:thread:stored:stored-r:agent_reasoning', 'codex:thread:stored:a:agent_message',
        ]);
    });

    it('keeps child reasoning with the assistant item that owns its stored reply', async () => {
        const reasoning = 'Check the plan';
        const storedReasoning: StoredMessages[number] = {
            ...storedAgent(1, ''),
            content: { role: 'agent', content: { type: AGENT_MESSAGE_PAYLOAD_TYPE, data: {
                type: 'agent-run-trace', agentId: 'child', message: { type: 'reasoning', message: reasoning },
            } } },
        };
        const turns = ['offline', 'stored'].map(id => ({
            id, status: 'completed', items: [
                { id: `${id}-r`, type: 'reasoning', text: reasoning },
                { id: `${id}-a`, type: 'agentMessage', text: 'same reply' },
            ],
        }));
        const f = await fixture({ metadata: legacy(), native: { children: { child: turns } }, storedMessages: [
            storedReasoning, storedAgent(2, 'same reply', { childId: 'child', itemId: 'stored-a' }),
        ] });

        expect(f.send.mock.calls.map(([, id]) => id)).toEqual([
            'codex:child:offline:offline-r:agent_reasoning', 'codex:child:offline:offline-a:agent_message',
        ]);
        expect(f.metadata().codexHistoryBaseline?.messageIds).toEqual([
            'codex:child:stored:stored-r:agent_reasoning', 'codex:child:stored:stored-a:agent_message',
        ]);
    });

    it.each([
        { status: 'completed', truncated: false },
        { status: 'completed', truncated: true },
        { status: 'canceled', truncated: false },
    ])('matches titled legacy reasoning only if its tool result was $status (truncated=$truncated)', async ({ status, truncated }) => {
        const content = truncated ? `First step: ${'a'.repeat(TRUNCATE_STRING_LIMIT)}. Last step.` : 'First step';
        const reasoning = { type: 'reasoning', text: `**Look ahead**\n\n ${content}\n` };
        const store = (seq: number, data: Record<string, unknown>): StoredMessages[number] => ({
            ...storedAgent(seq, ''),
            content: { role: 'agent', content: { type: AGENT_MESSAGE_PAYLOAD_TYPE, data } },
        });
        const f = await fixture({ metadata: legacy(), storedMessages: [
            store(1, { type: 'tool-call', name: 'CodexReasoning', callId: 'legacy-reasoning', input: { title: 'Look ahead' } }),
            store(2, { type: 'tool-call-result', callId: 'legacy-reasoning', output: { status, content: normalizeStoredAgentString(content) } }),
            storedAgent(3, 'stored reply'),
        ], native: { turns: [
            { id: 'stored', status: 'completed', items: [
                { id: 'stored-r', ...reasoning }, { id: 'a', type: 'agentMessage', text: 'stored reply' },
            ] },
            { id: 'offline', status: 'completed', items: [
                { id: 'offline-r', ...reasoning }, { id: 'b', type: 'agentMessage', text: 'new reply' },
            ] },
        ] } });
        const expectedStored = 'codex:thread:stored:stored-r:agent_reasoning';
        expect(f.send.mock.calls.map(([, id]) => id)).toEqual([
            ...(status === 'canceled' ? [expectedStored] : []),
            'codex:thread:offline:offline-r:agent_reasoning',
            'codex:thread:offline:b:agent_message',
        ]);
        expect(f.metadata().codexHistoryBaseline?.messageIds).toEqual([
            ...(status === 'completed' ? [expectedStored] : []),
            'codex:thread:stored:a:agent_message',
        ]);
    });

    it('starts a paginated legacy session before scanning the stored transcript or child history', async () => {
        vi.stubEnv('HAPI_CODEX_LAZY_HISTORY_IDS', 'thread');
        const request = vi.spyOn(CodexAppServerClient.prototype, 'request');
        const duringStoredRead = vi.fn(async () => {});
        const storedMessages = [storedAgent(1, 'stored reply'), storedAgent(2, 'stored child reply', { childId: 'child' })];
        try {
            const f = await fixture({ metadata: legacy(), duringStoredRead, storedMessages, native: {
                historyMode: 'paginated',
                children: { child: [{ id: 'child-turn', status: 'completed',
                    items: [{ id: 'd', type: 'agentMessage', text: 'stored child reply' }] }] },
                turns: [
                    { id: 'stored', status: 'completed', items: [{ id: 'a', type: 'agentMessage', text: 'stored reply' }] },
                    { id: 'older', status: 'completed', items: [
                        { id: 'b', type: 'agentMessage', text: 'unmatched earlier reply' },
                        { id: 'u', type: 'userMessage', clientId: 'older-input', content: [{ type: 'text', text: 'older input' }] }
                    ] },
                    { id: 'latest', status: 'completed', items: [
                        { id: 'startup-input', type: 'userMessage', content: [{ type: 'text', text: 'same prompt' }] },
                        { id: 'c', type: 'agentMessage', text: 'newest reply' },
                    ] }
                ]
            } });
            expect(request.mock.calls.filter(([method]) => method === 'thread/turns/list')).toEqual([
                ['thread/turns/list', expect.objectContaining({ sortDirection: 'desc', limit: 1 })]
            ]);
            expect(duringStoredRead).not.toHaveBeenCalled();
            expect(request).not.toHaveBeenCalledWith('thread/read', { threadId: 'child', includeTurns: true });
            expect(f.metadata().codexHistoryBaseline?.capture).toBe(true);
            await f.root.activate();
            expect(f.sessionReady).toHaveBeenCalledOnce();
            expect(f.send).not.toHaveBeenCalled();

            f.native.thread.turns.push({ id: 'live', status: 'completed',
                items: [{ id: 'live-reply', type: 'agentMessage', text: 'new reply' }] });
            const liveAt = Date.now() + 1;
            storedMessages.push({ ...storedUser(3, 'same prompt', 'live-input'), createdAt: liveAt, invokedAt: liveAt });
            f.root.startDeferredHistory();
            await vi.waitFor(() => expect(f.metadata().codexHistoryBaseline).toMatchObject({ pending: [], capture: false }));
            expect(duringStoredRead).toHaveBeenCalledOnce();
            expect(request).toHaveBeenCalledWith('thread/read', { threadId: 'child', includeTurns: true });
            expect(f.send.mock.calls.map(([, id]) => id)).toEqual(['codex:thread:latest:c:agent_message']);
            expect(new Set(f.sendUser.mock.calls.map(([, , id]) => id))).toEqual(new Set(['codex:thread:user:startup-input']));
            expect(f.consumed).not.toHaveBeenCalledWith(['older-input'], expect.anything());
            expect(f.metadata().codexHistoryBaseline?.messageIds).toEqual([
                'codex:thread:stored:a:agent_message', 'codex:child:child-turn:d:agent_message',
            ]);
        } finally {
            request.mockRestore();
            vi.unstubAllEnvs();
        }
    });

    it('keeps deferred legacy capture pending after a transcript read failure', async () => {
        vi.stubEnv('HAPI_CODEX_LAZY_HISTORY_IDS', 'thread');
        try {
            const native = { historyMode: 'paginated' as const, turns: [
                { id: 'latest', status: 'completed', items: [{ id: 'a', type: 'agentMessage', text: 'stored reply' }] },
            ] };
            const storedMessages = [storedAgent(1, 'stored reply')];
            const duringStoredRead = vi.fn(async () => { throw new Error('transient Hub read failure'); });
            const first = await fixture({ metadata: legacy(), native, storedMessages, duringStoredRead });
            await first.root.activate();
            first.root.startDeferredHistory();
            await vi.waitFor(() => expect(duringStoredRead).toHaveBeenCalledOnce());
            expect(first.metadata().codexHistoryBaseline?.capture).toBe(true);
            expect(first.sessionReady).toHaveBeenCalledOnce();
            expect(first.send).not.toHaveBeenCalled();

            const resumed = await fixture({ metadata: first.metadata(), native, storedMessages });
            await resumed.root.activate();
            resumed.root.startDeferredHistory();
            await vi.waitFor(() => expect(resumed.metadata().codexHistoryBaseline).toMatchObject({
                capture: false, messageIds: ['codex:thread:latest:a:agent_message'],
            }));
            expect(resumed.send).not.toHaveBeenCalled();
        } finally {
            vi.unstubAllEnvs();
        }
    });

    it('replays a reconnect-only turn while the original legacy capture is still pending', async () => {
        vi.stubEnv('HAPI_CODEX_LAZY_HISTORY_IDS', 'thread');
        let finishRead!: () => void;
        const blockedRead = new Promise<void>(resolve => { finishRead = resolve; });
        try {
            const duringStoredRead = vi.fn(() => blockedRead);
            const f = await fixture({ metadata: legacy(), duringStoredRead, storedMessages: [storedAgent(1, 'stored reply')], native: {
                historyMode: 'paginated',
                turns: [{ id: 'startup', status: 'completed', items: [{ id: 'a', type: 'agentMessage', text: 'stored reply' }] }],
            } });
            await f.root.activate();
            f.root.startDeferredHistory();
            await vi.waitFor(() => expect(duringStoredRead).toHaveBeenCalledOnce());

            f.native.initialized = false;
            f.native.thread.turns.push({ id: 'during-gap', status: 'completed',
                items: [{ id: 'b', type: 'agentMessage', text: 'native-only reply' }] });
            f.native.abandoned();
            await vi.waitFor(() => expect(f.send.mock.calls.map(([, id]) => id)).toEqual(['codex:thread:during-gap:b:agent_message']));
            expect(f.metadata().codexHistoryBaseline?.capture).toBe(true);

            finishRead();
            await vi.waitFor(() => expect(f.metadata().codexHistoryBaseline).toMatchObject({
                capture: false, messageIds: ['codex:thread:startup:a:agent_message'],
            }));
            expect(f.send.mock.calls.map(([, id]) => id)).toEqual(['codex:thread:during-gap:b:agent_message']);
        } finally {
            finishRead();
            vi.unstubAllEnvs();
        }
    });

    it.each(['valid anchor', 'no anchor', 'invalid anchor'] as const)(
        'recovers the unfinished startup turn behind a newer reconnect snapshot (%s)', async mode => {
        vi.stubEnv('HAPI_CODEX_LAZY_HISTORY_IDS', 'thread');
        let releaseScan!: () => void;
        const scan = vi.fn(() => new Promise<void>(resolve => { releaseScan = resolve; }));
        const startup: NativeTurn = { id: 'startup', status: 'inProgress', items: [
            { id: 'a', type: 'agentMessage', status: 'completed', text: 'stored commentary' },
        ] };
        const newer: NativeTurn = { id: 'newer', status: 'completed',
            items: [{ id: 'c', type: 'agentMessage', text: 'newer reply' }] };
        const read = CodexAppServerClient.prototype.request;
        const backfill = vi.fn();
        const request = vi.spyOn(CodexAppServerClient.prototype, 'request').mockImplementation(async function (this: CodexAppServerClient, method, params) {
            if (method !== 'thread/turns/list') return await read.call(this, method, params) as never;
            const { cursor, limit, sortDirection } = params as { cursor?: string; limit?: number; sortDirection?: string };
            if (sortDirection === 'asc' && cursor === 'startup-anchor') {
                backfill({ cursor, limit, sortDirection });
                if (mode === 'invalid anchor') throw new Error('invalid cursor: position outside thread lineage');
                return { data: [structuredClone(startup)] } as never;
            }
            if (sortDirection === 'asc') {
                return structuredClone(await read.call(this, method, params)) as never;
            }
            if (limit === 1) {
                const page = structuredClone(await read.call(this, method, params)) as { data: NativeTurn[] };
                return { ...page, ...(mode !== 'no anchor' && page.data[0]?.id === 'startup' ? { backwardsCursor: 'startup-anchor' } : {}) } as never;
            }
            backfill({ cursor, limit, sortDirection });
            return (cursor === 'older' ? { data: [structuredClone(startup)] }
                : { data: [newer], nextCursor: 'older' }) as never;
        });
        try {
            const f = await fixture({ metadata: legacy(), storedMessages: [storedAgent(1, 'stored commentary')],
                native: { historyMode: 'paginated', turns: [startup] } });
            const root = f.root as unknown as { projectHistory: (...args: unknown[]) => Promise<void> };
            const projectHistory = root.projectHistory.bind(root);
            vi.spyOn(root, 'projectHistory').mockImplementation(async (...args) => {
                await projectHistory(...args);
                if (args[3] === 'latest') await scan();
            });
            await f.root.activate();
            f.root.startDeferredHistory();
            await vi.waitFor(() => expect(scan).toHaveBeenCalledOnce());

            f.native.initialized = false;
            startup.status = 'completed';
            startup.items.push({ id: 'b', type: 'agentMessage', text: 'startup finished while disconnected' });
            f.native.thread.turns.push(newer);
            f.native.abandoned();
            await vi.waitFor(() => expect(f.send.mock.calls.map(([, id]) => id)).toEqual(['codex:thread:newer:c:agent_message']));
            expect(backfill).not.toHaveBeenCalled();

            releaseScan();
            await vi.waitFor(() => expect(f.metadata().codexHistoryBaseline).toMatchObject({
                capture: false, messageIds: ['codex:thread:startup:a:agent_message'],
            }));
            expect(f.send.mock.calls.map(([, id]) => id)).toEqual([
                'codex:thread:newer:c:agent_message', 'codex:thread:startup:b:agent_message',
            ]);
            expect(backfill.mock.calls).toEqual([
                ...(mode === 'no anchor' ? [] : [[{ cursor: 'startup-anchor', limit: 1, sortDirection: 'asc' }]]),
                ...(mode === 'valid anchor' ? [] : [
                    [{ cursor: undefined, limit: 8, sortDirection: 'desc' }], [{ cursor: 'older', limit: 8, sortDirection: 'desc' }],
                ]),
            ]);
        } finally {
            releaseScan?.();
            request.mockRestore();
            vi.unstubAllEnvs();
        }
    });

    it.each(['overlapping', 'stale', 'missing', 'terminal'] as const)(
        'preserves terminal startup history during a reconnect with a %s deferred snapshot', async mode => {
        vi.stubEnv('HAPI_CODEX_LAZY_HISTORY_IDS', 'thread');
        let releaseScan!: () => void;
        const blockedScan = new Promise<void>(resolve => { releaseScan = resolve; });
        try {
            const storedMessages = mode === 'missing' ? [] : [storedAgent(1, 'stored commentary')];
            const turn: NativeTurn = { id: 'startup', status: 'inProgress', items: mode === 'missing' ? [] : [
                { id: 'a', type: 'agentMessage', status: 'completed', text: 'stored commentary' },
            ] };
            const staleTurn = structuredClone(turn);
            const scan = vi.fn(() => blockedScan);
            const f = await fixture({ metadata: legacy(), storedMessages, duringStoredRead: mode === 'overlapping' ? undefined : scan,
                native: { historyMode: 'paginated', turns: [turn] } });
            const request = f.root.client.request.bind(f.root.client);
            vi.spyOn(f.root.client, 'request').mockImplementation(async (method, params) => {
                if (method === 'thread/turns/list' && (params as { sortDirection?: string })?.sortDirection === 'asc') {
                    if (mode === 'stale') return { data: [staleTurn] } as never;
                    if (mode === 'missing') return { data: [{ id: 'unrelated', status: 'completed',
                        items: [{ id: 'hidden', type: 'agentMessage', text: 'unrelated old reply' }] }] } as never;
                    if (mode === 'terminal') return { data: [{ ...staleTurn, status: 'completed',
                        items: [...staleTurn.items, { id: 'b', type: 'agentMessage', text: 'canonical full reply' }] }] } as never;
                    const snapshot = structuredClone(await request(method, params));
                    await scan();
                    return snapshot as never;
                }
                return await request(method, params) as never;
            });
            await f.root.activate();
            f.root.startDeferredHistory();
            await vi.waitFor(() => expect(scan).toHaveBeenCalledOnce());

            f.native.initialized = false;
            turn.status = 'completed';
            turn.items.push({ id: 'b', type: 'agentMessage', text: 'finished while disconnected' });
            f.native.abandoned();
            await vi.waitFor(() => expect(f.metadata().capabilities?.conversationHistory?.forkLatestCompleted).toBe(true));

            releaseScan();
            await vi.waitFor(() => expect(f.metadata().codexHistoryBaseline).toMatchObject({
                capture: false, messageIds: mode === 'missing' ? [] : ['codex:thread:startup:a:agent_message'],
            }));
            expect(f.send.mock.calls.map(([, id]) => id)).toEqual(['codex:thread:startup:b:agent_message']);
            expect(f.send.mock.calls[0]?.[0].message).toBe(mode === 'terminal' ? 'canonical full reply' : 'finished while disconnected');
        } finally {
            releaseScan();
            vi.unstubAllEnvs();
        }
    });

    it('retries a transient deferred transcript failure on the same active root', async () => {
        vi.stubEnv('HAPI_CODEX_LAZY_HISTORY_IDS', 'thread');
        try {
            const duringStoredRead = vi.fn(async () => {}).mockRejectedValueOnce(new Error('transient Hub read failure'));
            const f = await fixture({ metadata: legacy(), duringStoredRead, storedMessages: [storedAgent(1, 'stored reply')], native: {
                historyMode: 'paginated',
                turns: [{ id: 'startup', status: 'completed', items: [{ id: 'a', type: 'agentMessage', text: 'stored reply' }] }],
            } });
            await f.root.activate();
            f.root.startDeferredHistory();
            await vi.waitFor(() => expect(f.metadata().codexHistoryBaseline).toMatchObject({
                capture: false, messageIds: ['codex:thread:startup:a:agent_message'],
            }), { timeout: 3_000 });
            expect(duringStoredRead).toHaveBeenCalledTimes(2);
            expect(f.sessionReady).toHaveBeenCalledOnce();
            expect(f.send).not.toHaveBeenCalled();
        } finally {
            vi.unstubAllEnvs();
        }
    });

    it('restarts deferred reconciliation after an older native history page fails', async () => {
        vi.stubEnv('HAPI_CODEX_LAZY_HISTORY_IDS', 'thread');
        try {
            const older = { id: 'old', status: 'completed', items: [{ id: 'a', type: 'agentMessage', text: 'old reply' }] };
            const startup = { id: 'startup', status: 'completed', items: [{ id: 'b', type: 'agentMessage', text: 'stored reply' }] };
            const f = await fixture({ metadata: legacy(), storedMessages: [storedAgent(1, 'old reply'), storedAgent(2, 'stored reply')],
                native: { historyMode: 'paginated', turns: [older, startup] } });
            const request = f.root.client.request.bind(f.root.client);
            const page = vi.fn(async (cursor?: string) =>
                cursor ? { data: [startup] } : { data: [older], nextCursor: 'next' });
            page.mockImplementationOnce(async () => ({ data: [older], nextCursor: 'next' }))
                .mockRejectedValueOnce(new Error('transient native history failure'));
            vi.spyOn(f.root.client, 'request').mockImplementation(async (method, params) => {
                const options = params as { sortDirection?: string; cursor?: string } | undefined;
                if (method === 'thread/turns/list' && options?.sortDirection === 'asc') return await page(options.cursor) as never;
                return await request(method, params) as never;
            });
            await f.root.activate();
            f.root.startDeferredHistory();
            await vi.waitFor(() => expect(f.metadata().codexHistoryBaseline).toMatchObject({
                capture: false, messageIds: ['codex:thread:old:a:agent_message', 'codex:thread:startup:b:agent_message'],
            }), { timeout: 3_000 });
            expect(page.mock.calls).toEqual([[undefined], ['next'], [undefined], ['next']]);
            expect(f.sessionReady).toHaveBeenCalledOnce();
            expect(f.send).not.toHaveBeenCalled();
        } finally {
            vi.unstubAllEnvs();
        }
    });

    it('acknowledges a native startup input before releasing pending Hub deliveries', async () => {
        vi.stubEnv('HAPI_CODEX_LAZY_HISTORY_IDS', 'thread');
        try {
            const f = await fixture({ metadata: legacy(), native: { historyMode: 'paginated', turns: [
                { id: 'startup', status: 'completed', items: [
                    { id: 'a', type: 'userMessage', clientUserMessageId: 'accepted-id', content: [{ type: 'text', text: 'accepted' }] },
                ] },
            ] } });
            expect(f.consumed).toHaveBeenCalledExactlyOnceWith(['accepted-id'], { steered: undefined });
            expect(f.sendUser).not.toHaveBeenCalled();
            expect((await f.ledger()).entries['accepted-id'].state).toBe('consumed');

            f.submit('accepted', 'accepted-id');
            await f.root.activate();
            await vi.waitFor(() => expect(f.consumed).toHaveBeenCalledTimes(2));
            expect(f.native.queue).toHaveLength(0);
            expect(f.metadata().codexHistoryBaseline?.capture).toBe(true);
        } finally {
            vi.unstubAllEnvs();
        }
    });

    it.each([true, false])('acknowledges only an exact native batch version in deferred startup (%s)', async exact => {
        vi.stubEnv('HAPI_CODEX_LAZY_HISTORY_IDS', 'thread');
        try {
            const clientId = 'hapi-batch-startup';
            const members = ['part-a', 'part-b'].map(id => ({ id, input: [{ type: 'text', text: id }] }));
            const input = members.flatMap(member => member.input);
            const f = await fixture({ metadata: legacy(), native: { historyMode: 'paginated', turns: [
                { id: 'startup', status: 'completed', items: [
                    { id: 'a', type: 'userMessage', clientId, content: exact ? input : input.slice(0, 1) },
                ] },
            ] }, prepareDirectory: async directory => {
                await writeFile(join(directory, 'sid.queue.json'), JSON.stringify({
                    version: 2,
                    entries: Object.fromEntries(members.map(member => [member.id, { input: member.input, state: 'unknown', batchId: clientId }])),
                    batches: { [clientId]: { clientId, nativeId: 'native-batch', key: 'test', state: 'unknown',
                        versions: [{ input, members, status: 'eligible' }] } },
                }));
            } });
            if (exact) {
                expect(f.consumed).toHaveBeenCalledExactlyOnceWith(['part-a', 'part-b'], { steered: undefined });
            } else {
                expect(f.consumed).not.toHaveBeenCalled();
                expect(f.uncertain).toHaveBeenCalledWith(['part-a', 'part-b']);
            }
            expect(f.sendUser).not.toHaveBeenCalled();
        } finally {
            vi.unstubAllEnvs();
        }
    });

    it('imports native history into a newly bound session', async () => {
        const f = await fixture({ native: { turns: [{ id: 'old', status: 'completed', items: [{ id: 'a', type: 'agentMessage', text: 'native only' }] }] } });
        expect(f.send.mock.calls.map(([body]) => body.message)).toEqual(['native only']);
        expect(f.metadata().codexHistoryBaseline).toMatchObject({ turns: [], pending: [] });
    });

    it('keeps stable-id replay for sessions already created by the shared launcher', async () => {
        const current = { path: '/repo', host: 'test', codexSessionId: 'thread', capabilities: { concurrentClients: true } };
        const f = await fixture({ metadata: { ...current, ...legacyHistoryCapture(current) },
            native: { turns: [{ id: 'unseen', status: 'completed', items: [{ id: 'a', type: 'agentMessage', text: 'undelivered' }] }] } });
        expect(f.send.mock.calls.map(([body]) => body.message)).toEqual(['undelivered']);
        expect(f.metadata().codexHistoryBaseline).toMatchObject({ turns: [], pending: [] });
    });

    it('reconciles legacy rows after an interrupted pre-fix shared replay', async () => {
        const current = { path: '/repo', host: 'test', codexSessionId: 'thread', capabilities: { concurrentClients: true } };
        const stableId = 'codex:thread:already-replayed:stable-reply:agent_message';
        const turns: NativeTurn[] = [
            { id: 'legacy', status: 'completed', items: [{ id: 'legacy-reply', type: 'agentMessage', text: 'legacy reply' }] },
            { id: 'already-replayed', status: 'completed', items: [{ id: 'stable-reply', type: 'agentMessage', text: 'stable reply' }] },
            { id: 'missing', status: 'completed', items: [{ id: 'missing-reply', type: 'agentMessage', text: 'missing reply' }] },
        ];
        const f = await fixture({ metadata: { ...current, ...legacyHistoryCapture(current) }, native: { turns }, storedMessages: [
            storedAgent(1, 'legacy reply', { turnId: 'legacy' }),
            storedAgent(2, 'stable reply', { localId: stableId, turnId: 'already-replayed' }),
        ] });

        // The stable row is replayed with its original ID for Hub deduplication.
        expect(f.send.mock.calls.map(([, id]) => id)).toEqual([stableId, 'codex:thread:missing:missing-reply:agent_message']);
        expect(f.metadata().codexHistoryBaseline).toMatchObject({
            messageIds: ['codex:thread:legacy:legacy-reply:agent_message'], capture: false,
        });
    });

    it('records the empty baseline with the thread before an interruptible first import', async () => {
        const f = await fixture({ native: { failReads: true }, bindMayFail: true });
        expect(f.metadata()).toMatchObject({ codexSessionId: 'thread', codexHistoryBaseline: { turns: [] } });
    });

    it('resumes an interrupted first legacy capture after a restart', async () => {
        const old = { id: 'old', status: 'completed', items: [{ id: 'a', type: 'agentMessage', text: 'stored without local id' }] };
        const first = await fixture({ metadata: legacy(), native: { turns: [old], failReads: true }, bindMayFail: true });
        expect(first.metadata().codexHistoryBaseline).toMatchObject({ capture: true });
        const restarted = await fixture({ metadata: first.metadata(), native: { turns: [old] },
            storedMessages: [storedAgent(1, 'stored without local id', { turnId: 'old' })] });
        expect(restarted.send).not.toHaveBeenCalled();
        expect(restarted.metadata().codexHistoryBaseline).toMatchObject({ messageIds: ['codex:thread:old:a:agent_message'], capture: false });
    });

    it('keeps capturing a legacy child whose history read failed', async () => {
        const childTurns = [{ id: 'child-turn', status: 'completed', items: [{ id: 'c', type: 'agentMessage', text: 'stored child' }] }];
        const f = await fixture({ metadata: legacy(), native: { children: { child: childTurns }, failChildren: true },
            storedMessages: [storedAgent(1, 'stored child', { childId: 'child' })] });
        expect(f.metadata().codexHistoryBaseline).toMatchObject({ turns: [], pending: ['child'] });
        f.native.failChildren = false; f.native.initialized = false; f.native.abandoned();
        await vi.waitFor(() => expect(f.metadata().codexHistoryBaseline).toMatchObject({ messageIds: ['codex:child:child-turn:c:agent_message'], pending: [] }));
        expect(f.send).not.toHaveBeenCalled();
    });

    it('fails startup if the root socket closes during the final legacy child read', async () => {
        const f = await fixture({ metadata: legacy(), bindMayFail: true, native: {
            children: { child: [{ id: 'child-turn', status: 'completed', items: [] }] },
            disconnectOnChildRead: 'child',
        } });

        expect(f.bindError).toEqual(new Error('Shared Codex connection closed during child reconciliation'));
        expect(f.metadata().codexHistoryBaseline).toMatchObject({ capture: true });
        await expect(f.root.activate()).rejects.toThrow('Shared Codex connection unavailable during activation');
        expect(f.sessionReady).not.toHaveBeenCalled();
    });

    it.each(['legacy-excluded', null])('uses the preserved legacy fork preview boundary (%s)', async storedLocalId => {
        const turns: NativeTurn[] = [
            { id: 'latest-completed', status: 'completed', items: [
                { type: 'userMessage', id: 'first', content: [{ type: 'text', text: 'done' }] },
                { type: 'agentMessage', id: 'answer', text: 'completed reply' },
            ] },
            { id: 'partial', status: 'interrupted', items: [
                { type: 'userMessage', id: 'excluded', content: [{ type: 'text', text: 'partial question' }] },
            ] },
        ];
        const f = await fixture({ metadata: legacy(), native: { turns }, storedMessages: [
            storedUser(1, 'done', 'legacy-first'), storedAgent(2, 'completed reply'),
            storedUser(3, 'partial question', storedLocalId ?? undefined),
        ] });
        for (const current of [f, await fixture({ metadata: f.metadata(), native: { turns } })]) {
            await current.root.activate();
            const preview = current.rpc.get(RPC_METHODS.PreviewForkBoundary)!;
            const response = preview({ mode: 'latestCompleted' });
            if (storedLocalId) {
                await expect(response).resolves.toEqual({ nativeTurnId: 'latest-completed', cutBeforeLocalId: storedLocalId });
                expect(current.metadata().conversationHistoryPoints?.[storedLocalId]).toBe(true);
                expect(current.metadata().conversationHistoryTurns?.[storedLocalId]).toBe('partial');
                await expect(preview({ mode: 'message', messageLocalId: storedLocalId }))
                    .resolves.toEqual({ nativeTurnId: 'latest-completed', cutBeforeLocalId: storedLocalId });
            } else {
                await expect(response).rejects.toThrow('stored legacy boundary has no local ID');
            }
        }
    });

    it('never absorbs a child turn started after the bind into a delayed capture', async () => {
        const childTurns = [{ id: 'child-turn', status: 'completed', items: [{ id: 'c', type: 'agentMessage', text: 'stored child' }] }];
        const f = await fixture({ metadata: legacy(), native: { children: { child: childTurns }, failChildren: true },
            storedMessages: [storedAgent(1, 'stored child', { childId: 'child' })] });
        f.native.children.child.push({ id: 'missed', status: 'completed', startedAt: Math.floor(Date.now() / 1000) + 1,
            items: [{ id: 'm', type: 'agentMessage', text: 'during gap' }] });
        f.native.failChildren = false; f.native.initialized = false; f.native.abandoned();
        await vi.waitFor(() => expect(f.metadata().codexHistoryBaseline).toMatchObject({ messageIds: ['codex:child:child-turn:c:agent_message'], pending: [] }));
        expect(f.send.mock.calls.map(([body]) => body.message.message)).toEqual(['during gap']);
    });

    it('keeps the original cutoff and pending children across a restart', async () => {
        const childTurns: NativeTurn[] = [{ id: 'child-turn', status: 'completed', items: [{ id: 'c', type: 'agentMessage', text: 'stored child' }] }];
        const first = await fixture({ metadata: legacy(), native: { children: { child: childTurns }, failChildren: true } });
        const baseline = first.metadata().codexHistoryBaseline!;
        const restarted = await fixture({ metadata: { codexSessionId: 'thread', codexHistoryBaseline: baseline }, native: { children: { child: [...childTurns,
            { id: 'missed', status: 'completed', startedAt: baseline.before + 1, items: [{ id: 'm', type: 'agentMessage', text: 'during gap' }] }] } },
            storedMessages: [storedAgent(1, 'stored child', { childId: 'child' })] });
        expect(restarted.metadata().codexHistoryBaseline).toEqual({ turns: [], messageIds: ['codex:child:child-turn:c:agent_message'],
            before: baseline.before, pending: [], capture: false });
        expect(restarted.send.mock.calls.map(([body]) => body.message.message)).toEqual(['during gap']);
    });
});

describe('externally attached root', () => {
    it('skips MCP, instructions and initial settings injection, and disables lifecycle actions', async () => {
        const builds = vi.mocked(buildHapiMcpBridge).mock.calls.length;
        const calls = vi.spyOn(CodexAppServerClient.prototype, 'request');
        const beforeSubscribe = vi.fn(async () => {});
        const end = vi.fn(async () => {});
        try {
            const f = await fixture({ attached: true, end, beforeSubscribe });
            await f.root.activate({ permissionMode: 'yolo', model: 'must-not-inject' });
            expect(vi.mocked(buildHapiMcpBridge).mock.calls).toHaveLength(builds);
            expect(beforeSubscribe).toHaveBeenCalledWith('thread');
            expect(calls).toHaveBeenCalledWith('thread/resume', { threadId: 'thread' });
            expect(calls.mock.calls.some(([method]) => ['thread/start', 'thread/settings/update', 'thread/metadata/update'].includes(method))).toBe(false);
            expect(() => f.root.config({})).toThrow('cannot inject');
            expect(f.metadata().capabilities).toMatchObject({ terminal: false, conversationHistory: {
                forkCurrent: false, forkAtMessage: false, forkLatestCompleted: false, rewindToMessage: false } });
            await expect(f.rpc.get(RPC_METHODS.ClearConversation)!({})).rejects.toThrow('owning desktop');
            await expect(f.rpc.get(RPC_METHODS.ForkConversation)!({})).rejects.toThrow('owning desktop');
            await f.root.close(false);
            expect(calls.mock.calls.some(([method]) => ['thread/archive', 'thread/queue/delete', 'turn/interrupt'].includes(method))).toBe(false);
        } finally { calls.mockRestore(); }
    });
    it.each(['thread/reverted', 'thread/rolledBack'])('freezes immediately on native %s', async method => {
        const end = vi.fn(async () => {}); const f = await fixture({ attached: true, end });
        await f.root.activate();
        f.native.notify(method, { threadId: 'thread' });
        expect(f.metadata().conversationHistoryDiverged).toBe(true);
        expect(f.metadata().codexRuntime?.state).toBe('history-changed');
        expect(end).toHaveBeenCalledWith(f.root, false, 'history-changed');
        await expect(f.rpc.get(RPC_METHODS.SetSessionConfig)!({ model: 'changed' })).rejects.toThrow('stopping');
    });
    it.each(['thread/deleted', 'thread/closed'])('detaches on native %s without archiving the engine', async method => {
        const end = vi.fn(async () => {}); const f = await fixture({ attached: true, end });
        await f.root.activate(); f.native.notify(method, { threadId: 'thread' }); await f.drain();
        expect(end).toHaveBeenCalledWith(f.root, false, 'unavailable');
    });
    it('fails closed on unverifiable native history and never reconnects a lost engine', async () => {
        const end = vi.fn(async () => {}); const f = await fixture({ attached: true, end });
        await f.root.activate();
        const request = vi.spyOn(f.root.client, 'request').mockRejectedValue(new Error('read unavailable'));
        await expect(f.root.refresh()).rejects.toThrow('read unavailable');
        expect(end).toHaveBeenCalledWith(f.root, false, 'unavailable');
        request.mockRestore();
        const other = await fixture({ attached: true, end }); await other.root.activate();
        other.native.initialized = false; other.native.abandoned();
        expect(end).toHaveBeenCalledWith(other.root, false, 'unavailable');
        expect(other.native.initialized).toBe(false);
    });
    it('revalidates history before an explicit native control instead of relying only on rewrite notifications', async () => {
        let changed = false;
        const validateHistory = vi.fn(async () => { if (changed) throw new Error('changed history'); });
        const end = vi.fn(async () => {}); const f = await fixture({ attached: true, end, validateHistory });
        await f.root.activate(); changed = true;
        const request = vi.spyOn(f.root.client, 'request');
        await expect(f.rpc.get(RPC_METHODS.SetSessionConfig)!({ model: 'must-not-apply' })).rejects.toThrow('changed history');
        expect(request.mock.calls.some(([method]) => method === 'thread/settings/update')).toBe(false);
        expect(end).toHaveBeenCalledWith(f.root, false, 'unavailable');
    });
});

describe('native readiness after Hub reconnect', () => {
    it('replays readiness only after an activated root revalidates native history', async () => {
        const f = await fixture()
        f.reconnect()
        await vi.waitFor(() => expect(f.state().steeringActive).toBe(false))
        expect(f.sessionReady).not.toHaveBeenCalled()
        await f.root.activate()
        expect(f.sessionReady).toHaveBeenCalledTimes(1)
        f.reconnect()
        await vi.waitFor(() => expect(f.sessionReady).toHaveBeenCalledTimes(2))
    })

    it('does not replay readiness if native revalidation fails', async () => {
        const f = await fixture()
        await f.root.activate()
        const read = vi.spyOn(f.root.client, 'request').mockRejectedValue(new Error('native unavailable'))
        f.reconnect()
        await vi.waitFor(() => expect(read).toHaveBeenCalledWith('thread/read', expect.anything()))
        await new Promise(resolve => setTimeout(resolve, 10))
        expect(f.sessionReady).toHaveBeenCalledTimes(1)
    })
})

describe('async question delivery', () => {
    const item = { type: 'agentMessage', id: 'async_call', delivery: 'async', text: 'Which client?',
        questions: [{ title: 'Which client?', options: ['Web', 'Terminal'] }] };

    it.each([false, true])('routes question answers through native user input (active: %s)', async active => {
        const f = await fixture(); await f.root.activate();
        if (active) f.native.notify('turn/started', { threadId: 'thread', turn: { id: 'turn', status: 'inProgress' } });
        f.native.notify('item/completed', { threadId: 'thread', turnId: 'turn', item });
        await f.drain();
        const q = asyncQuestionsForItem('thread', item)[0];
        expect(f.state().requests![q.id].tool).toBe('request_user_input');
        const method = active ? 'turn/steer' : 'turn/start';
        const original = f.root.client.request.bind(f.root.client);
        const request = vi.spyOn(f.root.client, 'request').mockImplementation(async (name, params) => {
            if (name !== method) return original(name, params);
            const p = params as Record<string, unknown>;
            f.native.notify('item/completed', { threadId: 'thread', turnId: 'answer-turn', item: {
                type: 'userMessage', id: 'native-answer', clientId: p.clientUserMessageId, content: p.input
            } });
            return {};
        });
        try {
            await f.rpc.get(RPC_METHODS.Permission)!({ id: q.id, approved: true, answers: { [q.questionItemId]: ['Web'] } });
            await f.drain();
            expect(request).toHaveBeenCalledWith(method, expect.objectContaining({ threadId: 'thread',
                ...(active ? { expectedTurnId: 'turn' } : {}), input: [expect.objectContaining({ text: expect.stringContaining(q.questionItemId.replaceAll('"', '\\"')) })] }));
            expect(f.native.responses).toEqual([]);
            expect(f.state().requests![q.id]).toBeUndefined();
            expect(f.state().completedRequests![q.id]).toMatchObject({ status: 'resolved' });
        } finally { request.mockRestore(); }
    });

    it('preserves an explicit dismissal when a new root replays the same native thread', async () => {
        const before = await fixture(); await before.root.activate();
        before.native.notify('item/completed', { threadId: 'thread', turnId: 'turn', item });
        await before.drain();
        const q = asyncQuestionsForItem('thread', item)[0];
        await before.rpc.get(RPC_METHODS.Permission)!({ id: q.id, approved: false });
        await before.root.close(false);

        const after = await fixture({ initialState: before.state() });
        after.native.thread.turns = [{ id: 'turn', status: 'completed', items: [item] }];
        await after.root.refresh();
        expect(after.state().requests?.[q.id]).toBeUndefined();
        expect(after.state().completedRequests?.[q.id]).toMatchObject({ status: 'canceled', decision: 'denied' });
    });

    it('retains unanswered questions across turn completion and native reconnect', async () => {
        const f = await fixture(); await f.root.activate();
        f.native.thread.turns = [{ id: 'turn', status: 'completed', items: [item] }];
        f.native.notify('item/completed', { threadId: 'thread', turnId: 'turn', item });
        f.native.notify('turn/completed', { threadId: 'thread', turn: f.native.thread.turns[0] });
        await f.drain();
        const q = asyncQuestionsForItem('thread', item)[0];
        expect(f.state().requests![q.id]).toBeDefined();
        f.native.initialized = false; f.native.abandoned();
        await vi.waitFor(() => expect(f.native.initialized).toBe(true));
        await f.root.refresh();
        expect(f.state().requests![q.id]).toBeDefined();
        expect(f.state().completedRequests?.[q.id]).toBeUndefined();
    });
});

async function startCompaction(f: Awaited<ReturnType<typeof fixture>>, id = 'input', turnId = 'compacting-turn') {
    f.native.queue = [{ id: `native-${id}`, clientUserMessageId: id, input: [{ type: 'text', text: id }] }];
    await f.root.refresh();
    f.native.queue = [];
    // Native removes input before announcing the turn and before recording userMessage.
    f.native.notify('thread/queue/changed', { threadId: 'thread' });
    await vi.waitFor(() => expect(f.uncertain).toHaveBeenCalledWith(expect.arrayContaining([id])));
    const turn = { id: turnId, status: 'inProgress', items: [] };
    f.native.thread.turns.push(turn);
    f.native.notify('turn/started', { threadId: 'thread', turn });
    f.native.notify('item/started', { threadId: 'thread', turnId, item: { id: 'compact', type: 'contextCompaction' } });
    return turn;
}

describe('optional bounded history replay', () => {
    it.each([
        { selected: true, fullHistory: false, bounded: true },
        { selected: true, fullHistory: true, bounded: false },
        { selected: false, fullHistory: false, bounded: false },
    ])('reads the expected history window: %j', async ({ selected, fullHistory, bounded }) => {
        const f = await fixture();
        vi.stubEnv('HAPI_CODEX_LAZY_HISTORY_IDS', selected ? ' other, thread ' : 'other');
        const request = vi.spyOn(f.root.client, 'request');
        request.mockResolvedValueOnce({ thread: { id: 'thread', historyMode: 'paginated' } });
        if (bounded) request.mockResolvedValueOnce({ data: [{ id: 'new', items: [] }], nextCursor: 'older' });
        else request.mockResolvedValueOnce({ data: [{ id: 'old', items: [] }], nextCursor: 'next' })
            .mockResolvedValueOnce({ data: [{ id: 'new', items: [] }] });
        try {
            expect((await f.root.readThread('thread', fullHistory)).turns).toEqual(
                bounded ? [{ id: 'new', items: [] }] : [{ id: 'old', items: [] }, { id: 'new', items: [] }]);
            const calls = request.mock.calls.filter(([method]) => method === 'thread/turns/list');
            expect(calls).toHaveLength(bounded ? 1 : 2);
            expect(calls[0]?.[1]).toMatchObject(bounded
                ? { sortDirection: 'desc', limit: 1, itemsView: 'full' }
                : { sortDirection: 'asc', itemsView: 'full' });
        } finally { request.mockRestore(); vi.unstubAllEnvs(); }
    });

    it('retains legacy history reads when the native thread does not support pagination', async () => {
        const f = await fixture();
        vi.stubEnv('HAPI_CODEX_LAZY_HISTORY_IDS', 'thread');
        const request = vi.spyOn(f.root.client, 'request');
        request.mockResolvedValueOnce({ thread: { id: 'thread' } })
            .mockResolvedValueOnce({ thread: { id: 'thread', turns: [{ id: 'old', items: [] }] } });
        try {
            expect((await f.root.readThread()).turns).toEqual([{ id: 'old', items: [] }]);
            expect(request).toHaveBeenLastCalledWith('thread/read', { threadId: 'thread', includeTurns: true });
        } finally { request.mockRestore(); vi.unstubAllEnvs(); }
    });

    it.each([true, false])('preserves initial subscription and child discovery; selected root: %s', async selected => {
        const f = await fixture();
        vi.stubEnv('HAPI_CODEX_LAZY_HISTORY_IDS', selected ? 'thread' : 'other');
        const request = vi.spyOn(f.root.client, 'request');
        try {
            await f.root.bind('thread', {}, true);
            expect(request).toHaveBeenCalledWith('thread/resume', { threadId: 'thread' });
            expect(request.mock.calls.some(([method]) => method === 'thread/list')).toBe(true);
        } finally { request.mockRestore(); vi.unstubAllEnvs(); }
    });

    it('restores loaded child subscriptions, pending questions and live events after a lazy-root reconnect', async () => {
        const f = await fixture();
        vi.stubEnv('HAPI_CODEX_LAZY_HISTORY_IDS', 'thread');
        const question: NativeRequest = { id: 'native-question', method: 'item/tool/requestUserInput', params: {
            threadId: 'child', turnId: 'child-turn', itemId: 'question',
            questions: [{ id: 'choice', header: 'Choose', question: 'Which?', options: [{ label: 'A', description: 'A' }] }]
        } };
        const original = f.root.client.request.bind(f.root.client);
        const request = vi.spyOn(f.root.client, 'request').mockImplementation(async (method, params) => {
            const p = params as Record<string, unknown> | undefined;
            if (method === 'thread/list') return { data: [{ id: 'child', parentThreadId: 'thread' }, { id: 'unloaded', parentThreadId: 'thread' }] };
            if (method === 'thread/loaded/list') return { data: ['child', 'unrelated'] };
            if (method === 'thread/read' && p?.threadId === 'child') return { thread: { id: 'child', parentThreadId: 'thread' } };
            if (method === 'thread/resume' && p?.threadId === 'child') {
                f.native.serverRequest(question);
                f.native.notify('item/completed', { threadId: 'child', turnId: 'child-turn',
                    item: { id: 'answer', type: 'agentMessage', text: 'Child still connected' } });
                return { thread: { id: 'child' } };
            }
            return original(method, params);
        });
        try {
            await f.root.activate();
            f.native.serverRequest(question);
            await vi.waitFor(() => expect(Object.keys(f.state().requests ?? {})).toHaveLength(1));
            const oldKey = Object.keys(f.state().requests!)[0];
            f.native.initialized = false; f.native.abandoned();
            await vi.waitFor(() => expect(request).toHaveBeenCalledWith('thread/resume', { threadId: 'child', excludeTurns: true }));
            await vi.waitFor(() => {
                expect(f.state().completedRequests?.[oldKey]?.status).toBe('canceled');
                expect(Object.keys(f.state().requests ?? {})).toHaveLength(1);
                expect(Object.keys(f.state().requests!)[0]).not.toBe(oldKey);
            });
            const newKey = Object.keys(f.state().requests!)[0];
            await f.rpc.get(RPC_METHODS.Permission)!({ id: newKey, approved: true, answers: { choice: ['A'] } });
            await vi.waitFor(() => expect(f.native.responses).toContainEqual({
                id: 'native-question', result: { answers: { choice: { answers: ['A'] } } }
            }));
            await vi.waitFor(() => expect(f.send).toHaveBeenCalledWith(expect.objectContaining({
                type: 'agent-run-trace', agentId: 'child', message: expect.objectContaining({ type: 'message', message: 'Child still connected' })
            }), expect.any(String)));
            expect(request.mock.calls.some(([method, params]) => method === 'thread/resume'
                && ['unloaded', 'unrelated'].includes(String((params as Record<string, unknown>)?.threadId)))).toBe(false);
            expect(request.mock.calls.some(([method, params]) => method === 'thread/read'
                && (params as Record<string, unknown>)?.includeTurns === true
                && (params as Record<string, unknown>)?.threadId === 'child')).toBe(false);
            expect(request.mock.calls.some(([method, params]) => method === 'thread/turns/list'
                && (params as Record<string, unknown>)?.threadId === 'child')).toBe(false);
        } finally { request.mockRestore(); vi.unstubAllEnvs(); }
    });
});
describe('historical fork during generation', () => {
    it('rejects steered and unknown-status boundaries before creating a child', async () => {
        const create = vi.fn<RootHost['create']>()
        const f = await fixture({ create })
        f.native.thread.turns = [
            { id: 'earlier', status: 'completed', items: [
                { id: 'u1', type: 'userMessage', clientId: 'first', content: [{ type: 'text', text: 'first prompt' }] },
                { id: 'u2', type: 'userMessage', clientId: 'steer' }
            ] },
            { id: 'unknown', status: 'unknown', items: [{ id: 'u3', type: 'userMessage', clientId: 'unknown' }] },
            { id: 'running', status: 'inProgress', items: [] }
        ]
        await f.root.refresh()
        await f.root.activate()
        await expect(f.rpc.get(RPC_METHODS.ForkConversation)!({ messageLocalId: 'steer' })).rejects.toThrow('first message')
        await expect(f.rpc.get(RPC_METHODS.ForkConversation)!({ messageLocalId: 'unknown' })).rejects.toThrow('completed')
        expect(create).not.toHaveBeenCalled()
    })
    it('creates a child before a completed turn without interrupting the active source', async () => {
        const initialSettings = vi.fn(async () => {})
        const create = vi.fn<RootHost['create']>(async () => ({ threadId: 'child',
            session: { sessionId: 'child-session' }, initialSettings }) as unknown as SharedCodexRoot)
        const f = await fixture({ create })
        f.native.thread.turns = [
            { id: 'earlier', status: 'completed', items: [{ id: 'u1', type: 'userMessage', clientId: 'local-earlier' }] },
            { id: 'running', status: 'inProgress', items: [{ id: 'u2', type: 'userMessage', clientId: 'local-running' }] }
        ]
        await f.root.refresh()
        await f.root.activate()
        const request = vi.spyOn(f.root.client, 'request')
        const fork = f.rpc.get(RPC_METHODS.ForkConversation)!
        await expect(fork({ messageLocalId: 'local-earlier' })).resolves.toEqual({ nativeSessionId: 'child', sessionId: 'child-session' })
        expect(create).toHaveBeenCalledWith('thread/fork', expect.objectContaining({ threadId: 'thread', beforeTurnId: 'earlier' }), f.root)
        expect(f.state().steeringActive).toBe(true)
        expect(request.mock.calls.some(([method]) => method === 'turn/interrupt')).toBe(false)
        await expect(fork({})).rejects.toThrow('busy')
        await expect(fork({ messageLocalId: 'local-running' })).rejects.toThrow('completed')
        expect(create).toHaveBeenCalledTimes(1)
    })
})

describe('compaction delivery confirmation', () => {
    async function compactBatch() {
        const f = await fixture();
        await f.root.activate();
        f.submit('BATCH-A', 'original-A');
        await vi.waitFor(() => expect(f.native.queue).toHaveLength(1));
        f.submit('BATCH-B', 'original-B');
        await vi.waitFor(() => expect(f.native.queue[0]?.input).toEqual([
            { type: 'text', text: 'BATCH-A' }, { type: 'text', text: 'BATCH-B' }
        ]));
        const submission = structuredClone(f.native.queue[0]);
        f.native.notify('thread/queue/changed', { threadId: 'thread' });
        await f.drain();
        expect(f.uncertain).not.toHaveBeenCalled();
        f.native.queue = [];
        f.native.notify('thread/queue/changed', { threadId: 'thread' });
        const turn = { id: 'batch-turn', status: 'inProgress', items: [] };
        f.native.thread.turns.push(turn);
        f.native.notify('turn/started', { threadId: 'thread', turn });
        f.native.notify('item/started', { threadId: 'thread', turnId: turn.id,
            item: { id: 'batch-compact', type: 'contextCompaction' } });
        await f.drain();
        expect(f.state().codexCompactionPendingMessageIds).toEqual(['original-A', 'original-B']);
        expect(f.consumed).not.toHaveBeenCalled();
        return { f, submission, turn };
    }

    it('tracks every original batch member during compaction until native acceptance', async () => {
        const { f, submission, turn } = await compactBatch();
        f.native.notify('item/started', { threadId: 'thread', turnId: turn.id,
            item: { id: 'batch-user', type: 'userMessage', clientId: submission.clientUserMessageId, content: submission.input } });
        await f.drain();
        expect(f.consumed).toHaveBeenCalledExactlyOnceWith(['original-A', 'original-B'], { steered: undefined });
        expect(f.state().codexCompactionPendingMessageIds).toEqual([]);
        expect(f.native.queue).toEqual([]);
    });

    it.each(['completed', 'interrupted', 'failed'])('keeps an unaccepted batch uncertain after a %s compaction turn', async status => {
        const { f, turn } = await compactBatch();
        turn.status = status;
        f.native.notify('turn/completed', { threadId: 'thread', turn });
        await f.drain();
        expect(f.state().codexCompactionPendingMessageIds).toEqual([]);
        expect(f.consumed).not.toHaveBeenCalled();
        const ledger = await f.ledger();
        expect(ledger.entries['original-A'].state).toBe('unknown');
        expect(ledger.entries['original-B'].state).toBe('unknown');
        expect(f.native.queue).toEqual([]);
    });

    it('does not turn uncertainty discovered by a cold snapshot into live compaction evidence', async () => {
        const f = await fixture();
        f.native.queue = [{ id: 'old-native', clientUserMessageId: 'old', input: [] }];
        await f.root.refresh();
        f.native.queue = [];
        await f.root.refresh();
        expect(f.uncertain).toHaveBeenCalledWith(['old']);
        f.native.thread.turns.push({ id: 'later', status: 'inProgress', items: [] });
        f.native.notify('turn/started', { threadId: 'thread', turn: { id: 'later' } });
        f.native.notify('item/started', { threadId: 'thread', turnId: 'later', item: { id: 'c', type: 'contextCompaction' } });
        await f.drain();
        expect(f.state()).toMatchObject({ codexCompactionPendingMessageIds: [] });
    });

    it('reports only freshly dequeued input as waiting, without acknowledging or replaying it', async () => {
        const f = await fixture();
        const request = vi.spyOn(f.root.client, 'request');
        const turn = await startCompaction(f);
        await vi.waitFor(() => expect(f.state()).toMatchObject({ codexCompactionPendingMessageIds: ['input'] }));
        expect(f.consumed).not.toHaveBeenCalled();
        expect(request.mock.calls.some(([method]) => method === 'thread/queue/add')).toBe(false);
        f.native.notify('item/started', { threadId: 'thread', turnId: turn.id,
            item: { id: 'user', type: 'userMessage', clientId: 'input', content: [] } });
        await vi.waitFor(() => expect(f.consumed).toHaveBeenCalledWith(['input'], { steered: undefined }));
        expect(f.state()).toMatchObject({ codexCompactionPendingMessageIds: [] });
    });

    it.each(['completed', 'interrupted', 'failed'])('restores uncertainty when the turn is %s without consumption', async status => {
        const f = await fixture();
        const turn = await startCompaction(f);
        await vi.waitFor(() => expect(f.state()).toMatchObject({ codexCompactionPendingMessageIds: ['input'] }));
        turn.status = status;
        f.native.notify('turn/completed', { threadId: 'thread', turn });
        await vi.waitFor(() => expect(f.state()).toMatchObject({ codexCompactionPendingMessageIds: [] }));
        expect(f.consumed).not.toHaveBeenCalled();
        await startCompaction(f, 'next', 'next-turn');
        await vi.waitFor(() => expect(f.state()).toMatchObject({ codexCompactionPendingMessageIds: ['next'] }));
    });

    it('withdraws waiting at compaction completion and ignores child and stale turn events', async () => {
        const f = await fixture();
        const turn = await startCompaction(f);
        await vi.waitFor(() => expect(f.state()).toMatchObject({ codexCompactionPendingMessageIds: ['input'] }));
        for (const [threadId, turnId] of [['child', turn.id], ['thread', 'stale']]) {
            f.native.notify('item/completed', { threadId, turnId, item: { id: 'other', type: 'contextCompaction' } });
        }
        await f.drain();
        expect(f.state()).toMatchObject({ codexCompactionPendingMessageIds: ['input'] });
        f.native.notify('item/completed', { threadId: 'thread', turnId: turn.id, item: { id: 'compact', type: 'contextCompaction' } });
        await vi.waitFor(() => expect(f.state()).toMatchObject({ codexCompactionPendingMessageIds: [] }));
        expect(f.consumed).not.toHaveBeenCalled();
    });

    it('does not keep waiting after native disconnect or stopping', async () => {
        const f = await fixture();
        await startCompaction(f);
        await vi.waitFor(() => expect(f.state()).toMatchObject({ codexCompactionPendingMessageIds: ['input'] }));
        f.native.initialized = false;
        f.native.abandoned();
        expect(f.state()).toMatchObject({ codexCompactionPendingMessageIds: [] });
        await vi.waitFor(() => expect(f.native.initialized).toBe(true));
        await f.root.refresh();
        expect(f.state()).toMatchObject({ codexCompactionPendingMessageIds: [] });
        f.root.stopAccepting();
        expect(f.state()).toMatchObject({ codexCompactionPendingMessageIds: [] });
    });
});

async function completePlan(f: Awaited<ReturnType<typeof fixture>>, status = 'completed') {
    await f.root.applySettings({ collaborationMode: 'plan' });
    const turn = { id: 'plan-turn', status: 'inProgress', items: [{ id: 'plan-item', type: 'plan', text: '# Implement me' }] };
    f.native.thread.turns.push(turn);
    f.native.notify('turn/started', { threadId: 'thread', turn: { id: turn.id } });
    f.native.notify('item/completed', { threadId: 'thread', turnId: turn.id, item: turn.items[0] });
    expect(f.state().codexPlanProposalId).toBeNull();
    turn.status = status;
    f.native.notify('turn/completed', { threadId: 'thread', turn: { id: turn.id, status } });
    await vi.waitFor(() => expect(f.send).toHaveBeenCalledWith(expect.objectContaining({ name: 'ExitPlanMode' }), expect.any(String)));
    return codexPlanProposalId('thread', turn.id, 'plan-item');
}

it('keeps the active round measurable when only the hub reconnects', async () => {
        vi.useFakeTimers();
        try {
            vi.setSystemTime(1_000_000);
            const f = await fixture();
            await f.root.activate();
            const settled = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); await f.drain(); };
            f.native.notify('thread/tokenUsage/updated', { threadId: 'thread', tokenUsage: { total: { output_tokens: 100 } } });
            vi.setSystemTime(1_001_000);
            await f.drain();
            f.native.notify('turn/started', { threadId: 'thread', turn: { id: 'turn' } });
            vi.setSystemTime(1_002_000);
            await f.drain();
            // Hub-only reconnect: the native turn keeps running without a new
            // turn/started, so the active round's ledger identity, baseline
            // and windows must survive the replay.
            f.reconnect();
            await settled();
            f.native.notify('thread/tokenUsage/updated', { threadId: 'thread', tokenUsage: { total: { output_tokens: 160 } } });
            vi.setSystemTime(1_003_000);
            await f.drain();
            f.native.notify('turn/completed', { threadId: 'thread', turn: { id: 'turn', status: 'completed' } });
            vi.setSystemTime(1_004_000);
            await f.drain();
            expect(f.send.mock.calls.map(([body]) => body).filter(body => body.type === 'turn_duration')).toEqual([
                expect.objectContaining({ durationMs: 2_000, generationMs: 2_000, generationOutputTokens: 60 })
            ]);
        } finally { vi.useRealTimers(); }
    });

    it('keeps timing approval waits out of generation after a reconnect', async () => {
        vi.useFakeTimers();
        try {
            vi.setSystemTime(1_000_000);
            const f = await fixture();
            await f.root.activate();
            const settled = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); await f.drain(); };
            f.native.notify('thread/tokenUsage/updated', { threadId: 'thread', tokenUsage: { total: { output_tokens: 100 } } });
            vi.setSystemTime(1_001_000);
            await f.drain();
            // App-server reconnect: the re-armed permissions must keep the
            // host's user-wait hook, or approval waits count as generation.
            await (f.root as unknown as { reconnect(): Promise<void> }).reconnect();
            f.native.notify('turn/started', { threadId: 'thread', turn: { id: 'turn' } });
            vi.setSystemTime(1_002_000);
            await f.drain();
            const question: NativeRequest = { id: 'native-question', method: 'item/tool/requestUserInput', params: {
                threadId: 'thread', turnId: 'turn', itemId: 'question',
                questions: [{ id: 'choice', header: 'Choose', question: 'Which?', options: [{ label: 'A', description: 'A' }] }]
            } };
            vi.setSystemTime(1_003_000);
            f.native.serverRequest(question);
            for (let i = 0; i < 200 && Object.keys(f.state().requests ?? {}).length === 0; i++) await Promise.resolve();
            await f.drain();
            const key = Object.keys(f.state().requests!)[0];
            expect(key, 'approval surfaced after reconnect').toBeTruthy();
            vi.setSystemTime(1_003_500);
            await f.rpc.get(RPC_METHODS.Permission)!({ id: key, approved: true, answers: { choice: ['A'] } });
            await settled();
            f.native.notify('thread/tokenUsage/updated', { threadId: 'thread', tokenUsage: { total: { output_tokens: 160 } } });
            vi.setSystemTime(1_004_000);
            await f.drain();
            f.native.notify('turn/completed', { threadId: 'thread', turn: { id: 'turn', status: 'completed' } });
            vi.setSystemTime(1_005_000);
            await f.drain();
            // 3 s round with a 0.5 s wait for the user: 2.5 s of generation.
            expect(f.send.mock.calls.map(([body]) => body).filter(body => body.type === 'turn_duration')).toEqual([
                expect.objectContaining({ durationMs: 3_000, generationMs: 2_500, generationOutputTokens: 60 })
            ]);
        } finally { vi.useRealTimers(); }
    });

    describe('shared permission modes', () => {
    it('switches native auto-review on and back to the human reviewer', async () => {
        const f = await fixture();
        expect((await f.root.applySettings({ permissionMode: 'autoReview' })).applied.permissionMode).toBe('autoReview');
        expect(f.root.client).toMatchObject({ settings: { approvalPolicy: 'on-request', approvalsReviewer: 'auto_review', sandboxPolicy: { type: 'workspaceWrite' } } });
        expect((await f.root.applySettings({ permissionMode: 'default' })).applied.permissionMode).toBe('default');
        expect(f.root.client).toMatchObject({ settings: { approvalsReviewer: 'user' } });
    });
});

describe('shared plan actions', () => {
    it('allows the Hub retry callback to resubmit input after a failed preflight read', async () => {
        const f = await fixture();
        await f.root.activate();
        const original = f.root.client.request.bind(f.root.client);
        let failLookup = true;
        vi.spyOn(f.root.client, 'request').mockImplementation(async (method, params) => {
            if (method === 'thread/queue/list' && failLookup) {
                failLookup = false;
                throw new Error('preflight read failed');
            }
            return original(method, params);
        });
        f.submit('retry me', 'retry-id');
        await vi.waitFor(() => expect(f.events).toHaveBeenCalledWith({
            type: 'message', message: expect.stringContaining('preflight read failed')
        }));
        expect(f.native.queue).toHaveLength(0);
        await expect(f.retry('retry-id')).resolves.toBe(true);
        f.submit('retry me', 'retry-id');
        await vi.waitFor(() => expect(f.native.queue).toHaveLength(1));
        await expect(f.retry('retry-id')).resolves.toBe(false);
    });

    it('applies remote change_title as metadata.name then lets native terminal rename win', async () => {
        const f = await fixture();
        const item = { id: 'title', type: 'mcpToolCall', server: 'hapi', tool: 'change_title',
            arguments: { title: 'Remote title' }, status: 'completed', result: { content: [], isError: false } };
        f.native.notify('item/completed', { threadId: 'thread', turnId: 'turn', item });
        await vi.waitFor(() => expect(f.metadata().name).toBe('Remote title'));
        f.native.notify('thread/name/updated', { threadId: 'thread', threadName: 'Terminal title' });
        await vi.waitFor(() => expect(f.metadata().name).toBe('Terminal title'));
        await f.root.refresh();
        expect(f.metadata().name).toBe('Terminal title');
    });

    it('preserves content while native turns, mode changes and disconnects withdraw controls', async () => {
        const f = await fixture();
        const id = await completePlan(f);
        expect(f.state().codexPlanProposalId).toBe(id);
        expect(f.state().requests).toEqual({});
        await f.root.applySettings({ collaborationMode: 'default' });
        expect(f.state().codexPlanProposalId).toBeNull();
        await f.root.applySettings({ collaborationMode: 'plan' });
        expect(f.state().codexPlanProposalId).toBe(id);
        f.native.initialized = false; f.native.abandoned();
        expect(f.state().codexPlanProposalId).toBeNull();
        await vi.waitFor(() => expect(f.state().codexPlanProposalId).toBe(id));
        f.native.notify('turn/started', { threadId: 'thread', turn: { id: 'new' } });
        f.native.notify('turn/completed', { threadId: 'thread', turn: { id: 'plan-turn', status: 'completed' } });
        expect(f.state().codexPlanProposalId).toBeNull();
        expect(f.send.mock.calls.some(([message]) => message.input?.plan === '# Implement me')).toBe(true);
    });

    it.each(['failed', 'interrupted'])('does not offer a proposal from a %s turn', async status => {
        const f = await fixture();
        await completePlan(f, status);
        await f.root.refresh();
        expect(f.state().codexPlanProposalId).toBeNull();
    });

    it('uses only the latest root turn when replaying history', async () => {
        const f = await fixture();
        const id = await completePlan(f);
        f.reconnect();
        await f.root.refresh();
        await vi.waitFor(() => expect(f.state().codexPlanProposalId).toBe(id));
        f.native.thread.turns.push({ id: 'new', status: 'completed', items: [] });
        await f.root.refresh();
        expect(f.state().codexPlanProposalId).toBeNull();
        f.native.notify('item/completed', { threadId: 'child', turnId: 'child-turn', item: { id: 'p', type: 'plan', text: 'child' } });
        expect(f.state().codexPlanProposalId).toBeNull();
    });

    it('switches mode and submits once across repeated Web actions and lost replies', async () => {
        const f = await fixture();
        await f.root.activate();
        const id = await completePlan(f);
        const action = () => f.rpc.get(RPC_METHODS.ImplementCodexPlan)!({ planId: id });
        const request = vi.spyOn(f.root.client, 'request');
        expect(await Promise.all([action(), action()])).toEqual([{ ok: true }, { ok: true }]);
        f.reconnect();
        expect(await action()).toEqual({ ok: true });
        expect(request.mock.calls.filter(([method]) => method === 'thread/queue/add')).toHaveLength(1);
        const settingsIndex = request.mock.calls.findIndex(([method]) => method === 'thread/settings/update');
        const queueIndex = request.mock.calls.findIndex(([method]) => method === 'thread/queue/add');
        expect(settingsIndex).toBeLessThan(queueIndex);
        expect(request.mock.calls[settingsIndex][1]).toMatchObject({ collaborationMode: { mode: 'default' } });
        expect(f.native.queue[0]).toMatchObject({ input: [{ type: 'text', text: 'Implement the plan.' }] });
        expect(f.state().codexPlanProposalId).toBeNull();
    });

    it('does not let a slow history snapshot resurrect a plan after native continuation', async () => {
        const f = await fixture();
        await completePlan(f);
        const request = f.root.client.request.bind(f.root.client);
        let release!: () => void;
        const blocked = new Promise<void>(resolve => { release = resolve; });
        let reading!: () => void;
        const started = new Promise<void>(resolve => { reading = resolve; });
        vi.spyOn(f.root.client, 'request').mockImplementation(async (method, params) => {
            const result = await request(method, params);
            if (method === 'thread/read' && (params as { includeTurns?: boolean }).includeTurns) {
                reading(); await blocked;
            }
            return result;
        });
        const refresh = f.root.refresh();
        await started;
        f.native.notify('turn/started', { threadId: 'thread', turn: { id: 'terminal-continued' } });
        release(); await refresh;
        expect(f.state().codexPlanProposalId).toBeNull();
    });

    it('does not change mode when native input appears during the action preflight', async () => {
        const f = await fixture();
        await f.root.activate();
        const id = await completePlan(f);
        const request = f.root.client.request.bind(f.root.client);
        const spy = vi.spyOn(f.root.client, 'request').mockImplementation(async (method, params) => {
            const result = await request(method, params);
            if (method === 'thread/queue/list') f.native.notify('turn/started', { threadId: 'thread', turn: { id: 'terminal' } });
            return result;
        });
        expect(await f.rpc.get(RPC_METHODS.ImplementCodexPlan)!({ planId: id })).toMatchObject({ ok: false, code: 'stale_plan' });
        expect(spy.mock.calls.some(([method]) => method === 'thread/settings/update')).toBe(false);
        expect(f.native.queue).toHaveLength(0);
    });

    it('rejects stale proposals and native activity arriving during the mode switch', async () => {
        const f = await fixture();
        await f.root.activate();
        const id = await completePlan(f);
        const action = (planId = id) => f.rpc.get(RPC_METHODS.ImplementCodexPlan)!({ planId });
        expect(await action('old')).toMatchObject({ ok: false, code: 'stale_plan' });
        const request = f.root.client.request.bind(f.root.client);
        vi.spyOn(f.root.client, 'request').mockImplementation(async (method, params) => {
            const result = await request(method, params);
            if (method === 'thread/settings/update') f.native.notify('turn/started', { threadId: 'thread', turn: { id: 'terminal' } });
            return result;
        });
        expect(await action()).toMatchObject({ ok: false, code: 'stale_plan' });
        expect(f.native.queue).toHaveLength(0);
    });

    it('does not resend an implementation with an unknown queue outcome', async () => {
        const f = await fixture();
        await f.root.activate();
        const id = await completePlan(f);
        const request = f.root.client.request.bind(f.root.client);
        const spy = vi.spyOn(f.root.client, 'request').mockImplementation(async (method, params) => {
            const result = await request(method, params);
            // An invalid response schema leaves delivery indeterminate even after acceptance.
            return method === 'thread/queue/add' ? {} : result;
        });
        const action = () => f.rpc.get(RPC_METHODS.ImplementCodexPlan)!({ planId: id });
        expect(await action()).toMatchObject({ ok: false, code: 'indeterminate' });
        f.native.queue = []; // Absence is not proof of cancellation or delivery.
        expect(await action()).toMatchObject({ ok: false, code: 'indeterminate' });
        expect(spy.mock.calls.filter(([method]) => method === 'thread/queue/add')).toHaveLength(1);
    });
});

describe('shared steering availability', () => {
    it('keeps idle sessions online without polling usage or publishing agent-state updates', async () => {
        const f = await fixture();
        const requests = vi.spyOn(f.root.client, 'request');
        const heartbeat = vi.spyOn(f.root.session, 'keepAlive');
        const updates = f.updateState.mock.calls.length;
        vi.useFakeTimers();

        await f.root.activate();
        await vi.advanceTimersByTimeAsync(5 * 60_000);

        expect(heartbeat).toHaveBeenCalled();
        expect(requests).not.toHaveBeenCalled();
        expect(f.updateState).toHaveBeenCalledTimes(updates);
    });

    it('publishes root turn transitions, ignores child turns, and clears on shutdown', async () => {
        const f = await fixture();
        expect(f.state().steeringActive).toBe(false);
        f.native.notify('turn/started', { threadId: 'thread', turn: { id: 'turn' } });
        expect(f.state().steeringActive).toBe(true);
        f.native.notify('turn/completed', { threadId: 'thread', turn: { id: 'old-turn' } });
        expect(f.state().steeringActive).toBe(true);
        f.native.notify('turn/completed', { threadId: 'thread', turn: { id: 'turn', status: 'completed' } });
        expect(f.state().steeringActive).toBe(false);
        f.native.notify('turn/started', { threadId: 'child', turn: { id: 'child-turn' } });
        expect(f.state().steeringActive).toBe(false);
        f.native.notify('turn/started', { threadId: 'thread', turn: { id: 'next' } });
        f.root.stopAccepting();
        expect(f.state().steeringActive).toBe(false);
    });

    it('reconciles native and Hub reconnects without publishing on every refresh', async () => {
        const f = await fixture();
        const updates = f.updateState.mock.calls.length;
        await f.root.refresh(); await f.root.refresh();
        expect(f.updateState).toHaveBeenCalledTimes(updates);
        f.native.thread.turns = [{ id: 'busy', status: 'inProgress', items: [] }];
        f.reconnect();
        await vi.waitFor(() => expect(f.state().steeringActive).toBe(true));
        f.native.initialized = false; f.native.abandoned();
        expect(f.state().steeringActive).toBe(false);
        await vi.waitFor(() => expect(f.state().steeringActive).toBe(true));
        f.native.thread.turns = [{ id: 'busy', status: 'completed', items: [] }];
        f.reconnect();
        await vi.waitFor(() => expect(f.state().steeringActive).toBe(false));
    });

    it('ends the shared root on hub-archived metadata (#1911 C2 / AC6)', async () => {
        const end = vi.fn<RootHost['end']>(async () => {});
        const f = await fixture({ end });
        await f.root.activate();
        expect(f.hubArchivedListenerCount()).toBe(1);
        f.emitHubArchived();
        await vi.waitFor(() => expect(end).toHaveBeenCalledTimes(1));
        expect(end.mock.calls[0]?.[0]).toBe(f.root);
    });

    it('ends when hubArchived was latched before activate (production order, #1911 AC6)', async () => {
        // Bootstrap may refuse CAS / noteHubArchived before Codex bind+activate
        // registers controls — same late-listener miss as other flavors.
        const end = vi.fn<RootHost['end']>(async () => {});
        const f = await fixture({ hubArchived: true, end });
        await f.root.activate();
        await vi.waitFor(() => expect(end).toHaveBeenCalledTimes(1));
    });
});

describe('shared root Abort retains the native queue (control: no drain/resume policy change)', () => {
    it('turn/interrupts only the active turn and leaves native queued entries intact', async () => {
        const f = await fixture();
        await f.root.activate();
        const requests: Array<{ method: string; params: unknown }> = [];
        const client = f.root.client as unknown as { request(method: string, params?: Record<string, unknown>): Promise<unknown> };
        const origRequest = client.request.bind(client);
        client.request = async (method: string, params: Record<string, unknown> = {}) => {
            requests.push({ method, params });
            if (method === 'turn/interrupt') return {};
            return origRequest(method, params);
        };

        // Drive an active native turn.
        f.native.notify('turn/started', { threadId: 'thread', turn: { id: 'turn-1' } });

        // A native queued submission is pending.
        await client.request('thread/queue/add', { clientUserMessageId: 'm1', input: [{ type: 'text', text: 'hi' }] });
        expect(f.native.queue.length).toBe(1);
        requests.length = 0;

        const abort = f.rpc.get(RPC_METHODS.Abort)!;
        await abort({});

        // Abort must call exactly one method — turn/interrupt for the active
        // turn — and must not drain, reset or replay the native queue.
        expect(requests).toEqual([{ method: 'turn/interrupt', params: { threadId: 'thread', turnId: 'turn-1' } }]);
        expect(f.native.queue.length).toBe(1);

        f.native.notify('turn/completed', { threadId: 'thread', turn: { id: 'turn-1', status: 'interrupted' } });
    });

    it('does not call turn/interrupt when no turn is active, and leaves the queue untouched', async () => {
        const f = await fixture();
        await f.root.activate();
        const requests: Array<{ method: string; params: unknown }> = [];
        const client = f.root.client as unknown as { request(method: string, params?: Record<string, unknown>): Promise<unknown> };
        const origRequest = client.request.bind(client);
        client.request = async (method: string, params: Record<string, unknown> = {}) => {
            requests.push({ method, params });
            if (method === 'turn/interrupt') return {};
            return origRequest(method, params);
        };

        const abort = f.rpc.get(RPC_METHODS.Abort)!;
        await abort({});

        expect(requests.filter((r) => r.method === 'turn/interrupt')).toEqual([]);
        expect(f.native.queue.length).toBe(0);
    });
});


describe('batch history fork boundaries', () => {
    it.each([1, 2])('forks at the first original member of a %i-member accepted batch', async count => {
        const create = vi.fn().mockResolvedValue({
            threadId: 'child-thread', session: { sessionId: 'child-session' }, initialSettings: vi.fn()
        });
        const f = await fixture({ create });
        await f.root.activate();
        f.submit('A', 'original-A');
        await vi.waitFor(() => expect(f.native.queue).toHaveLength(1));
        if (count === 2) {
            vi.spyOn(f.root.client, 'request').mockImplementation(async (method, raw) => {
                const params = raw as Record<string, unknown>;
                if (method === 'thread/queue/list') return { data: f.native.queue } as never;
                if (method === 'thread/queue/update') {
                    f.native.queue[0].input = params.input;
                    return { queuedSubmission: f.native.queue[0] } as never;
                }
                if (method === 'thread/read') return { thread: structuredClone(f.native.thread) } as never;
                throw new Error(`Unexpected ${method}`);
            });
            f.submit('B', 'original-B');
            await vi.waitFor(() => expect(f.native.queue[0].input).toEqual([{ type: 'text', text: 'A' }, { type: 'text', text: 'B' }]));
        }
        const item = { id: 'user-batch', type: 'userMessage',
            clientId: f.native.queue[0].clientUserMessageId, content: f.native.queue[0].input };
        f.native.thread.turns.push({ id: 'batch-turn', status: 'completed', items: [item] });
        f.native.notify('item/completed', { threadId: 'thread', turnId: 'batch-turn', item });
        await vi.waitFor(() => expect(f.metadata().conversationHistoryPoints?.['original-A']).toBe(true));
        const fork = f.rpc.get(RPC_METHODS.ForkConversation)!;
        expect(await fork({ messageLocalId: 'original-A' })).toEqual({ nativeSessionId: 'child-thread', sessionId: 'child-session' });
        expect(create).toHaveBeenCalledWith('thread/fork', expect.objectContaining({ threadId: 'thread', beforeTurnId: 'batch-turn' }), f.root);
        if (count === 2) {
            await expect(fork({ messageLocalId: 'original-B' })).rejects.toThrow('Cannot cut inside');
        }
        item.content = [{ type: 'text', text: 'unmatched native content' }];
        await expect(fork({ messageLocalId: 'original-A' })).rejects.toThrow('Cannot cut inside');
    });
});

describe('latest completed list fork', () => {
    it('uses an inclusive fixed cutoff while later source turns advance', async () => {
        const initialSettings = vi.fn(async () => {});
        const create = vi.fn<RootHost['create']>(async (_method, params) => {
            expect(params).toMatchObject({ threadId: 'thread', lastTurnId: 'two' });
            expect(params).not.toHaveProperty('beforeTurnId');
            f.native.thread.turns.push({ id: 'later', status: 'inProgress', items: [] });
            return { threadId: 'child', session: { sessionId: 'child-session' }, initialSettings,
                readThread: async () => ({ turns: f.native.thread.turns.slice(0, 2) }) } as unknown as SharedCodexRoot;
        });
        const f = await fixture({ create });
        f.native.thread.turns = [
            { id: 'one', status: 'completed', items: [{ id: 'u1', type: 'userMessage', clientId: 'first', content: [{ type: 'text', text: 'first prompt' }] }] },
            { id: 'two', status: 'completed', items: [{ id: 'u2', type: 'userMessage', clientId: 'second', content: [{ type: 'text', text: 'second prompt' }] }] },
            { id: 'three', status: 'inProgress', items: [{ id: 'u3', type: 'userMessage', clientId: 'running', content: [{ type: 'text', text: 'running prompt' }] }] }
        ];
        await f.root.refresh(); await f.root.activate();
        expect(f.metadata().capabilities?.conversationHistory?.forkLatestCompleted).toBe(true);
        const request = vi.spyOn(f.root.client, 'request');
        await expect(f.rpc.get(RPC_METHODS.ForkConversation)!({ latestCompleted: true })).resolves.toEqual({
            nativeSessionId: 'child', sessionId: 'child-session', completedTurnId: 'two'
        });
        expect(create).toHaveBeenCalledTimes(1);
        expect(f.state().steeringActive).toBe(true);
        expect(request.mock.calls.some(([method]) => method === 'turn/interrupt')).toBe(false);
    });
    it('refuses empty, unknown and mixed boundary requests before mutation', async () => {
        const create = vi.fn<RootHost['create']>();
        const f = await fixture({ create }); await f.root.activate();
        const fork = f.rpc.get(RPC_METHODS.ForkConversation)!;
        await expect(fork({ latestCompleted: true })).rejects.toThrow('No completed');
        f.native.thread.turns = [{ id: 'bad', status: 'unknown', items: [] }];
        await expect(fork({ latestCompleted: true })).rejects.toThrow('prefix');
        await expect(fork({ latestCompleted: true, messageLocalId: 'first' })).rejects.toThrow();
        expect(create).not.toHaveBeenCalled();
    });
});

describe('fork preview boundary answers', () => {
    const preview = async (f: Awaited<ReturnType<typeof fixture>>, raw: unknown) =>
        f.rpc.get(RPC_METHODS.PreviewForkBoundary)!(raw);

    it('publishes the forkPreview capability for the shared runtime', async () => {
        const f = await fixture();
        await f.root.refresh(); await f.root.activate();
        expect(f.metadata().capabilities?.conversationHistory?.forkPreview).toBe(true);
    });

    it('answers the latestCompleted preview with the completed cutoff and the excluded user row', async () => {
        const f = await fixture();
        f.native.thread.turns = [
            { id: 'one', status: 'completed', items: [{ id: 'u1', type: 'userMessage', clientId: 'first', content: [{ type: 'text', text: 'first prompt' }] }] },
            { id: 'two', status: 'completed', items: [{ id: 'u2', type: 'userMessage', clientId: 'second', content: [{ type: 'text', text: 'second prompt' }] }] },
            { id: 'three', status: 'inProgress', items: [{ id: 'u3', type: 'userMessage', clientId: 'running', content: [{ type: 'text', text: 'running prompt' }] }] }
        ];
        await f.root.refresh(); await f.root.activate();
        await expect(preview(f, { mode: 'latestCompleted' })).resolves.toEqual({
            nativeTurnId: 'two', cutBeforeLocalId: 'running'
        });
    });

    it('excludes a failed trailing turn from the running-source preview', async () => {
        const f = await fixture();
        f.native.thread.turns = [
            { id: 'one', status: 'completed', items: [{ id: 'u1', type: 'userMessage', clientId: 'first', content: [{ type: 'text', text: 'first prompt' }] }] },
            { id: 'two', status: 'failed', items: [{ id: 'u2', type: 'userMessage', clientId: 'second', content: [{ type: 'text', text: 'second prompt' }] }] },
            { id: 'three', status: 'inProgress', items: [] }
        ];
        await f.root.refresh(); await f.root.activate();
        await expect(preview(f, { mode: 'latestCompleted' })).resolves.toEqual({
            nativeTurnId: 'one', cutBeforeLocalId: 'second'
        });
    });

    it('answers an idle current preview with the last turn and no cut', async () => {
        const f = await fixture();
        f.native.thread.turns = [
            { id: 'one', status: 'completed', items: [{ id: 'u1', type: 'userMessage', clientId: 'first', content: [{ type: 'text', text: 'first prompt' }] }] },
            { id: 'two', status: 'completed', items: [{ id: 'u2', type: 'userMessage', clientId: 'second', content: [{ type: 'text', text: 'second prompt' }] }] }
        ];
        await f.root.refresh(); await f.root.activate();
        await expect(preview(f, { mode: 'current' })).resolves.toEqual({ nativeTurnId: 'two' });
        await expect(preview(f, { mode: 'current' })).resolves.not.toHaveProperty('cutBeforeLocalId');
    });

    it('omits the idle-current pin when the pinned prefix is not terminal', async () => {
        const f = await fixture();
        // A turn left 'unknown' in the rollout (e.g. a crashed write) is not
        // adopted as the running turn, so the idle branch pins the last turn.
        f.native.thread.turns = [
            { id: 'one', status: 'completed', items: [{ id: 'u1', type: 'userMessage', clientId: 'first', content: [{ type: 'text', text: 'first prompt' }] }] },
            { id: 'two', status: 'unknown', items: [{ id: 'u2', type: 'userMessage', clientId: 'second', content: [{ type: 'text', text: 'second prompt' }] }] }
        ];
        await f.root.refresh(); await f.root.activate();
        // Confirm verifies the pinned turn's prefix and would reject this
        // fork; the preview must not answer a pin the confirm refuses. An
        // unpinned answer keeps preview and confirm on the same whole-history
        // cut.
        await expect(preview(f, { mode: 'current' })).resolves.toEqual({});
    });

    it('omits the idle-current pin when a middle turn is unfinished', async () => {
        const f = await fixture();
        f.native.thread.turns = [
            { id: 'one', status: 'completed', items: [{ id: 'u1', type: 'userMessage', clientId: 'first', content: [{ type: 'text', text: 'first prompt' }] }] },
            { id: 'two', status: 'unknown', items: [] },
            { id: 'three', status: 'completed', items: [{ id: 'u3', type: 'userMessage', clientId: 'third', content: [{ type: 'text', text: 'third prompt' }] }] }
        ];
        await f.root.refresh(); await f.root.activate();
        await expect(preview(f, { mode: 'current' })).resolves.toEqual({});
    });

    it('reads the native thread once for a message preview', async () => {
        const f = await fixture();
        f.native.thread.turns = [
            { id: 'one', status: 'completed', items: [{ id: 'u1', type: 'userMessage', clientId: 'first', content: [{ type: 'text', text: 'first prompt' }] }] },
            { id: 'two', status: 'completed', items: [{ id: 'u2', type: 'userMessage', clientId: 'second', content: [{ type: 'text', text: 'second prompt' }] }] }
        ];
        await f.root.refresh(); await f.root.activate();
        const read = vi.spyOn(f.root, 'readThread');
        await preview(f, { mode: 'message', messageLocalId: 'second' });
        expect(read).toHaveBeenCalledTimes(1);
    });

    it('answers an empty thread current preview without a pin', async () => {
        const f = await fixture();
        await f.root.refresh(); await f.root.activate();
        await expect(preview(f, { mode: 'current' })).resolves.toEqual({});
    });

    it('answers a current preview with the completed cut once a turn starts running', async () => {
        const f = await fixture();
        f.native.thread.turns = [
            { id: 'one', status: 'completed', items: [{ id: 'u1', type: 'userMessage', clientId: 'first', content: [{ type: 'text', text: 'first prompt' }] }] },
            { id: 'two', status: 'completed', items: [{ id: 'u2', type: 'userMessage', clientId: 'second', content: [{ type: 'text', text: 'second prompt' }] }] },
            { id: 'three', status: 'inProgress', items: [{ id: 'u3', type: 'userMessage', clientId: 'running', content: [{ type: 'text', text: 'running prompt' }] }] }
        ];
        await f.root.refresh(); await f.root.activate();
        await expect(preview(f, { mode: 'current' })).resolves.toEqual({
            nativeTurnId: 'two', cutBeforeLocalId: 'running'
        });
    });

    it('answers a message preview with the pinned predecessor turn and the excluded row', async () => {
        const f = await fixture();
        f.native.thread.turns = [
            { id: 'one', status: 'completed', items: [{ id: 'u1', type: 'userMessage', clientId: 'first', content: [{ type: 'text', text: 'first prompt' }] }] },
            { id: 'two', status: 'completed', items: [{ id: 'u2', type: 'userMessage', clientId: 'second', content: [{ type: 'text', text: 'second prompt' }] }] }
        ];
        await f.root.refresh(); await f.root.activate();
        await expect(preview(f, { mode: 'message', messageLocalId: 'second' })).resolves.toEqual({
            nativeTurnId: 'one', cutBeforeLocalId: 'second'
        });
    });

    it('answers a first-turn message preview without a pin', async () => {
        const f = await fixture();
        f.native.thread.turns = [
            { id: 'one', status: 'completed', items: [{ id: 'u1', type: 'userMessage', clientId: 'first', content: [{ type: 'text', text: 'first prompt' }] }] },
            { id: 'two', status: 'completed', items: [{ id: 'u2', type: 'userMessage', clientId: 'second', content: [{ type: 'text', text: 'second prompt' }] }] }
        ];
        await f.root.refresh(); await f.root.activate();
        await expect(preview(f, { mode: 'message', messageLocalId: 'first' })).resolves.toEqual({
            cutBeforeLocalId: 'first'
        });
    });

    it('refuses a message preview inside a steered turn or without native history', async () => {
        const f = await fixture();
        f.native.thread.turns = [
            { id: 'one', status: 'completed', items: [
                { id: 'u1', type: 'userMessage', clientId: 'first', content: [{ type: 'text', text: 'first prompt' }] },
                { id: 'u2', type: 'userMessage', clientId: 'steer' }
            ] }
        ];
        await f.root.refresh(); await f.root.activate();
        await expect(preview(f, { mode: 'message', messageLocalId: 'steer' })).rejects.toThrow('first message');
        await expect(preview(f, { mode: 'message', messageLocalId: 'unknown' })).rejects.toThrow('native history point');
    });

    it('refuses a message preview whose completed-turn prefix contains a running turn', async () => {
        const f = await fixture();
        f.native.thread.turns = [
            { id: 'one', status: 'completed', items: [{ id: 'u1', type: 'userMessage', clientId: 'first', content: [{ type: 'text', text: 'first prompt' }] }] },
            { id: 'two', status: 'inProgress', items: [{ id: 'u2', type: 'userMessage', clientId: 'second', content: [{ type: 'text', text: 'second prompt' }] }] }
        ];
        await f.root.refresh(); await f.root.activate();
        // ForkConversation refuses this boundary after the confirm; the
        // preview must refuse it with the same rule before the user commits.
        await expect(preview(f, { mode: 'message', messageLocalId: 'second' }))
            .rejects.toThrow('Historical fork requires a completed turn and history prefix');
    });

    it('skips an empty-text userMessage when naming the excluded boundary row', async () => {
        const f = await fixture();
        f.native.thread.turns = [
            { id: 'one', status: 'completed', items: [{ id: 'u1', type: 'userMessage', clientId: 'first', content: [{ type: 'text', text: 'first prompt' }] }] },
            { id: 'two', status: 'completed', items: [{ id: 'u2', type: 'userMessage', clientId: 'second', content: [{ type: 'text', text: 'second prompt' }] }] },
            { id: 'three', status: 'inProgress', items: [{ id: 'u3', type: 'userMessage', clientId: 'running', content: [] }] }
        ];
        await f.root.refresh(); await f.root.activate();
        // An empty-text user message never reaches the hub transcript, so
        // naming it as the cut would make the hub preview throw
        // 'Fork boundary message not found'.
        await expect(preview(f, { mode: 'latestCompleted' })).resolves.toEqual({ nativeTurnId: 'two' });
    });

    it('names the original member id when the first excluded turn was queued as a batch', async () => {
        const create = vi.fn().mockResolvedValue({
            threadId: 'child-thread', session: { sessionId: 'child-session' }, initialSettings: vi.fn()
        });
        const f = await fixture({ create });
        await f.root.activate();
        f.submit('A', 'original-A');
        await vi.waitFor(() => expect(f.native.queue).toHaveLength(1));
        vi.spyOn(f.root.client, 'request').mockImplementation(async (method, raw) => {
            const params = raw as Record<string, unknown>;
            if (method === 'thread/queue/list') return { data: f.native.queue } as never;
            if (method === 'thread/queue/update') {
                f.native.queue[0].input = params.input;
                return { queuedSubmission: f.native.queue[0] } as never;
            }
            if (method === 'thread/read') return { thread: structuredClone(f.native.thread) } as never;
            throw new Error(`Unexpected ${method}`);
        });
        f.submit('B', 'original-B');
        await vi.waitFor(() => expect(f.native.queue[0].input).toEqual([{ type: 'text', text: 'A' }, { type: 'text', text: 'B' }]));
        const batchItem = { id: 'user-batch', type: 'userMessage',
            clientUserMessageId: f.native.queue[0].clientUserMessageId, content: f.native.queue[0].input };
        // The native client id of a queued batch is synthetic; the hub rows are
        // keyed by the original member ids.
        expect(f.native.queue[0].clientUserMessageId).toMatch(/^hapi-batch-/);
        f.native.thread.turns = [
            { id: 'one', status: 'completed', items: [{ id: 'u1', type: 'userMessage', clientId: 'first', content: [{ type: 'text', text: 'first prompt' }] }] },
            { id: 'two', status: 'inProgress', items: [batchItem] }
        ];
        f.native.notify('item/completed', { threadId: 'thread', turnId: 'two', item: batchItem });
        await vi.waitFor(() => expect(f.metadata().conversationHistoryPoints?.['original-A']).toBe(true));
        await expect(preview(f, { mode: 'latestCompleted' })).resolves.toEqual({
            nativeTurnId: 'one', cutBeforeLocalId: 'original-A'
        });
        // The confirm must accept the same hub row once the batch turn completes.
        f.native.thread.turns[1].status = 'completed';
        const fork = f.rpc.get(RPC_METHODS.ForkConversation)!;
        await expect(fork({ messageLocalId: 'original-A' })).resolves.toEqual({
            nativeSessionId: 'child-thread', sessionId: 'child-session'
        });
        expect(create).toHaveBeenCalledWith('thread/fork', expect.objectContaining({ threadId: 'thread', beforeTurnId: 'two' }), f.root);
    });
});

describe('pinned fork confirm', () => {
    it('forks through the previewed turn while the source advances past it', async () => {
        const initialSettings = vi.fn(async () => {});
        const create = vi.fn<RootHost['create']>(async (_method, params) => {
            expect(params).toMatchObject({ threadId: 'thread', lastTurnId: 'two' });
            return { threadId: 'child', session: { sessionId: 'child-session' }, initialSettings,
                readThread: async () => ({ turns: [{ id: 'one' }, { id: 'two' }] }) } as unknown as SharedCodexRoot;
        });
        const f = await fixture({ create });
        f.native.thread.turns = [
            { id: 'one', status: 'completed', items: [{ id: 'u1', type: 'userMessage', clientId: 'first', content: [{ type: 'text', text: 'first prompt' }] }] },
            { id: 'two', status: 'completed', items: [{ id: 'u2', type: 'userMessage', clientId: 'second', content: [{ type: 'text', text: 'second prompt' }] }] },
            { id: 'three', status: 'inProgress', items: [] }
        ];
        await f.root.refresh(); await f.root.activate();
        await expect(f.rpc.get(RPC_METHODS.ForkConversation)!({ lastTurnId: 'two' })).resolves.toEqual({
            nativeSessionId: 'child', sessionId: 'child-session', completedTurnId: 'two'
        });
        expect(create).toHaveBeenCalledTimes(1);
    });

    it('rejects the confirm when the pinned turn left the native history', async () => {
        const create = vi.fn<RootHost['create']>();
        const f = await fixture({ create });
        f.native.thread.turns = [
            { id: 'one', status: 'completed', items: [{ id: 'u1', type: 'userMessage', clientId: 'first', content: [{ type: 'text', text: 'first prompt' }] }] }
        ];
        await f.root.refresh(); await f.root.activate();
        await expect(f.rpc.get(RPC_METHODS.ForkConversation)!({ lastTurnId: 'gone' }))
            .rejects.toThrow('no longer part of the native history');
        expect(create).not.toHaveBeenCalled();
    });

    it('rejects the confirm when the pinned prefix is no longer complete', async () => {
        const create = vi.fn<RootHost['create']>();
        const f = await fixture({ create });
        f.native.thread.turns = [
            { id: 'one', status: 'unknown', items: [] },
            { id: 'two', status: 'completed', items: [] }
        ];
        await f.root.refresh(); await f.root.activate();
        await expect(f.rpc.get(RPC_METHODS.ForkConversation)!({ lastTurnId: 'two' }))
            .rejects.toThrow('no longer has a completed native history prefix');
        expect(create).not.toHaveBeenCalled();
    });

    it('keeps latestCompleted rejections when the pin is absent', async () => {
        const create = vi.fn<RootHost['create']>();
        const f = await fixture({ create }); await f.root.activate();
        await expect(f.rpc.get(RPC_METHODS.ForkConversation)!({ latestCompleted: true })).rejects.toThrow('No completed');
        expect(create).not.toHaveBeenCalled();
    });
});

describe('completed native prefix validation', () => {
    it('rejects duplicate or unknown native turn identities and states', () => {
        expect(() => latestCompletedForkCutoff([{ id: 'one', status: 'completed' }, { id: 'one', status: 'inProgress' }])).toThrow('ambiguous');
        expect(() => latestCompletedForkCutoff([{ id: 'one', status: 'unknown' }, { id: 'two', status: 'completed' }])).toThrow('prefix');
        expect(() => latestCompletedForkCutoff([{ status: 'completed' }])).toThrow('ambiguous');
    });
    it('uses the last completed turn and excludes a failed trailing turn', () => {
        expect(latestCompletedForkCutoff([{ id: 'one', status: 'completed' }, { id: 'two', status: 'failed' }, { id: 'three', status: 'inProgress' }])).toBe('one');
        expect(latestCompletedForkCutoff([{ id: 'one', status: 'completed' }, { id: 'two', status: 'completed' }])).toBe('two');
    });
});

it('closes a native child whose inherited prefix does not match the requested cutoff', async () => {
    const child = { threadId: 'wrong-child', session: { sessionId: 'wrong-session' },
        readThread: async () => ({ turns: [{ id: 'one' }, { id: 'running' }] }) } as unknown as SharedCodexRoot;
    const end = vi.fn(async () => {});
    const create = vi.fn<RootHost['create']>(async () => child);
    const f = await fixture({ create, end });
    f.native.thread.turns = [{ id: 'one', status: 'completed', items: [] }, { id: 'running', status: 'inProgress', items: [] }];
    await f.root.refresh(); await f.root.activate();
    await expect(f.rpc.get(RPC_METHODS.ForkConversation)!({ latestCompleted: true })).rejects.toThrow('does not match');
    expect(end).toHaveBeenCalledWith(child);
    expect(f.state().steeringActive).toBe(true);
});

describe('completed fork capability snapshot races', () => {
    it('ignores an in-progress snapshot returned after completion and the next turn start', async () => {
        const f = await fixture();
        f.native.thread.turns = [{ id: 'one', status: 'inProgress', items: [] }];
        await f.root.refresh();
        const snapshot = structuredClone(f.native.thread);
        let release!: () => void;
        const read = vi.spyOn(f.root, 'readThread').mockImplementationOnce(async () => {
            await new Promise<void>(resolve => { release = resolve; });
            return snapshot;
        });
        const refresh = f.root.refresh();
        await vi.waitFor(() => expect(release).toBeDefined());
        f.native.notify('turn/completed', { threadId: 'thread', turn: { id: 'one', status: 'completed' } });
        f.native.notify('turn/started', { threadId: 'thread', turn: { id: 'two', status: 'inProgress' } });
        await f.drain();
        expect(f.metadata().capabilities?.conversationHistory?.forkLatestCompleted).toBe(true);
        release(); await refresh; read.mockRestore();
        expect(f.metadata().capabilities?.conversationHistory?.forkLatestCompleted).toBe(true);
        expect(f.state().steeringActive).toBe(true);
    });
    it('rechecks the revision when a queued snapshot metadata updater executes', async () => {
        const f = await fixture();
        f.native.thread.turns = [{ id: 'one', status: 'completed', items: [] }];
        await f.root.refresh();
        f.native.thread.turns = [{ id: 'two', status: 'inProgress', items: [] }];
        const original = f.session.updateMetadata.bind(f.session);
        let delayed: Parameters<ApiSessionClient['updateMetadata']>[0] | undefined;
        const update = vi.spyOn(f.session, 'updateMetadata').mockImplementation(fn => {
            if (!delayed) { delayed = fn; return; }
            return original(fn);
        });
        await f.root.refresh();
        expect(delayed).toBeDefined();
        update.mockRestore();
        f.native.notify('turn/completed', { threadId: 'thread', turn: { id: 'two', status: 'completed' } });
        f.native.notify('turn/started', { threadId: 'thread', turn: { id: 'three', status: 'inProgress' } });
        await f.drain();
        original(delayed!);
        expect(f.metadata().capabilities?.conversationHistory?.forkLatestCompleted).toBe(true);
    });
});

for (const queued of [false, true]) {
    it(`retains completed-history discovery when only turn/start intervenes (${queued ? 'queued updater' : 'delayed read'})`, async () => {
        const f = await fixture();
        expect(f.metadata().capabilities?.conversationHistory?.forkLatestCompleted).toBe(false);
        f.native.thread.turns = [{ id: 'historical', status: 'completed', items: [] }];
        const original = f.session.updateMetadata.bind(f.session);
        let delayed: Parameters<ApiSessionClient['updateMetadata']>[0] | undefined;
        let release!: () => void;
        const spy = queued ? vi.spyOn(f.session, 'updateMetadata').mockImplementation(fn => {
            if (!delayed) { delayed = fn; return; }
            return original(fn);
        }) : vi.spyOn(f.root, 'readThread').mockImplementationOnce(async () => {
            await new Promise<void>(resolve => { release = resolve; });
            return { turns: [{ id: 'historical', status: 'completed', items: [] }] };
        });
        const refresh = f.root.refresh();
        if (queued) await refresh;
        else await vi.waitFor(() => expect(release).toBeDefined());
        spy.mockRestore();
        f.native.notify('turn/started', { threadId: 'thread', turn: { id: 'next', status: 'inProgress' } });
        await f.drain();
        if (queued) original(delayed!);
        else { release(); await refresh; }
        expect(f.metadata().capabilities?.conversationHistory?.forkLatestCompleted).toBe(true);
        expect(f.state().steeringActive).toBe(true);
    });
}

it('splits queued user messages across a settings-changing slash command', async () => {
    const f = await fixture();
    await f.root.activate();
    // All three callbacks fire before the serial work queue reaches them: the
    // batch key for 'done' must be computed when it enqueues (after /plan
    // updated the settings), not when its callback arrived.
    f.submit('hello', 'm1');
    f.submit('/plan', 'cmd');
    f.submit('done', 'm2');
    await vi.waitFor(() => expect(f.native.queue.length).toBe(2));
    const texts = f.native.queue.map(entry => {
        const input = entry.input as Array<{ text?: string }> | { content?: Array<{ text?: string }> } | string;
        const text = Array.isArray(input)
            ? input.map(part => part.text ?? '').join('')
            : typeof input === 'string' ? input : input.content?.map(part => part.text ?? '').join('') ?? '';
        return text;
    });
    // 'done' must NOT merge into 'hello' across the collaboration-mode change.
    expect(texts[0]).not.toContain('done');
    expect(texts[0]).toContain('hello');
    expect(texts[1]).toContain('done');
});
