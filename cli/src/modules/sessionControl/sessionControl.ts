/**
 * Operator actions on an existing session: group, archive, rename, model,
 * effort, permission answers and delete. The same hub routes as the web session
 * menu, for scripts, shells and the MCP tools.
 */

import { isDeepStrictEqual } from 'node:util'
import axios, { type AxiosInstance } from 'axios'
import { isObject, SESSION_NAME_MAX_LENGTH, usesModelReasoningEffort } from '@hapi/protocol'
import type { UpdateSessionGroupRequest } from '@hapi/protocol/apiTypes'
import { normalizeSessionIdPrefix } from '@hapi/protocol/sessionCitation'
import { isHumanApprovalId, isYoloMode } from './humanApproval'
import {
    PingPeerError,
    assertPeerToolsEnabled,
    authHeaders,
    exchangeJwt,
    getSession,
    groupLeaderIdOf,
    groupLeaderOf,
    groupMembersOf,
    listSessions,
    pendingPeerRequests,
    resolveAccessToken,
    resolveApiUrl,
    resolvePeerSessionLabel,
    resolveSessionByPrefix,
    type PeerRequest,
    type PingPeerSessionSummary
} from '@/modules/pingPeer/pingPeer'

// Archive waits for the agent process to stop; the rest answer at once.
const ARCHIVE_TIMEOUT_MS = 90_000
const REQUEST_TIMEOUT_MS = 30_000

export type SessionControlOptions = {
    apiUrl?: string
    accessToken?: string
    http?: AxiosInstance
    /** The HAPI session this process runs in, if any. */
    callerSessionId?: string
}

export type SessionRef = { id: string; name: string }

type Hub = {
    sessions: PingPeerSessionSummary[]
    find: (prefix: string) => PingPeerSessionSummary
    load: (id: string) => Promise<PingPeerSessionSummary>
    /** Returns the hub's error text, or null when the request succeeded. */
    send: (method: 'post' | 'patch' | 'delete', path: string, body?: unknown, timeoutMs?: number) => Promise<string | null>
}

export async function connectHub(options: SessionControlOptions): Promise<Hub> {
    // Every action here is on another session, so the operator's switch covers all of them.
    assertPeerToolsEnabled()
    const apiUrl = resolveApiUrl(options.apiUrl)
    const accessToken = resolveAccessToken(options.accessToken)
    const http = options.http ?? axios
    const jwt = await exchangeJwt(apiUrl, accessToken, http)
    const sessions = await listSessions(apiUrl, jwt, http)
    return {
        sessions,
        find: (prefix) => resolveSessionByPrefix(sessions, normalizeSessionIdPrefix(prefix)),
        load: (id) => getSession(apiUrl, jwt, id, http),
        send: async (method, path, data, timeout = REQUEST_TIMEOUT_MS) => {
            const response = await http.request({
                method,
                url: `${apiUrl}/api/sessions/${path}`,
                data,
                headers: authHeaders(jwt),
                timeout,
                validateStatus: () => true
            })
            if (response.status >= 200 && response.status < 300 && response.data?.ok === true) return null
            return typeof response.data?.error === 'string' ? response.data.error : `unexpected response (HTTP ${response.status})`
        }
    }
}

export function sessionRef(session: PingPeerSessionSummary): SessionRef {
    return { id: session.id, name: resolvePeerSessionLabel(session) }
}

export function requireApplied(error: string | null, action: string): void {
    if (error !== null) throw new PingPeerError('apply_failed', `${action} failed: ${error}`)
}

export type SessionGroup = { leader: SessionRef; members: SessionRef[] }

/** The group a session belongs to, or null when it is on its own. */
export function findSessionGroup(sessions: PingPeerSessionSummary[], sessionId: string): SessionGroup | null {
    const session = sessions.find(({ id }) => id === sessionId)
    if (!session) return null
    const leader = groupLeaderOf(sessions, session) ?? session
    const members = groupMembersOf(sessions, leader.id)
    return members.length > 0 ? { leader: sessionRef(leader), members: members.map(sessionRef) } : null
}

export async function getSessionGroup(
    prefix: string,
    options: SessionControlOptions = {}
): Promise<{ session: SessionRef; group: SessionGroup | null }> {
    const hub = await connectHub(options)
    const session = hub.find(prefix)
    return { session: sessionRef(session), group: findSessionGroup(hub.sessions, session.id) }
}

export type SessionGroupChange =
    | { action: 'join'; target: string }
    | { action: 'leave' }
    | { action: 'promote' }

export async function changeSessionGroup(
    prefix: string,
    change: SessionGroupChange,
    options: SessionControlOptions = {}
): Promise<SessionRef> {
    const hub = await connectHub(options)
    const session = hub.find(prefix)
    // The hub accepts a leave that changes nothing; say so instead of reporting success.
    if (change.action === 'leave' && !groupLeaderIdOf(session)) {
        throw new PingPeerError('apply_failed', 'only a member can leave a group; this session is a leader or in no group')
    }
    let body: UpdateSessionGroupRequest = { action: 'leave' }
    if (change.action === 'join') body = { action: 'join', leaderId: hub.find(change.target).id }
    if (change.action === 'promote') body = { action: 'promoteLeader' }
    requireApplied(await hub.send('patch', `${encodeURIComponent(session.id)}/group`, body), `group ${change.action}`)
    return sessionRef(session)
}

export async function renameSession(prefix: string, name: string, options: SessionControlOptions = {}): Promise<SessionRef> {
    if (name.length > SESSION_NAME_MAX_LENGTH) {
        throw new PingPeerError('bad_args', `the title can have at most ${SESSION_NAME_MAX_LENGTH} characters`)
    }
    const hub = await connectHub(options)
    const session = hub.find(prefix)
    requireApplied(await hub.send('patch', encodeURIComponent(session.id), { name }), 'rename')
    return sessionRef({ ...session, metadata: { ...session.metadata, name } })
}

function busyReason(session: PingPeerSessionSummary): string | null {
    if (session.thinking || session.derivedToolWork) return 'it is working'
    if ((session.backgroundTaskCount ?? 0) > 0) return 'it has background tasks'
    if (Object.keys(session.agentState?.requests ?? {}).length > 0) return 'it is waiting for an answer'
    return null
}

export async function archiveSession(
    prefix: string,
    archive: { force?: boolean } = {},
    options: SessionControlOptions = {}
): Promise<SessionRef & { alreadyInactive: boolean }> {
    const hub = await connectHub(options)
    const session = hub.find(prefix)
    const live = await hub.load(session.id)
    if (live.active && !archive.force) {
        const busy = busyReason(live)
        if (busy) {
            throw new PingPeerError('apply_failed', `not archived: ${busy}. Use --force to stop it anyway`)
        }
    }
    const error = await hub.send('post', `${encodeURIComponent(session.id)}/archive`, undefined, ARCHIVE_TIMEOUT_MS)
    // The hub refuses a finished session that was never archived; it is stopped all the same.
    const stopped = error === 'Session is inactive'
    if (!stopped) requireApplied(error, 'archive')
    return { ...sessionRef(session), alreadyInactive: stopped || !live.active }
}

function modelValue(flavor: string | null | undefined, model: string): string | { provider: string; modelId: string } | null {
    if (model === 'default') return null
    const slash = model.indexOf('/')
    if (flavor === 'pi' && slash > 0) return { provider: model.slice(0, slash), modelId: model.slice(slash + 1) }
    return model
}

/** `default` goes back to the agent's own model or effort. Without `effort` the session keeps its current one. */
export async function setSessionModel(
    prefix: string,
    model: string,
    effort?: string,
    options: SessionControlOptions = {}
): Promise<SessionRef> {
    const hub = await connectHub(options)
    const session = hub.find(prefix)
    const body = {
        model: modelValue(session.metadata?.flavor, model),
        ...(effort === undefined ? {} : { effort: effort === 'default' ? null : effort })
    }
    requireApplied(await hub.send('post', `${encodeURIComponent(session.id)}/model`, body), 'set-model')
    return sessionRef(session)
}

/** `default` goes back to the agent's own effort. */
export async function setSessionEffort(prefix: string, effort: string, options: SessionControlOptions = {}): Promise<SessionRef> {
    const hub = await connectHub(options)
    const session = hub.find(prefix)
    const id = encodeURIComponent(session.id)
    const flavor = session.metadata?.flavor ?? 'claude'
    const value = effort === 'default' ? null : effort
    requireApplied(usesModelReasoningEffort(flavor)
        ? await hub.send('post', `${id}/model-reasoning-effort`, { modelReasoningEffort: value })
        : await hub.send('post', `${id}/effort`, { effort: value }), 'set-effort')
    return sessionRef(session)
}

// ── actions that need the user, unless the calling session is in YOLO mode ──

export async function listPeerRequests(
    prefix: string,
    options: SessionControlOptions = {}
): Promise<{ session: SessionRef; requests: PeerRequest[] }> {
    const hub = await connectHub(options)
    const session = hub.find(prefix)
    return { session: sessionRef(session), requests: pendingPeerRequests(await hub.load(session.id)) }
}

export type PreparedPeerAction = {
    session: SessionRef
    /** What the user sees before deciding. */
    details: Record<string, unknown>
    run: () => Promise<void>
}

export async function preparePermissionAnswer(
    prefix: string,
    requestId: string,
    approve: boolean,
    options: SessionControlOptions = {}
): Promise<PreparedPeerAction> {
    const hub = await connectHub(options)
    const session = hub.find(prefix)
    if (session.id === options.callerSessionId) {
        throw new PingPeerError('bad_args', 'a session cannot answer its own permission requests')
    }
    if (options.callerSessionId && isHumanApprovalId(requestId)) {
        throw new PingPeerError('bad_args', 'only the user can answer this request; no agent may, not even in YOLO mode')
    }
    const live = await hub.load(session.id)
    if (!live.active) throw new PingPeerError('inactive', `${session.id} is not running, so its requests cannot be answered`)
    const request = pendingPeerRequests(live).find(({ id }) => id === requestId)
    if (!request) throw new PingPeerError('not_found', `no pending request '${requestId}' in ${session.id}`)
    if (isObject(request.arguments) && Array.isArray(request.arguments.questions)) {
        throw new PingPeerError('bad_args', 'this request asks the user a question; it needs an answer in the web app')
    }
    const ref = sessionRef(session)
    const action = approve ? 'approve' : 'deny'
    return {
        session: ref,
        details: { action, session: ref.name, sessionId: ref.id, tool: request.tool, arguments: request.arguments },
        run: async () => {
            // An agent can reuse an id while the user decides; the answer is for the request they saw.
            const current = pendingPeerRequests(await hub.load(ref.id)).find(({ id }) => id === requestId)
            if (!isDeepStrictEqual(current, request)) {
                throw new PingPeerError('apply_failed', `request '${requestId}' was settled or changed in the meantime; nothing was answered`)
            }
            requireApplied(
                await hub.send('post', `${encodeURIComponent(ref.id)}/permissions/${encodeURIComponent(requestId)}/${action}`, {}),
                action
            )
        }
    }
}

export async function prepareSessionDelete(
    sessionId: string,
    options: SessionControlOptions = {}
): Promise<PreparedPeerAction> {
    const hub = await connectHub(options)
    // Deleting is final, so a prefix that happens to be unique is not enough.
    const session = hub.sessions.find(({ id }) => id === normalizeSessionIdPrefix(sessionId))
    if (!session) throw new PingPeerError('not_found', `no session with the full id '${sessionId}'`)
    if (session.id === options.callerSessionId) {
        throw new PingPeerError('bad_args', 'a session cannot delete itself')
    }
    if (session.active) {
        throw new PingPeerError('apply_failed', 'the session is active; archive it first')
    }
    if (session.attachedJob) {
        throw new PingPeerError('apply_failed', 'the session has a running job; complete or clear it first')
    }
    const ref = sessionRef(session)
    return {
        session: ref,
        details: { action: 'delete', session: ref.name, sessionId: ref.id, cwd: session.metadata?.path ?? null },
        run: async () => requireApplied(await hub.send('delete', encodeURIComponent(ref.id)), 'delete')
    }
}

/**
 * A shell inside an agent session has no permission card, so outside YOLO mode
 * it is sent to the MCP tool, which asks the user. This guides an agent; it does
 * not contain one: a shell can clear HAPI_SESSION_ID or call the hub with the
 * CLI token it can read. Only the agent's own shell permissions stop that.
 */
export async function assertShellMayDecide(mcpTool: string, options: SessionControlOptions = {}): Promise<void> {
    assertPeerToolsEnabled()
    if (!options.callerSessionId) return
    const apiUrl = resolveApiUrl(options.apiUrl)
    const http = options.http ?? axios
    const jwt = await exchangeJwt(apiUrl, resolveAccessToken(options.accessToken), http)
    const caller = await getSession(apiUrl, jwt, options.callerSessionId, http)
    if (!isYoloMode(caller.permissionMode)) {
        throw new PingPeerError(
            'bad_args',
            `the user has to approve this, because this session is not in YOLO mode. Call the MCP tool ${mcpTool}, which asks them`
        )
    }
}
