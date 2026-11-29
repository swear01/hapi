import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { ApiError, type ApiClient } from '@/api/client'
import type { Session } from '@/types/api'
import { I18nProvider } from '@/lib/i18n-context'
import { ToastProvider } from '@/lib/toast-context'
import { SessionChat } from './SessionChat'

type ComposerProps = {
    onModelSettingsOpen?: () => void
    selectedModelBase?: string | null
    selectedModelVariant?: string | null
    modelEffortOptions?: ReadonlyArray<{ value: string }>
    onModelChange?: (model: string) => Promise<void>
    onModelEffortChange?: (variant: string) => Promise<void>
    onEffortChange?: unknown
    onModelReasoningEffortChange?: unknown
}

const state = vi.hoisted(() => ({ captured: null as ComposerProps | null }))

vi.mock('@tanstack/react-router', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    useNavigate: () => async () => {}
}))

vi.mock('@/components/AssistantChat/HappyComposer', () => ({
    HappyComposer: (props: ComposerProps) => {
        state.captured = props
        return null
    }
}))

class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
}
if (typeof globalThis.ResizeObserver === 'undefined') {
    ;(globalThis as Record<string, unknown>).ResizeObserver = ResizeObserverStub
}
if (typeof Element.prototype.scrollTo !== 'function') {
    Element.prototype.scrollTo = function scrollTo() {}
}

const ok = (extra: Record<string, unknown> = {}) => ({ success: true, ...extra })

const api = {
    getSessionCodexModels: vi.fn(async () => ok({ models: [] })),
    getMachineCodexModels: vi.fn(async () => ok({ models: [] })),
    setModel: vi.fn(async () => undefined),
    getSessionCursorModels: vi.fn(async () => ok({ availableModels: [], currentModelId: null })),
    getMachineAgyModels: vi.fn(async () => ok({ availableModels: [], currentModelId: null })),
    getMachineClaudeModels: vi.fn(async () => ok({ availableModels: [] })),
    getSessionOpencodeModels: vi.fn(async () => ok({ availableModels: [], currentModelId: null })),
    getSessionOpencodeReasoningEffortOptions: vi.fn(async () => ok({ options: [], currentValue: null })),
    getSessionGrokModels: vi.fn(async () => ok({ availableModels: [], currentModelId: null })),
    getSessionGrokReasoningEffortOptions: vi.fn(async () => ok({ options: [], currentValue: null })),
    getSessionCopilotModels: vi.fn(async () => ok({ availableModels: [], currentModelId: null })),
    getSessionCopilotReasoningEffortOptions: vi.fn(async () => ok({ options: [], currentValue: null })),
    getSessionKimiModels: vi.fn(async () => ok({ availableModels: [], currentModelId: null })),
    getSessionKimiReasoningEffortOptions: vi.fn(async () => ok({ options: [], currentValue: null })),
    getSessionDshModels: vi.fn(async () => ok({ availableModels: [], currentModelId: null })),
    getMachineDshModels: vi.fn(async () => ok({ availableModels: [], currentModelId: null })),
    callPiEndpoint: vi.fn(async () => ok({ availableModels: [], currentModelId: null })),
    fetchTranscriptionProviders: vi.fn(async () => [])
} as unknown as ApiClient

function makeSession(flavor: string | null, local: boolean, shared = false): Session {
    return {
        id: 'ses-visibility',
        active: true,
        thinking: false,
        activeTurnStartedAt: null,
        metadata: {
            flavor,
            capabilities: shared ? { concurrentClients: true } : undefined
        },
        agentState: { controlledByUser: local, requests: {}, completedRequests: {} }
    } as unknown as Session
}

function shell(
    session: Session,
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, refetchInterval: false } } })
): ReactNode {
    return (
        <QueryClientProvider client={queryClient}>
            <I18nProvider>
                <ToastProvider>
                    <SessionChat
                        api={api}
                        session={session}
                        messages={[]}
                        messagesWarning={null}
                        hasMoreMessages={false}
                        isSyncingTail={false}
                        isCatchingUpFromCache={false}
                        cachedTailFirstFrame={false}
                        isLoadingMoreMessages={false}
                        isSending={false}
                        viewMode="tail"
                        messagesVersion={0}
                        historyVersion={0}
                        tailRevision={0}
                        onBack={() => {}}
                        onRefresh={() => {}}
                        onLoadMore={async () => 'terminal-stop' as never}
                        onCancelLoadMore={() => {}}
                        onSend={async () => false}
                        onViewModeChange={() => {}}
                        onJumpToTail={() => {}}
                    />
                </ToastProvider>
            </I18nProvider>
        </QueryClientProvider>
    )
}

afterEach(() => {
    cleanup()
    state.captured = null
})

const FLAVORS = [
    'agy', 'claude', 'codex', 'dsh', 'copilot', 'cursor',
    'gemini', 'grok', 'kimi', 'opencode', 'pi', 'unknown', null
] as const

type Op = 'model' | 'effort' | 'modelReasoningEffort'
const PROP: Record<Op, keyof ComposerProps> = {
    model: 'onModelChange',
    effort: 'onEffortChange',
    modelReasoningEffort: 'onModelReasoningEffortChange'
}

// Visibility on HEAD with an active session and empty catalogs. `true` means
// the composer receives a handler, so the control is offered.
const HEAD_VISIBLE: Record<Op, Record<string, boolean>> = {
    model: {
        agy: true, claude: true, codex: true, dsh: true, copilot: true,
        cursor: false, gemini: true, grok: true, kimi: true, opencode: true,
        pi: true, unknown: true, null: true
    },
    effort: {
        agy: false, claude: true, codex: true, dsh: true, copilot: false,
        cursor: true, gemini: true, grok: false, kimi: false, opencode: true,
        pi: true, unknown: true, null: true
    },
    modelReasoningEffort: {
        agy: false, claude: false, codex: true, dsh: true, copilot: false,
        cursor: false, gemini: false, grok: false, kimi: false, opencode: false,
        pi: false, unknown: false, null: false
    }
}

// Flavors that lose the control while a single local client drives the session.
const HEAD_LOCAL_HIDDEN: Record<Op, ReadonlySet<string>> = {
    model: new Set(['codex', 'cursor', 'grok', 'copilot']),
    effort: new Set(['agy', 'grok', 'copilot', 'kimi']),
    modelReasoningEffort: new Set(['codex', 'opencode', 'dsh'])
}

function isVisible(op: Op): boolean {
    const handler = state.captured?.[PROP[op]]
    return handler !== undefined && handler !== null
}

describe('SessionChat config control visibility', () => {
    for (const op of ['model', 'effort', 'modelReasoningEffort'] as const) {
        it(`pins ${op} visibility for every flavor and local state`, async () => {
            for (const flavor of FLAVORS) {
                const key = String(flavor)
                for (const local of [false, true]) {
                    render(shell(makeSession(flavor, local)))
                    const want = HEAD_VISIBLE[op][key] && !(local && HEAD_LOCAL_HIDDEN[op].has(key))
                    expect(isVisible(op), `${op} flavor=${key} local=${local}`).toBe(want)
                    cleanup()
                    state.captured = null
                }
            }
        })

        it(`keeps ${op} visible for a shared session even when controlledByUser is true`, async () => {
            for (const flavor of FLAVORS) {
                const key = String(flavor)
                render(shell(makeSession(flavor, true, true)))
                expect(isVisible(op), `${op} flavor=${key} shared`).toBe(HEAD_VISIBLE[op][key])
                cleanup()
                state.captured = null
            }
        })
    }
})

it('keeps new Hub intent while the earlier Cursor catalog is cached', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const getModels = vi.mocked(api.getSessionCursorModels)
    getModels.mockClear()
    const old = 'grok-4.6[effort=medium,fast=false]'
    const intent = 'composer-2.5[effort=high,fast=false]'
    const confirmed = 'composer-2.5[effort=high,fast=true]'
    const availableModels = [old, 'grok-4.6[effort=high,fast=false]', intent, confirmed].map(modelId => ({ modelId }))
    const initial = { success: true, currentModelId: old, availableModels }
    let respond!: (data: typeof initial) => void
    const pending = new Promise<typeof initial>(resolve => { respond = resolve })
    getModels.mockResolvedValueOnce(initial).mockImplementationOnce(() => pending)

    const session = { ...makeSession('cursor', false), model: old }
    const { rerender } = render(shell(session, queryClient))
    await waitFor(() => expect(state.captured?.selectedModelVariant).toBe(old))
    rerender(shell({ ...session, model: intent }, queryClient))
    await waitFor(() => expect(getModels).toHaveBeenCalledTimes(2))
    expect(state.captured?.selectedModelVariant).toBe(intent)

    await act(async () => { respond({ ...initial, currentModelId: confirmed }) })
    await waitFor(() => expect(state.captured?.selectedModelVariant).toBe(confirmed))
})

it('drops obsolete separate options until a catalog for the new Hub model arrives', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const getModels = vi.mocked(api.getSessionCursorModels)
    getModels.mockClear()
    const modelId = 'grok-4.6'
    const old = `${modelId}[effort=medium,fast=false,context=1m]`
    const intent = `${modelId}[effort=high,fast=false,context=1m]`
    const confirmed = `${modelId}[effort=medium,fast=true,context=1m]`
    const response = (fast: 'false' | 'true') => ({
        success: true, currentModelId: modelId, availableModels: [{ modelId }],
        activeModelParameters: {
            modelId, fast, effort: { currentValue: 'medium', choices: ['medium', 'high'] }
        }
    })
    let respond!: (data: ReturnType<typeof response>) => void
    const pending = new Promise<ReturnType<typeof response>>(resolve => { respond = resolve })
    getModels.mockResolvedValueOnce(response('false')).mockImplementationOnce(() => pending)

    const session = { ...makeSession('cursor', false), model: old }
    const { rerender } = render(shell(session, queryClient))
    await waitFor(() => expect(state.captured?.selectedModelVariant).toBe(old))
    rerender(shell({ ...session, model: intent }, queryClient))
    await waitFor(() => expect(getModels).toHaveBeenCalledTimes(2))
    expect(state.captured?.modelEffortOptions).toBeUndefined()

    await act(async () => { respond(response('true')) })
    await waitFor(() => expect(state.captured?.selectedModelVariant).toBe(confirmed))
})

it('uses a fresh Cursor-side variant as the guard after reopening settings', async () => {
    const setModel = vi.mocked(api.setModel)
    setModel.mockClear()
    const getModels = vi.mocked(api.getSessionCursorModels)
    const saved = 'grok-4.6[effort=medium,fast=false]'
    const live = 'grok-4.6[effort=medium,fast=true]'
    const target = 'grok-4.6[effort=high,fast=true]'
    const initial = {
        success: true, currentModelId: saved, availableModels: [saved, live, target].map(modelId => ({ modelId }))
    }
    getModels.mockResolvedValueOnce(initial).mockResolvedValueOnce({ ...initial, currentModelId: live })

    render(shell({ ...makeSession('cursor', false), model: saved }))
    await waitFor(() => expect(state.captured?.selectedModelVariant).toBe(saved))
    act(() => state.captured?.onModelSettingsOpen?.())
    await waitFor(() => expect(state.captured?.selectedModelVariant).toBe(live))
    await act(async () => { await state.captured?.onModelEffortChange?.(target) })
    expect(setModel).toHaveBeenCalledWith('ses-visibility', target, {
        cursorParameterEdit: {
            expectedModelId: 'grok-4.6', variant: { expectedWireId: live, targetWireId: target }
        }
    })
})

it('shows the new Cursor family after a stale edit is rejected and settings reopen', async () => {
    const setModel = vi.mocked(api.setModel)
    setModel.mockClear()
    setModel.mockRejectedValueOnce(new ApiError('Cursor model changed before the variant edit', 409))
    const getModels = vi.mocked(api.getSessionCursorModels)
    getModels.mockClear()
    const old = 'grok-4.6[effort=medium,fast=false,context=1m]'
    const oldEdit = 'grok-4.6[effort=high,fast=false,context=1m]'
    const family = 'composer-2.5'
    const availableModels = [old, oldEdit, family].map(modelId => ({ modelId }))
    const fresh = {
        success: true, currentModelId: family, availableModels,
        activeModelParameters: { modelId: family, fast: 'false' as const }
    }
    getModels.mockResolvedValueOnce({ success: true, currentModelId: old, availableModels })
        .mockResolvedValueOnce(fresh)
        .mockResolvedValueOnce(fresh)

    render(shell({ ...makeSession('cursor', false), model: old }))
    await waitFor(() => expect(state.captured?.selectedModelVariant).toBe(old))
    await act(async () => { await state.captured?.onModelEffortChange?.(oldEdit) })
    await waitFor(() => expect(state.captured?.selectedModelBase).toBe(family))
    expect(getModels).toHaveBeenCalledTimes(2)
    expect(state.captured?.selectedModelVariant).toBe(`${family}[fast=false]`)

    act(() => state.captured?.onModelSettingsOpen?.())
    await waitFor(() => expect(getModels).toHaveBeenCalledTimes(3))
    await act(async () => { await state.captured?.onModelEffortChange?.(`${family}[fast=true]`) })
    expect(setModel).toHaveBeenLastCalledWith('ses-visibility', `${family}[fast=true]`, {
        cursorParameterEdit: { expectedModelId: family, key: 'fast', value: 'true' }
    })
})

it('refreshes late Cursor parameter options when model settings open', async () => {
    const modelId = 'composer-2.5'
    const initial = { success: true, currentModelId: modelId, availableModels: [{ modelId }] }
    const getModels = vi.mocked(api.getSessionCursorModels)
    getModels.mockClear()
    getModels.mockResolvedValueOnce(initial).mockResolvedValueOnce({
        ...initial, activeModelParameters: { modelId, fast: 'false' }
    })
    render(shell({ ...makeSession('cursor', false), model: modelId }))
    await waitFor(() => expect(state.captured?.onModelChange).toBeTypeOf('function'))
    expect(state.captured?.modelEffortOptions).toBeUndefined()
    act(() => state.captured?.onModelSettingsOpen?.())
    await waitFor(() => expect(state.captured?.modelEffortOptions?.map(option => option.value)).toEqual([
        `${modelId}[fast=false]`, `${modelId}[fast=true]`
    ]))
    expect(getModels).toHaveBeenCalledTimes(2)
})

it('guards complete Cursor variant edits without changing the ordinary model switch path', async () => {
    const setModel = vi.mocked(api.setModel)
    setModel.mockClear()
    const current = 'grok-4.7[reasoning_effort=medium,fast=false]'
    const target = 'grok-4.7[reasoning_effort=high,fast=false]'
    const response = {
        success: true, currentModelId: current,
        availableModels: [current, target, 'composer-2.5', 'composer-2.5[fast=true]'].map(modelId => ({ modelId })),
        selectableModelIds: [current, target, 'composer-2.5']
    }
    vi.mocked(api.getSessionCursorModels).mockResolvedValueOnce(response).mockResolvedValueOnce(response)
    render(shell({ ...makeSession('cursor', false), model: current }))
    await waitFor(() => expect(state.captured?.onModelEffortChange).toBeTypeOf('function'))
    await act(async () => { await state.captured?.onModelEffortChange?.(target) })
    expect(setModel).toHaveBeenNthCalledWith(1, 'ses-visibility', target, {
        cursorParameterEdit: {
            expectedModelId: 'grok-4.7',
            variant: { expectedWireId: current, targetWireId: target }
        }
    })
    await act(async () => { await state.captured?.onModelChange?.('composer-2.5') })
    expect(setModel).toHaveBeenNthCalledWith(2, 'ses-visibility', 'composer-2.5', undefined)
})
