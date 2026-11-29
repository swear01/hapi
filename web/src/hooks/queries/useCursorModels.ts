import { useQuery } from '@tanstack/react-query'
import type { ApiClient } from '@/api/client'
import type { CursorModelsResponse, CursorModelSummary } from '@/types/api'
import { queryKeys } from '@/lib/query-keys'

export function useCursorModels(args: {
    api: ApiClient | null
    sessionId?: string | null
    sessionModel?: string | null
    enabled?: boolean
}): {
    availableModels: CursorModelSummary[]
    cliModelSkus: CursorModelSummary[]
    selectableModelIds?: CursorModelsResponse['selectableModelIds']
    currentModelId: string | null
    activeModelParameters?: CursorModelsResponse['activeModelParameters']
    isLoading: boolean
    error: string | null
} {
    const { api, sessionId } = args
    const sessionModel = args.sessionModel ?? null
    const enabled = Boolean(args.enabled && api && sessionId)

    const query = useQuery({
        queryKey: sessionId
            ? queryKeys.sessionCursorModels(sessionId)
            : ['session-cursor-models', 'unknown'] as const,
        queryFn: async () => {
            if (!api) {
                throw new Error('API unavailable')
            }
            if (!sessionId) {
                throw new Error('Cursor models target unavailable')
            }
            // Tag the snapshot with the Hub selection at request time so a
            // cached live variant cannot undo a newly observed selection.
            return { response: await api.getSessionCursorModels(sessionId), sessionModel }
        },
        enabled,
        staleTime: 60_000,
        retry: false,
    })

    const response = query.data?.response
    const current = query.data?.sessionModel === sessionModel
    return {
        availableModels: response?.availableModels ?? [],
        cliModelSkus: response?.cliModelSkus ?? [],
        selectableModelIds: response?.selectableModelIds,
        currentModelId: current ? response?.currentModelId ?? null : null,
        activeModelParameters: current ? response?.activeModelParameters : undefined,
        isLoading: query.isLoading,
        error: response?.success === false
            ? (response.error ?? 'Failed to load Cursor models')
            : query.error instanceof Error
                ? query.error.message
                : query.error
                    ? 'Failed to load Cursor models'
                    : null,
    }
}
