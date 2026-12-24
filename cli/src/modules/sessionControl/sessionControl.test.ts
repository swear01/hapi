import { describe, expect, it, vi } from 'vitest'
import { archiveSession, changeSessionGroup, getSessionGroup, setSessionEffort, setSessionModel } from './sessionControl'

type Row = { id: string; active?: boolean; thinking?: boolean; metadata: Record<string, unknown> }

const rows: Row[] = [
    { id: 'lead-1', metadata: { name: 'Lead', flavor: 'claude', groupLeaderId: 'lead-1' } },
    { id: 'member-1', active: true, thinking: true, metadata: { name: 'Member', flavor: 'codex', groupLeaderId: 'lead-1' } },
    { id: 'orphan-1', active: true, metadata: { name: 'Orphan', flavor: 'agy', groupLeaderId: 'deleted' } },
    { id: 'pi-1', active: true, metadata: { name: 'Pi', flavor: 'pi' } }
]

function hub(reply: { status: number; data: unknown } = { status: 200, data: { ok: true } }) {
    const request = vi.fn(async (_config: unknown) => reply)
    const http = {
        post: vi.fn(async () => ({ status: 200, data: { token: 'jwt' } })),
        get: vi.fn(async (url: string) => ({
            status: 200,
            data: url.endsWith('/api/sessions')
                ? { sessions: rows }
                : { session: rows.find((row) => url.endsWith(`/${row.id}`)) }
        })),
        request
    }
    return { request, options: { apiUrl: 'http://hub.test', accessToken: 'tok', http: http as never } }
}

const sent = (path: string, method: string, data?: unknown) =>
    expect.objectContaining({ method, url: `http://hub.test/api/sessions/${path}`, data })

describe('session control', () => {
    it('shows a group from its member and treats a deleted leader as no group', async () => {
        const { options } = hub()
        expect((await getSessionGroup('member', options)).group).toEqual({
            leader: { id: 'lead-1', name: 'Lead' },
            members: [{ id: 'member-1', name: 'Member' }]
        })
        expect((await getSessionGroup('orphan', options)).group).toBeNull()
    })

    it('resolves both prefixes of a join and surfaces the hub error', async () => {
        const ok = hub()
        await changeSessionGroup('pi', { action: 'join', target: 'lead' }, ok.options)
        expect(ok.request).toHaveBeenCalledWith(sent('pi-1/group', 'patch', { action: 'join', leaderId: 'lead-1' }))

        await expect(changeSessionGroup('lead', { action: 'leave' }, ok.options)).rejects.toMatchObject({ code: 'apply_failed' })
        expect(ok.request).toHaveBeenCalledTimes(1)

        const refused = hub({ status: 409, data: { error: 'Session is not a group member' } })
        await expect(changeSessionGroup('pi', { action: 'promote' }, refused.options))
            .rejects.toMatchObject({ code: 'apply_failed', message: 'group promote failed: Session is not a group member' })
    })

    it('archives a working session only when forced', async () => {
        const { request, options } = hub()
        await expect(archiveSession('member', {}, options)).rejects.toMatchObject({ code: 'apply_failed' })
        expect(request).not.toHaveBeenCalled()
        await archiveSession('member', { force: true }, options)
        expect(request).toHaveBeenCalledWith(sent('member-1/archive', 'post'))
    })

    it('sends model and effort in the shape each agent needs', async () => {
        const { request, options } = hub()
        await setSessionModel('pi', 'openrouter/a/b', undefined, options)
        expect(request).toHaveBeenLastCalledWith(sent('pi-1/model', 'post', { model: { provider: 'openrouter', modelId: 'a/b' } }))
        await setSessionModel('lead', 'haiku', 'default', options)
        expect(request).toHaveBeenLastCalledWith(sent('lead-1/model', 'post', { model: 'haiku', effort: null }))
        await setSessionEffort('member', 'high', options)
        expect(request).toHaveBeenLastCalledWith(sent('member-1/model-reasoning-effort', 'post', { modelReasoningEffort: 'high' }))
        await setSessionEffort('lead', 'default', options)
        expect(request).toHaveBeenLastCalledWith(sent('lead-1/effort', 'post', { effort: null }))
    })
})
