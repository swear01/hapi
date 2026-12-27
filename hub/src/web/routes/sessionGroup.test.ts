import { describe, expect, it } from 'bun:test'
import { Hono } from 'hono'
import type { UpdateSessionGroupRequest } from '@hapi/protocol'
import type { WebAppEnv } from '../middleware/auth'
import { Store } from '../../store'
import type { EventPublisher } from '../../sync/eventPublisher'
import { SessionCache } from '../../sync/sessionCache'
import type { SyncEngine } from '../../sync/syncEngine'
import { createSessionsRoutes } from './sessions'

function setup() {
    const store = new Store(':memory:')
    const events: string[] = []
    const cache = new SessionCache(store, {
        emit(event: { type: string; sessionId?: string }) {
            events.push(`${event.type}:${event.sessionId ?? ''}`)
        }
    } as unknown as EventPublisher)
    const make = (tag: string, namespace = 'default', groupLeaderId?: string) => cache.getOrCreateSession(
        tag,
        { path: '/tmp/project', host: 'localhost', flavor: 'claude', ...(groupLeaderId ? { groupLeaderId } : {}) },
        null,
        namespace
    )
    const leaderOf = (sessionId: string, namespace = 'default') =>
        (store.sessions.getSessionByNamespace(sessionId, namespace)?.metadata as { groupLeaderId?: string } | null)
            ?.groupLeaderId
    const engine = {
        resolveSessionAccess(sessionId: string, namespace: string) {
            const session = cache.getSessionByNamespace(sessionId, namespace)
            return session
                ? { ok: true as const, sessionId: session.id, session }
                : { ok: false as const, reason: 'not-found' as const }
        },
        updateSessionGroup(sessionId: string, namespace: string, request: UpdateSessionGroupRequest) {
            cache.updateSessionGroup(sessionId, namespace, request)
        }
    }
    const app = new Hono<WebAppEnv>()
    app.use('*', async (c, next) => {
        c.set('namespace', 'default')
        await next()
    })
    app.route('/api', createSessionsRoutes(() => engine as unknown as SyncEngine))
    return { app, events, make, leaderOf, cache }
}

async function patch(app: Hono<WebAppEnv>, sessionId: string, body: unknown) {
    const response = await app.request(`/api/sessions/${sessionId}/group`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body)
    })
    return { status: response.status, body: await response.json() as { ok?: boolean; error?: string; code?: string } }
}

describe('PATCH /api/sessions/:id/group', () => {
    it('rejects a malformed body', async () => {
        const { app, make } = setup()
        const session = make('solo')
        const result = await patch(app, session.id, { action: 'join' })
        expect(result.status).toBe(400)
    })

    it('flattens a leader and its members into the target group', async () => {
        const { app, events, make, leaderOf } = setup()
        const leader = make('leader')
        const memberA = make('member-a', 'default', leader.id)
        const memberB = make('member-b', 'default', leader.id)
        const target = make('target')
        const targetMember = make('target-member', 'default', target.id)
        const foreign = make('foreign', 'other', leader.id)
        const before = events.length

        const result = await patch(app, leader.id, { action: 'join', leaderId: targetMember.id })

        expect(result).toEqual({ status: 200, body: { ok: true } })
        expect(leaderOf(leader.id)).toBe(target.id)
        expect(leaderOf(memberA.id)).toBe(target.id)
        expect(leaderOf(memberB.id)).toBe(target.id)
        expect(leaderOf(target.id)).toBeUndefined()
        expect(leaderOf(targetMember.id)).toBe(target.id)
        expect(leaderOf(foreign.id, 'other')).toBe(leader.id)
        const refreshed = events.slice(before)
        expect(refreshed).toContain(`session-updated:${leader.id}`)
        expect(refreshed).toContain(`session-updated:${memberA.id}`)
        expect(refreshed).toContain(`session-updated:${memberB.id}`)
        expect(refreshed).not.toContain(`session-updated:${foreign.id}`)
    })

    it('rejects joining yourself or the group you already belong to', async () => {
        const { app, make, leaderOf } = setup()
        const leader = make('leader')
        const member = make('member', 'default', leader.id)

        expect((await patch(app, leader.id, { action: 'join', leaderId: leader.id })).status).toBe(409)
        expect((await patch(app, leader.id, { action: 'join', leaderId: member.id })).body.code).toBe('group_join_own')
        expect((await patch(app, member.id, { action: 'join', leaderId: leader.id })).body.code).toBe('group_join_own')
        expect(leaderOf(leader.id)).toBeUndefined()
        expect(leaderOf(member.id)).toBe(leader.id)
    })

    it('treats a session whose leader was deleted as its own group', async () => {
        const { app, make, leaderOf } = setup()
        const target = make('orphan', 'default', 'deleted-leader')
        const joiner = make('joiner')

        const result = await patch(app, joiner.id, { action: 'join', leaderId: target.id })

        expect(result).toEqual({ status: 200, body: { ok: true } })
        expect(leaderOf(joiner.id)).toBe(target.id)
        expect(leaderOf(target.id)).toBeUndefined()
    })

    it('does not clear a self-pointer on leave', async () => {
        const { app, cache, leaderOf } = setup()
        const session = cache.getOrCreateSession(
            'self-pointer',
            { path: '/tmp/project', host: 'localhost', flavor: 'claude', groupLeaderId: 'self-id' },
            null,
            'default',
            undefined,
            undefined,
            undefined,
            'self-id'
        )

        const result = await patch(app, session.id, { action: 'leave' })

        expect(result.status).toBe(200)
        expect(leaderOf(session.id)).toBe('self-id')
    })

    it('does not join a session from another namespace', async () => {
        const { app, make } = setup()
        const session = make('solo')
        const other = make('other', 'other')
        const result = await patch(app, session.id, { action: 'join', leaderId: other.id })
        expect(result).toMatchObject({ status: 404, body: { code: 'group_target_not_found' } })
    })

    it('clears only this session on leave', async () => {
        const { app, make, leaderOf } = setup()
        const leader = make('leader')
        const member = make('member', 'default', leader.id)
        const sibling = make('sibling', 'default', leader.id)

        const result = await patch(app, member.id, { action: 'leave' })

        expect(result.status).toBe(200)
        expect(leaderOf(member.id)).toBeUndefined()
        expect(leaderOf(sibling.id)).toBe(leader.id)
        expect(leaderOf(leader.id)).toBeUndefined()
    })

    it('promotes a member and points the old leader and siblings at them', async () => {
        const { app, events, make, leaderOf } = setup()
        const leader = make('leader')
        const heir = make('heir', 'default', leader.id)
        const sibling = make('sibling', 'default', leader.id)
        const outsider = make('outsider', 'default', 'someone-else')
        const before = events.length

        const result = await patch(app, heir.id, { action: 'promoteLeader' })

        expect(result.status).toBe(200)
        expect(leaderOf(heir.id)).toBeUndefined()
        expect(leaderOf(leader.id)).toBe(heir.id)
        expect(leaderOf(sibling.id)).toBe(heir.id)
        expect(leaderOf(outsider.id)).toBe('someone-else')
        const refreshed = events.slice(before)
        expect(refreshed).toContain(`session-updated:${heir.id}`)
        expect(refreshed).toContain(`session-updated:${leader.id}`)
        expect(refreshed).toContain(`session-updated:${sibling.id}`)
    })

    it('rejects promote when the session is not a member', async () => {
        const { app, make } = setup()
        const leader = make('leader')
        const result = await patch(app, leader.id, { action: 'promoteLeader' })
        expect(result).toMatchObject({ status: 409, body: { code: 'group_not_member' } })
    })
})
