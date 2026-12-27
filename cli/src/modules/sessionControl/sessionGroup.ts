import axios from 'axios'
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

export type GroupChange = { action: 'join'; target: string } | { action: 'leave' } | { action: 'promote' }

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

    const response = await http.request({
        method: 'patch',
        url: `${apiUrl}/api/sessions/${encodeURIComponent(session.id)}/group`,
        data: change.action === 'join' ? { action: 'join', leaderId: find(change.target).id }
            : { action: change.action === 'promote' ? 'promoteLeader' : 'leave' },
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
