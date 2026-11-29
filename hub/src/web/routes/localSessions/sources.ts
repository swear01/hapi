import { AGENT_MESSAGE_PAYLOAD_TYPE, isObject } from '@hapi/protocol'
import { MACHINE_CAPABILITIES } from '@hapi/protocol/runnerCapabilities'
import type {
    OpencodeLocalSessionSummary,
    OpencodeLocalSessionWithMessages,
    PiLocalSessionSummary,
    PiLocalSessionWithMessages
} from '@hapi/protocol/apiTypes'
import {
    codexToTranscript,
    codexToTranscriptSummary,
    opencodeToTranscript,
    opencodeToTranscriptSummary,
    piToTranscript,
    piToTranscriptSummary
} from '@hapi/protocol/localTranscript'
import type {
    CodexLocalSessionSummary,
    CodexLocalSessionWithMessages,
    LocalSessionFlavor,
    LocalTranscript,
    LocalTranscriptSummary
} from '@hapi/protocol/localTranscript'
import type { MachineCapability } from '@hapi/protocol/runnerCapabilities'
import type { SyncEngine } from '../../../sync/syncEngine'
import { truncateOversizedMessageContent } from '../../../store/contentCodec'
import { normalizeComparableText, stableSerializeContent } from './compare'
import type { FindRedundantTranscriptRows } from './matchContentPrefix'

/**
 * Declarative hub-side source descriptors. Sources only describe
 * HOW to find and match their transcripts; the generic importer owns
 * persistence, lifecycle and launch config.
 */

export type LocalSessionNativeIdKey =
    | 'piSessionId'
    | 'opencodeSessionId'
    | 'claudeSessionId'
    | 'claudeSessionIdHistory'
    | 'codexSessionId'
    | 'codexSourceSessionId'

export type HubLocalSessionSource = {
    flavor: LocalSessionFlavor
    displayName: string
    /** REST route base under /api (e.g. 'pi' -> /api/pi/sessions). */
    routeBase: string
    /** First key is primary; the rest are aliases matched on lookup. */
    nativeIdKeys: LocalSessionNativeIdKey[]
    /** How the target HAPI session and the delta are found. */
    match: {
        strategy: 'anchored'
        cursorKey?: 'piHistoryLeafEntryId'
        /** Maps stored and transcript content to the fields that must stay equal. */
        canonicalContent?: (content: unknown) => unknown
    }
        | {
            strategy: 'contentPrefix'
            compareKey?: (content: unknown) => string | null
            /** Incoming markers can match stored rows without being persisted themselves. */
            isComparisonOnly?: (content: unknown) => boolean
            /** Optional transcript rows already represented by a particular candidate. */
            findRedundantRows?: FindRedundantTranscriptRows
            /** Identifies rows deduplicated separately from the prefix during an append. */
            appendKey?: (content: unknown) => string | null
        }
    /** Lifecycle stamped on create. */
    lifecycleOnCreate: 'archived' | 'imported'
    /** Multi-import loop policy. */
    batch: 'continue' | 'stopOnFirstError'
    /** Flavor-only import progress metadata key (Pi). */
    importStateKey?: 'piImportState'
    /**
     * Stored localId prefix identifying this flavor's imported rows. Defaults
     * to `${flavor}:${nativeId}:`; Claude omits the native id because resumed
     * sessions rotate it while message uuids stay stable.
     */
    localIdPrefix?: string
    /** Per-request import cap enforced by the route (400 above it). */
    importLimit?: number
    /**
     * Fallback for runners that do not advertise `local-session-import`:
     * fetch via the flavor's legacy RPC and convert raw rows to transcripts.
     * `resultIdKey` stays the legacy response field name for result items.
     */
    legacy?: {
        resultIdKey: string
        fetch(ctx: {
            engine: SyncEngine
            machineId: string
            cwd: string | null
            sessionIds: string[] | null
        }): Promise<{ success: true; sessions: unknown[] } | { success: false; error: string }>
        toTranscript(raw: unknown): LocalTranscriptSummary | LocalTranscript
    }
    requiredMachineCapability?: MachineCapability
    /** Codex request flag yolo -> metadata.preferredPermissionMode. */
    requestMetadata?: (body: Record<string, unknown>) => Record<string, unknown>
    /** Optional hub-owned timestamp used to label imported sessions. */
    importTimestampKey?: 'codexImportedAt'
}

/** True when the machine advertises the source's required capability. */
export function machineSupportsLocalSessionImport(source: HubLocalSessionSource, machine: {
    metadata?: { capabilities?: readonly string[] | null } | null
} | null | undefined): boolean {
    const capability = source.requiredMachineCapability
    if (!capability) return true
    return machine?.metadata?.capabilities?.includes(capability) === true
}

function isCodexUsagePayload(data: unknown): data is Record<string, unknown> & { type: 'token_count' } {
    return isObject(data) && data.type === 'token_count'
}

function codexAgentPayload(content: unknown): unknown {
    if (!isObject(content) || content.role !== 'agent' || !isObject(content.content)
        || content.content.type !== AGENT_MESSAGE_PAYLOAD_TYPE) return null
    return content.content.data
}

function isCodexComparisonOnly(content: unknown): boolean {
    const data = codexAgentPayload(content)
    return isObject(data) && data.codexImportedComparisonOnly === true
        && codexShellEvent(data) === 'exec_command_end'
}

function codexUsageCounts(value: unknown) {
    if (!isObject(value)) return null
    const input = value.inputTokens ?? value.input_tokens
    const output = value.outputTokens ?? value.output_tokens
    if (typeof input !== 'number' || typeof output !== 'number') return null
    return {
        input,
        output,
        cacheRead: value.cachedInputTokens ?? value.cached_input_tokens ?? value.cacheReadInputTokens ?? value.cache_read_input_tokens ?? 0,
        cacheWrite: value.cacheWriteInputTokens ?? value.cache_write_input_tokens ?? 0,
        reasoningOutput: value.reasoningOutputTokens ?? value.reasoning_output_tokens ?? 0,
        context: value.contextTokens ?? value.context_tokens ?? input
    }
}

function codexUsageAppendKey(content: unknown): string | null {
    const data = codexAgentPayload(content)
    if (!isCodexUsagePayload(data)) return null
    const info = data.info
    if (!isObject(info)) return stableSerializeContent(info)
    const total = codexUsageCounts(info.total ?? info.totalTokenUsage ?? info.total_token_usage)
    const last = codexUsageCounts(info.last ?? info.lastTokenUsage ?? info.last_token_usage ?? info)
    if (!total && !last) return stableSerializeContent(info)
    return stableSerializeContent({
        total,
        last,
        context: info.contextTokens ?? info.context_tokens ?? last?.context ?? total?.context,
        contextWindow: info.modelContextWindow ?? info.model_context_window
    })
}

function codexShellEvent(payload: Record<string, unknown>): 'exec_command_begin' | 'exec_command_end' | null {
    const callId = payload.callId
    if (typeof callId !== 'string' || callId.length === 0) return null
    if (payload.type === 'tool-call' && payload.name === 'CodexBash' && isObject(payload.input)
        && payload.input.type === 'exec_command_begin' && payload.input.call_id === callId) return 'exec_command_begin'
    if (payload.type === 'tool-call-result' && isObject(payload.output)
        && payload.output.type === 'exec_command_end' && payload.output.call_id === callId) return 'exec_command_end'
    return null
}

const findRedundantCodexShellRows: FindRedundantTranscriptRows = (transcript, stored) => {
    const completedIds = new Set<string>()
    for (const row of stored) {
        const data = codexAgentPayload(row.content)
        if (isObject(data) && typeof data.callId === 'string' && data.codexImportedComparisonOnly !== true
            && codexShellEvent(data) === 'exec_command_end') {
            completedIds.add(data.callId)
        }
    }
    const redundant = new Set<number>()
    if (completedIds.size === 0) return redundant

    const markerPositions = new Map<string, number>()
    const executionByProcess = new Map<string, string | null>()
    const shellCallPositions = new Map<string, number>()
    const rawRows = new Map<number, string>()
    transcript.forEach((row, index) => {
        const data = codexAgentPayload(row.content)
        if (!isObject(data) || typeof data.callId !== 'string') return
        if (data.codexImportedComparisonOnly === true && codexShellEvent(data) === 'exec_command_end') {
            markerPositions.set(data.callId, index)
            const processId = isObject(data.output) ? data.output.process_id : undefined
            if (typeof processId === 'string') {
                executionByProcess.set(processId, executionByProcess.has(processId) ? null : data.callId)
            }
            return
        }
        if (!completedIds.has(data.callId)) return
        if (data.type === 'tool-call' && (data.name === 'exec_command' || data.name === 'shell_command')) {
            if (!shellCallPositions.has(data.callId)) shellCallPositions.set(data.callId, index)
            rawRows.set(index, data.callId)
        } else if (data.type === 'tool-call-result' && codexShellEvent(data) !== 'exec_command_end') {
            rawRows.set(index, data.callId)
        }
    })
    // Require both views of the same native id before skipping a raw shell row.
    for (const [index, callId] of rawRows) {
        if (shellCallPositions.has(callId) && markerPositions.has(callId)) redundant.add(index)
    }
    if (executionByProcess.size === 0) return redundant

    const polls = new Set<string>()
    transcript.forEach((row, index) => {
        const data = codexAgentPayload(row.content)
        if (!isObject(data) || typeof data.callId !== 'string') return
        if (data.type === 'tool-call' && data.name === 'write_stdin' && isObject(data.input)) {
            const { session_id, chars } = data.input
            if (!Number.isSafeInteger(session_id) || (chars !== undefined && chars !== '')) return
            const execution = executionByProcess.get(String(session_id))
            if (!execution) return
            const start = shellCallPositions.get(execution)
            const end = markerPositions.get(execution)
            // Ignore a read-only poll only inside the exact execution it queried.
            if (start !== undefined && end !== undefined && start < index && index < end) {
                polls.add(data.callId)
                redundant.add(index)
            }
        } else if (data.type === 'tool-call-result' && polls.has(data.callId)
            && codexShellEvent(data) !== 'exec_command_end') {
            redundant.add(index)
        }
    })
    return redundant
}

/**
 * Codex assistant replies compare by type and text because the
 * imported reply omits live metadata such as the turn id. Other agent payloads
 * ignore the generated id, and user text is trailing-whitespace insensitive.
 * Skip usage, reasoning, compaction, and turn-duration rows because history
 * imports may represent them differently or omit them entirely.
 * Match native shell completions by execution id. Rollouts can omit shell
 * starts and do not need to send command text or output for comparison.
 * Stored rows are truncated at ingest (contentCodec) while transcripts arrive
 * in full. Truncating both sides keeps the comparison consistent. The
 * matcher handles duplicate rows.
 */
export function codexCompareKey(content: unknown): string | null {
    const canonical = truncateOversizedMessageContent(content)
    const record = canonical !== null && typeof canonical === 'object' && !Array.isArray(canonical)
        ? canonical as Record<string, unknown>
        : null
    if (!record) return null
    if (record.role === 'user') {
        const body = record.content !== null && typeof record.content === 'object' && !Array.isArray(record.content)
            ? record.content as Record<string, unknown>
            : null
        if (body?.type !== 'text' || typeof body.text !== 'string') return null
        return stableSerializeContent({ role: 'user', text: normalizeComparableText(body.text) })
    }
    if (record.role === 'agent') {
        const body = record.content !== null && typeof record.content === 'object' && !Array.isArray(record.content)
            ? record.content as Record<string, unknown>
            : null
        if (!body || body.type !== AGENT_MESSAGE_PAYLOAD_TYPE) return null
        const data = body.data !== null && typeof body.data === 'object' && !Array.isArray(body.data)
            ? { ...(body.data as Record<string, unknown>) }
            : body.data
        if (data && typeof data === 'object' && !Array.isArray(data)) {
            const payload = data as Record<string, unknown>
            if (isCodexUsagePayload(payload) || payload.type === 'reasoning'
                || payload.type === 'compact-summary' || payload.type === 'context_compacted'
                || payload.type === 'turn_duration') return null
            const shellEvent = codexShellEvent(payload)
            if (shellEvent === 'exec_command_begin') return null
            if (shellEvent === 'exec_command_end') {
                return stableSerializeContent({ role: 'agent', data: { type: shellEvent, callId: payload.callId } })
            }
            if (payload.type === 'message' && typeof payload.message === 'string') {
                return stableSerializeContent({ role: 'agent', data: { type: payload.type, message: payload.message } })
            }
            delete payload.id
        }
        return stableSerializeContent({ role: 'agent', data })
    }
    return null
}

/**
 * Fields Claude Code rewrites when it copies earlier entries into a resumed
 * transcript (same uuid, new session file) or that describe the process that
 * wrote the entry rather than the conversation.
 */
const CLAUDE_REPLAY_METADATA_KEYS = ['sessionId', 'timestamp', 'cwd', 'gitBranch', 'version'] as const

/**
 * Claude compare form: a raw transcript entry kept as agent output is
 * compared without its replay metadata, so a resumed transcript still lines
 * up with the imported rows; uuid, type and message content stay compared.
 */
export function claudeCanonicalContent(content: unknown): unknown {
    const record = content !== null && typeof content === 'object' && !Array.isArray(content)
        ? content as Record<string, unknown>
        : null
    const body = record?.content !== null && typeof record?.content === 'object' && !Array.isArray(record?.content)
        ? record.content as Record<string, unknown>
        : null
    const data = body?.data !== null && typeof body?.data === 'object' && !Array.isArray(body?.data)
        ? body.data as Record<string, unknown>
        : null
    if (record?.role !== 'agent' || body?.type !== 'output' || !data) return content
    const entry = { ...data }
    for (const key of CLAUDE_REPLAY_METADATA_KEYS) delete entry[key]
    return { ...record, content: { ...body, data: entry } }
}

function isWithMessages(raw: unknown): raw is PiLocalSessionWithMessages | OpencodeLocalSessionWithMessages | CodexLocalSessionWithMessages {
    return raw !== null && typeof raw === 'object' && Array.isArray((raw as { messages?: unknown }).messages)
}

export const PI_LOCAL_SESSION_SOURCE: HubLocalSessionSource = {
    flavor: 'pi',
    displayName: 'Pi',
    routeBase: 'pi',
    nativeIdKeys: ['piSessionId'],
    match: { strategy: 'anchored', cursorKey: 'piHistoryLeafEntryId' },
    lifecycleOnCreate: 'archived',
    batch: 'continue',
    importStateKey: 'piImportState',
    importLimit: 200,
    requiredMachineCapability: MACHINE_CAPABILITIES.LocalSessionImport,
    legacy: {
        resultIdKey: 'piSessionId',
        async fetch({ engine, machineId, cwd, sessionIds }) {
            const result = await engine.listPiSessionsForMachine(machineId, cwd, sessionIds ?? undefined)
            if (!result.success) return { success: false, error: result.error }
            return { success: true, sessions: result.sessions }
        },
        toTranscript: (raw) => isWithMessages(raw)
            ? piToTranscript(raw as PiLocalSessionWithMessages)
            : piToTranscriptSummary(raw as PiLocalSessionSummary)
    }
}

export const OPENCODE_LOCAL_SESSION_SOURCE: HubLocalSessionSource = {
    flavor: 'opencode',
    displayName: 'OpenCode',
    routeBase: 'opencode',
    nativeIdKeys: ['opencodeSessionId'],
    match: { strategy: 'anchored' },
    lifecycleOnCreate: 'archived',
    batch: 'continue',
    importLimit: 200,
    requiredMachineCapability: MACHINE_CAPABILITIES.LocalSessionImport,
    legacy: {
        resultIdKey: 'opencodeSessionId',
        async fetch({ engine, machineId, cwd, sessionIds }) {
            const result = await engine.listOpencodeSessionsForMachine(machineId, cwd, sessionIds ?? undefined)
            if (!result.success) return { success: false, error: result.error }
            return { success: true, sessions: result.sessions }
        },
        toTranscript: (raw) => isWithMessages(raw)
            ? opencodeToTranscript(raw as OpencodeLocalSessionWithMessages)
            : opencodeToTranscriptSummary(raw as OpencodeLocalSessionSummary)
    }
}

export const CLAUDE_LOCAL_SESSION_SOURCE: HubLocalSessionSource = {
    flavor: 'claude',
    displayName: 'Claude',
    routeBase: 'claude',
    nativeIdKeys: ['claudeSessionId', 'claudeSessionIdHistory'],
    match: { strategy: 'anchored', canonicalContent: claudeCanonicalContent },
    lifecycleOnCreate: 'archived',
    batch: 'continue',
    importLimit: 200,
    localIdPrefix: 'claude:',
    requiredMachineCapability: MACHINE_CAPABILITIES.LocalSessionImport
}

export const CODEX_LOCAL_SESSION_SOURCE: HubLocalSessionSource = {
    importTimestampKey: 'codexImportedAt',
    flavor: 'codex',
    displayName: 'Codex',
    routeBase: 'codex',
    nativeIdKeys: ['codexSessionId', 'codexSourceSessionId'],
    match: {
        strategy: 'contentPrefix',
        compareKey: codexCompareKey,
        isComparisonOnly: isCodexComparisonOnly,
        findRedundantRows: findRedundantCodexShellRows,
        appendKey: codexUsageAppendKey
    },
    lifecycleOnCreate: 'imported',
    batch: 'stopOnFirstError',
    importLimit: 200,
    requiredMachineCapability: MACHINE_CAPABILITIES.LocalSessionImport,
    requestMetadata: (body) => (body.yolo === true ? { preferredPermissionMode: 'yolo' } : {}),
    legacy: {
        resultIdKey: 'codexSessionId',
        async fetch({ engine, machineId, cwd, sessionIds }) {
            const result = await engine.listCodexSessionsForMachine(machineId, cwd, sessionIds ?? undefined)
            if (!result.success) return { success: false, error: result.error }
            return { success: true, sessions: result.sessions }
        },
        toTranscript: (raw) => isWithMessages(raw)
            ? codexToTranscript(raw as CodexLocalSessionWithMessages)
            : codexToTranscriptSummary(raw as CodexLocalSessionSummary)
    }
}
