import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '@/api/client'
import type { SessionSummary } from '@/types/api'
import { I18nProvider } from '@/lib/i18n-context'
import { GroupDialog } from './GroupDialog'

afterEach(cleanup)

function session(id: string, name: string, groupLeaderId?: string): SessionSummary {
    return {
        id,
        active: false,
        thinking: false,
        activeAt: 1,
        updatedAt: 1,
        metadata: { path: `/work/${id}`, name, ...(groupLeaderId ? { groupLeaderId } : {}) }
    } as SessionSummary
}

function renderDialog(
    self: SessionSummary,
    sessions: SessionSummary[],
    api: Partial<ApiClient> | null = {},
    sessionsError: string | null = null
) {
    return render(
        <QueryClientProvider client={new QueryClient()}>
            <I18nProvider>
                <GroupDialog
                    session={self}
                    sessions={sessions}
                    sessionsError={sessionsError}
                    api={api as ApiClient | null}
                    onClose={vi.fn()}
                    onDissolve={vi.fn()}
                />
            </I18nProvider>
        </QueryClientProvider>
    )
}

describe('GroupDialog', () => {
    it('offers join and add when the session is ungrouped', () => {
        const self = session('self', 'Me')
        const other = session('other', 'Other')
        renderDialog(self, [self, other])

        expect(screen.getByRole('heading', { name: 'Join group' })).toBeInTheDocument()
        expect(screen.getByRole('heading', { name: 'Add sessions to my group' })).toBeInTheDocument()
        expect(screen.getByRole('button', { name: /Other/ })).toBeInTheDocument()
        expect(screen.queryByRole('button', { name: 'Leave group' })).toBeNull()
        expect(screen.queryByRole('button', { name: 'Make leader' })).toBeNull()
        expect(screen.queryByRole('button', { name: 'Dissolve group' })).toBeNull()
    })

    it('offers another group through its leader, not by adding that leader', () => {
        const self = session('self', 'Me')
        const leader = session('leader', 'Alpha')
        const member = session('member', 'Member', 'leader')
        const outside = session('outside', 'Outside')
        renderDialog(self, [self, leader, member, outside])

        expect(screen.getByRole('button', { name: /Alpha/ })).toBeInTheDocument()
        expect(screen.getByRole('checkbox', { name: 'Member' })).toBeInTheDocument()
        expect(screen.getByRole('checkbox', { name: 'Outside' })).toBeInTheDocument()
        expect(screen.queryByRole('checkbox', { name: 'Alpha' })).toBeNull()
    })

    it('treats a member whose leader row is gone as ungrouped', () => {
        const self = session('self', 'Me', 'deleted-leader')
        const other = session('other', 'Other')
        renderDialog(self, [self, other])

        expect(screen.queryByText(/deleted-leader/)).toBeNull()
        expect(screen.getByRole('heading', { name: 'Join group' })).toBeInTheDocument()
        expect(screen.getByRole('heading', { name: 'Add sessions to my group' })).toBeInTheDocument()
        expect(screen.queryByRole('button', { name: 'Leave group' })).toBeNull()
    })

    it('keeps the loaded group when a later reload fails', () => {
        const self = session('self', 'Me')
        const other = session('other', 'Other')
        renderDialog(self, [self, other], {}, 'Failed to load sessions')

        expect(screen.getByText('Failed to load sessions')).toBeInTheDocument()
        expect(screen.getByRole('heading', { name: 'Join group' })).toBeInTheDocument()
    })

    it('shows a load error instead of an empty ungrouped group', () => {
        const self = session('self', 'Me')
        renderDialog(self, [], {}, 'Failed to load sessions')

        expect(screen.getByText('Failed to load sessions')).toBeInTheDocument()
        expect(screen.queryByRole('heading', { name: 'Join group' })).toBeNull()
        expect(screen.queryByRole('heading', { name: 'Add sessions to my group' })).toBeNull()
    })

    it('joins the picked session', async () => {
        const self = session('self', 'Me')
        const other = session('other', 'Other')
        const updateSessionGroup = vi.fn(async () => {})
        renderDialog(self, [self, other], { updateSessionGroup })

        fireEvent.click(screen.getByRole('button', { name: /Other/ }))

        expect(updateSessionGroup).toHaveBeenCalledWith('self', { action: 'join', leaderId: 'other' })
    })

    it('shows move, leave, and promote for a member', () => {
        const leader = session('leader', 'Alpha')
        const self = session('self', 'Me', 'leader')
        const sibling = session('sibling', 'Sibling', 'leader')
        const outside = session('outside', 'Outside')
        renderDialog(self, [leader, self, sibling, outside])

        expect(screen.getByText('Leader: Alpha')).toBeInTheDocument()
        expect(screen.getByRole('heading', { name: 'Move to another group' })).toBeInTheDocument()
        expect(screen.getByRole('button', { name: /Outside/ })).toBeInTheDocument()
        expect(screen.queryByRole('button', { name: /Alpha/ })).toBeNull()
        expect(screen.queryByRole('button', { name: /Sibling/ })).toBeNull()
        expect(screen.getByRole('button', { name: 'Leave group' })).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Make leader' })).toBeInTheDocument()
        expect(screen.queryByRole('heading', { name: 'Add sessions to my group' })).toBeNull()
        expect(screen.queryByRole('button', { name: 'Dissolve group' })).toBeNull()
    })

    it('lists members to remove and offers add plus dissolve for a leader', () => {
        const self = session('self', 'Me')
        const member = session('member', 'Member', 'self')
        const outside = session('outside', 'Outside')
        const onDissolve = vi.fn()
        render(
            <QueryClientProvider client={new QueryClient()}>
                <I18nProvider>
                    <GroupDialog
                        session={self}
                        sessions={[self, member, outside]}
                        api={{} as ApiClient}
                        onClose={vi.fn()}
                        onDissolve={onDissolve}
                    />
                </I18nProvider>
            </QueryClientProvider>
        )

        expect(screen.getByText('Member')).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Remove Member' })).toBeInTheDocument()
        expect(screen.getByRole('heading', { name: 'Add sessions to my group' })).toBeInTheDocument()
        expect(screen.getByRole('checkbox', { name: 'Outside' })).toBeInTheDocument()
        expect(screen.queryByRole('checkbox', { name: 'Member' })).toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'Dissolve group' }))
        expect(onDissolve).toHaveBeenCalledOnce()
        expect(screen.queryByRole('button', { name: 'Leave group' })).toBeNull()
        expect(screen.queryByRole('button', { name: 'Make leader' })).toBeNull()
    })
})
