import { describe, expect, it } from 'bun:test'
import { BranchConversationRequestSchema, CreateOrLoadSessionRequestSchema, resolveBranchSourceDirectory, type BranchConversationRequest } from '@hapi/protocol/apiTypes'
import { Store } from '../store'
import { RpcRegistry } from '../socket/rpcRegistry'
import { SyncEngine } from './syncEngine'
import type { RpcGateway } from './rpcGateway'
import type { SessionCache } from './sessionCache'
import type { MessageService } from './messageService'
import { mergeSessionMetadata } from '../store/sessions'

const cursorBinding = 'a'.repeat(64)
const request: BranchConversationRequest = {
    requestId: 'b428e5be-dc54-4edc-9903-59250c1b5c31', messageLocalId: 'second', boundary: 'before',
    agent: 'codex', model: 'target-model', workspace: 'worktree', instruction: 'Try the other implementation'
}
function fixture(flavor: 'claude' | 'cursor' = 'claude') {
    const store = new Store(':memory:')
    const scheduledUpdates: string[] = []
    const io = { of: () => ({
        adapter: { rooms: new Map<string, Set<string>>() },
        to: (room: string) => ({ emit(event: string) { if (event === 'update') scheduledUpdates.push(room) } })
    }) }
    const engine = new SyncEngine(store, io as never, new RpcRegistry(), { broadcast() {} } as never)
    engine.waitForSessionActive = async () => true
    engine.waitForSessionReady = async () => 'ready'
    engine.getOrCreateMachine('machine', { host: 'test', platform: 'linux', happyCliVersion: 'test' }, null, 'default')
    engine.handleMachineAlive({ machineId: 'machine', time: Date.now() })
    const source = engine.getOrCreateSession('source', {
        path: '/tmp/work', host: 'test', machineId: 'machine', flavor,
        ...(flavor === 'cursor'
            ? {
                cursorSessionId: 'private-cursor-id', cursorSessionProtocol: 'acp', preferredPermissionMode: 'yolo',
                cursorWorkspaceKind: 'nativeWorktree',
                worktree: { basePath: '/tmp/work', branch: 'cursor-branch', name: 'cursor-branch', worktreePath: '/tmp/cursor-worktree', cursorBinding }
            }
            : { claudeSessionId: 'private-native-id' })
    }, { controlledByUser: false }, 'default')
    engine.handleSessionAlive({ sid: source.id, time: Date.now(), thinking: false, mode: 'remote' })
    for (const id of ['first', 'second']) {
        store.messages.addMessage(source.id, { role: 'user', content: { type: 'text', text: id } }, id)
        store.messages.markMessagesInvoked(source.id, [id], Date.now())
    }
    const rpc = (engine as unknown as { rpcGateway: RpcGateway }).rpcGateway
    rpc.listCodexModelsForMachine = async () => ({ success: true, models: [{ id: 'target-model', displayName: 'Target', isDefault: true }] })
    rpc.listCursorModelsForMachine = async () => ({ success: true, availableModels: [{ modelId: 'cursor-model[fast=true]' }] })
    return { store, engine, source, rpc, scheduledUpdates }
}
function confirmCursorBranchModel(engine: SyncEngine, childId: string, model?: string) {
    const branch = engine.getSession(childId)?.metadata?.conversationBranch
    if (!branch) throw new Error('Expected a reserved Cursor branch')
    if (!engine.getSession(childId)?.active) {
        engine.handleSessionAlive({ sid: childId, time: Date.now(), thinking: false, mode: 'remote' })
    }
    engine.handleSessionReady({ sid: childId, time: Date.now(), cursorBranchModel: { requestFingerprint: branch.requestFingerprint, model } })
}

describe('portable branch lifecycle', () => {
    it('accepts one stored or local boundary identifier, but not both', () => {
        expect(BranchConversationRequestSchema.safeParse({ ...request, messageLocalId: undefined, messageId: 'stored' }).success).toBe(true)
        expect(BranchConversationRequestSchema.safeParse({ ...request, messageId: 'stored' }).success).toBe(false)
    })

    it('requires a known Cursor checkout or a verified worktree path', () => {
        const base = { path: '/tmp/repo', host: 'test', flavor: 'cursor' } as const
        const worktree = { basePath: '/tmp/repo', branch: 'hapi-12345678', name: 'hapi-12345678', worktreePath: '/tmp/native', cursorBinding }
        expect(resolveBranchSourceDirectory(base)).toBeUndefined()
        expect(resolveBranchSourceDirectory({ ...base, worktree })).toBeUndefined()
        expect(resolveBranchSourceDirectory({ ...base, cursorWorkspaceKind: 'nativeWorktree' })).toBeUndefined()
        expect(resolveBranchSourceDirectory({ ...base, cursorWorkspaceKind: 'checkout' })).toBe('/tmp/repo')
        expect(resolveBranchSourceDirectory({ ...base, cursorWorkspaceKind: 'nativeWorktree', worktree })).toBe('/tmp/native')
        expect(resolveBranchSourceDirectory({
            ...base, cursorWorkspaceKind: 'nativeWorktree', worktree: { ...worktree, cursorBinding: undefined }
        })).toBeUndefined()
    })
    it.each(['/tmp/cursor-worktree', '/tmp/other-checkout'])('deduplicates a terminal resume in %s', async (path) => {
        const { engine, source } = fixture('cursor')
        try {
            engine.handleSessionEnd({ sid: source.id, time: Date.now(), reason: 'completed' })
            const resumed = engine.getOrCreateSession('terminal-resume', {
                path, host: 'test', machineId: 'machine', flavor: 'cursor',
                cursorSessionId: 'private-cursor-id', cursorSessionProtocol: 'acp',
                startedBy: 'terminal'
            }, { controlledByUser: true }, 'default')
            engine.handleSessionAlive({ sid: resumed.id, time: Date.now(), thinking: false, mode: 'local' })
            const cache = (engine as unknown as { sessionCache: SessionCache }).sessionCache
            await cache.deduplicateByAgentSessionId(resumed.id)

            expect(engine.getSession(source.id)).toBeUndefined()
            const expected = path === '/tmp/cursor-worktree' ? path : undefined
            expect(resolveBranchSourceDirectory(engine.getSession(resumed.id)?.metadata ?? null)).toBe(expected)
        } finally { engine.stop() }
    })

    it('accepts a Cursor CLI variant from the source machine catalog', async () => {
        const { engine, source, rpc } = fixture()
        rpc.listCursorModelsForMachine = async () => ({
            success: true, availableModels: [{ modelId: 'composer-2.5' }],
            cliModelSkus: [{ modelId: 'composer-2.5-fast' }]
        })
        rpc.spawnSession = async (...args) => {
            expect(args[3]).toBe('composer-2.5-fast')
            confirmCursorBranchModel(engine, args[17]!, 'composer-2.5-fast')
            return { type: 'success', sessionId: args[17]! }
        }
        try {
            const result = await engine.branchConversation(source.id, 'default', {
                ...request, agent: 'cursor', model: 'composer-2.5-fast', workspace: 'current'
            })
            expect(result.type).toBe('success')
        } finally { engine.stop() }
    })
    it('keeps the reserved model branch prompt queued through generic readiness, timeout and restart', async () => {
        const { engine, source, rpc, store, scheduledUpdates } = fixture()
        const model = 'cursor-model[fast=true]'
        const sweep = (target: SyncEngine) => (target as unknown as { expireInactive(): void }).expireInactive()
        let childId = ''
        rpc.spawnSession = async (...args) => {
            childId = args[17]!
            engine.handleSessionAlive({ sid: childId, time: Date.now(), thinking: false, mode: 'remote' })
            const child = engine.getSession(childId)!
            const branch = child.metadata!.conversationBranch!
            const { selectedCursorModel: _newField, ...legacyBranch } = branch
            store.sessions.updateSessionMetadata(childId, { ...child.metadata, conversationBranch: legacyBranch },
                child.metadataVersion, 'default')
            engine.handleSessionReady({ sid: childId, time: Date.now() })
            engine.handleSessionReady({ sid: childId, time: Date.now(), cursorBranchModel: { requestFingerprint: 'other-reservation', model } })
            engine.handleSessionReady({ sid: childId, time: Date.now(), cursorBranchModel: { requestFingerprint: branch.requestFingerprint, model: 'other-model' } })
            return { type: 'success', sessionId: childId }
        }
        engine.waitForSessionReady = (id, _timeout, requireModel) =>
            SyncEngine.prototype.waitForSessionReady.call(engine, id, 1, requireModel)
        try {
            const result = await engine.branchConversation(source.id, 'default', { ...request, agent: 'cursor', model, workspace: 'current' })
            expect(result).toMatchObject({ type: 'success', warning: expect.stringContaining('startup not confirmed') })
            expect(await engine.waitForSessionReady(childId)).toBe('ready')
            expect(engine.getDeliverableMessagesAfter(childId, { afterSeq: 0, limit: 20, now: Date.now() })).toEqual([])
            await expect(engine.sendMessage(childId, { text: 'Follow-up' })).rejects.toThrow('Cursor branch is still starting')
            expect(engine.getSession(childId)?.metadata?.conversationBranch?.selectedCursorModel).toBe(model)
            expect(store.messages.getAllMessages(childId)).toHaveLength(1)
            sweep(engine)
            expect(scheduledUpdates).not.toContain(`session:${childId}`)
        } finally { engine.stop() }

        const io = { of: () => ({ to: (room: string) => ({ emit(event: string) {
            if (event === 'update') scheduledUpdates.push(room)
        } }) }) }
        const restarted = new SyncEngine(store, io as never, new RpcRegistry(), { broadcast() {} } as never)
        try {
            restarted.handleSessionAlive({ sid: childId, time: Date.now(), thinking: false, mode: 'remote' })
            restarted.handleSessionReady({ sid: childId, time: Date.now() })
            await expect(restarted.sendMessage(childId, { text: 'Follow-up' })).rejects.toThrow('Cursor branch is still starting')
            sweep(restarted)
            expect(scheduledUpdates).not.toContain(`session:${childId}`)

            confirmCursorBranchModel(restarted, childId, model)
            expect(scheduledUpdates).toContain(`session:${childId}`)
            expect(restarted.getSession(childId)?.metadata?.conversationBranch?.cursorPromptReleased).toBe(true)
            const reservation = store.messages.getAllMessages(childId)[0]
            const localId = reservation.localId
            if (!localId) throw new Error('Expected the stored branch prompt to have a local ID')
            store.messages.setMessagesDeliveryState(childId, [localId], 'indeterminate')
            const { rpcGateway, messageService } = restarted as unknown as { rpcGateway: RpcGateway; messageService: MessageService }
            let modelChanges = 0
            rpcGateway.requestSessionConfig = async () => {
                modelChanges++
                return { applied: { model: 'other-model' } }
            }
            await expect(restarted.applySessionConfig(childId, { model: 'other-model' })).rejects.toThrow('Cursor branch model is fixed')
            expect(modelChanges).toBe(0)
            messageService.retryIndeterminateMessage = async (sessionId, messageId) => {
                expect(sessionId).toBe(childId)
                expect(messageId).toBe(reservation.id)
                expect(modelChanges).toBe(0)
                return { status: 'retried', localId }
            }
            expect(await restarted.retryIndeterminateMessage(childId, reservation.id)).toEqual({ status: 'retried', localId })
            await expect(restarted.sendMessage(childId, { text: 'Follow-up' })).rejects.toThrow('Cursor branch is still starting')
            store.messages.markMessagesInvoked(childId, [`branch-${request.requestId}`], Date.now())
            sweep(restarted)
            expect(restarted.getSession(childId)?.metadata?.conversationBranch?.state).toBe('started')
            await restarted.applySessionConfig(childId, { model: 'other-model' })
            expect(modelChanges).toBe(1)
        } finally { restarted.stop() }
    })

    it.each([undefined, 'cursor-model[fast=true]'])('does not replay or retry a never-released reservation before cancellation (model %s)', async (model) => {
        const { engine, source, rpc, store, scheduledUpdates } = fixture()
        let childId = ''
        rpc.spawnSession = async (...args) => {
            childId = args[17]!
            engine.handleSessionAlive({ sid: childId, time: Date.now(), thinking: false, mode: 'remote' })
            return { type: 'success', sessionId: childId }
        }
        engine.waitForSessionReady = async () => 'timeout'
        try {
            const options = { ...request, agent: 'cursor', model, workspace: 'current' } as const
            expect(await engine.branchConversation(source.id, 'default', options)).toMatchObject({ type: 'success', warning: expect.any(String) })
            const reservation = store.messages.getAllMessages(childId)[0]
            const localId = reservation.localId!
            expect(engine.getDeliverableMessagesAfter(childId, { afterSeq: 0, limit: 20, now: Date.now() })).toEqual([])
            store.messages.setMessagesDeliveryState(childId, [localId], 'indeterminate')
            expect(await engine.retryIndeterminateMessage(childId, reservation.id)).toEqual({ status: 'retry-unavailable', localId })
            expect(await engine.cancelQueuedMessage(childId, reservation.id)).toEqual({ status: 'cancelled', localId })
            expect(engine.getSession(childId)?.metadata?.conversationBranch?.state).toBe('started')
            confirmCursorBranchModel(engine, childId, model)
            expect(scheduledUpdates).not.toContain(`session:${childId}`)
            expect(store.messages.getAllMessages(childId)).toEqual([])
        } finally { engine.stop() }
    })

    it('requires reservation readiness with no model readback for a default-model branch', async () => {
        const { engine, source, rpc, store, scheduledUpdates } = fixture()
        let childId = ''
        rpc.spawnSession = async (...args) => {
            childId = args[17]!
            expect(args[21]).toBe(true)
            expect(args[3]).toBeUndefined()
            engine.handleSessionAlive({ sid: childId, time: Date.now(), thinking: false, mode: 'remote' })
            return { type: 'success', sessionId: childId }
        }
        engine.waitForSessionReady = async () => 'timeout'
        try {
            const options = { ...request, agent: 'cursor', model: undefined, workspace: 'current' } as const
            expect(await engine.branchConversation(source.id, 'default', options)).toMatchObject({ type: 'success', warning: expect.any(String) })
            const prompt = store.messages.getAllMessages(childId)[0]
            await expect(engine.sendMessage(childId, { text: 'Follow-up' })).rejects.toThrow('Cursor branch is still starting')
            expect(scheduledUpdates).not.toContain(`session:${childId}`)
            engine.handleSessionReady({ sid: childId, time: Date.now() })
            expect(scheduledUpdates).not.toContain(`session:${childId}`)
            confirmCursorBranchModel(engine, childId)
            expect(scheduledUpdates).toContain(`session:${childId}`)
            expect(store.messages.getAllMessages(childId)[0].id).toBe(prompt.id)
            await expect(engine.cancelQueuedMessage(childId, prompt.id)).resolves.toEqual({
                status: 'busy', localId: `branch-${request.requestId}`
            })
            expect(store.messages.getAllMessages(childId)[0].id).toBe(prompt.id)
            await expect(engine.sendMessage(childId, { text: 'Follow-up' })).rejects.toThrow('Cursor branch is still starting')
        } finally { engine.stop() }
    })

    it('carries the reserved worktree identity into a pending Cursor reopen', async () => {
        const { engine, source, rpc, store } = fixture('cursor')
        engine.waitForSessionReady = async () => 'timeout'
        rpc.spawnSession = async (...args) => ({ type: 'success', sessionId: args[17]! })
        try {
            const result = await engine.branchConversation(source.id, 'default', {
                ...request, agent: 'cursor', model: undefined, workspace: 'current',
                sourceDirectory: '/tmp/cursor-worktree'
            })
            if (result.type !== 'success') throw new Error(result.message)
            const child = engine.getSession(result.sessionId)!
            expect(child.metadata?.conversationBranch?.cursorPromptWorktree).toEqual({ basePath: '/tmp/work', identity: cursorBinding })
            store.sessions.updateSessionMetadata(child.id, {
                ...child.metadata, cursorSessionId: 'available-native-child', cursorSessionProtocol: 'acp'
            }, child.metadataVersion, 'default')
            ;(engine as unknown as { sessionCache: SessionCache }).sessionCache.refreshSession(child.id)
            rpc.spawnSession = async (...args) => {
                expect(args[1]).toBe('/tmp/cursor-worktree')
                expect(args[12]).toBe(child.id)
                expect(args[19]).toBe(false)
                expect(args[20]).toEqual({ basePath: '/tmp/work', identity: cursorBinding })
                expect(args[21]).toBe(true)
                return { type: 'error', message: 'Cursor source worktree changed', childStarted: false }
            }
            expect(await engine.resumeSession(child.id, 'default')).toMatchObject({
                type: 'error', message: 'Cursor source worktree changed'
            })
            expect(store.messages.getAllMessages(child.id)).toHaveLength(1)
        } finally { engine.stop() }
    })

    it('branches from a stored terminal message and retains its boundary provenance', async () => {
        const { store, engine, source, rpc } = fixture()
        const terminal = store.messages.addMessage(source.id, { role: 'user', content: { type: 'text', text: 'Terminal prompt' } })
        store.messages.addMessage(source.id, { role: 'agent', content: { type: 'codex', data: { type: 'message', message: 'Terminal reply' } } })
        rpc.spawnSession = async (...args) => ({ type: 'success', sessionId: args[17]! })
        const options = { ...request, messageLocalId: undefined, messageId: terminal.id, boundary: 'after' as const }
        try {
            const result = await engine.branchConversation(source.id, 'default', options)
            expect(result.type).toBe('success')
            if (result.type !== 'success') throw new Error(result.message)
            expect(engine.getSession(result.sessionId)?.metadata?.conversationBranch?.messageId).toBe(terminal.id)
            const prompt = JSON.stringify(store.messages.getAllMessages(result.sessionId))
            expect(prompt).toContain('Terminal prompt')
            expect(prompt).toContain('Terminal reply')
            expect(await engine.branchConversation(source.id, 'default', options)).toEqual(result)
        } finally { engine.stop() }
    })
    it('preallocates a fresh target, persists reference before spawn, and submits once', async () => {
        const { store, engine, source, rpc } = fixture()
        let calls = 0
        rpc.spawnSession = async (...args) => {
            calls++
            expect(args[2]).toBe('codex')
            expect(args[3]).toBe('target-model')
            expect(args[6]).toBe('worktree')
            expect(args[8]).toBeUndefined() // never resume the source native id
            expect(args[12]).toBeUndefined() // fresh, never reopen
            expect(args[19]).toBeUndefined()
            const childId = args[17]!
            // Exercise the same UUID/adopt contract used by bootstrapSession;
            // an arbitrary hash would be ignored and mint an unrelated row.
            const metadata = { path: '/tmp/worktree', host: 'test', machineId: 'machine', flavor: 'codex', codexSessionId: 'target-native' }
            expect(CreateOrLoadSessionRequestSchema.safeParse({ id: childId, adopt: true, tag: 'cli-tag', metadata }).success).toBe(true)
            const adopted = engine.adoptPreallocatedSession(childId, 'cli-tag', metadata, {}, 'default', 'target-model')
            expect(adopted.id).toBe(childId)
            expect(adopted.metadata?.conversationBranch?.sourceSessionId).toBe(source.id)
            const initial = store.messages.getAllMessages(childId)
            expect(initial).toHaveLength(1)
            expect(initial[0].scheduledAt).not.toBeNull()
            expect(JSON.stringify(initial)).not.toContain('private-native-id')
            expect(engine.getSession(childId)?.metadata?.forkedFrom).toBe(source.id)
            return { type: 'success', sessionId: childId }
        }
        try {
            const result = await engine.branchConversation(source.id, 'default', request)
            expect(result.type).toBe('success')
            if (result.type !== 'success') throw new Error(result.message)
            expect(result.warning).toBeUndefined()
            expect(engine.getSession(result.sessionId)?.metadata?.conversationBranch?.state).toBe('started')
            expect(await engine.branchConversation(source.id, 'default', request)).toEqual(result)
            expect(calls).toBe(1)
            expect(store.messages.getAllMessages(result.sessionId)).toHaveLength(1)
            expect(store.messages.getAllMessages(source.id)).toHaveLength(2)
            expect(await engine.branchConversation(source.id, 'default', { ...request, instruction: 'Different' })).toMatchObject({ type: 'error' })
        } finally { engine.stop() }
    })
    it('branches Cursor history with the selected wire model and default permissions', async () => {
        const { store, engine, source, rpc } = fixture('cursor')
        store.messages.addMessage(source.id, {
            role: 'agent', content: { type: 'codex', data: { type: 'message', message: 'Visible Cursor reply' } }
        })
        store.messages.addMessage(source.id, {
            role: 'agent', content: { type: 'codex', data: { type: 'reasoning', message: 'PRIVATE_REASONING' } }
        })
        const options = {
            ...request, agent: 'cursor', model: 'cursor-model[fast=true]', workspace: 'current', boundary: 'after',
            sourceDirectory: '/tmp/cursor-worktree'
        } as const
        let spawned = 0
        rpc.spawnSession = async (...args) => {
            spawned++
            expect(args.slice(1, 13)).toEqual([
                '/tmp/cursor-worktree', 'cursor', 'cursor-model[fast=true]', undefined, undefined, 'simple', undefined,
                undefined, undefined, 'default', undefined, undefined
            ])
            expect(args[19]).toBe(false)
            expect(args[20]).toEqual({ basePath: '/tmp/work', identity: cursorBinding })
            expect(args[21]).toBe(true)
            confirmCursorBranchModel(engine, args[17]!, options.model)
            return { type: 'success', sessionId: args[17]! }
        }
        try {
            expect(BranchConversationRequestSchema.safeParse(options).success).toBe(true)
            expect(await engine.branchConversation(source.id, 'default', { ...options, workspace: 'worktree' })).toEqual({
                type: 'error', message: 'Branching into Cursor requires the current directory'
            })
            for (const sourceDirectory of [undefined, '/tmp/work']) {
                expect(await engine.branchConversation(source.id, 'default', { ...options, sourceDirectory })).toEqual({
                    type: 'error', message: 'Confirm the Cursor source directory before branching'
                })
            }
            expect(await engine.branchConversation(source.id, 'default', { ...options, model: 'target-model' })).toEqual({
                type: 'error', message: 'Selected model is not available on the source machine'
            })
            expect(spawned).toBe(0)
            const result = await engine.branchConversation(source.id, 'default', options)
            if (result.type !== 'success') throw new Error(result.message)
            expect(result.warning).toBeUndefined()
            const prompt = JSON.stringify(store.messages.getAllMessages(result.sessionId))
            expect(prompt).toContain('Visible Cursor reply')
            expect(prompt).not.toContain('PRIVATE_REASONING')
            expect(prompt).not.toContain('private-cursor-id')
            expect(engine.getSession(result.sessionId)?.metadata).toMatchObject({
                flavor: 'cursor', conversationBranch: { sourceSessionId: source.id, cursorPromptReleased: true }
            })
            expect(await engine.branchConversation(source.id, 'default', options)).toEqual(result)
            expect(spawned).toBe(1)
        } finally { engine.stop() }
    })
    it.each(['Source checkout is missing', 'Cursor is unavailable'])(
        'keeps a Cursor branch in the existing checkout and cleans up after %s',
        async (message) => {
            const { engine, source, rpc, store } = fixture()
            const attempts: string[] = []
            rpc.spawnSession = async (...args) => {
                expect(args[1]).toBe('/tmp/work')
                expect(args[2]).toBe('cursor')
                expect(args[19]).toBe(false)
            expect(args[20]).toBeUndefined()
                attempts.push(args[17]!)
                return { type: 'error', message, childStarted: false }
            }
            const options = { ...request, agent: 'cursor', model: undefined, workspace: 'current' } as const
            try {
                await expect(engine.branchConversation(source.id, 'default', options)).resolves.toEqual({ type: 'error', message })
                await expect(engine.branchConversation(source.id, 'default', options)).resolves.toEqual({ type: 'error', message })
                expect(attempts).toHaveLength(2)
                for (const child of attempts) {
                    expect(engine.getSession(child)).toBeUndefined()
                    expect(store.messages.getAllMessages(child)).toEqual([])
                }
            } finally { engine.stop() }
        }
    )
    it.each(['verified exit', 'uncertain exit', 'already released', 'acknowledged reservation'] as const)(
        'retries a Cursor spawn error only with a verified exit and untouched reservation (%s)',
        async (outcome) => {
            const { engine, source, rpc, store } = fixture()
            let attempts = 0
            let childId = ''
            rpc.stopRunnerSession = async () => { throw new Error('A spawn error must not stop a possibly live child') }
            rpc.spawnSession = async (...args) => {
                attempts++
                childId = args[17]!
                if (outcome === 'already released') {
                    const child = engine.getSession(childId)!
                    const branch = child.metadata!.conversationBranch!
                    store.sessions.updateSessionMetadata(childId, {
                        ...child.metadata, conversationBranch: { ...branch, cursorPromptReleased: true }
                    }, child.metadataVersion, 'default')
                } else if (outcome === 'acknowledged reservation') {
                    const row = store.messages.getAllMessages(childId)[0]
                    store.messages.markMessagesInvoked(childId, [row.localId!], Date.now())
                }
                return {
                    type: 'error', message: 'Cursor exited before startup report',
                    ...(outcome !== 'uncertain exit' && { childExited: true })
                }
            }
            const options = { ...request, agent: 'cursor', model: undefined, workspace: 'current' } as const
            try {
                const first = await engine.branchConversation(source.id, 'default', options)
                const second = await engine.branchConversation(source.id, 'default', options)
                if (outcome === 'verified exit') {
                    expect(first).toEqual({ type: 'error', message: 'Cursor exited before startup report' })
                    expect(second).toEqual(first)
                    expect(attempts).toBe(2)
                    expect(store.sessions.getSession(childId)).toBeNull()
                    expect(store.messages.getAllMessages(childId)).toEqual([])
                } else {
                    expect(first).toMatchObject({ type: 'success', sessionId: childId, warning: expect.stringContaining('uncertain') })
                    expect(second).toMatchObject({ type: 'success', sessionId: childId })
                    expect(attempts).toBe(1)
                    expect(store.messages.getAllMessages(childId)).toHaveLength(1)
                }
            } finally { engine.stop() }
        }
    )

    it.each([
        ['ended', 'already_gone', false],
        ['ended', 'unknown', false],
        ['ended', 'already_gone', true],
        ['timeout', 'unknown', false]
    ] as const)('handles Cursor startup %s with runner status %s (input acknowledged: %s)', async (ready, runnerStatus, acknowledged) => {
        const { engine, source, rpc, store, scheduledUpdates } = fixture()
        let child: string | undefined
        rpc.spawnSession = async (...args) => {
            child = args[17]!
            return { type: 'success', sessionId: child }
        }
        engine.waitForSessionReady = async () => {
            ;(engine as unknown as { expireInactive(): void }).expireInactive()
            expect(scheduledUpdates).not.toContain(`session:${child}`)
            if (acknowledged) store.messages.markMessagesInvoked(child!, [`branch-${request.requestId}`], Date.now())
            return ready
        }
        let stopCalls = 0
        rpc.stopRunnerSession = async () => { stopCalls++; return runnerStatus }
        const options = { ...request, agent: 'cursor', model: undefined, workspace: 'current' } as const
        try {
            const result = await engine.branchConversation(source.id, 'default', options)
            expect(child).toBeDefined()
            if (ready === 'ended' && runnerStatus === 'already_gone' && !acknowledged) {
                expect(result).toEqual({ type: 'error', message: 'Cursor exited before it was ready' })
                expect(store.sessions.getSession(child!)).toBeNull()
            } else {
                expect(result).toMatchObject({ type: 'success', warning: expect.stringContaining('startup not confirmed') })
                expect(engine.getSession(child!)?.metadata?.conversationBranch?.state).toBe('uncertain')
                expect(store.messages.getAllMessages(child!)).toHaveLength(1)
            }
            expect(stopCalls).toBe(ready === 'ended' && !acknowledged ? 1 : 0)
        } finally { engine.stop() }
    })

    it.each(['ended', 'inactive', 'both-diagnostics', 'extra-user-input', 'unrelated-error'] as const)(
        'reconciles a stored Cursor startup diagnostic with %s',
        async (state) => {
            const { engine, source, rpc, store } = fixture()
            let spawns = 0
            let stops = 0
            rpc.spawnSession = async (...args) => {
                spawns++
                const sessionId = args[17]!
                store.messages.addMessage(sessionId, {
                    role: 'agent',
                    content: { type: 'event', data: { type: 'message', message: 'Cursor Agent failed: startup refused' } }
                })
                if (state === 'extra-user-input') {
                    store.messages.addMessage(sessionId, { role: 'user', content: { type: 'text', text: 'keep this' } }, 'other-input')
                }
                if (state === 'both-diagnostics' || state === 'unrelated-error') {
                    store.messages.addMessage(sessionId, {
                        role: 'agent',
                        content: { type: 'codex', data: { type: 'error',
                            message: state === 'both-diagnostics' ? 'startup refused' : 'distinct error' } }
                    })
                }
                return { type: 'success', sessionId }
            }
            engine.waitForSessionActive = async () => state !== 'inactive'
            engine.waitForSessionReady = async () => 'ended'
            rpc.stopRunnerSession = async () => { stops++; return 'already_gone' }
            const options = { ...request, agent: 'cursor', model: undefined, workspace: 'current' } as const
            const retainChild = state === 'extra-user-input' || state === 'unrelated-error'
            try {
                for (let attempt = 0; attempt < 2; attempt++) {
                    const result = await engine.branchConversation(source.id, 'default', options)
                    if (retainChild) {
                        expect(result).toMatchObject({ type: 'success', warning: expect.stringContaining('uncertain') })
                        if (result.type === 'success') expect(store.messages.getAllMessages(result.sessionId)).toHaveLength(3)
                    } else {
                        expect(result).toEqual({ type: 'error', message: 'Cursor exited before it was ready' })
                    }
                }
                expect(spawns).toBe(retainChild ? 1 : 2)
                expect(stops).toBe(retainChild ? 0 : 2)
            } finally { engine.stop() }
        }
    )

    it('keeps follow-up messages out until the reserved Cursor branch prompt is acknowledged', async () => {
        const { engine, source, rpc, store, scheduledUpdates } = fixture()
        let childId = ''
        rpc.spawnSession = async (...args) => {
            childId = args[17]!
            engine.handleSessionAlive({ sid: childId, time: Date.now(), thinking: false, mode: 'remote' })
            return { type: 'success', sessionId: childId }
        }
        engine.waitForSessionReady = async () => {
            await expect(engine.sendMessage(childId, { text: 'follow-up', localId: 'follow-up' })).rejects.toThrow('still starting')
            expect(scheduledUpdates).not.toContain(`session:${childId}`)
            confirmCursorBranchModel(engine, childId)
            return 'ready'
        }
        try {
            const result = await engine.branchConversation(source.id, 'default', {
                ...request, agent: 'cursor', model: undefined, workspace: 'current'
            })
            expect(result).toEqual({ type: 'success', sessionId: childId })
            await expect(engine.sendMessage(childId, { text: 'follow-up', localId: 'follow-up' })).rejects.toThrow('still starting')
            store.messages.markMessagesInvoked(childId, [`branch-${request.requestId}`], Date.now())
            await engine.sendMessage(childId, { text: 'follow-up', localId: 'follow-up' })
            expect(store.messages.getAllMessages(childId).map(message => message.localId)).toEqual([
                `branch-${request.requestId}`, 'follow-up'
            ])
        } finally { engine.stop() }
    })

    it('keeps ambiguous children and never respawns an idempotent retry', async () => {
        const { store, engine, source, rpc } = fixture()
        let calls = 0
        rpc.spawnSession = async () => { calls++; throw new Error('RPC timeout') }
        try {
            const result = await engine.branchConversation(source.id, 'default', request)
            expect(result.type).toBe('success')
            if (result.type !== 'success') throw new Error(result.message)
            expect(result.warning).toContain('uncertain')
            expect(store.messages.getAllMessages(result.sessionId)).toHaveLength(1)
            expect((await engine.branchConversation(source.id, 'default', request)).type).toBe('success')
            expect(calls).toBe(1)
        } finally { engine.stop() }
    })
    it('can branch an inactive source and recovers the same child after hub restart', async () => {
        const { store, engine, source, rpc } = fixture()
        engine.handleSessionEnd({ sid: source.id, time: Date.now(), reason: 'completed' })
        rpc.spawnSession = async (...args) => ({ type: 'success', sessionId: args[17]! })
        const result = await engine.branchConversation(source.id, 'default', request)
        engine.stop()
        expect(result.type).toBe('success')
        const restarted = new SyncEngine(store, { of: () => ({ to: () => ({ emit() {} }) }) } as never,
            new RpcRegistry(), { broadcast() {} } as never)
        try {
            // No machine RPC registrations after restart; recovery must use the
            // durable child rather than re-validating models or re-spawning.
            expect(await restarted.branchConversation(source.id, 'default', request)).toEqual(result)
        } finally { restarted.stop() }
    })

    it('rejects busy, unauthorized, stale and unavailable model requests before spawn', async () => {
        const { engine, source, rpc } = fixture()
        let calls = 0
        rpc.spawnSession = async () => { calls++; return { type: 'error', message: 'unexpected' } }
        try {
            expect((await engine.branchConversation(source.id, 'other', request)).type).toBe('error')
            expect((await engine.branchConversation(source.id, 'default', { ...request, model: 'unknown' })).type).toBe('error')
            expect((await engine.branchConversation(source.id, 'default', { ...request, messageLocalId: 'missing' })).type).toBe('error')
            engine.handleSessionAlive({ sid: source.id, time: Date.now(), thinking: true, mode: 'remote' })
            expect(await engine.branchConversation(source.id, 'default', request)).toEqual({ type: 'error', message: 'Session is busy' })
            expect(calls).toBe(0)
        } finally { engine.stop() }
    })
    it('rechecks the source after asynchronous model discovery and serializes history actions', async () => {
        const { engine, source, rpc } = fixture()
        let release!: () => void
        let spawned = false
        rpc.listCodexModelsForMachine = async () => {
            await new Promise<void>(resolve => { release = resolve })
            return { success: true, models: [{ id: 'target-model', displayName: 'Target', isDefault: true }] }
        }
        rpc.spawnSession = async () => { spawned = true; throw new Error('unexpected') }
        try {
            const pending = engine.branchConversation(source.id, 'default', request)
            expect(await engine.branchConversation(source.id, 'default', request)).toEqual({
                type: 'error', message: 'Conversation history action already in progress'
            })
            engine.handleSessionAlive({ sid: source.id, time: Date.now(), thinking: true, mode: 'remote' })
            release()
            expect(await pending).toEqual({ type: 'error', message: 'Session is busy' })
            expect(spawned).toBe(false)
        } finally { engine.stop() }
    })

    it('cleans up only when runner confirms no child was started', async () => {
        const { engine, source, rpc } = fixture()
        let childId: string | undefined
        rpc.spawnSession = async (...args) => { childId = args[17]; return { type: 'error', message: 'outside roots', childStarted: false } }
        try {
            expect(await engine.branchConversation(source.id, 'default', request)).toEqual({ type: 'error', message: 'outside roots' })
            expect(engine.getSession(childId!)).toBeUndefined()
        } finally { engine.stop() }
    })
    it('preserves provenance across sparse and stale CLI metadata updates', () => {
        const branch = { requestFingerprint: 'fp', state: 'started' }
        const prior = { path: '/tmp/work', forkedFrom: 'source', conversationBranch: branch }
        expect(mergeSessionMetadata(prior, { path: '/tmp/work' })).toMatchObject(prior)
        expect(mergeSessionMetadata(prior, { conversationBranch: { ...branch, state: 'launching' } })).toMatchObject({ conversationBranch: branch })
    })
})
