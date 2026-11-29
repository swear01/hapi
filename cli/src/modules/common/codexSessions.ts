import { closeSync, createReadStream, existsSync, mkdirSync, openSync, readSync, readdirSync, readFileSync, renameSync, statSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { basename, dirname, join, relative } from 'node:path'
import { homedir } from 'node:os'
import { pipeline } from 'node:stream/promises'
import { createZstdDecompress, zstdDecompressSync } from 'node:zlib'
import { z } from 'zod'
import {
    AGENT_MESSAGE_PAYLOAD_TYPE,
    deduplicateCodexTranscriptMessages,
    shouldIgnoreInjectedResponseUserMessage,
    type CodexImportedMessageContent,
    type CodexImportedMessageEntry,
    type CodexImportedMessageSource
} from '@hapi/protocol'
import { isCodexSubagentSource } from '@/codex/utils/codexSessionMetadata'

const DEFAULT_CODEX_SESSION_SCAN_LIMIT = 200
const CODEX_ROLLOUT_HEAD_BYTES = 1024 * 1024
const CODEX_UUID_PATTERN = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}'
const CODEX_ROLLOUT_FILENAME = new RegExp(
    `^rollout-\\d{4}-\\d{2}-\\d{2}T\\d{2}-\\d{2}-\\d{2}-(${CODEX_UUID_PATTERN})(?:_(${CODEX_UUID_PATTERN}))?\\.jsonl(?:\\.zst)?$`,
    'i'
)
const CODEX_ROLLOUT_RECORD_TYPES = new Set([
    'session_meta', 'response_item', 'inter_agent_communication', 'inter_agent_communication_metadata',
    'compacted', 'turn_context', 'token_usage_record', 'world_state', 'retained_context',
    'security_risk_score', 'event_msg', 'realtime_item'
])
const CODEX_EVENT_REQUIRED_TEXT = new Map([
    ['agent_reasoning', 'text'], ['agent_reasoning_raw_content', 'text'],
    ['task_started', 'turn_id'], ['turn_started', 'turn_id'],
    ['task_complete', 'turn_id'], ['turn_complete', 'turn_id']
])
const CodexImageDetailSchema = z.enum(['auto', 'low', 'high', 'original'])
const CodexMessagePhaseSchema = z.enum(['commentary', 'partial_answer', 'final_answer'])
const CodexMessageMetadataPassthroughSchema = z.object({
    turn_id: z.string().nullish(),
    create_time: z.number().nullish(),
    tool_calls_complete: z.boolean().nullish()
}).nullish()
const codexToolItemFields = {
    id: z.string().nullish(),
    namespace: z.string().nullish(),
    internal_chat_message_metadata_passthrough: CodexMessageMetadataPassthroughSchema
}
const CodexFunctionCallSchema = z.object({
    ...codexToolItemFields,
    call_id: z.string(),
    name: z.string(),
    arguments: z.string(),
    encrypted_function_args: z.array(z.string()).nullish()
})
const CodexFunctionCallOutputSchema = z.object({
    ...codexToolItemFields,
    call_id: z.string().nullish(),
    name: z.string().nullish(),
    output: z.union([z.string(), z.array(z.unknown()).refine((items) => items.every((value) => {
        const item = asRecord(value)
        return item?.type === 'encrypted_content'
            ? typeof item.encrypted_content === 'string'
            : item?.type !== 'output_text' && isCodexMessageContentItem(item)
    }))])
})
const CodexRetainedSourceSchema = z.object({
    id: z.object({ message_id: z.string(), turn_id: z.string(), role: z.enum(['user', 'assistant']) }),
    revision: z.string(),
    complete: z.boolean()
})
const CodexHarnessMetadataSchema = z.object({
    guardian_sources: z.array(CodexRetainedSourceSchema).optional(),
    guardian_review_ids: z.array(z.string()).optional(),
    guardian_source_order_guidance: z.boolean().optional(),
    guardian_retained_omissions: z.object({ user_instructions: z.boolean(), assistant_context: z.boolean() }).nullish(),
    retained_source: CodexRetainedSourceSchema.nullish(),
    client_authored: z.boolean().optional(),
    fallback_token_limit_override: z.int().nonnegative().nullish(),
    delivered_assistant_message: z.string().nullish(),
    harness_authored_configuration: z.boolean().optional(),
    compaction_model_hash: z.string().nullish(),
    user_input_order: z.int().nonnegative().nullish(),
    compaction_output: z.boolean().optional(),
    inherited_user_message: z.boolean().optional(),
    // Codex normalizes unreadable MCP attribution without discarding the record.
    mcp_attribution: z.unknown().optional(),
    sender_user_messages: z.object({
        receiver_turn_id: z.string(),
        receiver_message_id: z.string(),
        text: z.string()
    }).nullish()
}).passthrough().nullish()
const CodexUserMessageEventSchema = z.object({
    type: z.literal('user_message'),
    client_id: z.string().nullish(),
    message: z.string(),
    images: z.array(z.string()).nullish(),
    file_ids: z.array(z.string()).nullish(),
    audio: z.array(z.string()).nullish(),
    image_order: z.array(z.enum(['inline', 'file'])).optional(),
    local_images: z.array(z.string()).optional(),
    local_audio: z.array(z.string()).optional(),
    image_details: z.array(CodexImageDetailSchema.nullable()).optional(),
    file_id_details: z.array(CodexImageDetailSchema.nullable()).optional(),
    local_image_details: z.array(CodexImageDetailSchema.nullable()).optional(),
    text_elements: z.array(z.unknown()).optional()
})
const CodexAgentMessageEventSchema = z.object({
    type: z.literal('agent_message'),
    message: z.string(),
    phase: CodexMessagePhaseSchema.nullish()
})

type CodexSessionIndexTitle = {
    threadName: string
    updatedAt: string
}

export type LocalCodexSessionSummary = {
    id: string
    title: string
    lastUserMessage?: string | null
    cwd?: string | null
    file: string
    modifiedAt: number
    originator?: string | null
    cliVersion?: string | null
    source?: string | null
    threadSource?: string | null
    forkedFromId?: string | null
    loadError?: string
}

export type LocalCodexSessionWithMessages = LocalCodexSessionSummary & {
    historyMode?: 'paginated'
    messages: CodexImportedMessageContent[]
}

export type ArchiveLocalCodexSessionOptions = {
    canArchive?: (session: LocalCodexSessionSummary) => boolean | Promise<boolean>
}

function asRecord(value: unknown): Record<string, unknown> | null {
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function asString(value: unknown): string | null {
    return typeof value === 'string' && value.length > 0 ? value : null
}

function extractCodexText(value: unknown): string {
    if (typeof value === 'string') return value.trim()
    if (Array.isArray(value)) {
        return value.map((item) => {
            const record = asRecord(item)
            if (record?.type === 'text' && typeof record.text === 'string') return record.text
            if (record?.type === 'input_text' && typeof record.text === 'string') return record.text
            if (record?.type === 'output_text' && typeof record.text === 'string') return record.text
            return null
        }).filter((part): part is string => Boolean(part)).join(' ').trim()
    }
    const record = asRecord(value)
    if (record?.type === 'text' && typeof record.text === 'string') return record.text.trim()
    if (record?.type === 'input_text' && typeof record.text === 'string') return record.text.trim()
    if (record?.type === 'output_text' && typeof record.text === 'string') return record.text.trim()
    return ''
}

function truncateText(value: string, maxLength: number): string {
    return value.length > maxLength ? `${value.slice(0, maxLength - 1)}…` : value
}

function inferSessionIdFromFileName(filePath: string): string | null {
    return /([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})/.exec(basename(filePath))?.[1] ?? null
}

function isCompressedCodexRollout(file: string): boolean {
    return /\.zst$/i.test(file)
}

function codexRolloutSibling(file: string): string {
    return isCompressedCodexRollout(file) ? file.slice(0, -4) : `${file}.zst`
}

function collectJsonlFiles(root: string, files: string[]): void {
    let entries: import('node:fs').Dirent[]
    try {
        entries = readdirSync(root, { withFileTypes: true })
    } catch {
        return
    }
    for (const entry of entries) {
        const fullPath = join(root, entry.name)
        if (entry.isDirectory()) collectJsonlFiles(fullPath, files)
        else if (entry.isFile() && /\.jsonl(?:\.zst)?$/i.test(entry.name)) files.push(fullPath)
    }
}

function getCodexHome(): string {
    return process.env.CODEX_HOME?.trim() || join(homedir(), '.codex')
}

function getCodexSessionRoots(): string[] {
    const codexHome = process.env.CODEX_HOME?.trim() || join(homedir(), '.codex')
    return [join(codexHome, 'sessions')]
}

function getCodexSessionIndexPath(): string {
    return join(getCodexHome(), 'session_index.jsonl')
}

function readCodexSessionIndexTitles(): Map<string, CodexSessionIndexTitle> {
    let content: string
    try {
        content = readFileSync(getCodexSessionIndexPath(), 'utf-8')
    } catch {
        return new Map()
    }

    const titles = new Map<string, CodexSessionIndexTitle>()
    for (const line of content.split(/\r?\n/).filter(Boolean)) {
        try {
            const record = asRecord(JSON.parse(line))
            const id = typeof record?.id === 'string' ? record.id : null
            const threadName = typeof record?.thread_name === 'string' && record.thread_name.trim()
                ? record.thread_name.trim()
                : null
            const updatedAt = typeof record?.updated_at === 'string' && record.updated_at.trim()
                ? record.updated_at.trim()
                : null
            if (!id || !threadName || !updatedAt) continue

            const previous = titles.get(id)
            if (!previous || previous.updatedAt < updatedAt) {
                titles.set(id, { threadName, updatedAt })
            }
        } catch {
            continue
        }
    }
    return titles
}

function extractCodexChangedTitle(record: Record<string, unknown>): string | null {
    if (record.type === 'response_item') {
        const payload = asRecord(record.payload)
        if (payload?.type === 'function_call' && payload.name === 'change_title' && typeof payload.arguments === 'string') {
            try {
                const parsed = JSON.parse(payload.arguments) as { title?: unknown }
                return typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim() : null
            } catch { return null }
        }
    }
    if (record.type === 'event_msg') {
        const payload = asRecord(record.payload)
        const invocation = asRecord(payload?.invocation)
        const args = asRecord(invocation?.arguments)
        if (payload?.type === 'mcp_tool_call_end' && invocation?.tool === 'change_title' && typeof args?.title === 'string' && args.title.trim()) {
            return args.title.trim()
        }
    }
    return null
}

function getLatestCodexChangedTitle(lines: string[]): string | null {
    for (let index = lines.length - 1; index >= 0; index -= 1) {
        try {
            const record = asRecord(JSON.parse(lines[index]))
            if (!record) continue
            const title = extractCodexChangedTitle(record)
            if (title) return title
        } catch { continue }
    }
    return null
}

function getLatestCodexUserMessage(lines: string[]): string | null {
    for (let index = lines.length - 1; index >= 0; index -= 1) {
        try {
            const record = asRecord(JSON.parse(lines[index]))
            if (!record || record.type !== 'response_item') continue
            const payload = asRecord(record.payload)
            if (payload?.type !== 'message' || payload.role !== 'user') continue
            const text = extractCodexText(payload.content)
            if (text && !shouldIgnoreInjectedResponseUserMessage(text)) return truncateText(text, 140)
        } catch { continue }
    }
    return null
}

function getCodexSessionTitle(cwd: string | null | undefined, sessionId: string, sessionIndexTitle: string | null, changedTitle: string | null, firstUserMessage: string | null): string {
    if (sessionIndexTitle) return truncateText(sessionIndexTitle, 80)
    if (changedTitle) return changedTitle
    if (firstUserMessage) return truncateText(firstUserMessage, 80)
    if (cwd) return basename(cwd) || cwd
    return sessionId.slice(0, 8)
}

function parseCodexFunctionArguments(value: unknown): unknown {
    if (typeof value !== 'string') return value
    const trimmed = value.trim()
    if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return value
    try { return JSON.parse(trimmed) } catch { return value }
}

function extractCodexToolCallId(payload: Record<string, unknown>): string | null {
    for (const key of ['call_id', 'callId', 'tool_call_id', 'toolCallId', 'id']) {
        const value = payload[key]
        if (typeof value === 'string' && value.length > 0) return value
    }
    return null
}

function buildImportedUserMessage(text: string): CodexImportedMessageContent {
    return { role: 'user', content: { type: 'text', text }, meta: { sentFrom: 'cli' } }
}

function buildImportedAgentMessage(data: unknown): CodexImportedMessageContent {
    return { role: 'agent', content: { type: AGENT_MESSAGE_PAYLOAD_TYPE, data }, meta: { sentFrom: 'cli' } }
}

function readCodexCompletedItem(record: Record<string, unknown>): Record<string, unknown> | null {
    if (record.type !== 'event_msg') return null
    const payload = asRecord(record.payload)
    if (payload?.type !== 'item_completed') return null
    return asRecord(payload.item)
}

function readCodexCompletedCommand(record: Record<string, unknown>) {
    const item = readCodexCompletedItem(record)
    const id = item?.type === 'CommandExecution' ? asString(item.id) : null
    if (!id) return null
    const exitCode = item?.exit_code
    return {
        id,
        processId: asString(item?.process_id),
        exitCode: typeof exitCode === 'number' && Number.isSafeInteger(exitCode) ? exitCode : undefined
    }
}

function readCodexCompletedMcpTool(record: Record<string, unknown>) {
    const item = readCodexCompletedItem(record)
    if (item?.type !== 'McpToolCall') return null
    const id = asString(item.id)
    const server = asString(item.server)
    const tool = asString(item.tool)
    const error = asRecord(item.error)
    const result = error ?? asRecord(item.result)
    if (!id || !server || !tool || !result) return null
    return { id, name: `mcp__${server}__${tool}`, output: result, isError: error !== null }
}

function convertCodexRecordToImportedMessage(record: Record<string, unknown>): CodexImportedMessageEntry | null {
    const type = asString(record.type)
    const payload = asRecord(record.payload)
    if (!type || !payload) return null
    if (type === 'event_msg') {
        const source: CodexImportedMessageSource = 'event_msg'
        const eventType = asString(payload.type)
        if (eventType === 'user_message') {
            const text = asString(payload.message) ?? asString(payload.text) ?? asString(payload.content)
            return text ? { source, message: buildImportedUserMessage(text) } : null
        }
        if (eventType === 'agent_message') {
            const message = asString(payload.message)
            return message ? { source, message: buildImportedAgentMessage({ type: 'message', message, id: randomUUID() }) } : null
        }
        if (eventType === 'token_count') {
            const info = asRecord(payload.info)
            return info ? { source, message: buildImportedAgentMessage({ type: 'token_count', info, id: randomUUID() }) } : null
        }
        return null
    }
    if (type !== 'response_item') return null
    const source: CodexImportedMessageSource = 'response_item'
    const itemType = asString(payload.type)
    if (itemType === 'message') {
        const role = asString(payload.role)
        const text = extractCodexText(payload.content)
        if (!text) return null
        if (role === 'user') {
            return shouldIgnoreInjectedResponseUserMessage(text) ? null : { source, message: buildImportedUserMessage(text) }
        }
        if (role === 'assistant') {
            return { source, message: buildImportedAgentMessage({ type: 'message', message: text, id: randomUUID() }) }
        }
    }
    if (itemType === 'function_call') {
        const name = asString(payload.name)
        const callId = extractCodexToolCallId(payload)
        return name && callId ? { source, message: buildImportedAgentMessage({ type: 'tool-call', name, callId, input: parseCodexFunctionArguments(payload.arguments), id: randomUUID() }) } : null
    }
    if (itemType === 'function_call_output') {
        const callId = extractCodexToolCallId(payload)
        return callId ? { source, message: buildImportedAgentMessage({ type: 'tool-call-result', callId, output: payload.output, id: randomUUID() }) } : null
    }
    return null
}

function* parseCodexRecords(lines: Iterable<string>): Generator<Record<string, unknown>, void> {
    for (const line of lines) {
        try {
            const record = asRecord(JSON.parse(line))
            if (record) yield record
        } catch { continue }
    }
}

function readCodexRolloutOrdinal(record: Record<string, unknown> | undefined): number | undefined {
    const ordinal = record?.ordinal
    if (typeof record?.timestamp !== 'string' || typeof ordinal !== 'number'
        || !Number.isSafeInteger(ordinal) || ordinal < 0) return undefined
    return ordinal
}

type CodexSessionMetadata = { payload: Record<string, unknown>; ordinal: number | undefined; paginated: boolean }

function findCodexSessionMetadata(records: Iterable<Record<string, unknown>>): CodexSessionMetadata | null {
    let legacyMetadata: CodexSessionMetadata | null = null
    for (const record of records) {
        if (record.type !== 'session_meta') continue
        const payload = asRecord(record.payload)
        if (!payload) continue
        const ordinal = readCodexRolloutOrdinal(record)
        const paginated = record.ordinal !== undefined || payload.history_mode === 'paginated' || payload.history_base != null
        const metadata = { payload, ordinal, paginated }
        if (asString(payload.id) && (!paginated || ordinal !== undefined)) return metadata
        legacyMetadata ??= metadata
    }
    return legacyMetadata
}

function findCodexRolloutFile(rolloutId: string): { file: string; threadId: string } | null {
    const files: string[] = []
    for (const root of [join(getCodexHome(), 'sessions'), join(getCodexHome(), 'archived_sessions')]) {
        collectJsonlFiles(root, files)
    }
    for (const file of files) {
        const name = basename(file)
        const match = CODEX_ROLLOUT_FILENAME.exec(name)
        if (match) {
            const [, threadId, replacementId] = match
            if ((replacementId ?? threadId) === rolloutId) return { file, threadId }
        } else {
            const stem = name.replace(/\.jsonl(\.zst)?$/i, '')
            if (stem === rolloutId || stem.endsWith(`-${rolloutId}`)) return { file, threadId: rolloutId }
        }
    }
    return null
}

function isCodexMessageContentItem(value: unknown): boolean {
    const item = asRecord(value)
    switch (item?.type) {
        case 'input_text':
        case 'output_text':
            return typeof item.text === 'string'
        case 'input_image':
            return (typeof item.image_url === 'string' || typeof item.file_id === 'string')
                && (item.detail == null || CodexImageDetailSchema.safeParse(item.detail).success)
        case 'input_audio':
            return typeof item.audio_url === 'string'
        default:
            return false
    }
}

function decodeCodexRolloutOrdinal(
    record: Record<string, unknown> | undefined
): { ordinal: number; validatedMessage: boolean } | undefined {
    const ordinal = readCodexRolloutOrdinal(record)
    if (ordinal === undefined) return undefined
    const type = record?.type
    const payload = asRecord(record?.payload)
    if (typeof type !== 'string' || !CODEX_ROLLOUT_RECORD_TYPES.has(type) || !payload) return undefined
    if (type === 'session_meta') return typeof payload.id === 'string' ? { ordinal, validatedMessage: false } : undefined
    // A malformed payload leaves its ordinal available for a retry.
    if (type === 'response_item') {
        const metadata = CodexHarnessMetadataSchema.safeParse(record?.metadata)
        if (!metadata.success) return undefined
        if (typeof payload.type !== 'string') return undefined
        if (payload.type === 'function_call' && !CodexFunctionCallSchema.safeParse(payload).success) return undefined
        if (payload.type === 'function_call_output' && !CodexFunctionCallOutputSchema.safeParse(payload).success) return undefined
        if (payload.type === 'message') {
            if (typeof payload.role !== 'string' || !Array.isArray(payload.content)
                || !payload.content.every(isCodexMessageContentItem)) return undefined
            if (payload.id != null && typeof payload.id !== 'string') return undefined
            if (!CodexMessageMetadataPassthroughSchema.safeParse(payload.internal_chat_message_metadata_passthrough).success) return undefined
            if (payload.phase != null && !CodexMessagePhaseSchema.safeParse(payload.phase).success) return undefined
            // Fields in the harness metadata may carry version-specific nested data.
            const validatedMessage = (!metadata.data || Object.keys(metadata.data).length === 0)
                && Object.keys(payload).every((key) => ['type', 'id', 'role', 'content', 'phase'].includes(key))
            return { ordinal, validatedMessage }
        }
    }
    if (type === 'event_msg') {
        if (typeof payload.type !== 'string') return undefined
        if (payload.type === 'user_message' || payload.type === 'agent_message') {
            const schema = payload.type === 'user_message' ? CodexUserMessageEventSchema : CodexAgentMessageEventSchema
            const parsed = schema.safeParse(payload)
            if (!parsed.success) return undefined
            // Only discard competing messages once we know how to validate the full payload.
            return { ordinal, validatedMessage: Object.keys(parsed.data).length === Object.keys(payload).length
                && (!Array.isArray(payload.text_elements) || payload.text_elements.length === 0) }
        }
        const requiredField = CODEX_EVENT_REQUIRED_TEXT.get(payload.type)
        if (requiredField) return typeof payload[requiredField] === 'string'
            ? { ordinal, validatedMessage: false } : undefined
    }
    return { ordinal, validatedMessage: false }
}

type CodexRolloutPrefix = { records: Record<string, unknown>[]; boundaryOrdinal?: number }

async function* readPlainRolloutChunks(filePath: string, endByteOffset: number): AsyncGenerator<Buffer> {
    const file = await open(filePath, 'r')
    try {
        let position = 0
        const chunkSize = 64 * 1024
        for (;;) {
            const length = position < endByteOffset ? Math.min(chunkSize, endByteOffset - position) : chunkSize
            const { buffer, bytesRead } = await file.read(Buffer.allocUnsafe(length), 0, length, position)
            if (!bytesRead) break
            yield buffer.subarray(0, bytesRead)
            position += bytesRead
        }
    } finally {
        await file.close()
    }
}

async function readCodexRolloutChunks(
    source: AsyncIterable<Buffer>, endByteOffset: number, endOrdinal: number
): Promise<CodexRolloutPrefix> {
    const prefix: Buffer[] = []
    const boundary: Buffer[] = []
    let remaining = endByteOffset
    let records: CodexRolloutPrefix['records'] | undefined
    for await (const chunk of source) {
        let tail = chunk
        if (!records) {
            const chunkPrefix = chunk.subarray(0, remaining)
            prefix.push(chunkPrefix)
            remaining -= chunkPrefix.length
            if (remaining > 0) continue
            records = [...parseCodexRecords(Buffer.concat(prefix).toString('utf-8').split(/\r?\n/))]
            prefix.length = 0
            if (chunkPrefix[chunkPrefix.length - 1] !== 0x0a
                || records.some((record) => decodeCodexRolloutOrdinal(record)?.ordinal === endOrdinal - 1)) return { records }
            // A before-turn fork can point to the first excluded record after a gap.
            tail = chunk.subarray(chunkPrefix.length)
        }
        const newline = tail.indexOf(0x0a)
        boundary.push(newline === -1 ? tail : tail.subarray(0, newline))
        if (newline !== -1) break
    }
    if (!records) throw new Error('Codex fork history is incomplete: parent rollout ends before the saved byte boundary')
    const line = Buffer.concat(boundary).toString('utf-8')
    const [record] = parseCodexRecords([line])
    const boundaryRecord = decodeCodexRolloutOrdinal(record)
    return { records, boundaryOrdinal: boundaryRecord?.ordinal }
}

async function readCompressedCodexRollout<T>(filePath: string, read: (source: AsyncIterable<Buffer>) => Promise<T>): Promise<T> {
    let result: { value: T } | undefined
    try {
        await pipeline(createReadStream(filePath), createZstdDecompress(), async (source) => {
            result = { value: await read(source) }
        })
    } catch (error) {
        // Reading the requested range closes the decoder without consuming its remaining input.
        if (!result || (error as NodeJS.ErrnoException).code !== 'ABORT_ERR') throw error
    }
    if (!result) throw new Error('Codex rollout decompression did not complete')
    return result.value
}

async function readCodexRolloutPrefix(filePath: string, endByteOffset: number, endOrdinal: number): Promise<CodexRolloutPrefix> {
    if (!isCompressedCodexRollout(filePath)) {
        return readCodexRolloutChunks(readPlainRolloutChunks(filePath, endByteOffset), endByteOffset, endOrdinal)
    }
    return readCompressedCodexRollout(filePath, (source) => readCodexRolloutChunks(source, endByteOffset, endOrdinal))
}

async function readCodexAncestor(rolloutId: string, endByteOffset: number, endOrdinal: number): Promise<CodexRolloutPrefix & { threadId: string }> {
    for (let attempt = 0; attempt < 2; attempt++) {
        const parent = findCodexRolloutFile(rolloutId)
        if (!parent) break
        const plain = parent.file.replace(/\.zst$/i, '')
        // Codex can switch between these representations during an import.
        for (const path of [plain, plain === parent.file ? `${plain}.zst` : parent.file]) {
            try {
                return { threadId: parent.threadId, ...await readCodexRolloutPrefix(path, endByteOffset, endOrdinal) }
            } catch (error) {
                if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
            }
        }
    }
    throw new Error(`Codex fork history is incomplete: parent rollout ${rolloutId} not found`)
}

type CodexRolloutCutoff = { rolloutId: string; end: number; boundaryOrdinal?: number }

function projectCodexRolloutRecords(
    records: Record<string, unknown>[], rolloutId: string, start: number, cutoff?: CodexRolloutCutoff
): Record<string, unknown>[] {
    const projected: Record<string, unknown>[] = []
    const unvalidatedRanges: Array<{ start: number; end: number }> = []
    let nextOrdinal = start
    let unvalidatedCutoffStart: number | undefined
    for (const record of records) {
        const decoded = decodeCodexRolloutOrdinal(record)
        if (!decoded) continue
        const { ordinal, validatedMessage } = decoded
        if (cutoff && ordinal >= cutoff.end) {
            if (validatedMessage) break
            // An uncertain record past the saved cutoff cannot end the scan.
            unvalidatedCutoffStart ??= nextOrdinal
            continue
        }
        const mayBeSuppressed = (unvalidatedCutoffStart !== undefined && ordinal >= unvalidatedCutoffStart)
            || (ordinal < nextOrdinal && unvalidatedRanges.some((range) => range.start <= ordinal && ordinal < range.end))
        if (mayBeSuppressed && (readCodexCompletedCommand(record) || readCodexCompletedMcpTool(record)
            || convertCodexRecordToImportedMessage(record))) {
            throw new Error(`Codex fork history is incomplete: ambiguous ordinal ${ordinal} in rollout ${rolloutId}`)
        }
        // Codex ignores repeated and regressed ordinals while projecting a saved prefix.
        if (ordinal < nextOrdinal) continue
        if (!validatedMessage) unvalidatedRanges.push({ start: nextOrdinal, end: ordinal + 1 })
        projected.push(record)
        nextOrdinal = ordinal + 1
    }
    if (cutoff && (nextOrdinal > cutoff.end || (nextOrdinal !== cutoff.end && cutoff.boundaryOrdinal !== cutoff.end))) {
        throw new Error(`Codex fork history is incomplete: parent rollout ${rolloutId} is missing records before the fork point`)
    }
    return projected
}

// Paginated Codex forks persist only their own records; inherited history stays in the
// history_base rollout, bounded by its saved byte position and exclusive ordinal.
async function resolveCodexRolloutSegments(
    records: Record<string, unknown>[],
    ancestorCwds: Array<string | null> | undefined,
    seen = new Set<string>(),
    cutoff?: CodexRolloutCutoff
): Promise<Record<string, unknown>[][]> {
    const metadata = findCodexSessionMetadata(records)
    const meta = metadata?.payload
    const threadId = asString(meta?.id)
    const currentRollout = cutoff?.rolloutId ?? threadId ?? 'selected fork'
    if ((!threadId || metadata?.ordinal === undefined)
        && (metadata?.paginated || records.some((record) => readCodexRolloutOrdinal(record) !== undefined))) {
        throw new Error(`Codex fork history is incomplete: paginated rollout has invalid session metadata (${currentRollout})`)
    }
    if (meta?.history_base == null) {
        if (metadata?.paginated && metadata.ordinal !== 0) {
            throw new Error(`Codex fork history is incomplete: paginated rollout has no parent cutoff and does not start at zero (${currentRollout})`)
        }
        return [cutoff || metadata?.paginated ? projectCodexRolloutRecords(records, currentRollout, 0, cutoff) : records]
    }
    const base = asRecord(meta.history_base)
    const rolloutId = asString(base?.thread_id)
    const end = base?.end_ordinal_exclusive
    const endByteOffset = base?.end_byte_offset
    if (!rolloutId || typeof end !== 'number' || !Number.isSafeInteger(end) || end <= 0
        || typeof endByteOffset !== 'number' || !Number.isSafeInteger(endByteOffset) || endByteOffset <= 0) {
        throw new Error('Codex fork history is incomplete: invalid history_base')
    }
    if (metadata?.ordinal !== end) {
        throw new Error(`Codex fork history is incomplete: session metadata does not start at the saved parent cutoff in rollout ${currentRollout}`)
    }
    if (seen.has(rolloutId)) {
        throw new Error(`Codex fork history is incomplete: cycle at rollout ${rolloutId}`)
    }
    seen.add(rolloutId)
    const { threadId: parentThreadId, records: parentRecords, boundaryOrdinal } = await readCodexAncestor(rolloutId, endByteOffset, end)
    const parentMeta = findCodexSessionMetadata(parentRecords)?.payload
    if (parentMeta?.id !== parentThreadId) {
        throw new Error(`Codex fork history is incomplete: parent rollout ${rolloutId} has invalid session metadata`)
    }
    ancestorCwds?.push(asString(parentMeta.cwd))
    const segments = await resolveCodexRolloutSegments(parentRecords, ancestorCwds, seen, { rolloutId, end, boundaryOrdinal })
    segments.push(projectCodexRolloutRecords(records, currentRollout, end, cutoff))
    return segments
}

function readCodexLocalSession(
    filePath: string,
    sessionIndexTitles: Map<string, CodexSessionIndexTitle>
): { summary: LocalCodexSessionSummary; lines: string[]; paginated: boolean } | null {
    let content: string | undefined
    for (const candidate of [filePath, codexRolloutSibling(filePath)]) {
        try {
            content = isCompressedCodexRollout(candidate)
                ? zstdDecompressSync(readFileSync(candidate)).toString('utf-8')
                : readFileSync(candidate, 'utf-8')
            filePath = candidate
            break
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return null
        }
    }
    if (content === undefined) return null
    const lines = content.split(/\r?\n/).filter(Boolean)
    const sessionMetadata = findCodexSessionMetadata(parseCodexRecords(lines))
    const metadata = sessionMetadata?.payload
    if (isCodexSubagentSource(metadata?.source)) return null
    const sessionId = asString(metadata?.id) ?? inferSessionIdFromFileName(filePath)
    if (!sessionId) return null
    const cwd = asString(metadata?.cwd)
    let firstUserMessage: string | null = null

    for (const record of parseCodexRecords(lines.slice(0, 200))) {
        if (record.type !== 'response_item') continue
        const payload = asRecord(record.payload)
        if (payload?.type !== 'message' || payload.role !== 'user') continue
        const text = extractCodexText(payload.content)
        if (!text || shouldIgnoreInjectedResponseUserMessage(text)) continue
        firstUserMessage = text
        break
    }

    const sessionIndexTitle = sessionIndexTitles.get(sessionId)?.threadName ?? null
    const changedTitle = getLatestCodexChangedTitle(lines)
    const lastUserMessage = getLatestCodexUserMessage(lines)
    let modifiedAt = Date.now()
    try { modifiedAt = statSync(filePath).mtimeMs } catch {}
    const summary: LocalCodexSessionSummary = {
        id: sessionId,
        title: getCodexSessionTitle(cwd, sessionId, sessionIndexTitle, changedTitle, firstUserMessage),
        lastUserMessage,
        cwd,
        file: filePath,
        modifiedAt,
        originator: asString(metadata?.originator),
        cliVersion: asString(metadata?.cli_version),
        source: asString(metadata?.source),
        threadSource: asString(metadata?.thread_source),
        forkedFromId: asString(metadata?.forked_from_id)
    }
    return { summary, lines, paginated: sessionMetadata?.paginated ?? false }
}

async function loadCodexLocalMessages(
    { summary, lines, paginated }: NonNullable<ReturnType<typeof readCodexLocalSession>>,
    ancestorCwds: Array<string | null>
): Promise<LocalCodexSessionWithMessages | LocalCodexSessionSummary> {
    let segments: Record<string, unknown>[][]
    try {
        segments = await resolveCodexRolloutSegments([...parseCodexRecords(lines)], ancestorCwds)
    } catch (error) {
        return { ...summary, loadError: error instanceof Error ? error.message : String(error) }
    }
    const executionIds = new Set<string>()
    const mcpResultIds = new Set<string>()
    const messages = segments.flatMap((records) => {
        const entries: CodexImportedMessageEntry[] = []
        for (const record of records) {
            const command = paginated ? readCodexCompletedCommand(record) : null
            if (command) {
                if (executionIds.has(command.id)) continue
                executionIds.add(command.id)
                // Native IDs join the live and persisted items. Keep raw executor output local.
                entries.push({
                    source: 'event_msg',
                    message: buildImportedAgentMessage({
                        type: 'tool-call-result',
                        callId: command.id,
                        output: {
                            type: 'exec_command_end',
                            call_id: command.id,
                            ...(command.processId ? { process_id: command.processId } : {}),
                            ...(command.exitCode !== undefined ? { exit_code: command.exitCode } : {})
                        },
                        codexImportedComparisonOnly: true
                    })
                })
                continue
            }
            const mcpTool = paginated ? readCodexCompletedMcpTool(record) : null
            if (mcpTool) {
                if (mcpResultIds.has(mcpTool.id)) continue
                mcpResultIds.add(mcpTool.id)
                entries.push({
                    source: 'event_msg',
                    message: buildImportedAgentMessage({
                        type: 'tool-call-result',
                        callId: mcpTool.id,
                        output: mcpTool.output,
                        is_error: mcpTool.isError,
                        codexImportedComparisonOnly: true,
                        codexImportedMcpTool: mcpTool.name
                    })
                })
                continue
            }
            const entry = convertCodexRecordToImportedMessage(record)
            if (entry) entries.push(entry)
        }
        return deduplicateCodexTranscriptMessages(entries)
    })
    return { ...summary, messages, ...(paginated ? { historyMode: 'paginated' } : {}) }
}

type CodexRolloutFile = { file: string; modifiedAt: number }

function compareCodexRolloutFiles(a: CodexRolloutFile, b: CodexRolloutFile): number {
    return b.modifiedAt - a.modifiedAt || Number(isCompressedCodexRollout(a.file)) - Number(isCompressedCodexRollout(b.file))
}

function codexRolloutModifiedAt(file: string): number | undefined {
    for (const candidate of [file, codexRolloutSibling(file)]) {
        try { return statSync(candidate).mtimeMs }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return undefined }
    }
    return undefined
}

async function readCodexRolloutHead(filePath: string): Promise<{ file: string; bytes: Buffer } | null> {
    for (const file of [filePath, codexRolloutSibling(filePath)]) {
        try {
            if (isCompressedCodexRollout(file)) {
                const bytes = await readCompressedCodexRollout(file, async (source) => {
                    const buffer = Buffer.allocUnsafe(CODEX_ROLLOUT_HEAD_BYTES)
                    let size = 0
                    for await (const chunk of source) {
                        size += chunk.copy(buffer, size)
                        if (size === buffer.length) break
                    }
                    return buffer.subarray(0, size)
                })
                return { file, bytes }
            }
            const fd = openSync(file, 'r')
            try {
                const buffer = Buffer.allocUnsafe(CODEX_ROLLOUT_HEAD_BYTES)
                const size = readSync(fd, buffer, 0, buffer.length, 0)
                return { file, bytes: buffer.subarray(0, size) }
            } finally { closeSync(fd) }
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return null
        }
    }
    return null
}

export function listLocalCodexSessionSummaries(limit = DEFAULT_CODEX_SESSION_SCAN_LIMIT): LocalCodexSessionSummary[] {
    const files: string[] = []
    for (const root of getCodexSessionRoots()) collectJsonlFiles(root, files)
    const candidates = files.flatMap((file) => {
        const modifiedAt = codexRolloutModifiedAt(file)
        return modifiedAt === undefined ? [] : [{ file, modifiedAt }]
    }).sort(compareCodexRolloutFiles)
    const sessionIndexTitles = readCodexSessionIndexTitles()
    const deduped = new Map<string, LocalCodexSessionSummary>()
    for (const { file } of candidates) {
        if (limit >= 0 && deduped.size >= limit) break
        const session = readCodexLocalSession(file, sessionIndexTitles)?.summary
        if (!session) continue
        const previous = deduped.get(session.id)
        if (!previous || previous.modifiedAt < session.modifiedAt) deduped.set(session.id, session)
    }
    return Array.from(deduped.values()).sort((a, b) => b.modifiedAt - a.modifiedAt).slice(0, limit)
}

export async function listLocalCodexSessionsWithMessagesByIds(
    ids: Set<string>,
    isSessionWithinWorkspaceRoots?: (session: { cwd?: string | null }) => Promise<boolean>
): Promise<Array<LocalCodexSessionWithMessages | LocalCodexSessionSummary>> {
    if (ids.size === 0) return []
    const sessionIndexTitles = readCodexSessionIndexTitles()
    const files: string[] = []
    for (const root of getCodexSessionRoots()) collectJsonlFiles(root, files)
    const candidates = new Map<string, CodexRolloutFile[]>()
    for (const file of files) {
        // Probe decoded metadata before loading the selected transcript.
        const head = await readCodexRolloutHead(file)
        if (!head) continue
        const prefix = head.bytes.toString('utf8')
        const lines = prefix.split(/\r?\n/)
        if (head.bytes.length === CODEX_ROLLOUT_HEAD_BYTES && !prefix.endsWith('\n')) lines.pop()
        const metadata = findCodexSessionMetadata(parseCodexRecords(lines.filter(Boolean).slice(0, 200)))?.payload
        if (isCodexSubagentSource(metadata?.source)) continue
        let identity = asString(metadata?.id)
        if (!identity) {
            // Native filenames identify compressed files even when the
            // metadata probe ends before the first complete record.
            const inferred = isCompressedCodexRollout(head.file) ? CODEX_ROLLOUT_FILENAME.exec(basename(head.file))?.[1] : undefined
            if (inferred && !ids.has(inferred)) continue
            identity = readCodexLocalSession(head.file, sessionIndexTitles)?.summary.id ?? null
        }
        if (!identity || !ids.has(identity)) continue
        const modifiedAt = codexRolloutModifiedAt(head.file)
        if (modifiedAt === undefined) continue
        const entries = candidates.get(identity) ?? []
        entries.push({ file: head.file, modifiedAt })
        candidates.set(identity, entries)
    }
    const result: Array<LocalCodexSessionWithMessages | LocalCodexSessionSummary> = []
    for (const [id, entries] of candidates) {
        entries.sort(compareCodexRolloutFiles)
        for (const entry of entries) {
            const local = readCodexLocalSession(entry.file, sessionIndexTitles)
            if (!local || local.summary.id !== id) continue
            const ancestorCwds: Array<string | null> = []
            const session = await loadCodexLocalMessages(local, ancestorCwds)
            if ('messages' in session && isSessionWithinWorkspaceRoots && ancestorCwds.length > 0) {
                const withinRoots = await Promise.all(ancestorCwds.map((cwd) => isSessionWithinWorkspaceRoots({ cwd })))
                if (withinRoots.includes(false)) {
                    const { messages: _, ...summary } = session
                    result.push({ ...summary, loadError: 'Codex fork history is incomplete: an ancestor is outside workspace roots' })
                    break
                }
            }
            result.push(session)
            break
        }
    }
    return result.sort((a, b) => b.modifiedAt - a.modifiedAt)
}


export async function archiveLocalCodexSession(sessionId: string, options: ArchiveLocalCodexSessionOptions = {}): Promise<{ success: true; archivedPath: string } | { success: false; error: string }> {
    const normalizedId = sessionId.trim()
    if (!normalizedId) return { success: false, error: 'sessionId is required' }

    const sessionsRoot = getCodexSessionRoots()[0]
    const archivedRoot = join(getCodexHome(), 'archived_sessions')
    const sessions = listLocalCodexSessionSummaries(DEFAULT_CODEX_SESSION_SCAN_LIMIT * 5)
    const target = sessions.find((session) => session.id === normalizedId)
    if (!target) return { success: false, error: 'Codex session not found' }
    if (options.canArchive && !(await options.canArchive(target))) {
        return { success: false, error: 'Codex session is outside workspace roots' }
    }

    const relativePath = relative(sessionsRoot, target.file)
    if (!relativePath || relativePath.startsWith('..')) {
        return { success: false, error: 'Codex session file is outside local sessions root' }
    }

    const archivedPath = join(archivedRoot, relativePath)
    try {
        mkdirSync(dirname(archivedPath), { recursive: true })
        if (existsSync(archivedPath) || existsSync(codexRolloutSibling(archivedPath))) {
            return { success: false, error: 'Archived Codex session already exists' }
        }
        renameSync(target.file, archivedPath)
        return { success: true, archivedPath }
    } catch (error) {
        return { success: false, error: error instanceof Error ? error.message : 'Failed to archive Codex session' }
    }
}
