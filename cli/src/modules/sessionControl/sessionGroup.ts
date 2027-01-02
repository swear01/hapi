import axios from 'axios'
import type { SessionGroupRequest } from '@hapi/protocol/apiTypes'
import { normalizeSessionIdPrefix } from '@hapi/protocol/sessionCitation'
import {
    PingPeerError,
    assertPeerToolsEnabled,
    authHeaders,
    exchangeJwt,
    listSessions,
    resolveAccessToken,
    resolveApiUrl,
    resolvePeerSessionLabel,
    resolveSessionByPrefix,
    type PingPeerSessionSummary
} from '@/modules/pingPeer/pingPeer'
import type { SessionControlOptions } from './sessionControl'

export type GroupChange = { action: 'join'; target: string } | { action: 'leave' } | { action: 'ungroup' }

const label = (session: PingPeerSessionSummary): string => `${session.id} (${resolvePeerSessionLabel(session)})`

/** Changes the group of a session, or only shows it. Returns the lines to print. */
export async function sessionGroup(prefix: string, change: GroupChange | null, options: SessionControlOptions = {}): Promise<string[]> {
    assertPeerToolsEnabled()
    const apiUrl = resolveApiUrl(options.apiUrl)
    const accessToken = resolveAccessToken(options.accessToken)
    const http = options.http ?? axios
    const jwt = await exchangeJwt(apiUrl, accessToken, http)
    const sessions = await listSessions(apiUrl, jwt, http)
    const find = (value: string) => resolveSessionByPrefix(sessions, normalizeSessionIdPrefix(value))
    const session = find(prefix)

    if (!change) {
        const leaderId = session.metadata?.groupLeaderId ?? session.id
        const leader = sessions.find(({ id }) => id === leaderId) ?? session
        const members = sessions.filter(({ id, metadata }) => id !== leader.id && metadata?.groupLeaderId === leader.id)
        return members.length === 0
            ? [`${label(session)} is not in a group`]
            : [`leader  ${label(leader)}`, ...members.map((member) => `member  ${label(member)}`)]
    }

    let request: SessionGroupRequest
    if (change.action === 'join') {
        const target = find(change.target)
        // The hub accepts only a leader, so a member stands for its group.
        request = { action: 'join', leaderId: target.metadata?.groupLeaderId ?? target.id }
    } else {
        request = { action: change.action }
    }
    const response = await http.request({
        method: 'post',
        url: `${apiUrl}/api/sessions/${encodeURIComponent(session.id)}/group`,
        data: request,
        headers: authHeaders(jwt),
        timeout: 30_000,
        validateStatus: () => true
    })
    if (response.status < 200 || response.status >= 300 || response.data?.ok !== true) {
        const detail = typeof response.data?.error === 'string' ? response.data.error : `HTTP ${response.status}`
        throw new PingPeerError('apply_failed', `${change.action} failed for ${session.id}: ${detail}`)
    }
    return [`${change.action}: OK - ${label(session)}`]
}
