import { afterEach, describe, expect, it, vi } from 'vitest'
import { createReadStream, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync, unlinkSync, utimesSync, type ReadStream } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { open } from 'node:fs/promises'
import { join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import { tmpdir } from 'node:os'
import { AGENT_MESSAGE_PAYLOAD_TYPE } from '@hapi/protocol'
import { archiveLocalCodexSession, listLocalCodexSessionSummaries, listLocalCodexSessionsWithMessagesByIds } from './codexSessions'

const rolloutTimestamp = '2026-06-26T10:00:00.000Z'

vi.mock('node:fs', async (importOriginal) => {
    const actual = await importOriginal<typeof import('node:fs')>()
    return { ...actual, createReadStream: vi.fn(actual.createReadStream), readFileSync: vi.fn(actual.readFileSync) }
})

vi.mock('node:fs/promises', async (importOriginal) => {
    const actual = await importOriginal<typeof import('node:fs/promises')>()
    return { ...actual, open: vi.fn(actual.open) }
})

describe('archiveLocalCodexSession', () => {
    const originalCodexHome = process.env.CODEX_HOME

    afterEach(() => {
        if (originalCodexHome === undefined) delete process.env.CODEX_HOME
        else process.env.CODEX_HOME = originalCodexHome
    })

    it.each([false, true])('archives a transcript without changing its relative path or format (compressed: %s)', async (compressed) => {
        const root = mkdtempSync(join(tmpdir(), 'codex-home-'))
        process.env.CODEX_HOME = root
        const sessionFile = join(root, 'sessions', '2026', '06', '27', `rollout-2026-06-27T12-00-00-12345678-1234-1234-1234-123456789abc.jsonl${compressed ? '.zst' : ''}`)
        mkdirSync(join(root, 'sessions', '2026', '06', '27'), { recursive: true })
        const transcript = [
            JSON.stringify({ type: 'session_meta', payload: { id: '12345678-1234-1234-1234-123456789abc', cwd: '/tmp/project' } }),
            JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'hello' }] } })
        ].join('\n')
        const bytes = compressed ? zstdCompressSync(transcript) : Buffer.from(transcript)
        writeFileSync(sessionFile, bytes)

        const sessions = listLocalCodexSessionSummaries()
        expect(sessions).toHaveLength(1)
        expect(sessions[0]?.id).toBe('12345678-1234-1234-1234-123456789abc')

        const result = await archiveLocalCodexSession('12345678-1234-1234-1234-123456789abc')
        expect(result.success).toBe(true)
        if (!result.success) return
        expect(existsSync(sessionFile)).toBe(false)
        expect(existsSync(result.archivedPath)).toBe(true)
        expect(readFileSync(result.archivedPath)).toEqual(bytes)

        rmSync(root, { recursive: true, force: true })
    })

    it('refuses to archive when the caller denies the session', async () => {
        const root = mkdtempSync(join(tmpdir(), 'codex-home-'))
        process.env.CODEX_HOME = root
        const sessionFile = join(root, 'sessions', '2026', '06', '27', 'outside.jsonl')
        mkdirSync(join(root, 'sessions', '2026', '06', '27'), { recursive: true })
        writeFileSync(sessionFile, [
            JSON.stringify({ type: 'session_meta', payload: { id: 'outside-session-id', cwd: '/tmp/outside' } }),
            JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'outside' }] } })
        ].join('\n'))

        const result = await archiveLocalCodexSession('outside-session-id', { canArchive: () => false })

        expect(result).toEqual({ success: false, error: 'Codex session is outside workspace roots' })
        expect(existsSync(sessionFile)).toBe(true)

        rmSync(root, { recursive: true, force: true })
    })
})

describe('listLocalCodexSessionSummaries', () => {
    const originalCodexHome = process.env.CODEX_HOME

    afterEach(() => {
        if (originalCodexHome === undefined) delete process.env.CODEX_HOME
        else process.env.CODEX_HOME = originalCodexHome
    })

    it('parses original and fork metadata from session_meta', () => {
        const root = mkdtempSync(join(tmpdir(), 'codex-home-'))
        process.env.CODEX_HOME = root
        const sessionsDir = join(root, 'sessions', '2026', '06', '27')
        mkdirSync(sessionsDir, { recursive: true })

        writeFileSync(join(sessionsDir, 'original.jsonl'), [
            JSON.stringify({
                type: 'session_meta',
                payload: {
                    id: 'original-session-id',
                    cwd: '/tmp/project',
                    originator: 'Codex Desktop',
                    cli_version: '0.142.2',
                    source: 'vscode',
                    thread_source: 'user'
                }
            }),
            JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'hello' }] } })
        ].join('\n'))

        writeFileSync(join(sessionsDir, 'fork.jsonl'), [
            JSON.stringify({
                type: 'session_meta',
                payload: {
                    id: 'fork-session-id',
                    cwd: '/tmp/project',
                    originator: 'hapi-codex-client',
                    cli_version: '0.142.3',
                    source: 'vscode',
                    forked_from_id: 'original-session-id'
                }
            }),
            JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'fork hello' }] } })
        ].join('\n'))

        const sessions = listLocalCodexSessionSummaries()
        const original = sessions.find((session) => session.id === 'original-session-id')
        const fork = sessions.find((session) => session.id === 'fork-session-id')

        expect(original).toMatchObject({
            source: 'vscode',
            threadSource: 'user',
            forkedFromId: null
        })
        expect(fork).toMatchObject({
            source: 'vscode',
            threadSource: null,
            forkedFromId: 'original-session-id'
        })

        rmSync(root, { recursive: true, force: true })
    })

    it('uses the latest session_index thread name as the title', () => {
        const root = mkdtempSync(join(tmpdir(), 'codex-home-'))
        process.env.CODEX_HOME = root
        const sessionsDir = join(root, 'sessions', '2026', '07', '19')
        mkdirSync(sessionsDir, { recursive: true })

        writeFileSync(join(sessionsDir, 'session.jsonl'), [
            JSON.stringify({ type: 'session_meta', payload: { id: 'indexed-session-id', cwd: '/tmp/project' } }),
            JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'fallback title' }] } })
        ].join('\n'))
        writeFileSync(join(root, 'session_index.jsonl'), [
            JSON.stringify({ id: 'indexed-session-id', thread_name: 'old title', updated_at: '2026-07-19T01:00:00Z' }),
            JSON.stringify({ id: 'indexed-session-id', thread_name: 'latest title', updated_at: '2026-07-19T02:00:00Z' })
        ].join('\n'))

        expect(listLocalCodexSessionSummaries()[0]?.title).toBe('latest title')
        rmSync(root, { recursive: true, force: true })
    })

    it('skips subagent transcripts', () => {
        const root = mkdtempSync(join(tmpdir(), 'codex-home-'))
        process.env.CODEX_HOME = root
        const sessionsDir = join(root, 'sessions', '2026', '06', '27')
        mkdirSync(sessionsDir, { recursive: true })

        writeFileSync(join(sessionsDir, 'subagent.jsonl'), [
            JSON.stringify({
                type: 'session_meta',
                payload: {
                    id: 'subagent-session-id',
                    cwd: '/tmp/project',
                    source: { subagent: 'worker' }
                }
            }),
            JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'hidden' }] } })
        ].join('\n'))

        expect(listLocalCodexSessionSummaries()).toHaveLength(0)

        rmSync(root, { recursive: true, force: true })
    })

    it('loads messages only for requested session ids', async () => {
        const root = mkdtempSync(join(tmpdir(), 'codex-home-'))
        process.env.CODEX_HOME = root
        const sessionsDir = join(root, 'sessions', '2026', '06', '27')
        mkdirSync(sessionsDir, { recursive: true })

        writeFileSync(join(sessionsDir, 'wanted.jsonl'), [
            JSON.stringify({ type: 'session_meta', payload: { id: 'wanted-session-id', cwd: '/tmp/project' } }),
            JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'wanted' }] } })
        ].join('\n'))
        writeFileSync(join(sessionsDir, 'other.jsonl'), [
            JSON.stringify({ type: 'session_meta', payload: { id: 'other-session-id', cwd: '/tmp/project' } }),
            JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'other' }] } })
        ].join('\n'))

        const sessions = await listLocalCodexSessionsWithMessagesByIds(new Set(['wanted-session-id']))

        expect(sessions.map((session) => session.id)).toEqual(['wanted-session-id'])
        expect(sessions[0]).toMatchObject({ messages: [expect.any(Object)] })
        rmSync(root, { recursive: true, force: true })
    })

    it('selects the latest matching session without mistaking child transcripts for it', async () => {
        const root = mkdtempSync(join(tmpdir(), 'codex-home-'))
        process.env.CODEX_HOME = root
        const dir = join(root, 'sessions')
        mkdirSync(dir, { recursive: true })
        const make = (name: string, source: unknown, text: string, seconds: number) => {
            const path = join(dir, name)
            writeFileSync(path, [
                JSON.stringify({ type: 'session_meta', payload: { id: 'wanted', cwd: '/tmp/project', source } }),
                JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] } })
            ].join('\n'))
            utimesSync(path, seconds, seconds)
        }
        make('old.jsonl', 'cli', 'old', 100)
        make('new.jsonl', 'cli', 'new', 200)
        make('child.jsonl', { subagent: 'worker' }, 'child', 300)
        const sessions = await listLocalCodexSessionsWithMessagesByIds(new Set(['wanted']))
        expect(sessions).toHaveLength(1)
        expect(sessions[0]?.file).toBe(join(dir, 'new.jsonl'))
        expect(sessions[0]).toMatchObject({ messages: [{ content: { text: 'new' } }] })
        rmSync(root, { recursive: true, force: true })
    })

    it.each([false, true])('does not fully read unrelated large session files (compressed: %s)', async (compressed) => {
        const root = mkdtempSync(join(tmpdir(), 'codex-home-'))
        process.env.CODEX_HOME = root
        const dir = join(root, 'sessions')
        mkdirSync(dir, { recursive: true })
        const wanted = join(dir, 'wanted.jsonl')
        const unrelated = join(dir, `unrelated.jsonl${compressed ? '.zst' : ''}`)
        writeFileSync(wanted, JSON.stringify({ type: 'session_meta', payload: { id: 'wanted' } }) + '\n')
        const header = JSON.stringify({ type: 'session_meta', payload: { id: 'unrelated' } }) + '\n'
        const bytes = compressed ? zstdCompressSync(header + randomBytes(2 * 1024 * 1024).toString('base64')) : header + 'x'.repeat(2 * 1024 * 1024)
        writeFileSync(unrelated, bytes)
        const spy = vi.mocked(readFileSync)
        const stream = vi.mocked(createReadStream)
        spy.mockClear()
        stream.mockClear()
        try {
            expect((await listLocalCodexSessionsWithMessagesByIds(new Set(['wanted']))).map(session => session.id)).toEqual(['wanted'])
            expect(spy.mock.calls.some(call => call[0] === unrelated)).toBe(false)
            if (compressed) {
                const index = stream.mock.calls.findIndex(([path]) => path === unrelated)
                expect(stream.mock.results[index]?.value.bytesRead).toBeLessThan(bytes.length)
            }
        } finally {
            spy.mockClear()
            stream.mockClear()
            rmSync(root, { recursive: true, force: true })
        }
    })

    it('loads the compressed sibling if the selected plain rollout changes after discovery', async () => {
        const root = mkdtempSync(join(tmpdir(), 'codex-home-'))
        process.env.CODEX_HOME = root
        const read = vi.mocked(readFileSync)
        const originalRead = read.getMockImplementation()!
        try {
            const sessions = join(root, 'sessions')
            mkdirSync(sessions)
            const selected = join(sessions, 'selected.jsonl')
            const text = [
                JSON.stringify({ type: 'session_meta', payload: { id: 'selected' } }),
                JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'wanted' }] } }),
            ].join('\n')
            writeFileSync(selected, text)
            read.mockImplementation((path, options) => {
                if (path === selected) {
                    writeFileSync(`${selected}.zst`, zstdCompressSync(text))
                    unlinkSync(selected)
                }
                return originalRead(path, options)
            })

            expect(await listLocalCodexSessionsWithMessagesByIds(new Set(['selected']))).toMatchObject([
                { id: 'selected', file: `${selected}.zst`, messages: [{ content: { text: 'wanted' } }] },
            ])
        } finally {
            read.mockImplementation(originalRead)
            rmSync(root, { recursive: true, force: true })
        }
    })

    it.each([
        { replaced: false, compressed: false }, { replaced: true, compressed: false },
        { replaced: false, compressed: true }, { replaced: true, compressed: true },
    ])('loads a nested fork with archived ancestors (replacement: $replaced, compressed: $compressed)', async ({ replaced, compressed }) => {
        const root = mkdtempSync(join(tmpdir(), 'codex-home-'))
        process.env.CODEX_HOME = root
        const sessionsDir = join(root, 'sessions', '2026', '06', '27')
        const archivedDir = join(root, 'archived_sessions', '2026', '06', '26')
        mkdirSync(sessionsDir, { recursive: true })
        mkdirSync(archivedDir, { recursive: true })
        const rootId = '11111111-1111-1111-1111-111111111111'
        const parentId = '22222222-2222-2222-2222-222222222222'
        const childId = '33333333-3333-3333-3333-333333333333'
        const replacementId = '44444444-4444-4444-4444-444444444444'
        const rootRolloutId = replaced ? replacementId : rootId
        const rootFileId = replaced ? `${rootId}_${replacementId}` : rootId
        const user = (ordinal: number, text: string, metadata?: unknown, fields?: Record<string, unknown>) => JSON.stringify({
            timestamp: rolloutTimestamp,
            ordinal,
            type: 'response_item',
            metadata,
            payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text }], ...fields }
        })
        const meta = (ordinal: number, id: string, base?: { thread_id: string; end_ordinal_exclusive: number; end_byte_offset: number }) => JSON.stringify({
            timestamp: rolloutTimestamp,
            ordinal,
            type: 'session_meta',
            payload: { id, cwd: '/tmp/project', history_mode: 'paginated', ...(base ? { forked_from_id: base.thread_id, forked_from_ordinal_exclusive: base.end_ordinal_exclusive, history_base: base } : {}) }
        })

        // The saved offset counts decoded bytes, including multibyte text.
        const rootPrefix = [
            '{}', meta(0, rootId), JSON.stringify({ timestamp: rolloutTimestamp, ordinal: 1, type: 'future_item', payload: {} }),
            JSON.stringify({ timestamp: rolloutTimestamp, ordinal: 1, type: 'response_item', payload: { type: 'message', role: 'user' } }),
            JSON.stringify({ timestamp: rolloutTimestamp, ordinal: 1, type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text' }] } }),
            JSON.stringify({ timestamp: rolloutTimestamp, ordinal: 1, type: 'event_msg', payload: { type: 'user_message' } }),
            JSON.stringify({ timestamp: rolloutTimestamp, ordinal: 1, type: 'event_msg', payload: { type: 'user_message', message: 'invalid images', images: 'not an array' } }),
            JSON.stringify({ timestamp: rolloutTimestamp, ordinal: 1, type: 'event_msg', payload: { type: 'task_started' } }),
            JSON.stringify({ ordinal: 1, type: 'event_msg', payload: { type: 'user_message', message: 'missing timestamp' } }),
            user(1, 'response with malformed metadata', 'not a metadata object'),
            JSON.stringify({ timestamp: rolloutTimestamp, ordinal: 1, type: 'event_msg', payload: { type: 'user_message', message: 'root 一',
                images: ['https://example.invalid/image.png'], image_details: ['low'], image_order: ['inline'], text_elements: [] } }),
            user(1, 'duplicate inside fork'),
            JSON.stringify({ timestamp: rolloutTimestamp, ordinal: 2, type: 'future_item', payload: {} }),
            user(2, 'response with invalid metadata field', { client_authored: 'invalid' }),
            user(3, 'response with invalid item ID', undefined, { id: 42 }),
            user(4, 'response with invalid message metadata', undefined, { internal_chat_message_metadata_passthrough: { turn_id: 42 } }),
            user(5, 'root two', { client_authored: false, user_input_order: 2 }, { id: 'msg-root-two' }),
            ''
        ].join('\n')
        writeFileSync(join(archivedDir, `rollout-2026-06-26T10-00-00-${rootFileId}.jsonl.zst`),
            zstdCompressSync(rootPrefix + user(5, 'regressed ordinal after fork')))
        const parentPrefix = [
            '{}',
            meta(6, parentId, { thread_id: rootRolloutId, end_ordinal_exclusive: 6, end_byte_offset: Buffer.byteLength(rootPrefix) }),
            JSON.stringify({ timestamp: rolloutTimestamp, ordinal: 7, type: 'event_msg', payload: { type: 'user_message', message: 'same text across fork' } }), ''
        ].join('\n')
        writeFileSync(join(archivedDir, `rollout-2026-06-26T11-00-00-${parentId}.jsonl`), parentPrefix + user(8, 'parent after fork'))
        const selectedPath = join(sessionsDir, `rollout-2026-06-27T12-00-00-${childId}.jsonl${compressed ? '.zst' : ''}`)
        const selected = [
            '{}',
            JSON.stringify({ ordinal: 8, type: 'session_meta', payload: { id: childId } }),
            meta(8, childId, { thread_id: parentId, end_ordinal_exclusive: 8, end_byte_offset: Buffer.byteLength(parentPrefix) }),
            user(9, 'same text across fork'), user(9, 'duplicate in selected fork'), user(7, 'regressed behind child cutoff')
        ].join('\n')
        writeFileSync(selectedPath, compressed ? zstdCompressSync(selected) : selected)
        if (compressed) {
            const stale = join(sessionsDir, `rollout-2026-06-27T10-00-00-${childId}_55555555-5555-5555-5555-555555555555.jsonl`)
            writeFileSync(stale, [meta(0, childId), user(1, 'older replacement')].join('\n'))
            utimesSync(stale, 100, 100)
        }

        expect(listLocalCodexSessionSummaries()).toMatchObject([{ id: childId, file: selectedPath, cwd: '/tmp/project' }])

        const sessions = await listLocalCodexSessionsWithMessagesByIds(new Set([childId]))

        expect(sessions[0]).toMatchObject({
            file: selectedPath,
            messages: ['root 一', 'root two', 'same text across fork', 'same text across fork'].map((text) => ({ content: { text } }))
        })
        rmSync(root, { recursive: true, force: true })
    })

    it.each([
        'bad pointer', false, [], { thread_id: 'parent', end_ordinal_exclusive: 0, end_byte_offset: 1 },
        { thread_id: 'parent', end_ordinal_exclusive: 1 }
    ].map((value) => [value]))(
        'rejects malformed fork pointer %j before importing the tail',
        async (historyBase) => {
            const root = mkdtempSync(join(tmpdir(), 'codex-home-'))
            process.env.CODEX_HOME = root
            try {
                const sessionsDir = join(root, 'sessions')
                mkdirSync(sessionsDir)
                writeFileSync(join(sessionsDir, 'rollout-parent.jsonl'),
                    JSON.stringify({ timestamp: rolloutTimestamp, ordinal: 0, type: 'session_meta', payload: { id: 'parent' } }))
                writeFileSync(join(sessionsDir, 'fork.jsonl'), [
                    JSON.stringify({ timestamp: rolloutTimestamp, ordinal: 1, type: 'session_meta', payload: { id: 'fork', cwd: '/tmp/project', history_base: historyBase } }),
                    JSON.stringify({ timestamp: rolloutTimestamp, ordinal: 2, type: 'event_msg', payload: { type: 'user_message', message: 'later' } })
                ].join('\n'))

                expect((await listLocalCodexSessionsWithMessagesByIds(new Set(['fork'])))[0]).toMatchObject({
                    loadError: 'Codex fork history is incomplete: invalid history_base'
                })
            } finally {
                rmSync(root, { recursive: true, force: true })
            }
        }
    )

    it('rejects a parent filename match with a different thread ID', async () => {
        const root = mkdtempSync(join(tmpdir(), 'codex-home-'))
        process.env.CODEX_HOME = root
        try {
            const sessionsDir = join(root, 'sessions')
            mkdirSync(sessionsDir)
            const parent = JSON.stringify({ timestamp: rolloutTimestamp, ordinal: 0, type: 'session_meta', payload: { id: 'different-parent' } })
            writeFileSync(join(sessionsDir, 'rollout-parent.jsonl'), parent)
            writeFileSync(join(sessionsDir, 'fork.jsonl'),
                JSON.stringify({
                    timestamp: rolloutTimestamp,
                    ordinal: 1,
                    type: 'session_meta',
                    payload: { id: 'fork', history_base: { thread_id: 'parent', end_ordinal_exclusive: 1, end_byte_offset: Buffer.byteLength(parent) } }
                }))

            expect((await listLocalCodexSessionsWithMessagesByIds(new Set(['fork'])))[0]).toMatchObject({
                loadError: 'Codex fork history is incomplete: parent rollout parent has invalid session metadata'
            })
        } finally {
            rmSync(root, { recursive: true, force: true })
        }
    })

    it('refuses to load a fork whose ancestor rollout is missing', async () => {
        const root = mkdtempSync(join(tmpdir(), 'codex-home-'))
        process.env.CODEX_HOME = root
        const sessionsDir = join(root, 'sessions', '2026', '06', '27')
        mkdirSync(sessionsDir, { recursive: true })
        const missingId = '44444444-4444-4444-4444-444444444444'
        writeFileSync(join(sessionsDir, 'fork.jsonl'), [
            JSON.stringify({ timestamp: rolloutTimestamp, ordinal: 2, type: 'session_meta', payload: { id: 'fork-session-id', cwd: '/tmp/project',
                history_base: { thread_id: missingId, end_ordinal_exclusive: 2, end_byte_offset: 1 } } }),
            JSON.stringify({ timestamp: rolloutTimestamp, ordinal: 3, type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'later' }] } })
        ].join('\n'))

        expect((await listLocalCodexSessionsWithMessagesByIds(new Set(['fork-session-id'])))[0]).toMatchObject({
            loadError: expect.stringContaining(missingId)
        })
        rmSync(root, { recursive: true, force: true })
    })

    it('reads the compressed sibling when an ancestor changes representation during the read', async () => {
        const root = mkdtempSync(join(tmpdir(), 'codex-home-'))
        process.env.CODEX_HOME = root
        const openFile = vi.mocked(open)
        const originalOpen = openFile.getMockImplementation()!
        const readStream = vi.mocked(createReadStream)
        const originalReadStream = readStream.getMockImplementation()!
        let ancestorStream: ReadStream | undefined
        try {
            const sessions = join(root, 'sessions')
            const archived = join(root, 'archived_sessions')
            mkdirSync(sessions)
            mkdirSync(archived)
            const parent = join(archived, 'rollout-parent.jsonl')
            const prefix = [
                JSON.stringify({ timestamp: rolloutTimestamp, ordinal: 0, type: 'session_meta', payload: { id: 'parent' } }),
                JSON.stringify({ timestamp: rolloutTimestamp, ordinal: 1, type: 'event_msg', payload: { type: 'user_message', message: 'inherited' } }),
                ''
            ].join('\n')
            const compressed = Buffer.concat([zstdCompressSync(prefix), zstdCompressSync(randomBytes(1024 * 1024))])
            writeFileSync(parent, prefix)
            writeFileSync(join(sessions, 'fork.jsonl'), JSON.stringify({
                timestamp: rolloutTimestamp,
                ordinal: 2, type: 'session_meta', payload: { id: 'fork',
                    history_base: { thread_id: 'parent', end_ordinal_exclusive: 2, end_byte_offset: Buffer.byteLength(prefix) } }
            }))
            openFile.mockImplementation((path, flags, mode) => {
                if (path === parent) {
                    writeFileSync(`${parent}.zst`, compressed)
                    unlinkSync(parent)
                }
                return originalOpen(path, flags, mode)
            })
            readStream.mockImplementation((path, options) => {
                const stream = originalReadStream(path, options)
                if (path === `${parent}.zst`) ancestorStream = stream
                return stream
            })

            expect((await listLocalCodexSessionsWithMessagesByIds(new Set(['fork'])))[0]).toMatchObject({
                messages: [{ content: { text: 'inherited' } }]
            })
            expect(ancestorStream?.bytesRead).toBeLessThan(compressed.length)
        } finally {
            openFile.mockImplementation(originalOpen)
            readStream.mockImplementation(originalReadStream)
            rmSync(root, { recursive: true, force: true })
        }
    })

    it('refuses to load a fork whose history_base chain cycles', async () => {
        const root = mkdtempSync(join(tmpdir(), 'codex-home-'))
        process.env.CODEX_HOME = root
        const sessionsDir = join(root, 'sessions', '2026', '06', '27')
        mkdirSync(sessionsDir, { recursive: true })
        const firstId = '66666666-6666-6666-6666-666666666666'
        const secondId = '77777777-7777-7777-7777-777777777777'
        const rollout = (id: string, parentId: string, offset: number) => JSON.stringify({
            timestamp: rolloutTimestamp,
            ordinal: 2,
            type: 'session_meta',
            payload: {
                id,
                cwd: '/tmp/project',
                history_base: { thread_id: parentId, end_ordinal_exclusive: 2, end_byte_offset: offset }
            }
        })
        const offset = Buffer.byteLength(rollout(firstId, secondId, 100))
        writeFileSync(join(sessionsDir, `rollout-2026-06-27T12-00-00-${firstId}.jsonl`), rollout(firstId, secondId, offset))
        writeFileSync(join(sessionsDir, `rollout-2026-06-27T12-00-01-${secondId}.jsonl`), rollout(secondId, firstId, offset))

        expect((await listLocalCodexSessionsWithMessagesByIds(new Set([firstId])))[0]).toMatchObject({
            loadError: expect.stringContaining(`cycle at rollout ${secondId}`)
        })
        rmSync(root, { recursive: true, force: true })
    })

    it('skips malformed inherited tool records and retains valid calls and results', async () => {
        const root = mkdtempSync(join(tmpdir(), 'codex-home-'))
        process.env.CODEX_HOME = root
        const sessionsDir = join(root, 'sessions')
        mkdirSync(sessionsDir, { recursive: true })
        const row = (ordinal: number, type: string, payload: Record<string, unknown>) =>
            JSON.stringify({ timestamp: rolloutTimestamp, ordinal, type, payload })
        const prefix = [
            row(0, 'session_meta', { id: 'parent' }),
            row(1, 'response_item', { type: 'function_call', name: 'shell', call_id: 'malformed', arguments: {} }),
            row(2, 'response_item', { type: 'function_call_output', call_id: 'malformed', output: { content: 'invalid' } }),
            row(3, 'response_item', { type: 'function_call', name: 'exec_command', call_id: 'call-native', arguments: '{"cmd":"pwd"}' }),
            row(4, 'response_item', { type: 'function_call_output', call_id: 'call-native', output: 'Process running with session ID 34712' }),
            row(5, 'event_msg', { type: 'item_completed', item: { type: 'CommandExecution', id: 'call-native', process_id: '34712', exit_code: 0, command: ['private command'], aggregated_output: 'private output' } }),
            row(6, 'response_item', { type: 'function_call', name: 'write_stdin', call_id: 'call-poll', arguments: '{"session_id":34712,"chars":""}' }),
            row(7, 'response_item', { type: 'function_call_output', call_id: 'call-poll', output: 'Wall time: 0.0001 seconds\nProcess exited with code 0\nOutput:\n/tmp' }),
            row(8, 'response_item', { type: 'function_call', name: 'mcp__example__lookup', call_id: 'call-mcp', arguments: '{}' }),
            row(9, 'event_msg', { type: 'item_completed', item: { type: 'McpToolCall', id: 'call-mcp', server: 'example', tool: 'lookup', status: 'completed', result: { content: [{ type: 'text', text: 'native result' }] } } }),
            row(10, 'response_item', { type: 'function_call_output', call_id: 'call-mcp', output: 'model result' }),
            ''
        ].join('\n')
        writeFileSync(join(sessionsDir, 'parent.jsonl'), prefix)
        writeFileSync(join(sessionsDir, 'fork.jsonl'), [
            row(11, 'session_meta', { id: 'fork', history_base: { thread_id: 'parent', end_ordinal_exclusive: 11, end_byte_offset: Buffer.byteLength(prefix) } }),
            row(12, 'event_msg', { type: 'user_message', message: 'after the fork' })
        ].join('\n'))

        try {
            const [session] = await listLocalCodexSessionsWithMessagesByIds(new Set(['fork']))
            expect(session).toMatchObject({ historyMode: 'paginated', messages: [
                { content: { data: { type: 'tool-call', name: 'exec_command', callId: 'call-native', input: { cmd: 'pwd' } } } },
                { content: { data: { type: 'tool-call-result', callId: 'call-native', output: 'Process running with session ID 34712' } } },
                { content: { data: {
                    type: 'tool-call-result',
                    callId: 'call-native',
                    output: { type: 'exec_command_end', call_id: 'call-native', process_id: '34712', exit_code: 0 },
                    codexImportedComparisonOnly: true
                } } },
                { content: { data: { type: 'tool-call', name: 'write_stdin', callId: 'call-poll', input: { session_id: 34712, chars: '' } } } },
                { content: { data: { type: 'tool-call-result', callId: 'call-poll', output: 'Wall time: 0.0001 seconds\nProcess exited with code 0\nOutput:\n/tmp' } } },
                { content: { data: { type: 'tool-call', name: 'mcp__example__lookup', callId: 'call-mcp', input: {} } } },
                { content: { data: {
                    type: 'tool-call-result',
                    callId: 'call-mcp',
                    output: { content: [{ type: 'text', text: 'native result' }] },
                    is_error: false,
                    codexImportedComparisonOnly: true,
                    codexImportedMcpTool: 'mcp__example__lookup'
                } } },
                { content: { data: { type: 'tool-call-result', callId: 'call-mcp', output: 'model result' } } },
                { content: { text: 'after the fork' } }
            ] })
            expect(JSON.stringify(session)).not.toMatch(/private command|private output/)
        } finally {
            rmSync(root, { recursive: true, force: true })
        }
    })

    it.each(['malformed', 'unsequenced'])('rejects a paginated tail with %s metadata', async (metadataKind) => {
        const root = mkdtempSync(join(tmpdir(), 'codex-home-'))
        process.env.CODEX_HOME = root
        const sessionsDir = join(root, 'sessions')
        const sessionId = '55555555-5555-5555-5555-555555555555'
        mkdirSync(sessionsDir, { recursive: true })
        const metadata = metadataKind === 'malformed' ? '{"type":"session_meta","payload":'
            : JSON.stringify({ type: 'session_meta', payload: { id: sessionId } })
        writeFileSync(join(sessionsDir, `rollout-2026-06-27T11-00-00-${sessionId}.jsonl`), [
            metadata,
            JSON.stringify({ timestamp: rolloutTimestamp, ordinal: 4, type: 'event_msg',
                payload: { type: 'user_message', message: 'tail without its inherited history' } })
        ].join('\n'))

        try {
            const [session] = await listLocalCodexSessionsWithMessagesByIds(new Set([sessionId]))
            expect(session).toMatchObject({ loadError: expect.stringContaining('paginated rollout has invalid session metadata') })
            expect(session).not.toHaveProperty('messages')
        } finally {
            rmSync(root, { recursive: true, force: true })
        }
    })

    it.each([undefined, null])('rejects a paginated fork with history_base=%j and a nonzero start', async (historyBase) => {
        const root = mkdtempSync(join(tmpdir(), 'codex-home-'))
        process.env.CODEX_HOME = root
        const sessionsDir = join(root, 'sessions')
        mkdirSync(sessionsDir, { recursive: true })
        writeFileSync(join(sessionsDir, 'fork.jsonl'), [
            JSON.stringify({ timestamp: rolloutTimestamp, ordinal: 3, type: 'session_meta',
                payload: { id: 'fork-session-id', history_mode: 'paginated', history_base: historyBase } }),
            JSON.stringify({ timestamp: rolloutTimestamp, ordinal: 4, type: 'event_msg',
                payload: { type: 'user_message', message: 'tail without its inherited history' } })
        ].join('\n'))

        try {
            const [session] = await listLocalCodexSessionsWithMessagesByIds(new Set(['fork-session-id']))
            expect(session).toMatchObject({ loadError: expect.stringContaining('paginated rollout has no parent cutoff and does not start at zero') })
            expect(session).not.toHaveProperty('messages')
        } finally {
            rmSync(root, { recursive: true, force: true })
        }
    })

    it('requires the saved byte range and recognizes a before-turn cutoff after a skipped ordinal', async () => {
        const root = mkdtempSync(join(tmpdir(), 'codex-home-'))
        process.env.CODEX_HOME = root
        const sessionsDir = join(root, 'sessions', '2026', '06', '27')
        mkdirSync(sessionsDir, { recursive: true })
        const parentId = '55555555-5555-5555-5555-555555555555'
        const parentFile = join(sessionsDir, `rollout-2026-06-27T11-00-00-${parentId}.jsonl`)
        const parentMeta = JSON.stringify({ timestamp: rolloutTimestamp, ordinal: 0, type: 'session_meta', payload: { id: parentId, cwd: '/tmp/project' } })
        const parentMessage = (ordinal: number, text: string, metadata?: unknown) => JSON.stringify({
            timestamp: rolloutTimestamp,
            ordinal, type: 'response_item', metadata, payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] }
        })
        const prefix = [
            parentMeta,
            parentMessage(1, 'inherited'), JSON.stringify({ timestamp: rolloutTimestamp, ordinal: 2, type: 'future_item', payload: {} }), ''
        ].join('\n')
        writeFileSync(parentFile, parentMeta)
        const forkFile = join(sessionsDir, 'fork.jsonl')
        const writeFork = (savedPrefix: string, startOrdinal = 3) => writeFileSync(forkFile, [
            JSON.stringify({ timestamp: rolloutTimestamp, ordinal: startOrdinal, type: 'session_meta', payload: { id: 'fork-session-id', cwd: '/tmp/project',
                history_base: { thread_id: parentId, end_ordinal_exclusive: 3, end_byte_offset: Buffer.byteLength(savedPrefix) } } }),
            parentMessage(startOrdinal + 1, 'later')
        ].join('\n'))
        writeFork(prefix)

        expect((await listLocalCodexSessionsWithMessagesByIds(new Set(['fork-session-id'])))[0]).toMatchObject({
            loadError: expect.stringContaining('ends before the saved byte boundary')
        })

        writeFileSync(parentFile, prefix)
        expect((await listLocalCodexSessionsWithMessagesByIds(new Set(['fork-session-id'])))[0]).toMatchObject({
            loadError: expect.stringContaining('missing records before the fork point')
        })

        writeFileSync(parentFile, prefix + parentMessage(3, 'outside the fork') + '\n')
        expect((await listLocalCodexSessionsWithMessagesByIds(new Set(['fork-session-id'])))[0]).toMatchObject({
            messages: ['inherited', 'later'].map((text) => ({ content: { text } }))
        })

        writeFork(prefix, 4)
        expect((await listLocalCodexSessionsWithMessagesByIds(new Set(['fork-session-id'])))[0]).toMatchObject({
            loadError: expect.stringContaining('session metadata does not start at the saved parent cutoff')
        })

        const uncertainRecords = [1, 2].map((ordinal) =>
            JSON.stringify({ timestamp: rolloutTimestamp, ordinal, type: 'event_msg', payload: { type: 'new_native_event' } }))
        uncertainRecords.push(parentMessage(1, 'response with an unrecognized metadata field', { future_field: {} }))
        for (const record of uncertainRecords) {
            const ambiguousPrefix = [
                parentMeta, record,
                parentMessage(1, 'possible retry'), parentMessage(2, 'second inherited message'), ''
            ].join('\n')
            writeFileSync(parentFile, ambiguousPrefix)
            writeFork(ambiguousPrefix)
            expect((await listLocalCodexSessionsWithMessagesByIds(new Set(['fork-session-id'])))[0]).toMatchObject({
                loadError: expect.stringContaining('ambiguous ordinal 1')
            })
        }

        const uncertainCutoffPrefix = [
            parentMeta, parentMessage(1, 'inherited'),
            JSON.stringify({ timestamp: rolloutTimestamp, ordinal: 3, type: 'event_msg', payload: { type: 'new_native_event' } }),
            parentMessage(2, 'must not silently disappear'), ''
        ].join('\n')
        writeFileSync(parentFile, uncertainCutoffPrefix + parentMessage(3, 'outside the fork') + '\n')
        writeFork(uncertainCutoffPrefix)
        expect((await listLocalCodexSessionsWithMessagesByIds(new Set(['fork-session-id'])))[0]).toMatchObject({
            loadError: expect.stringContaining('ambiguous ordinal 2')
        })
        rmSync(root, { recursive: true, force: true })
    })
})

type CodexTranscriptLine = Record<string, unknown>

function sessionMetaLine(sessionId: string): CodexTranscriptLine {
    return {
        type: 'session_meta',
        payload: {
            id: sessionId,
            cwd: '/tmp/project',
            originator: 'codex_cli_rs',
            cli_version: '0.0.0-test'
        }
    }
}

function responseUserLine(text: string): CodexTranscriptLine {
    return {
        type: 'response_item',
        payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] }
    }
}

function responseAssistantLine(text: string): CodexTranscriptLine {
    return {
        type: 'response_item',
        payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }
    }
}

function eventUserLine(text: string): CodexTranscriptLine {
    return { type: 'event_msg', payload: { type: 'user_message', message: text } }
}

function eventAgentLine(text: string): CodexTranscriptLine {
    return { type: 'event_msg', payload: { type: 'agent_message', message: text } }
}

describe('Codex transcript import parity', () => {
    const originalCodexHome = process.env.CODEX_HOME
    let codexHome = ''

    afterEach(() => {
        if (originalCodexHome === undefined) delete process.env.CODEX_HOME
        else process.env.CODEX_HOME = originalCodexHome
        if (codexHome) rmSync(codexHome, { recursive: true, force: true })
        codexHome = ''
    })

    function writeTranscript(name: string, sessionId: string, lines: CodexTranscriptLine[]): void {
        const dir = join(codexHome, 'sessions', '2026', '06', '04')
        mkdirSync(dir, { recursive: true })
        writeFileSync(join(dir, name), `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`, 'utf-8')
    }

    async function importMessages(sessionId: string) {
        const sessions = await listLocalCodexSessionsWithMessagesByIds(new Set([sessionId]))
        const session = sessions.find((item) => item.id === sessionId)
        if (!session || !('messages' in session)) throw new Error(`Codex transcript ${sessionId} was not loaded`)
        return session.messages
    }

    function useCodexHome(): string {
        codexHome = mkdtempSync(join(tmpdir(), 'codex-home-'))
        process.env.CODEX_HOME = codexHome
        return codexHome
    }

    it('imports normal response_item chat messages', async () => {
        useCodexHome()
        writeTranscript('normal.jsonl', 'normal-session-id', [
            sessionMetaLine('normal-session-id'),
            responseUserLine('normal user message'),
            responseAssistantLine('normal assistant message')
        ])

        const messages = await importMessages('normal-session-id')

        expect(messages).toHaveLength(2)
        expect(messages[0]).toEqual({
            role: 'user',
            content: { type: 'text', text: 'normal user message' },
            meta: { sentFrom: 'cli' }
        })
        expect(messages[1]).toEqual({
            role: 'agent',
            content: {
                type: AGENT_MESSAGE_PAYLOAD_TYPE,
                data: { type: 'message', message: 'normal assistant message', id: expect.any(String) }
            },
            meta: { sentFrom: 'cli' }
        })
    })

    it('deduplicates mirrored event_msg and response_item user messages', async () => {
        useCodexHome()
        writeTranscript('mirrored.jsonl', 'mirrored-session-id', [
            sessionMetaLine('mirrored-session-id'),
            eventUserLine('mirrored user message'),
            responseUserLine('mirrored user message\n')
        ])

        const messages = await importMessages('mirrored-session-id')

        expect(messages).toHaveLength(1)
        expect(messages[0]).toEqual({
            role: 'user',
            content: { type: 'text', text: 'mirrored user message' },
            meta: { sentFrom: 'cli' }
        })
    })

    it('deduplicates adjacent mirrored agent messages with different ids', async () => {
        useCodexHome()
        writeTranscript('mirrored-agent.jsonl', 'mirrored-agent-session-id', [
            sessionMetaLine('mirrored-agent-session-id'),
            eventAgentLine('duplicated assistant message'),
            responseAssistantLine('duplicated assistant message')
        ])

        const messages = await importMessages('mirrored-agent-session-id')

        expect(messages).toHaveLength(1)
        expect(messages[0]).toEqual({
            role: 'agent',
            content: {
                type: AGENT_MESSAGE_PAYLOAD_TYPE,
                data: { type: 'message', message: 'duplicated assistant message', id: expect.any(String) }
            },
            meta: { sentFrom: 'cli' }
        })
    })

    it('skips injected response_item user context messages', async () => {
        useCodexHome()
        writeTranscript('injected.jsonl', 'injected-session-id', [
            sessionMetaLine('injected-session-id'),
            responseUserLine('# AGENTS.md instructions for /repo\n<INSTRUCTIONS>ignore</INSTRUCTIONS>'),
            responseUserLine('<environment_context>\n<current_date>2026-07-07</current_date>\n<filesystem>workspace</filesystem>\n</environment_context>'),
            eventUserLine('real event user message')
        ])

        const messages = await importMessages('injected-session-id')

        expect(messages).toHaveLength(1)
        expect(messages[0]).toEqual({
            role: 'user',
            content: { type: 'text', text: 'real event user message' },
            meta: { sentFrom: 'cli' }
        })
    })

    it('preserves a real response_item user prompt containing embedded environment_context text', async () => {
        useCodexHome()
        writeTranscript('embedded-env.jsonl', 'embedded-env-session-id', [
            sessionMetaLine('embedded-env-session-id'),
            responseUserLine('Please inspect this transcript block:\n<environment_context>\n<current_date>2026-07-07</current_date>\n</environment_context>\nThis is part of my prompt.')
        ])

        const messages = await importMessages('embedded-env-session-id')

        expect(messages).toHaveLength(1)
        expect(messages[0]).toMatchObject({
            role: 'user',
            content: { type: 'text', text: expect.stringContaining('<environment_context>') }
        })
    })

    it('preserves adjacent duplicate messages from the same transcript source', async () => {
        useCodexHome()
        writeTranscript('same-source.jsonl', 'same-source-session-id', [
            sessionMetaLine('same-source-session-id'),
            responseUserLine('same source user message'),
            responseUserLine('same source user message'),
            responseAssistantLine('same source assistant message'),
            responseAssistantLine('same source assistant message')
        ])

        const messages = await importMessages('same-source-session-id')

        expect(messages).toHaveLength(4)
        expect(messages.map((message) => message.role)).toEqual(['user', 'user', 'agent', 'agent'])
    })

    it('keeps a later response_item-only user turn with the same text', async () => {
        useCodexHome()
        writeTranscript('repeat-user.jsonl', 'repeat-user-session-id', [
            sessionMetaLine('repeat-user-session-id'),
            eventUserLine('repeat user message'),
            responseUserLine('repeat user message'),
            responseAssistantLine('assistant answer'),
            responseUserLine('repeat user message')
        ])

        const messages = await importMessages('repeat-user-session-id')

        expect(messages.map((message) => message.role)).toEqual(['user', 'agent', 'user'])
        expect(messages[0]).toMatchObject({
            role: 'user',
            content: { type: 'text', text: 'repeat user message' }
        })
        expect(messages[2]).toMatchObject({
            role: 'user',
            content: { type: 'text', text: 'repeat user message' }
        })
    })

    it('keeps distinct user turns while deduplicating mirrored user events', async () => {
        useCodexHome()
        writeTranscript('distinct-user.jsonl', 'distinct-user-session-id', [
            sessionMetaLine('distinct-user-session-id'),
            eventUserLine('first user message'),
            responseUserLine('first user message'),
            eventUserLine('second user message')
        ])

        const messages = await importMessages('distinct-user-session-id')

        expect(messages).toHaveLength(2)
        expect(messages.map((message) => message.content)).toEqual([
            { type: 'text', text: 'first user message' },
            { type: 'text', text: 'second user message' }
        ])
    })

    it('uses the latest session_index thread_name for the session title', () => {
        useCodexHome()
        writeTranscript('index-title.jsonl', 'index-title-session-id', [
            sessionMetaLine('index-title-session-id'),
            responseUserLine('normal user message')
        ])
        writeFileSync(join(codexHome, 'session_index.jsonl'), [
            JSON.stringify({ id: 'index-title-session-id', thread_name: 'old thread title', updated_at: '2026-07-07T01:00:00.000000000Z' }),
            JSON.stringify({ id: 'index-title-session-id', thread_name: 'new thread title', updated_at: '2026-07-07T02:00:00.000000000Z' })
        ].join('\n'))

        expect(listLocalCodexSessionSummaries()[0]?.title).toBe('new thread title')
    })

    it('falls back to the transcript title when session_index is missing', () => {
        useCodexHome()
        writeTranscript('no-index-title.jsonl', 'no-index-title-session-id', [
            sessionMetaLine('no-index-title-session-id'),
            responseUserLine('normal user message')
        ])

        expect(listLocalCodexSessionSummaries()[0]?.title).toBe('normal user message')
    })

    it('falls back to the transcript title when session_index has no matching id', () => {
        useCodexHome()
        writeTranscript('index-miss-title.jsonl', 'index-miss-title-session-id', [
            sessionMetaLine('index-miss-title-session-id'),
            responseUserLine('normal user message')
        ])
        writeFileSync(join(codexHome, 'session_index.jsonl'), [
            JSON.stringify({ id: 'other-session-id', thread_name: 'unrelated title', updated_at: '2026-07-07T03:00:00.000000000Z' })
        ].join('\n'))

        expect(listLocalCodexSessionSummaries()[0]?.title).toBe('normal user message')
    })

    it('keeps event_msg user messages that only look like injected context', async () => {
        useCodexHome()
        writeTranscript('event-injected.jsonl', 'event-injected-session-id', [
            sessionMetaLine('event-injected-session-id'),
            eventUserLine('# AGENTS.md instructions for /repo')
        ])

        const messages = await importMessages('event-injected-session-id')

        expect(messages).toHaveLength(1)
        expect(messages[0]).toEqual({
            role: 'user',
            content: { type: 'text', text: '# AGENTS.md instructions for /repo' },
            meta: { sentFrom: 'cli' }
        })
    })

    it('keeps a response_item user prompt with an unclosed environment_context block', async () => {
        useCodexHome()
        writeTranscript('unclosed-env.jsonl', 'unclosed-env-session-id', [
            sessionMetaLine('unclosed-env-session-id'),
            responseUserLine('<environment_context>\n<current_date>2026-07-07</current_date>')
        ])

        const messages = await importMessages('unclosed-env-session-id')

        expect(messages).toHaveLength(1)
        expect(messages[0]).toMatchObject({
            role: 'user',
            content: { type: 'text', text: expect.stringContaining('<environment_context>') }
        })
    })
})
