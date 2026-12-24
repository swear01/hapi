import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentState } from '@hapi/protocol/schemas'
import type { PermissionMode } from '@hapi/protocol/types'
import { RpcHandlerManager } from '@/api/rpc/RpcHandlerManager'
import { clearStaleApprovals, requireHumanApproval } from './humanApproval'
import { PEER_ACTION_TOOLS } from './peerActionMcp'
import * as control from './sessionControl'

const request = { tool: 'mcp__hapi__delete_peer', arguments: { sessionId: 's1' } }

function session(mode?: PermissionMode) {
    let state: AgentState = {}
    const rpc = new RpcHandlerManager({ scopePrefix: 'me' })
    const native = vi.fn()
    rpc.registerHandler('permission', native)
    return {
        client: {
            sessionId: 'me',
            rpcHandlerManager: rpc,
            getPermissionMode: () => mode,
            getAgentStateSnapshot: () => state,
            updateAgentState: (handler: (current: AgentState) => AgentState) => { state = handler(state) }
        },
        native,
        state: () => state,
        pendingId: () => Object.keys(state.requests ?? {})[0],
        clear: () => { state = {} },
        answer: (id: string | undefined, approved: boolean) =>
            rpc.handleRequest({ method: 'me:permission', params: JSON.stringify({ id, approved }) })
    }
}

describe('requireHumanApproval', () => {
    beforeEach(() => { vi.useFakeTimers() })
    afterEach(() => { vi.useRealTimers() })

    it.each(['yolo', 'bypassPermissions', 'always-proceed'] as const)('does not ask in %s', async (mode) => {
        const me = session(mode)
        expect(await requireHumanApproval(me.client, request)).toEqual({ approved: true })
        expect(me.pendingId()).toBeUndefined()
    })

    it.each([undefined, 'default', 'auto', 'autoReview', 'safe-yolo', 'acceptEdits'] as const)('waits for the user in %s', async (mode) => {
        const me = session(mode)
        const approval = requireHumanApproval(me.client, request)
        await me.answer('native-request', true)
        expect(me.native).toHaveBeenCalledTimes(1)
        const id = me.pendingId()!
        await me.answer(id, true)
        expect(await approval).toEqual({ approved: true })
        expect(me.native).toHaveBeenCalledTimes(1)
        expect(me.state().requests).toEqual({})
        expect(me.state().completedRequests?.[id]).toMatchObject({ status: 'approved', tool: request.tool })
    })

    it('removes the card of a dead process but not one still waiting', async () => {
        const me = session('auto')
        me.client.updateAgentState(() => ({ requests: {
            'hapi-approval:dead': { tool: 'x', arguments: {} },
            native: { tool: 'Bash', arguments: {} }
        } }))
        const approval = requireHumanApproval(me.client, request)
        clearStaleApprovals(me.client)
        const ids = Object.keys(me.state().requests ?? {})
        expect(ids).toHaveLength(2)
        expect(ids).not.toContain('hapi-approval:dead')
        expect(me.state().completedRequests?.['hapi-approval:dead']).toMatchObject({ status: 'canceled' })
        await me.answer(ids.find((id) => id !== 'native'), true)
        expect(await approval).toEqual({ approved: true })
    })

    it('does not run a call that was canceled before it started, even in YOLO mode', async () => {
        expect(await requireHumanApproval(session('yolo').client, { ...request, signal: AbortSignal.abort() }))
            .toMatchObject({ approved: false })
    })

    it('is refused when the user declines, does not answer, or stops the turn, and when the call is canceled', async () => {
        const declined = session('auto')
        const declinedApproval = requireHumanApproval(declined.client, request)
        await declined.answer(declined.pendingId(), false)
        expect(await declinedApproval).toMatchObject({ approved: false })

        const late = session('auto')
        const lateApproval = requireHumanApproval(late.client, { ...request, timeoutMs: 5_000 })
        await vi.advanceTimersByTimeAsync(5_000)
        expect(await lateApproval).toMatchObject({ approved: false })
        expect(late.pendingId()).toBeUndefined()
        expect(Object.values(late.state().completedRequests ?? {})[0]).toMatchObject({ status: 'canceled' })

        const stopped = session('auto')
        const stoppedApproval = requireHumanApproval(stopped.client, request)
        await vi.advanceTimersByTimeAsync(1_000)
        stopped.clear()
        await vi.advanceTimersByTimeAsync(1_000)
        expect(await stoppedApproval).toMatchObject({ approved: false })

        const stoppedAtOnce = session('auto')
        const stoppedAtOnceApproval = requireHumanApproval(stoppedAtOnce.client, request)
        stoppedAtOnce.client.updateAgentState(({ requests }) => ({
            requests: {},
            completedRequests: Object.fromEntries(Object.entries(requests ?? {}).map(([id, entry]) => [id, { ...entry, status: 'canceled' as const }]))
        }))
        await vi.advanceTimersByTimeAsync(1_000)
        expect(await stoppedAtOnceApproval).toMatchObject({ approved: false })

        const controller = new AbortController()
        const canceled = session('auto')
        const canceledApproval = requireHumanApproval(canceled.client, { ...request, signal: controller.signal })
        controller.abort()
        expect(await canceledApproval).toMatchObject({ approved: false })
        expect(canceled.pendingId()).toBeUndefined()
    })
})

describe('peer action tools', () => {
    afterEach(() => { vi.restoreAllMocks() })

    it('runs the action only after approval and shows the user what it does', async () => {
        const run = vi.fn(async () => {})
        const details = { action: 'delete', session: 'Old', sessionId: 's1' }
        vi.spyOn(control, 'prepareSessionDelete').mockResolvedValue({ session: { id: 's1', name: 'Old' }, details, run })
        const tool = PEER_ACTION_TOOLS.find(({ name }) => name === 'delete_peer')!

        for (const approved of [false, true]) {
            const me = session('auto')
            const call = tool.run(me.client, { sessionId: 's1' })
            await vi.waitFor(() => expect(me.pendingId()).toBeDefined())
            expect(me.state().requests?.[me.pendingId()!]).toMatchObject({ arguments: details })
            expect(run).not.toHaveBeenCalled()
            await me.answer(me.pendingId(), approved)
            expect((await call).isError).toBe(!approved)
        }
        expect(run).toHaveBeenCalledTimes(1)
    })
})
