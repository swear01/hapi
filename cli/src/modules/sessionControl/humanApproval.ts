import { randomUUID } from 'node:crypto'
import type { PermissionMode } from '@hapi/protocol/types'
import { RPC_METHODS } from '@hapi/protocol/rpcMethods'
import type { ApiSessionClient } from '@/api/apiSession'
import { settleRequestsOfPreviousAgentProcess } from '@/modules/common/permission/settleStaleRequests'

/** How long a call waits for the user. MCP clients of these tools must allow more. */
export const HUMAN_APPROVAL_TIMEOUT_MS = 10 * 60_000
export const HUMAN_APPROVAL_CLIENT_TIMEOUT_MS = HUMAN_APPROVAL_TIMEOUT_MS + 60_000

const REQUEST_PREFIX = 'hapi-approval:'
const WITHDRAWN_CHECK_MS = 1_000

/** A request that only a person may answer. */
export const isHumanApprovalId = (id: string): boolean => id.startsWith(REQUEST_PREFIX)

/** Requests this process is waiting on. Any other one is left over from a dead process. */
const waiting = new Set<string>()

/** Settle cards of an earlier process of this session; nothing can answer them any more. */
export function clearStaleApprovals(client: Pick<ApiSessionClient, 'updateAgentState'> & Partial<Pick<ApiSessionClient, 'getAgentStateSnapshot'>>): void {
    const isStale = (id: string) => isHumanApprovalId(id) && !waiting.has(id)
    if (!Object.keys(client.getAgentStateSnapshot?.()?.requests ?? {}).some(isStale)) return
    settleRequestsOfPreviousAgentProcess({ hasLiveRequest: (id) => !isStale(id) }, client)
}

/**
 * Modes in which the user handed every decision to the agent. Auto, Auto
 * Review and Safe Yolo are not among them: there a model or a rule decides.
 */
export function isYoloMode(mode: PermissionMode | null | undefined): boolean {
    return mode === 'yolo' || mode === 'bypassPermissions' || mode === 'always-proceed'
}

type ApprovalClient = Pick<ApiSessionClient, 'updateAgentState' | 'getAgentStateSnapshot' | 'getPermissionMode'> & {
    rpcHandlerManager: Pick<ApiSessionClient['rpcHandlerManager'], 'intercept'>
}

export type HumanApproval = { approved: true } | { approved: false; declined?: true; reason: string }

function completionOf(result: HumanApproval) {
    if (result.approved) return { status: 'approved', decision: 'approved' } as const
    if (result.declined) return { status: 'denied', decision: 'denied', reason: result.reason } as const
    return { status: 'canceled', decision: 'abort', reason: result.reason } as const
}

/**
 * Asks the user on this session's HAPI permission card, whatever the agent's
 * own permission system would decide. Skipped in YOLO modes.
 */
export async function requireHumanApproval(
    client: ApprovalClient,
    request: { tool: string; arguments: unknown; signal?: AbortSignal; timeoutMs?: number }
): Promise<HumanApproval> {
    if (request.signal?.aborted) return { approved: false, reason: 'The call was canceled.' }
    if (isYoloMode(client.getPermissionMode())) return { approved: true }

    const id = REQUEST_PREFIX + randomUUID()
    const entry = { tool: request.tool, arguments: request.arguments, createdAt: Date.now() }
    let shown = false
    let settle!: (result: HumanApproval) => void
    const answer = new Promise<HumanApproval>((resolve) => { settle = resolve })

    const removeInterceptor = client.rpcHandlerManager.intercept(RPC_METHODS.Permission, (raw) => {
        const response = raw as { id?: unknown; approved?: unknown; decision?: unknown } | null
        if (response?.id !== id) return false
        if (response.approved === true) settle({ approved: true })
        else if (response.decision === 'abort') settle({ approved: false, reason: 'The user stopped the call.' })
        else settle({ approved: false, declined: true, reason: 'The user declined.' })
        return true
    })
    const onAbort = () => settle({ approved: false, reason: 'The call was canceled.' })
    request.signal?.addEventListener('abort', onAbort, { once: true })
    const timeout = setTimeout(
        () => settle({ approved: false, reason: 'The user did not answer in time.' }),
        request.timeoutMs ?? HUMAN_APPROVAL_TIMEOUT_MS
    )
    // Stopping the turn makes the agent's own handler cancel every pending request.
    const withdrawn = setInterval(() => {
        const state = client.getAgentStateSnapshot()
        const present = Boolean(state?.requests?.[id])
        // It can be shown and canceled between two checks, so look among the settled ones too.
        if ((shown && !present) || state?.completedRequests?.[id]) settle({ approved: false, reason: 'The request was canceled.' })
        shown ||= present
    }, WITHDRAWN_CHECK_MS)

    waiting.add(id)
    try {
        client.updateAgentState((state) => ({ ...state, requests: { ...state.requests, [id]: entry } }))
        const result = await answer
        client.updateAgentState((state) => {
            if (!state.requests?.[id]) return state
            const { [id]: _answered, ...requests } = state.requests
            return {
                ...state,
                requests,
                completedRequests: {
                    ...state.completedRequests,
                    [id]: {
                        ...entry,
                        completedAt: Date.now(),
                        ...completionOf(result)
                    }
                }
            }
        })
        return result
    } finally {
        waiting.delete(id)
        clearTimeout(timeout)
        clearInterval(withdrawn)
        request.signal?.removeEventListener('abort', onAbort)
        removeInterceptor()
    }
}
