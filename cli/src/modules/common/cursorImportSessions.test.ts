import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

// Exercise the production bun:sqlite implementation against temporary Cursor homes.
const scenario = `
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { prepareCursorImportOnDisk, rollbackCursorLegacyResume } from './cursorImportSessions'

const home = mkdtempSync(join(tmpdir(), 'hapi-cursor-import-test-'))
try {
    const uuid = 'test-session'
    const workspacePath = join(home, 'workspace')
    const mode = process.argv[1]
    const requestedPath = mode === 'relative' ? 'workspace' : workspacePath
    const drawer = createHash('md5').update(requestedPath).digest('hex')
    const legacy = join(home, '.cursor', 'chats', drawer, uuid)
    const destination = join(home, '.cursor', 'acp-sessions', uuid)
    mkdirSync(legacy, { recursive: true })
    mkdirSync(join(home, '.local', 'bin'), { recursive: true })
    writeFileSync(join(home, '.local', 'bin', 'agent'), '')
    const source = join(legacy, 'store.db')
    const db = new Database(source, { create: true })
    db.exec("CREATE TABLE blobs (data TEXT); INSERT INTO blobs VALUES ('synthetic history')")
    db.close()
    const original = readFileSync(source)
    if (mode === 'symlink') {
        renameSync(source, join(home, 'unrelated.db'))
        symlinkSync(join(home, 'unrelated.db'), source)
    }
    if (mode === 'symlink-drawer') {
        const originalDrawer = join(home, '.cursor', 'chats', drawer)
        renameSync(originalDrawer, join(home, 'unrelated-drawer'))
        symlinkSync(join(home, 'unrelated-drawer'), originalDrawer, 'dir')
    }
    if (mode === 'existing') {
        mkdirSync(destination, { recursive: true })
        writeFileSync(join(destination, 'store.db'), 'unrelated')
    }
    const params = {
        sessionId: mode === 'wrong-replay-id' ? 'unrelated' : uuid,
        update: {
            sessionUpdate: mode === 'config' ? 'config_option_update' : 'user_message_chunk',
            content: { type: 'text', text: mode === 'empty' ? ' ' : 'synthetic history' }
        }
    }
    let now = 1_000
    const deadlineAt = now + 8_000
    const attemptId = randomUUID()
    let links = 0
    const run = (id, hapiSessionId = 'hub-thread') => prepareCursorImportOnDisk({
        uuid, home, workspacePath: mode === 'drawer' ? home : requestedPath,
        knownMessageCount: mode === 'shrunken' ? 1000 : 10,
        attemptId: id,
        hapiSessionId,
        deadlineAt,
        deps: {
            now: () => now,
            tmpDir: () => home,
            link: (from, to) => {
                if (mode === 'second-link' && ++links === 2) throw new Error('second link failed')
                if (mode === 'expire-while-linking' && ++links === 2) now = deadlineAt
                linkSync(from, to)
            },
            createProbe: () => ({
                start() {}, async stop() {}, async initialize() { return { ok: true } },
                async loadSession() {
                    if (mode === 'expire-after-replay') now = deadlineAt
                    return { response: { ok: true } }
                },
                clearNotifications() {},
                getNotifications() { return [{ method: 'session/update', params }] }
            })
        }
    })
    const result = await run(attemptId)
    let rolledBack
    let retry
    if (mode === 'rollback' || mode === 'wrong-attempt' || mode === 'changed-copy' || mode === 'foreign-file') {
        if (mode === 'changed-copy') writeFileSync(join(destination, 'store.db'), 'new contents')
        if (mode === 'foreign-file') writeFileSync(join(destination, 'store.db-wal'), 'native sidecar')
        rolledBack = rollbackCursorLegacyResume(mode === 'wrong-attempt' ? randomUUID() : attemptId)
        if (mode === 'rollback') retry = await run(randomUUID())
    }
    if (mode === 'lost-ack' || mode === 'wrong-session' || mode === 'changed-after-lost-ack') {
        if (mode === 'changed-after-lost-ack') writeFileSync(join(destination, 'store.db'), 'new contents')
        retry = await run(randomUUID(), mode === 'wrong-session' ? 'other-thread' : 'hub-thread')
    }
    const placed = existsSync(join(destination, 'store.db')) ? readFileSync(join(destination, 'store.db')) : null
    console.log(JSON.stringify({
        result, originalPreserved: original.equals(readFileSync(source)),
        copyMatches: placed?.equals(original) ?? false, existingPreserved: placed?.toString() === 'unrelated',
        destinationExists: existsSync(destination), rolledBack, retry
    }))
} finally {
    rmSync(home, { recursive: true, force: true })
}
`

describe('legacy resume on the owning Cursor runner', () => {
    function run(mode: string) {
        const child = spawnSync('bun', ['-e', scenario, mode], { cwd: __dirname, encoding: 'utf8' })
        expect(child.status, child.stderr).toBe(0)
        return JSON.parse(child.stdout.trim())
    }

    it('copies the verified snapshot and retains the original', () => {
        expect(run('valid')).toMatchObject({
            result: { success: true, sourceFormat: 'legacy', verifiedLegacyCopy: true },
            originalPreserved: true, copyMatches: true
        })
    })

    it('reconciles an unchanged pending copy on the next request from the same legacy session', () => {
        expect(run('lost-ack')).toMatchObject({
            result: { success: true }, retry: { success: true }, originalPreserved: true, copyMatches: true
        })
    })

    it.each(['wrong-session', 'changed-after-lost-ack'])('retains an unconfirmed copy on %s', (mode) => {
        expect(run(mode)).toMatchObject({
            result: { success: true }, retry: { success: false, reason: 'target_already_exists' },
            destinationExists: true, originalPreserved: true
        })
    })

    it.each(['drawer', 'relative', 'symlink', 'symlink-drawer', 'empty', 'config', 'wrong-replay-id', 'shrunken'])('refuses %s', (mode) => {
        expect(run(mode)).toMatchObject({
            result: { success: false }, originalPreserved: true, destinationExists: false
        })
    })

    it('can prepare again after rolling back the exact rejected attempt', () => {
        expect(run('rollback')).toMatchObject({
            result: { success: true, preparedAttemptId: expect.any(String) },
            rolledBack: true, retry: { success: true },
            originalPreserved: true, copyMatches: true
        })
    })

    it.each(['wrong-attempt', 'changed-copy', 'foreign-file'])('preserves the destination for %s', mode => {
        expect(run(mode)).toMatchObject({ rolledBack: false, originalPreserved: true, destinationExists: true })
    })

    it('removes its partial links after the second link fails', () => {
        expect(run('second-link')).toMatchObject({
            result: { success: false, reason: 'internal_error' },
            originalPreserved: true, destinationExists: false
        })
    })

    it.each(['expire-after-replay', 'expire-while-linking'])('leaves no ACP copy when the deadline passes (%s)', mode => {
        expect(run(mode)).toMatchObject({
            result: { success: false, reason: 'verify_timeout' },
            originalPreserved: true, destinationExists: false
        })
    })

    it('refuses to select or overwrite an existing destination', () => {
        expect(run('existing')).toMatchObject({
            result: { success: false, reason: 'target_already_exists' },
            originalPreserved: true, existingPreserved: true
        })
    })
})
