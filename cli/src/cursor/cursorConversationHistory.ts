import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, sep } from 'node:path'
import { getAgentLaunchCommand, resolveExecutable } from '@/agent/agentLaunchCommand'
import type { Metadata } from '@/api/types'
import type { CursorSession } from './session'

type HistoryStore = typeof import('./cursorHistoryStore')
const testedBuild = '2026.11.22-e9042b2'

// Stock Cursor installations resolve "agent" to a versioned launcher. Avoid
// spawning a second CLI command against a running ACP session to query it.
export function hasVerifiedCursorBuild(): boolean {
    const agent = resolveExecutable(getAgentLaunchCommand('cursor'))
    try {
        return !!agent && realpathSync(agent).endsWith(sep + join('cursor-agent', 'versions', testedBuild, 'cursor-agent'))
    } catch {
        return false
    }
}

export async function loadCursorHistoryStore(): Promise<HistoryStore | null> {
    if (!process.versions.bun || !hasVerifiedCursorBuild()) return null
    return import('./cursorHistoryStore')
}

/** Points belong to this ACP launch. Never infer native boundaries from HAPI text or ordinals. */
export class CursorConversationHistory {
    private readonly points = new Map<string, string>()
    private materialized = false
    private latest: { localId: string; root: string } | undefined
    private skippedInvokedPromptSessionId: string | undefined
    private pendingInvokedPromptSessionId: string | undefined
    private trustedSessionId: string | undefined
    private boundSessionId: string | undefined

    constructor(
        private readonly session: CursorSession,
        private readonly store: HistoryStore | null,
        private freshSessionId?: string
    ) {}

    rootBeforePrompt(id: string): string | undefined {
        // An ACP store may be created lazily by the first prompt of a new session.
        const isFresh = this.freshSessionId === id
        this.freshSessionId = undefined
        return this.root(id) ?? (isFresh && this.store ? '' : undefined)
    }

    root(id: string): string | undefined {
        try {
            if (this.store && hasVerifiedCursorBuild()) return this.store.readCursorHistoryRoot(homedir(), this.session.path, id)
        } catch {
            // Fresh ACP sessions do not always materialize a store before the first prompt.
        }
        return undefined
    }

    refresh(id: string): void {
        const materialized = this.root(id) !== undefined
        if (materialized !== this.materialized) {
            this.materialized = materialized
            this.publish()
        }
    }

    confirm(sessionId: string, localId: string, before: string, prompt: string): boolean {
        if (!this.store || this.trustedSessionId !== sessionId || this.skippedInvokedPromptSessionId === sessionId) return false
        let result: ReturnType<HistoryStore['confirmCursorHistoryTurn']>
        try {
            result = this.store.confirmCursorHistoryTurn(homedir(), this.session.path, sessionId, before, prompt)
        } catch {
            return false
        }
        this.points.set(localId, result.anchor)
        this.latest = { localId, root: result.current }
        this.materialized = true
        this.publish()
        return true
    }

    disable(): void {
        if (!this.materialized) return
        this.materialized = false
        this.points.clear()
        this.latest = undefined
        this.publish()
    }

    reset(sessionId: string, verifiedReplacement = false): void {
        this.boundSessionId = sessionId
        this.points.clear()
        this.latest = undefined
        const saved = this.session.client.getMetadata?.()
        const trusted = (this.store && (this.freshSessionId === sessionId || verifiedReplacement))
            || saved?.cursorHistoryTrustedSessionId === sessionId
        this.trustedSessionId = trusted ? sessionId : undefined
        this.skippedInvokedPromptSessionId = saved?.cursorHistoryGapSessionId === sessionId
            || saved?.cursorHistoryPendingSessionId === sessionId ? sessionId : undefined
        this.pendingInvokedPromptSessionId = undefined
        this.publish()
    }

    async beginPromptVerification(sessionId: string): Promise<boolean> {
        // A launch without a verifier still invalidates a previously trusted prefix
        // before it acknowledges work. Older, untrusted sessions remain usable.
        if (this.trustedSessionId !== sessionId || this.skippedInvokedPromptSessionId === sessionId) return true
        this.pendingInvokedPromptSessionId = sessionId
        this.publish()
        const client = this.session.client
        return await client.flushMetadata() && client.getMetadata()?.cursorHistoryPendingSessionId === sessionId
    }

    finishPromptVerification(verified: boolean): void {
        const pending = this.pendingInvokedPromptSessionId
        if (pending === undefined) return
        if (!verified) this.skippedInvokedPromptSessionId = pending
        this.pendingInvokedPromptSessionId = undefined
        this.publish()
    }

    private publish(): void {
        const sessionId = this.boundSessionId
        const trusted = this.trustedSessionId
        const skipped = this.skippedInvokedPromptSessionId
        const pending = this.pendingInvokedPromptSessionId
        const enabled = this.materialized && trusted !== undefined
        const forkCurrent = enabled && this.latest !== undefined && !skipped && !pending
        const points = Object.fromEntries([...this.points.keys()].map(id => [id, true as const]))
        if (!sessionId) return
        this.session.client.updateMetadata((metadata: Metadata) => {
            // The Hub may have committed a rewind while this runner still describes
            // the old ACP store. A version retry must preserve the new binding.
            if (metadata.cursorSessionId !== sessionId) return metadata
            return {
                ...metadata,
                capabilities: {
                    ...metadata.capabilities,
                    conversationHistory: { forkCurrent, forkAtMessage: enabled, rewindToMessage: enabled }
                },
                cursorHistoryGapSessionId: skipped,
                cursorHistoryPendingSessionId: pending,
                cursorHistoryTrustedSessionId: trusted,
                conversationHistoryPoints: points
            }
        })
    }

    fork(id: string, localId?: string, expectedLastLocalId?: string): string {
        if (!this.store || !hasVerifiedCursorBuild()) throw new Error('Unsupported Cursor history build')
        const root = localId === undefined ? undefined : this.points.get(localId)
        if (localId !== undefined && root === undefined) throw new Error('No verified Cursor history point for this message')
        if (localId === undefined && (this.skippedInvokedPromptSessionId === id
            || !expectedLastLocalId || this.latest?.localId !== expectedLastLocalId)) {
            throw new Error('The latest Hub prompt has no verified Cursor history point')
        }
        return this.store.forkCursorHistoryStore(
            homedir(), this.session.path, id, root, localId === undefined ? this.latest?.root : undefined
        )
    }

    removeCopy(id: string): void {
        this.store?.removeCursorHistoryCopy(homedir(), id)
    }
}
