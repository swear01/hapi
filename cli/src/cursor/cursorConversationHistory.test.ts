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
    const history = new CursorConversationHistory(session, store)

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
    resumed.reset('replacement')
    resumed.confirm('replacement', 'new', 'checkpoint', 'ordinary prompt')
    expect(metadata.conversationHistoryPoints).toEqual({ new: true })
})
