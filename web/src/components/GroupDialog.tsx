import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { ApiClient } from '@/api/client'
import { ApiError, apiErrorMessage } from '@/api/client'
import type { SessionSummary } from '@/types/api'
import { getSessionTitle } from '@/lib/sessionTitle'
import { collectGroupMembers, groupLeaderIdOf } from '@/lib/sessionGroups'
import { useTranslation } from '@/lib/use-translation'
import { queryKeys } from '@/lib/query-keys'
import { Button } from '@/components/ui/button'
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle
} from '@/components/ui/dialog'

type GroupSubject = {
    id: string
    metadata?: { groupLeaderId?: string } | null
}

function sessionMatches(session: SessionSummary, query: string): boolean {
    const needle = query.trim().toLowerCase()
    if (!needle) return true
    return getSessionTitle(session).toLowerCase().includes(needle)
        || (session.metadata?.path ?? '').toLowerCase().includes(needle)
        || session.id.toLowerCase().includes(needle)
}

function SessionSearchList(props: {
    label: string
    sessions: readonly SessionSummary[]
    pending: boolean
    onPick?: (session: SessionSummary) => void
    selected?: ReadonlySet<string>
    onToggle?: (session: SessionSummary) => void
}) {
    const { t } = useTranslation()
    const [query, setQuery] = useState('')
    const visible = props.sessions.filter(session => sessionMatches(session, query))
    return (
        <section className="flex flex-col gap-2">
            <h3 className="text-sm font-medium text-[var(--app-fg)]">{props.label}</h3>
            <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                aria-label={props.label}
                placeholder={t('dialog.group.search')}
                disabled={props.pending}
                className="w-full rounded-lg border border-[var(--app-border)] bg-[var(--app-bg)] px-3 py-2 text-sm text-[var(--app-fg)] placeholder:text-[var(--app-hint)] focus:outline-none focus:ring-2 focus:ring-[var(--app-button)]"
            />
            {visible.length === 0 ? (
                <p className="text-sm text-[var(--app-hint)]">{t('dialog.group.empty')}</p>
            ) : (
                <ul className="max-h-40 overflow-y-auto rounded-lg border border-[var(--app-border)]">
                    {visible.map(session => {
                        const title = getSessionTitle(session)
                        const path = session.metadata?.path
                        return (
                            <li key={session.id} className="border-b border-[var(--app-border)] last:border-b-0">
                                {props.onPick ? (
                                    <button
                                        type="button"
                                        disabled={props.pending}
                                        onClick={() => props.onPick?.(session)}
                                        className="flex w-full flex-col px-3 py-2 text-left hover:bg-[var(--app-subtle-bg)] disabled:opacity-50"
                                    >
                                        <span className="truncate text-sm">{title}</span>
                                        {path ? <span className="truncate text-xs text-[var(--app-hint)]">{path}</span> : null}
                                    </button>
                                ) : (
                                    <label className="flex items-center gap-2 px-3 py-2 text-sm">
                                        <input
                                            type="checkbox"
                                            checked={props.selected?.has(session.id) ?? false}
                                            disabled={props.pending}
                                            onChange={() => props.onToggle?.(session)}
                                        />
                                        <span className="min-w-0 truncate">{title}</span>
                                    </label>
                                )}
                            </li>
                        )
                    })}
                </ul>
            )}
        </section>
    )
}

export function GroupDialog(props: {
    session: GroupSubject
    sessions: readonly SessionSummary[]
    sessionsLoading?: boolean
    sessionsError?: string | null
    api: ApiClient | null
    onClose: () => void
    onDissolve: () => void
}) {
    const { t } = useTranslation()
    const queryClient = useQueryClient()
    const { session, sessions, sessionsLoading = false, sessionsError = null, api, onClose, onDissolve } = props
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [selected, setSelected] = useState<Set<string>>(() => new Set())

    const showRole = !sessionsError && (!sessionsLoading || sessions.length > 0)
    const self = sessions.find(row => row.id === session.id) ?? session
    const pointedAt = groupLeaderIdOf(self)
    const leader = pointedAt ? sessions.find(row => row.id === pointedAt) ?? null : null
    // A missing leader row is an ordinary session, matching the sidebar.
    const leaderId = leader ? pointedAt : undefined
    const membersByLeader = collectGroupMembers(sessions)
    const members = membersByLeader.get(self.id) ?? []
    let role: 'member' | 'leader' | 'ungrouped' = 'ungrouped'
    if (leaderId) role = 'member'
    else if (members.length > 0) role = 'leader'

    const others = sessions.filter(row => row.id !== self.id)
    const joinTargets = others.filter(row => {
        const targetLeader = groupLeaderIdOf(row) ?? row.id
        return !leaderId || targetLeader !== leaderId
    })
    // Adding a leader joins that whole group. Offer its members instead.
    const leadersWithMembers = new Set(membersByLeader.keys())
    const addTargets = others.filter(row =>
        row.metadata?.groupLeaderId !== self.id && !leadersWithMembers.has(row.id)
    )
    const selectableIds = addTargets.map(row => row.id).join('\0')
    useEffect(() => {
        const allowed = new Set(selectableIds ? selectableIds.split('\0') : [])
        setSelected(current => {
            let changed = false
            const next = new Set<string>()
            for (const id of current) {
                if (allowed.has(id)) next.add(id)
                else changed = true
            }
            return changed ? next : current
        })
    }, [selectableIds])

    const refresh = async (ids: string[]) => {
        await queryClient.invalidateQueries({ queryKey: queryKeys.sessions })
        await Promise.all(ids.map(id => queryClient.invalidateQueries({ queryKey: queryKeys.session(id) })))
    }

    const run = async (ids: string[], action: () => Promise<void>) => {
        if (!api || pending) return
        setPending(true)
        setError(null)
        try {
            await action()
        } catch (cause) {
            setError(apiErrorMessage(cause, t('dialog.group.error')))
        } finally {
            // A failed refresh must not mask the mutation or escape `void run(...)`.
            await refresh(ids).catch(() => {})
            setPending(false)
        }
    }

    const join = (leaderTargetId: string) => run([self.id], () => api!.updateSessionGroup(self.id, {
        action: 'join',
        leaderId: leaderTargetId
    }))

    const addSelected = () => run([self.id, ...selected], async () => {
        const failed = new Set<string>()
        let firstError: unknown = null
        for (const id of selected) {
            try {
                await api!.updateSessionGroup(id, { action: 'join', leaderId: self.id })
            } catch (cause) {
                if (cause instanceof ApiError && cause.code === 'group_join_own') continue
                failed.add(id)
                firstError ??= cause
            }
        }
        setSelected(failed)
        if (firstError) throw firstError
    })

    return (
        <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
            <DialogContent className="max-h-[90dvh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>{t('dialog.group.title')}</DialogTitle>
                </DialogHeader>
                <div className="mt-4 flex flex-col gap-4">
                    {sessionsLoading && sessions.length === 0 ? (
                        <p className="text-sm text-[var(--app-hint)]">{t('loading')}</p>
                    ) : null}

                    {sessionsError || error ? (
                        <div className="rounded-md bg-red-50 p-3 text-sm text-red-600 dark:bg-red-900/20 dark:text-red-400">
                            {sessionsError ?? error}
                        </div>
                    ) : null}

                    {showRole && leader ? (
                        <p className="text-sm text-[var(--app-hint)]">
                            {t('dialog.group.leader', { name: getSessionTitle(leader) })}
                        </p>
                    ) : null}

                    {showRole && role === 'leader' ? (
                        <section className="flex flex-col gap-2">
                            <h3 className="text-sm font-medium">{t('dialog.group.members')}</h3>
                            <ul className="max-h-40 overflow-y-auto rounded-lg border border-[var(--app-border)]">
                                {members.map(member => {
                                    const title = getSessionTitle(member)
                                    return (
                                        <li key={member.id} className="flex items-center justify-between gap-2 border-b border-[var(--app-border)] px-3 py-2 last:border-b-0">
                                            <span className="min-w-0 truncate text-sm">{title}</span>
                                            <Button
                                                type="button"
                                                variant="secondary"
                                                size="sm"
                                                disabled={pending || !api}
                                                aria-label={`${t('dialog.group.remove')} ${title}`}
                                                onClick={() => void run([member.id], () => api!.updateSessionGroup(member.id, { action: 'leave' }))}
                                            >
                                                {t('dialog.group.remove')}
                                            </Button>
                                        </li>
                                    )
                                })}
                            </ul>
                        </section>
                    ) : null}

                    {showRole && role !== 'leader' ? (
                        <SessionSearchList
                            label={t(role === 'member' ? 'dialog.group.move' : 'dialog.group.join')}
                            sessions={joinTargets}
                            pending={pending || !api}
                            onPick={(target) => void join(target.id)}
                        />
                    ) : null}

                    {showRole && role !== 'member' ? (
                        <section className="flex flex-col gap-2">
                            <SessionSearchList
                                label={t('dialog.group.add')}
                                sessions={addTargets}
                                pending={pending || !api}
                                selected={selected}
                                onToggle={(target) => {
                                    setSelected(current => {
                                        const next = new Set(current)
                                        if (next.has(target.id)) next.delete(target.id)
                                        else next.add(target.id)
                                        return next
                                    })
                                }}
                            />
                            <Button type="button" disabled={pending || !api || selected.size === 0} onClick={() => void addSelected()}>
                                {t('dialog.group.addSelected')}
                            </Button>
                        </section>
                    ) : null}

                    {showRole && role === 'member' ? (
                        <div className="flex flex-wrap gap-2">
                            <Button
                                type="button"
                                variant="secondary"
                                disabled={pending || !api}
                                onClick={() => void run([self.id], () => api!.updateSessionGroup(self.id, { action: 'leave' }))}
                            >
                                {t('dialog.group.leave')}
                            </Button>
                            <Button
                                type="button"
                                disabled={pending || !api}
                                onClick={() => void run([self.id], () => api!.updateSessionGroup(self.id, { action: 'promoteLeader' }))}
                            >
                                {t('dialog.group.promote')}
                            </Button>
                        </div>
                    ) : null}

                    {showRole && role === 'leader' ? (
                        <Button type="button" variant="destructive" disabled={pending || !api} onClick={onDissolve}>
                            {t('sessions.members.dissolve')}
                        </Button>
                    ) : null}
                </div>
            </DialogContent>
        </Dialog>
    )
}
