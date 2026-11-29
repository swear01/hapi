import { afterEach, describe, expect, it } from 'bun:test'
import { Hono } from 'hono'
import { z } from 'zod'
import { ForkBoundarySchema } from '@hapi/protocol/forkBoundary'
import type { CursorTodoSnapshot } from '@hapi/protocol/schemas'
import type { WebAppEnv } from '../web/middleware/auth'
import { createSessionsRoutes } from '../web/routes/sessions'
import { Store } from '../store'
import { RpcRegistry } from '../socket/rpcRegistry'
import { SyncEngine } from './syncEngine'

const previewSchema = z.object({ boundary: ForkBoundarySchema })

function fixture(plans?: { retained: CursorTodoSnapshot; discarded: CursorTodoSnapshot }) {
    const store = new Store(':memory:')
    const engine = new SyncEngine(store, {} as never, new RpcRegistry(), { broadcast() {} } as never)
    const source = engine.getOrCreateSession('cursor-history', {
        path: '/tmp/synthetic', host: 'localhost', machineId: 'machine', flavor: 'cursor',
        cursorSessionId: 'original', cursorSessionProtocol: 'acp',
        cursorHistoryGapSessionId: 'original', cursorHistoryPendingSessionId: 'original', cursorHistoryTrustedSessionId: 'original',
        capabilities: { conversationHistory: { forkCurrent: true, forkAtMessage: true, rewindToMessage: true } },
        conversationHistoryPoints: { second: true },
        lastModelError: { eventId: 'discarded', transient: true, kind: 'model', rawSnippet: '', atTs: 1, priorAssistantClaimsDone: false }
    }, null, 'default')
    engine.handleSessionAlive({ sid: source.id, time: Date.now(), mode: 'remote' })
    for (const localId of ['first', 'second']) {
        store.messages.addMessage(source.id, { role: 'user', content: localId }, localId)
        store.messages.markMessagesInvoked(source.id, [localId], Date.now())
        if (plans) {
            const cursorTodoSnapshot = localId === 'first' ? plans.retained : plans.discarded
            const entries = cursorTodoSnapshot.filter(todo => todo.status !== 'cancelled')
            store.messages.addMessage(source.id, {
                role: 'agent', content: { type: 'codex', data: { type: 'plan', entries, cursorTodoSnapshot } }
            })
        }
    }
    const app = new Hono<WebAppEnv>()
    app.use('*', async (c, next) => {
        c.set('namespace', 'default')
        await next()
    })
    app.route('/api', createSessionsRoutes(() => engine))
    async function post(action: string, body: object) {
        return app.request(`/api/sessions/${source.id}/${action}`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
        })
    }
    return {
        engine, store, post, id: source.id, rpc: engine['rpcGateway'],
        rewind: () => engine.rewindConversation(source.id, 'default', 'second'),
        rows: () => store.messages.getAllMessages(source.id).map(m => m.localId)
    }
}

describe('Cursor native history', () => {
    let f: ReturnType<typeof fixture>
    afterEach(() => f.engine.stop())

    it.each([false, true])('restores only retained todo entries for activation and cold resume (empty: %s)', async empty => {
        const retained: CursorTodoSnapshot = empty ? [] : [{ id: 'keep', content: 'Retained', priority: 'medium', status: 'cancelled' }]
        const discarded: CursorTodoSnapshot = [{ id: 'later', content: 'Discarded', priority: 'medium', status: 'completed' }]
        f = fixture({ retained, discarded })
        const saved = f.store.sessions.getSession(f.id)!
        f.store.sessions.updateSessionAgentState(f.id, { controlledByUser: true, cursorTodoSnapshot: discarded }, saved.agentStateVersion, 'default')
        f.rpc.rewindConversation = async (_id, params) => {
            if (!params.cursorCommittedSessionId) return { success: true, nativeSessionId: 'copy', truncateFromLocalId: 'second' }
            expect(params.cursorTodoSnapshot).toEqual(retained)
            return { success: true, truncateFromLocalId: 'second' }
        }
        expect(await f.rewind()).toEqual({ type: 'success' })
        expect(f.store.sessions.getSession(f.id)?.agentState).toMatchObject({
            controlledByUser: true, cursorTodoRevision: 'copy', cursorTodoSnapshot: retained
        })
    })

    it('spawns an ACP child with the exclusive transcript prefix and fresh history points', async () => {
        const retained: CursorTodoSnapshot = [{ id: 'keep', content: 'Retained', priority: 'medium', status: 'pending' }]
        f = fixture({ retained, discarded: [{ id: 'later', content: 'Discarded', priority: 'medium', status: 'completed' }] })
        const settlements: string[] = []
        f.rpc.forkConversation = async (_id, params) => {
            if (params.cursorForkSettlement) settlements.push(params.cursorForkSettlement.disposition)
            return { nativeSessionId: 'copy', cursorForkPending: true }
        }
        f.rpc.spawnSession = async (...args) => {
            expect(args[8]).toBe('copy')
            const childId = args[12]!
            expect(f.engine.getSession(childId)?.metadata).toMatchObject({
                cursorSessionId: 'copy', cursorSessionProtocol: 'acp', cursorHistoryTrustedSessionId: 'copy',
                cursorForkAdoptionPending: 'copy',
                conversationHistoryPoints: {}, forkedFrom: f.id
            })
            expect(f.store.sessions.getSession(childId)?.agentState).toMatchObject({
                cursorTodoRevision: 'copy', cursorTodoSnapshot: retained
            })
            f.engine.handleSessionAlive({ sid: childId, time: Date.now(), mode: 'remote' })
            f.engine.handleSessionReady({ sid: childId, time: Date.now() })
            expect(f.engine.getSession(childId)?.metadata?.cursorForkAdoptionPending).toBeUndefined()
            expect(f.engine.getSession(childId)?.metadata?.forkedFrom).toBe(f.id)
            return { type: 'success', sessionId: childId }
        }
        const preview = await f.post('fork-preview', { intent: 'message', messageLocalId: 'second' })
        expect(preview.status).toBe(200)
        const response = await f.post('fork', { messageLocalId: 'second', boundary: previewSchema.parse(await preview.json()).boundary })
        expect(response.status).toBe(200)
        const childId = z.object({ sessionId: z.string() }).parse(await response.json()).sessionId
        expect(f.store.messages.getAllMessages(childId).map(m => m.localId)).toEqual(['first', null])
        expect(f.engine.getSession(childId)?.metadata?.cursorForkAdoptionPending).toBeUndefined()
        expect(f.rows()).toEqual(['first', null, 'second', null])
        expect(settlements).toEqual(['adopt'])
    })

    it.each(['source advanced', 'startup refused', 'child stopped', 'child unknown'] as const)(
        'settles a pending Cursor copy after %s only when safe', async scenario => {
            f = fixture()
            const actions: string[] = []
            f.rpc.forkConversation = async (_id, params) => {
                if (params.cursorForkSettlement) {
                    expect(params.cursorForkSettlement.nativeSessionId).toBe('copy')
                    actions.push(params.cursorForkSettlement.disposition)
                    return { nativeSessionId: 'copy' }
                }
                if (scenario === 'source advanced') {
                    f.store.messages.addMessage(f.id, { role: 'agent', content: 'Late output' })
                }
                return { nativeSessionId: 'copy', cursorForkPending: true }
            }
            f.rpc.spawnSession = async () => {
                actions.push('spawn')
                return {
                    type: 'error', message: 'Fork start failed',
                    ...(scenario === 'startup refused' ? { childStarted: false } : {})
                }
            }
            f.rpc.stopRunnerSession = async () => {
                actions.push('stop')
                return scenario === 'child unknown' ? 'unknown' : 'stopped'
            }

            expect(await f.engine.forkConversation(f.id, 'default', 'second')).toMatchObject({ type: 'error' })
            const expected = {
                'source advanced': ['discard'],
                'startup refused': ['spawn', 'discard'],
                'child stopped': ['spawn', 'stop', 'discard'],
                'child unknown': ['spawn', 'stop']
            }
            expect(actions).toEqual(expected[scenario])
        }
    )

    it('asks the runner to verify the exact last invoked Hub user prompt before a current fork', async () => {
        f = fixture()
        f.store.messages.addMessage(f.id, { role: 'agent', content: { type: 'text', text: 'assistant' } }, 'assistant')
        f.store.messages.markMessagesInvoked(f.id, ['assistant'], Date.now())
        f.rpc.forkConversation = async (_, params) => {
            expect(params.cursorExpectedLastLocalId).toBe('second')
            return { error: 'The latest Hub prompt has no verified Cursor history point' }
        }
        const result = await f.engine.forkConversation(f.id, 'default')
        expect(result).toEqual({ type: 'error', message: 'The latest Hub prompt has no verified Cursor history point' })
    })

    it('commits the shortened transcript and its ACP identity before enabling input', async () => {
        f = fixture()
        const calls: string[] = []
        f.rpc.rewindConversation = async (_, params) => {
            if (params.cursorSourceSessionId === 'original') {
                calls.push('prepare')
                expect(f.rows()).toEqual(['first', 'second'])
                return { success: true, truncateFromLocalId: 'second', nativeSessionId: 'copy' }
            }
            expect(params.cursorCommittedSessionId).toBe('copy')
            expect(f.engine.getSession(f.id)?.metadata).toMatchObject({ cursorSessionId: 'copy', conversationHistoryPoints: {} })
            expect(f.engine.getSession(f.id)?.metadata?.lastModelError).toBeUndefined()
            expect(f.engine.getSession(f.id)?.metadata?.cursorHistoryGapSessionId).toBeUndefined()
            expect(f.engine.getSession(f.id)?.metadata?.cursorHistoryPendingSessionId).toBeUndefined()
            expect(f.engine.getSession(f.id)?.metadata?.cursorHistoryTrustedSessionId).toBe('copy')
            expect(f.rows()).toEqual(['first'])
            calls.push('activate')
            return { success: true, truncateFromLocalId: 'second' }
        }
        const preview = await f.post('fork-preview', { intent: 'rewind', messageLocalId: 'second' })
        expect(preview.status).toBe(200)
        const response = await f.post('rewind', { messageLocalId: 'second', boundary: previewSchema.parse(await preview.json()).boundary })
        expect(await response.json()).toEqual({ success: true })
        expect(calls).toEqual(['prepare', 'activate'])
    })

    it.each(['lost reply', 'same identity', 'concurrent message', 'new worker'])('preserves the original binding and transcript on %s', async failure => {
        f = fixture()
        f.rpc.rewindConversation = async () => {
            if (failure === 'lost reply') throw new Error('disconnected')
            if (failure === 'concurrent message') f.store.messages.addMessage(f.id, { role: 'user', content: 'later' }, 'later')
            if (failure === 'new worker') {
                const original = f.engine.getSession(f.id)!
                f.store.sessions.updateSessionMetadata(f.id, { ...original.metadata, hostPid: 100 }, original.metadataVersion, 'default')
            }
            return { success: true, truncateFromLocalId: 'second', nativeSessionId: failure === 'same identity' ? 'original' : 'copy' }
        }
        expect((await f.rewind()).type).toBe('error')
        expect(f.rows().slice(0, 2)).toEqual(['first', 'second'])
        expect(f.engine.getSession(f.id)?.metadata?.cursorSessionId).toBe('original')
    })

    it.each(['rollback', 'lost prepare reply'])('releases the matching prepared rewind after %s and permits a retry', async failure => {
        f = fixture()
        const calls: string[] = []
        let preparedOperation: string | undefined
        let firstAttempt = true
        f.rpc.rewindConversation = async (_, params) => {
            if (params.cursorAbortOperationId) {
                expect(preparedOperation).toBe(params.cursorAbortOperationId)
                expect(f.rows()).toEqual(['first', 'second'])
                expect(f.store.sessions.getSession(f.id)?.metadata).toMatchObject({ cursorSessionId: 'original' })
                calls.push('abort')
                preparedOperation = undefined
            } else if (params.cursorCommittedSessionId) {
                calls.push('activate')
            } else {
                expect(preparedOperation).toBeUndefined()
                expect(params.cursorPrepareOperationId).toEqual(expect.any(String))
                preparedOperation = params.cursorPrepareOperationId
                calls.push('prepare')
                if (failure === 'lost prepare reply' && firstAttempt) throw new Error('lost reply')
            }
            return { success: true, truncateFromLocalId: 'second', nativeSessionId: 'copy' }
        }
        const cut = f.store.messages.truncateMessagesFromLocalId.bind(f.store.messages)
        f.store.messages.truncateMessagesFromLocalId = (...args) => {
            if (firstAttempt) throw new Error('synthetic failed history cut')
            return cut(...args)
        }
        expect(await f.rewind()).toMatchObject({ type: 'error', message: expect.stringContaining(failure === 'rollback' ? 'synthetic failed history cut' : 'lost reply') })
        expect(calls).toEqual(['prepare', 'abort'])
        firstAttempt = false
        expect(await f.rewind()).toEqual({ type: 'success' })
        expect(calls).toEqual(['prepare', 'abort', 'prepare', 'activate'])
        expect(f.rows()).toEqual(['first'])
    })

    it('never releases a prepared runner when the database binding changed unexpectedly', async () => {
        f = fixture()
        const calls: string[] = []
        f.rpc.rewindConversation = async (_, params) => {
            calls.push(params.cursorAbortOperationId ? 'abort' : 'prepare')
            const src = f.engine.getSession(f.id)!
            f.store.sessions.updateSessionMetadata(f.id, { ...src.metadata, cursorSessionId: 'another' }, src.metadataVersion, 'default')
            throw new Error('lost reply')
        }
        expect((await f.rewind()).type).toBe('error')
        expect(calls).toEqual(['prepare'])
    })

    it('preserves the committed cut when activation loses its reply', async () => {
        f = fixture()
        f.rpc.rewindConversation = async (_, params) => {
            if (params.cursorCommittedSessionId) throw new Error('disconnected')
            return { success: true, truncateFromLocalId: 'second', nativeSessionId: 'copy' }
        }
        expect(await f.rewind()).toMatchObject({ type: 'error', message: expect.stringContaining('committed') })
        expect(f.rows()).toEqual(['first'])
        expect(f.engine.getSession(f.id)?.metadata?.cursorSessionId).toBe('copy')
    })
})
