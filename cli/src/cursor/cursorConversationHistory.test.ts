import { expect, it, vi } from 'vitest'
import type { Metadata } from '@/api/types'
import type { CursorSession } from './session'
import { CursorConversationHistory } from './cursorConversationHistory'

it.each(['failed', 'interrupted'] as const)('blocks new checkpoints after a %s pending prompt, including after resume', async outcome => {
    let metadata: Metadata = { path: '/tmp/workspace', host: 'localhost' }
    const session = {
        path: metadata.path,
        client: {
            getMetadata: () => metadata,
            flushMetadata: async () => true,
            updateMetadata: (update: (previous: Metadata) => Metadata) => { metadata = update(metadata) }
        }
    } as unknown as CursorSession
    const confirmCursorHistoryTurn = vi.fn(() => ({ anchor: 'checkpoint', current: 'head' }))
    const store = { confirmCursorHistoryTurn } as unknown as typeof import('./cursorHistoryStore')
    const history = new CursorConversationHistory(session, store, 'native')
    history.reset('native')

    history.confirm('native', 'earlier', 'previous', 'ordinary prompt')
    expect(metadata.conversationHistoryPoints).toEqual({ earlier: true })
    expect(await history.beginPromptVerification('native')).toBe(true)
    expect(metadata.cursorHistoryPendingSessionId).toBe('native')
    if (outcome === 'failed') {
        history.finishPromptVerification(false)
        history.confirm('native', 'later', 'checkpoint', 'ordinary prompt')
        expect(metadata.conversationHistoryPoints).toEqual({ earlier: true })
    }
    expect(metadata.capabilities?.conversationHistory?.forkCurrent).toBe(false)
    expect(confirmCursorHistoryTurn).toHaveBeenCalledTimes(1)

    const resumed = new CursorConversationHistory(session, store)
    resumed.reset('native')
    resumed.confirm('native', 'next', 'checkpoint', 'ordinary prompt')
    expect(metadata.conversationHistoryPoints).toEqual({})
    expect(confirmCursorHistoryTurn).toHaveBeenCalledTimes(1)
    resumed.reset('replacement', true)
    resumed.confirm('replacement', 'new', 'checkpoint', 'ordinary prompt')
    expect(metadata.conversationHistoryPoints).toEqual({ new: true })
})

it.each(['unsupported build', 'no previously verified prefix'] as const)('blocks new checkpoints after %s', async scenario => {
    let metadata: Metadata = {
        path: '/tmp/workspace', host: 'localhost',
        cursorHistoryTrustedSessionId: scenario === 'unsupported build' ? 'native' : undefined
    }
    const flushMetadata = vi.fn(async () => true)
    const session = {
        path: metadata.path,
        client: {
            getMetadata: () => metadata,
            flushMetadata,
            updateMetadata: (update: (previous: Metadata) => Metadata) => { metadata = update(metadata) }
        }
    } as unknown as CursorSession
    const unsupported = new CursorConversationHistory(session, null)
    unsupported.reset('native')
    expect(await unsupported.beginPromptVerification('native')).toBe(true)
    if (scenario === 'unsupported build') {
        expect(flushMetadata).toHaveBeenCalledOnce()
        expect(metadata.cursorHistoryPendingSessionId).toBe('native')
        unsupported.finishPromptVerification(false)
        expect(metadata.cursorHistoryGapSessionId).toBe('native')
    } else {
        expect(flushMetadata).not.toHaveBeenCalled()
    }

    const confirmCursorHistoryTurn = vi.fn(() => ({ anchor: 'checkpoint', current: 'head' }))
    const verifiedBuild = new CursorConversationHistory(session, { confirmCursorHistoryTurn } as unknown as typeof import('./cursorHistoryStore'))
    verifiedBuild.reset('native')
    expect(verifiedBuild.confirm('native', 'next', 'previous', 'ordinary prompt')).toBe(false)
    expect(confirmCursorHistoryTurn).not.toHaveBeenCalled()
    expect(metadata.conversationHistoryPoints).toEqual({})
})
