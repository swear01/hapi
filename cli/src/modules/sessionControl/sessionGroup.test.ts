import { describe, expect, it, vi } from 'vitest'
import { sessionGroup, type GroupChange } from './sessionGroup'

const sessions = [
    { id: 'lead-1', active: true, metadata: { name: 'Lead' } },
    { id: 'member-1', active: true, metadata: { name: 'Member', groupLeaderId: 'lead-1' } },
    { id: 'solo-1', active: true, metadata: { name: 'Solo' } }
]

function setup() {
    const request = vi.fn(async (_config: unknown) => ({ status: 200, data: { ok: true } }))
    const http = {
        post: async () => ({ status: 200, data: { token: 'jwt' } }),
        get: async () => ({ status: 200, data: { sessions } }),
        request
    }
    return { request, options: { apiUrl: 'http://hub.test', accessToken: 'tok', http: http as never } }
}

describe('sessionGroup', () => {
    it.each(['lead', 'member'])('shows the whole group from %s', async (prefix) => {
        await expect(sessionGroup(prefix, null, setup().options)).resolves.toEqual(['leader  lead-1 (Lead)', 'member  member-1 (Member)'])
    })

    it.each<[GroupChange, unknown]>([
        [{ action: 'join', target: 'lead' }, { action: 'join', leaderId: 'lead-1' }],
        [{ action: 'leave' }, { action: 'leave' }],
        [{ action: 'join', target: 'member' }, { action: 'join', leaderId: 'lead-1' }],
        [{ action: 'ungroup' }, { action: 'ungroup' }]
    ])('sends %o', async (change, data) => {
        const { request, options } = setup()

        await sessionGroup('solo', change, options)

        expect(request).toHaveBeenCalledWith(expect.objectContaining({ method: 'post', url: 'http://hub.test/api/sessions/solo-1/group', data }))
    })
})
