/**
 * Cursor session import discovery + prepare for machine RPC.
 * Hub must not scan its own ~/.cursor; runner owns on-disk cursor state.
 */
import { Database } from 'bun:sqlite'
import { createHash } from 'node:crypto'
import {
    chmodSync,
    constants,
    createReadStream,
    copyFileSync,
    existsSync,
    linkSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    rmdirSync,
    statSync,
    unlinkSync,
    writeFileSync,
    type BigIntStats
} from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'

import { isObject } from '@hapi/protocol'
import type { PrepareCursorImportRpcResponse } from '@hapi/protocol/apiTypes'
import { AcpVerifyProbe, type AcpProbeOptions } from '@/cursor/acpVerifyProbe'

const CURSOR_SESSION_ID_RE = /^[A-Za-z0-9_.-]+$/
const AUTH_FILES = ['cli-config.json', 'agent-cli-state.json', 'acp-config.json']
const DEFAULT_INIT_TIMEOUT_MS = 20_000
const DEFAULT_LOAD_TIMEOUT_MS = 30_000
const DEFAULT_REPLAY_DRAIN_MS = 1_500
const DEFAULT_VERIFY_TIMEOUT_MS = 60_000
const DEFAULT_LIST_LIMIT = 500

export type CursorImportSourceFormat = 'legacy' | 'acp'

export type CursorImportRefusalReason =
    | 'verify_load_failed'
    | 'missing_on_disk_store'
    | 'target_already_exists'
    | 'already_imported'
    | 'agent_binary_not_found'
    | 'verify_timeout'
    | 'corrupted_store'
    | 'ambiguous_legacy_store'
    | 'internal_error'

export interface LegacyStoreCandidate {
    workspaceHash: string
    storeDbPath: string
    sizeBytes: number
    mtimeMs: number
}

export interface CursorImportableSessionSummary {
    id: string
    title: string
    firstUserMessage?: string | null
    workspacePath?: string | null
    storeDbPath: string
    sourceFormat: CursorImportSourceFormat
    modifiedAt: number
    sizeBytes: number
    alreadyImportedHapiSessionId?: string | null
}

export interface CursorImportSessionsDeps {
    homeDir?: () => string
    hostName?: () => string
    tmpDir?: () => string
    now?: () => number
    createProbe?: (env: NodeJS.ProcessEnv, agentLookupHome: string) => AcpVerifyProbe
    verifyTimeoutMs?: number
    link?: typeof linkSync
    logger?: {
        debug: (msg: string, ctx?: unknown) => void
        info: (msg: string, ctx?: unknown) => void
        warn: (msg: string, ctx?: unknown) => void
        error: (msg: string, ctx?: unknown) => void
    }
}

function noopLogger(): NonNullable<CursorImportSessionsDeps['logger']> {
    return { debug() {}, info() {}, warn() {}, error() {} }
}

function decodeMetaValue(value: string): Record<string, unknown> | null {
    if (value.startsWith('{')) {
        try { return JSON.parse(value) as Record<string, unknown> } catch {}
    }
    if (/^[0-9a-fA-F]+$/.test(value) && value.length % 2 === 0) {
        try {
            const buf = Buffer.from(value, 'hex')
            const text = buf.toString('utf8')
            if (text.startsWith('{')) {
                return JSON.parse(text) as Record<string, unknown>
            }
        } catch {}
    }
    return null
}

export function listLegacyChatStoreCandidates(cursorSessionId: string, home: string): LegacyStoreCandidate[] {
    if (!CURSOR_SESSION_ID_RE.test(cursorSessionId) || cursorSessionId === '.' || cursorSessionId === '..') {
        return []
    }
    const chatsRoot = join(home, '.cursor', 'chats')
    if (!existsSync(chatsRoot)) return []
    let entries: string[]
    try {
        entries = readdirSync(chatsRoot)
    } catch {
        return []
    }
    const candidates: LegacyStoreCandidate[] = []
    for (const wsh of entries) {
        const candidate = join(chatsRoot, wsh, cursorSessionId, 'store.db')
        try {
            const st = statSync(candidate)
            if (st.isFile()) {
                candidates.push({
                    workspaceHash: wsh,
                    storeDbPath: candidate,
                    sizeBytes: st.size,
                    mtimeMs: st.mtimeMs
                })
            }
        } catch {
            // not in this wsh; keep scanning
        }
    }
    return candidates
}

export function readLegacyMetaLastUsedModel(storeDbPath: string): { name?: string; lastUsedModel?: string } | null {
    let metaDb: Database | null = null
    try {
        metaDb = new Database(storeDbPath, { readonly: true })
        const row = metaDb.prepare('SELECT cast(value as TEXT) as v FROM meta LIMIT 1').get() as { v?: string } | undefined
        if (!row?.v) return null
        const decoded = decodeMetaValue(row.v)
        if (!decoded) return null
        return {
            name: typeof decoded.name === 'string' ? decoded.name : undefined,
            lastUsedModel: typeof decoded.lastUsedModel === 'string' && decoded.lastUsedModel.trim().length > 0
                ? decoded.lastUsedModel.trim()
                : undefined
        }
    } catch {
        return null
    } finally {
        try { metaDb?.close() } catch {}
    }
}

export function checkpointLegacySqliteStore(storeDbPath: string): void {
    const db = new Database(storeDbPath, { readwrite: true })
    try {
        const row = db.query('PRAGMA wal_checkpoint(TRUNCATE)').get() as { busy?: number; log?: number; checkpointed?: number } | undefined
        if (row?.busy === 1) {
            throw new Error('wal_checkpoint reported busy=1 - another connection has the legacy store open; refusing to copy partial WAL')
        }
        if (typeof row?.log === 'number' && row.log !== -1 && row.log !== row.checkpointed) {
            throw new Error(`wal_checkpoint did not fully apply: log=${row.log}, checkpointed=${row.checkpointed}`)
        }
    } finally {
        db.close()
    }
}

function reverseLookupWorkspacePath(workspaceHash: string, candidatePaths: string[]): string | null {
    for (const path of candidatePaths) {
        if (createHash('md5').update(path).digest('hex') === workspaceHash) {
            return path
        }
    }
    return null
}

function readAcpMetaJson(metaPath: string): { schemaVersion?: number; cwd?: string; title?: string } | null {
    try {
        const raw = readFileSync(metaPath, 'utf-8')
        const parsed = JSON.parse(raw) as Record<string, unknown>
        return {
            schemaVersion: typeof parsed.schemaVersion === 'number' ? parsed.schemaVersion : undefined,
            cwd: typeof parsed.cwd === 'string' ? parsed.cwd : undefined,
            title: typeof parsed.title === 'string' ? parsed.title : undefined
        }
    } catch {
        return null
    }
}

function sanityCheckStore(storeDbPath: string): { ok: true } | { ok: false; message: string } {
    let db: Database | null = null
    try {
        db = new Database(storeDbPath, { readonly: true })
        db.query("SELECT name FROM sqlite_master WHERE type='table' LIMIT 1").get()
        return { ok: true }
    } catch (err) {
        return { ok: false, message: err instanceof Error ? err.message : String(err) }
    } finally {
        try { db?.close() } catch {}
    }
}

function readMetaTitleSafe(storeDbPath: string): string | null {
    const meta = readLegacyMetaLastUsedModel(storeDbPath)
    return meta?.name?.trim() ? meta.name.trim() : null
}

function summarizeSession(args: {
    uuid: string
    storeDbPath: string
    sourceFormat: CursorImportSourceFormat
    workspacePath: string | null
    title: string | null
    sizeBytes: number
    mtimeMs: number
}): CursorImportableSessionSummary {
    const fallbackTitle = args.title ?? `cursor:${args.uuid.slice(0, 8)}`
    return {
        id: args.uuid,
        title: fallbackTitle,
        firstUserMessage: null,
        workspacePath: args.workspacePath,
        storeDbPath: args.storeDbPath,
        sourceFormat: args.sourceFormat,
        modifiedAt: args.mtimeMs,
        sizeBytes: args.sizeBytes,
        alreadyImportedHapiSessionId: null
    }
}

export function listCursorImportableSessionsOnDisk(options: {
    home: string
    candidateWorkspacePaths?: string[]
    limit?: number
}): CursorImportableSessionSummary[] {
    const home = options.home
    const limit = options.limit ?? DEFAULT_LIST_LIMIT
    const candidateWorkspacePaths = options.candidateWorkspacePaths ?? []
    const byUuid = new Map<string, CursorImportableSessionSummary>()

    const acpRoot = join(home, '.cursor', 'acp-sessions')
    if (existsSync(acpRoot)) {
        let entries: string[] = []
        try {
            entries = readdirSync(acpRoot)
        } catch {
            entries = []
        }
        for (const uuid of entries) {
            if (!CURSOR_SESSION_ID_RE.test(uuid) || uuid === '.' || uuid === '..') continue
            const sessionDir = join(acpRoot, uuid)
            const storeDbPath = join(sessionDir, 'store.db')
            const metaPath = join(sessionDir, 'meta.json')
            let stStore
            try {
                stStore = statSync(storeDbPath)
                if (!stStore.isFile()) continue
            } catch {
                continue
            }
            const meta = readAcpMetaJson(metaPath)
            const title = meta?.title ?? readMetaTitleSafe(storeDbPath)
            const workspacePath = meta?.cwd ?? null
            byUuid.set(uuid, summarizeSession({
                uuid,
                storeDbPath,
                sourceFormat: 'acp',
                workspacePath,
                title,
                sizeBytes: stStore.size,
                mtimeMs: stStore.mtimeMs
            }))
        }
    }

    const chatsRoot = join(home, '.cursor', 'chats')
    if (existsSync(chatsRoot)) {
        let wshEntries: string[] = []
        try {
            wshEntries = readdirSync(chatsRoot)
        } catch {
            wshEntries = []
        }
        for (const wsh of wshEntries) {
            const wshDir = join(chatsRoot, wsh)
            let wshStat
            try {
                wshStat = statSync(wshDir)
            } catch {
                continue
            }
            if (!wshStat.isDirectory()) continue
            let uuidEntries: string[] = []
            try {
                uuidEntries = readdirSync(wshDir)
            } catch {
                continue
            }
            for (const uuid of uuidEntries) {
                if (!CURSOR_SESSION_ID_RE.test(uuid) || uuid === '.' || uuid === '..') continue
                if (byUuid.has(uuid)) continue
                const storeDbPath = join(wshDir, uuid, 'store.db')
                let st
                try {
                    st = statSync(storeDbPath)
                    if (!st.isFile()) continue
                } catch {
                    continue
                }
                const title = readMetaTitleSafe(storeDbPath)
                const workspacePath = reverseLookupWorkspacePath(wsh, candidateWorkspacePaths)
                byUuid.set(uuid, summarizeSession({
                    uuid,
                    storeDbPath,
                    sourceFormat: 'legacy',
                    workspacePath,
                    title,
                    sizeBytes: st.size,
                    mtimeMs: st.mtimeMs
                }))
            }
        }
    }

    return Array.from(byUuid.values())
        .filter((session) => Boolean(session.workspacePath?.trim()))
        .sort((a, b) => b.modifiedAt - a.modifiedAt)
        .slice(0, limit)
}

function rmtreeSafe(path: string): void {
    try {
        rmSync(path, { recursive: true, force: true })
    } catch {
        // best-effort
    }
}

// Inspect components below the runner home, including dangling symlinks.
function hasStoreSymlink(home: string, source: string, destination: string): boolean {
    const paths = [source, source + '-wal', source + '-shm', source + '-journal', destination]
    return paths.some(path => {
        for (let p = path; relative(home, p); p = dirname(p)) {
            if (lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink()) return true
        }
        return false
    })
}

async function hashStore(path: string): Promise<string> {
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(path)) hash.update(chunk)
    return hash.digest('hex')
}

async function verifyCursorStore(args: {
    uuid: string
    storeDbPath: string
    cwd: string
    sourceHome: string
    knownMessageCount?: number
    deadlineAt?: number
    deps: CursorImportSessionsDeps
}): Promise<{ kind: 'ok'; verifiedStoreHash?: string } | { kind: 'init_failed'; message: string } | { kind: 'load_failed'; message: string } | { kind: 'timeout'; message: string } | { kind: 'spawn_failed'; message: string }> {
    const tmpDir = args.deps.tmpDir ?? (() => tmpdir())
    const now = args.deps.now ?? (() => performance.now())
    const verifyTimeoutMs = args.deps.verifyTimeoutMs ?? DEFAULT_VERIFY_TIMEOUT_MS
    const cutoff = args.deadlineAt ?? Infinity
    const timeout = { kind: 'timeout', message: 'Cursor import verification deadline expired' } as const
    const tmpRoot = mkdtempSync(join(tmpDir(), `hapi-cursor-import-verify-${args.uuid.slice(0, 8)}-`))
    const fakeAcpSessionDir = join(tmpRoot, '.cursor', 'acp-sessions', args.uuid)
    try {
        mkdirSync(fakeAcpSessionDir, { recursive: true })
        const probeStore = join(fakeAcpSessionDir, 'store.db')
        copyFileSync(args.storeDbPath, probeStore)
        let verifiedStoreHash: string | undefined
        if (args.knownMessageCount !== undefined) {
            // Apply the same shrunken-store sanity floor as the hub migrator.
            const db = new Database(probeStore, { readonly: true })
            try {
                const { n } = db.query('SELECT COUNT(*) AS n FROM blobs').get() as { n: number }
                const minimum = args.knownMessageCount > 100 ? Math.floor(args.knownMessageCount / 4) : 1
                if (n < minimum) return { kind: 'load_failed', message: 'Insufficient blobs for known session history' }
            } catch {
                return { kind: 'load_failed', message: 'Could not verify Cursor store history' }
            } finally {
                db.close()
            }
            verifiedStoreHash = await hashStore(probeStore)
        }
        writeFileSync(
            join(fakeAcpSessionDir, 'meta.json'),
            JSON.stringify({ schemaVersion: 1, cwd: args.cwd })
        )
        const realCursor = join(args.sourceHome, '.cursor')
        const fakeCursor = join(tmpRoot, '.cursor')
        for (const f of AUTH_FILES) {
            const src = join(realCursor, f)
            if (existsSync(src)) {
                try { copyFileSync(src, join(fakeCursor, f)) } catch {}
            }
        }

        const env: NodeJS.ProcessEnv = {
            ...process.env,
            HOME: tmpRoot,
            HAPI_HOME: tmpRoot,
            NO_COLOR: '1'
        }
        if (process.platform === 'win32') {
            env.USERPROFILE = tmpRoot
            const driveMatch = /^[A-Za-z]:/.exec(tmpRoot)
            if (driveMatch) {
                env.HOMEDRIVE = driveMatch[0]
                env.HOMEPATH = tmpRoot.slice(2)
            } else {
                env.HOMEDRIVE = ''
                env.HOMEPATH = tmpRoot
            }
        }

        const probeFactory = args.deps.createProbe ?? ((probeEnv: NodeJS.ProcessEnv, agentLookupHome: string): AcpVerifyProbe => {
            const opts: AcpProbeOptions = {
                env: probeEnv,
                hapiHome: tmpRoot,
                agentLookupHome,
                timeoutMs: DEFAULT_INIT_TIMEOUT_MS
            }
            return new AcpVerifyProbe(opts)
        })
        if (now() >= cutoff) return timeout
        const probe = probeFactory(env, args.sourceHome)

        try {
            try {
                probe.start()
            } catch (err) {
                const msg = err instanceof Error ? err.message : String(err)
                return { kind: 'spawn_failed', message: msg }
            }
            const deadline = Math.min(now() + verifyTimeoutMs, cutoff)
            const initTimeout = Math.max(1, Math.min(DEFAULT_INIT_TIMEOUT_MS, deadline - now()))
            const initResp = await probe.initialize(initTimeout)
            if (!initResp.ok) {
                const msg = initResp.error.message
                if (/^timeout /.test(msg)) return { kind: 'timeout', message: msg }
                return { kind: 'init_failed', message: msg }
            }
            const remaining = deadline - now()
            if (remaining <= 0) return timeout
            const replayDrain = args.deadlineAt === undefined
                ? DEFAULT_REPLAY_DRAIN_MS
                : Math.min(DEFAULT_REPLAY_DRAIN_MS, Math.floor(remaining / 2))
            const loadTimeout = Math.max(1, Math.min(DEFAULT_LOAD_TIMEOUT_MS, remaining))
                - (args.deadlineAt === undefined ? 0 : replayDrain)
            if (verifiedStoreHash) probe.clearNotifications()
            const loadOut = await probe.loadSession(
                { sessionId: args.uuid, cwd: args.cwd, mcpServers: [] },
                replayDrain,
                loadTimeout
            )
            if (now() >= cutoff) return timeout
            if (!loadOut.response.ok) {
                const msg = loadOut.response.error.message
                if (/^timeout /.test(msg)) return { kind: 'timeout', message: msg }
                return { kind: 'load_failed', message: msg }
            }
            if (verifiedStoreHash && !probe.getNotifications().some(({ method, params }) => {
                if (method !== 'session/update' || params.sessionId !== args.uuid) return false
                const update = params.update as { sessionUpdate?: string; content?: { type?: string; text?: unknown } } | undefined
                return (update?.sessionUpdate === 'user_message_chunk' || update?.sessionUpdate === 'agent_message_chunk')
                    && update.content?.type === 'text' && typeof update.content.text === 'string' && !!update.content.text.trim()
            })) {
                return { kind: 'load_failed', message: 'No conversation text replayed for the requested Cursor session' }
            }
            return { kind: 'ok', verifiedStoreHash }
        } finally {
            await probe.stop()
        }
    } finally {
        rmtreeSafe(tmpRoot)
    }
}

function findAgentBinary(home: string): string | null {
    const windows = process.platform === 'win32'
    const extensions = windows
        ? (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)
        : ['']
    const dirs = [
        ...(process.env.PATH ?? '').split(windows ? ';' : ':').filter(Boolean),
        join(home, '.local', 'bin'),
        join(home, '.npm-global', 'bin')
    ]
    for (const dir of dirs) {
        for (const extension of extensions) {
            const candidate = join(dir, `agent${extension.toLowerCase()}`)
            if (existsSync(candidate)) return candidate
        }
    }
    return null
}

type SqliteStoreFileFp = { exists: true; mtimeMs: number; size: number } | { exists: false }

function fpOfSqliteSibling(p: string): SqliteStoreFileFp {
    try {
        const st = statSync(p)
        return { exists: true, mtimeMs: st.mtimeMs, size: st.size }
    } catch {
        return { exists: false }
    }
}

function fpEqualSqliteSibling(a: SqliteStoreFileFp, b: SqliteStoreFileFp): boolean {
    if (!a.exists && !b.exists) return true
    if (!a.exists || !b.exists) return false
    return a.mtimeMs === b.mtimeMs && a.size === b.size
}

function fingerprintSqliteStoreFamily(storeDbPath: string): {
    main: SqliteStoreFileFp
    wal: SqliteStoreFileFp
    shm: SqliteStoreFileFp
} {
    return {
        main: fpOfSqliteSibling(storeDbPath),
        wal: fpOfSqliteSibling(`${storeDbPath}-wal`),
        shm: fpOfSqliteSibling(`${storeDbPath}-shm`)
    }
}

function prepareLegacyStoreForImport(storeDbPath: string): { ok: true; fingerprint: ReturnType<typeof fingerprintSqliteStoreFamily> } | { ok: false; message: string } {
    try {
        checkpointLegacySqliteStore(storeDbPath)
    } catch (err) {
        return {
            ok: false,
            message: `wal_checkpoint failed before import: ${err instanceof Error ? err.message : String(err)}`
        }
    }
    try {
        const walSt = statSync(`${storeDbPath}-wal`)
        if (walSt.size > 0) {
            return {
                ok: false,
                message: 'store.db-wal grew between checkpoint and copy; retry after Cursor exits'
            }
        }
    } catch (err) {
        const code = (err as NodeJS.ErrnoException).code
        if (code !== 'ENOENT') {
            return {
                ok: false,
                message: `could not stat store.db-wal post-checkpoint: ${err instanceof Error ? err.message : String(err)}`
            }
        }
    }
    return { ok: true, fingerprint: fingerprintSqliteStoreFamily(storeDbPath) }
}

type OwnedPath = { path: string; identity: BigIntStats }
type LegacyResumeCopy = { home: string; directory: OwnedPath; files: OwnedPath[]; intent?: OwnedPath }

const legacyResumeCopies = new Map<string, LegacyResumeCopy>()
const LEGACY_RESUME_MARKER = '.hapi-legacy-preparation.json'

function pathIdentity(identity: BigIntStats): string {
    return `${identity.dev}:${identity.ino}`
}

function fileIdentity(identity: BigIntStats, includeCtime: boolean): string {
    const linked = `${pathIdentity(identity)}:${identity.size}:${identity.mtimeNs}`
    return includeCtime ? `${linked}:${identity.ctimeNs}` : linked
}

function legacyResumeIntentPath(destination: string): string {
    return join(dirname(destination), `.hapi-legacy-${basename(destination)}.json`)
}

function readLegacyResumeRecord(path: string, hapiSessionId: string, attemptId: string) {
    const identity = lstatSync(path, { bigint: true, throwIfNoEntry: false })
    if (!identity?.isFile() || identity.size > 4096n) return undefined
    const record: unknown = JSON.parse(readFileSync(path, 'utf8'))
    if (!isObject(record) || record.hapiSessionId !== hapiSessionId
        || typeof record.attemptId !== 'string' || record.attemptId === attemptId) return undefined
    return { file: { path, identity }, record, attemptId: record.attemptId }
}

function reconcileLegacyResumeCopy(home: string, destination: string, hapiSessionId: string, attemptId: string): boolean {
    const marker = join(destination, LEGACY_RESUME_MARKER)
    const intentPath = legacyResumeIntentPath(destination)
    try {
        if (hasStoreSymlink(home, destination, destination)) return false
        const intent = readLegacyResumeRecord(intentPath, hapiSessionId, attemptId)
        if (lstatSync(intentPath, { throwIfNoEntry: false }) && !intent) return false
        const identity = lstatSync(destination, { bigint: true, throwIfNoEntry: false })
        if (!identity) {
            // Publication can stop after writing the intent and before mkdir.
            if (!intent || !matchesOwnedFile(intent.file, true)) return false
            unlinkSync(intent.file.path)
            return true
        }
        if (!identity.isDirectory()) return false
        const directory = { path: destination, identity }
        const owner = readLegacyResumeRecord(marker, hapiSessionId, attemptId)
        if (!owner) {
            // Before the internal marker is linked, the implementation cannot
            // have published any data. rmdir refuses a nonempty directory.
            return !!intent && removeLegacyResumeCopy({ home, directory, files: [], intent: intent.file }, true)
        }
        if (pathIdentity(identity) !== owner.record.directory
            || (intent && intent.attemptId !== owner.attemptId)) return false
        const files: OwnedPath[] = []
        for (const name of ['meta.json', 'store.db']) {
            const path = join(destination, name)
            const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false })
            if (!stat && owner.record.partial === true) continue
            if (!stat?.isFile() || fileIdentity(stat, owner.record.partial !== true) !== owner.record[name]) return false
            files.push({ path, identity: stat })
        }
        files.push(owner.file)
        if (!removeLegacyResumeCopy({ home, directory, files, intent: intent?.file }, true)) return false
        legacyResumeCopies.delete(owner.attemptId)
        return true
    } catch {
        return false
    }
}

function samePathIdentity(current: BigIntStats, original: BigIntStats): boolean {
    return current.dev === original.dev && current.ino === original.ino
}

function sameLinkedFile(current: BigIntStats, original: BigIntStats): boolean {
    return current.isFile() && samePathIdentity(current, original)
        && current.size === original.size && current.mtimeNs === original.mtimeNs
}

function matchesOwnedFile(owned: OwnedPath, complete: boolean): boolean {
    const current = lstatSync(owned.path, { bigint: true, throwIfNoEntry: false })
    return !!current && sameLinkedFile(current, owned.identity) && (!complete || current.ctimeNs === owned.identity.ctimeNs)
}

function removeLegacyResumeCopy(copy: LegacyResumeCopy, complete: boolean): boolean {
    try {
        if (hasStoreSymlink(copy.home, copy.directory.path, copy.directory.path)) return false
        const directory = lstatSync(copy.directory.path, { bigint: true, throwIfNoEntry: false })
        if (!directory?.isDirectory() || !samePathIdentity(directory, copy.directory.identity)) return false
        // A complete copy can have become native. Leave it alone if it has changed
        // or if Cursor has added any files, including SQLite sidecars.
        if (complete && (
            readdirSync(copy.directory.path).length !== copy.files.length
            || !copy.files.every(file => matchesOwnedFile(file, true))
        )) return false
        for (const file of copy.files) {
            if (matchesOwnedFile(file, complete)) unlinkSync(file.path)
        }
        const after = lstatSync(copy.directory.path, { bigint: true, throwIfNoEntry: false })
        if (!after?.isDirectory() || !samePathIdentity(after, copy.directory.identity)) return false
        rmdirSync(copy.directory.path)
        if (copy.intent && matchesOwnedFile(copy.intent, complete)) unlinkSync(copy.intent.path)
        return true
    } catch {
        return false
    }
}

export function rollbackCursorLegacyResume(attemptId: string): boolean {
    const copy = legacyResumeCopies.get(attemptId)
    if (!copy) return false
    if (!removeLegacyResumeCopy(copy, true)) return false
    legacyResumeCopies.delete(attemptId)
    return true
}

export async function prepareCursorImportOnDisk(options: {
    uuid: string
    workspacePath?: string | null
    knownMessageCount?: number
    attemptId?: string
    hapiSessionId?: string
    deadlineAt?: number
    home: string
    deps?: CursorImportSessionsDeps
}): Promise<PrepareCursorImportRpcResponse> {
    const deps = options.deps ?? {}
    const now = deps.now ?? (() => performance.now())
    const hostNameFn = deps.hostName ?? (() => process.env.HAPI_HOSTNAME?.trim() || hostname())
    const log = deps.logger ?? noopLogger()
    const start = now()

    const failure = (reason: CursorImportRefusalReason, message: string): PrepareCursorImportRpcResponse => ({
        success: false,
        uuid: options.uuid,
        reason,
        message,
        durationMs: now() - start
    })
    const expired = () => options.deadlineAt !== undefined && now() >= options.deadlineAt
    const timeout = () => failure('verify_timeout', 'Cursor legacy preparation deadline expired')

    if (expired()) return timeout()
    if (!CURSOR_SESSION_ID_RE.test(options.uuid) || options.uuid === '.' || options.uuid === '..') {
        return failure('missing_on_disk_store', `cursor uuid '${options.uuid}' fails basename validation`)
    }

    const acpSessionDir = join(options.home, '.cursor', 'acp-sessions', options.uuid)
    const acpStorePath = join(acpSessionDir, 'store.db')
    const acpMetaPath = join(acpSessionDir, 'meta.json')
    let sourceFormat: CursorImportSourceFormat
    let sourceStorePath: string
    let resolvedWorkspacePath: string | null = options.workspacePath ?? null
    const strict = options.knownMessageCount !== undefined
    if (strict && (!resolvedWorkspacePath || !isAbsolute(resolvedWorkspacePath))) {
        return failure('ambiguous_legacy_store', 'Legacy resume requires the recorded workspace path')
    }
    if (!strict && existsSync(acpStorePath)) {
        sourceFormat = 'acp'
        sourceStorePath = acpStorePath
        if (!resolvedWorkspacePath) {
            const meta = readAcpMetaJson(acpMetaPath)
            resolvedWorkspacePath = meta?.cwd ?? null
        }
    } else {
        const legacy = listLegacyChatStoreCandidates(options.uuid, options.home)
        if (legacy.length === 0) {
            return failure('missing_on_disk_store', `~/.cursor/{chats,acp-sessions} contains no store.db for uuid ${options.uuid} (looked under ${options.home})`)
        }
        if (legacy.length > 1 && !resolvedWorkspacePath) {
            const summary = legacy.map((c) => `${c.workspaceHash} (size=${c.sizeBytes}, mtimeMs=${c.mtimeMs})`).join('; ')
            return failure('ambiguous_legacy_store', `cursor session ${options.uuid} exists in ${legacy.length} workspace-hash drawers; resolve by providing workspacePath. Candidates: ${summary}`)
        }
        if (legacy.length === 1 && !strict) {
            sourceFormat = 'legacy'
            sourceStorePath = legacy[0].storeDbPath
        } else {
            const canonicalHash = createHash('md5').update(resolvedWorkspacePath!).digest('hex')
            const picked = legacy.find((c) => c.workspaceHash === canonicalHash)
            if (!picked) {
                const summary = legacy.map((c) => `${c.workspaceHash} (size=${c.sizeBytes}, mtimeMs=${c.mtimeMs})`).join('; ')
                return failure('ambiguous_legacy_store', `cursor session ${options.uuid}: provided workspacePath did not resolve to any of the on-disk drawers. Candidates: ${summary}`)
            }
            sourceFormat = 'legacy'
            sourceStorePath = picked.storeDbPath
        }
    }

    if (!resolvedWorkspacePath?.trim()) {
        return failure(
            'ambiguous_legacy_store',
            `Cursor import (${sourceFormat}) requires workspacePath so the imported HAPI session can be resumed`
        )
    }

    if (strict && hasStoreSymlink(options.home, sourceStorePath, acpSessionDir)) {
        return failure('missing_on_disk_store', 'Legacy resume requires local store paths without symlinks')
    }

    const sanity = sanityCheckStore(sourceStorePath)
    if (!sanity.ok) {
        return failure('corrupted_store', `cursor session ${options.uuid}: ${sanity.message}`)
    }

    if (strict && (existsSync(acpSessionDir) || lstatSync(legacyResumeIntentPath(acpSessionDir), { throwIfNoEntry: false }))) {
        // The Hub only requests strict preparation for this HAPI row while it is
        // still bound to stream-json. Only a matching, unmodified copy is ours.
        if (!options.hapiSessionId || !options.attemptId
            || !reconcileLegacyResumeCopy(options.home, acpSessionDir, options.hapiSessionId, options.attemptId)) {
            return failure('target_already_exists', 'Legacy resume requires a new ACP destination')
        }
    }
    if (sourceFormat === 'legacy' && existsSync(acpSessionDir)) {
        return failure('target_already_exists', `~/.cursor/acp-sessions/${options.uuid}/ already exists; refusing to overwrite`)
    }

    if (!findAgentBinary(options.home)) {
        const pathHint = process.env.PATH ?? ''
        return failure('agent_binary_not_found', `\`agent\` binary not found under ${options.home}/.local/bin, ${options.home}/.npm-global/bin, or PATH (${pathHint.length > 0 ? pathHint : '<empty>'})`)
    }

    let legacyBaseline: ReturnType<typeof fingerprintSqliteStoreFamily> | null = null
    if (sourceFormat === 'legacy') {
        const prepared = prepareLegacyStoreForImport(sourceStorePath)
        if (!prepared.ok) {
            return failure('internal_error', prepared.message)
        }
        legacyBaseline = prepared.fingerprint
    }

    const verifyCwd = resolvedWorkspacePath && resolvedWorkspacePath.length > 0
        ? resolvedWorkspacePath
        : options.home
    const verifyOut = await verifyCursorStore({
        uuid: options.uuid,
        storeDbPath: sourceStorePath,
        cwd: verifyCwd,
        sourceHome: options.home,
        knownMessageCount: options.knownMessageCount,
        deadlineAt: options.deadlineAt,
        deps
    })
    if (expired()) return timeout()
    if (verifyOut.kind === 'spawn_failed') {
        if (/ENOENT|not found|could not be spawned/i.test(verifyOut.message)) {
            return failure('agent_binary_not_found', verifyOut.message)
        }
        return failure('internal_error', `verify-probe spawn failed: ${verifyOut.message}`)
    }
    if (verifyOut.kind === 'init_failed') {
        return failure('verify_load_failed', `agent acp initialize failed: ${verifyOut.message}`)
    }
    if (verifyOut.kind === 'load_failed') {
        return failure('verify_load_failed', `agent acp session/load failed: ${verifyOut.message}`)
    }
    if (verifyOut.kind === 'timeout') {
        return failure('verify_timeout', verifyOut.message)
    }

    let strictTitle: string | null = null
    if (sourceFormat === 'legacy') {
        let stage: string | undefined
        let createdDestination = false
        let ownedCopy: LegacyResumeCopy | undefined
        let intent: OwnedPath | undefined
        try {
            if (strict && hasStoreSymlink(options.home, sourceStorePath, acpSessionDir)) {
                return failure('missing_on_disk_store', 'Cursor store path changed during verification')
            }
            const acpRoot = dirname(acpSessionDir)
            mkdirSync(acpRoot, { recursive: true })
            // Strict resume prepares and checks both files before reserving a
            // destination. Only the two finished files are linked into it.
            if (strict) stage = mkdtempSync(join(acpRoot, '.hapi-import~'))
            const reserveDestination = () => {
                mkdirSync(acpSessionDir, { mode: 0o700 })
                createdDestination = true
            }
            if (!stage) reserveDestination()
            const outputDir = stage ?? acpSessionDir
            const outputStore = join(outputDir, 'store.db')
            copyFileSync(sourceStorePath, outputStore, constants.COPYFILE_EXCL)
            const copyMatchesProbe = !verifyOut.verifiedStoreHash || await hashStore(outputStore) === verifyOut.verifiedStoreHash
            const after = fingerprintSqliteStoreFamily(sourceStorePath)
            if (
                !copyMatchesProbe || !legacyBaseline
                || !fpEqualSqliteSibling(legacyBaseline.main, after.main)
                || !fpEqualSqliteSibling(legacyBaseline.wal, after.wal)
                || !fpEqualSqliteSibling(legacyBaseline.shm, after.shm)
            ) {
                throw new Error('legacy store changed during import; retry after Cursor exits')
            }
            try { chmodSync(outputStore, 0o600) } catch {}
            const titleFromMeta = readMetaTitleSafe(outputStore)
            if (strict) strictTitle = titleFromMeta
            const sidecar: Record<string, unknown> = {
                schemaVersion: 1,
                cwd: resolvedWorkspacePath
            }
            if (titleFromMeta) sidecar.title = titleFromMeta
            const outputMeta = join(outputDir, 'meta.json')
            writeFileSync(outputMeta, JSON.stringify(sidecar), { mode: 0o600, flag: 'wx' })
            if (stage) {
                if (expired()) return timeout()
                const sources = [[outputMeta, acpMetaPath], [outputStore, acpStorePath]].map(([source, path]) => ({
                    source, path, identity: lstatSync(source, { bigint: true })
                }))
                const owner = options.hapiSessionId && options.attemptId
                    ? { hapiSessionId: options.hapiSessionId, attemptId: options.attemptId }
                    : undefined
                if (owner) {
                    // Persist intent before mkdir. A process can only leave an
                    // empty directory until the ownership marker is in place.
                    const stagedIntent = join(stage, 'intent.json')
                    writeFileSync(stagedIntent, JSON.stringify(owner), { mode: 0o600, flag: 'wx' })
                    const path = legacyResumeIntentPath(acpSessionDir)
                    const identity = lstatSync(stagedIntent, { bigint: true })
                    linkSync(stagedIntent, path)
                    intent = { path, identity }
                }
                reserveDestination()
                const directory = { path: acpSessionDir, identity: lstatSync(acpSessionDir, { bigint: true }) }
                ownedCopy = { home: options.home, directory, files: [], intent }
                if (owner) {
                    const stagedMarker = join(stage, LEGACY_RESUME_MARKER)
                    writeFileSync(stagedMarker, JSON.stringify({
                        ...owner, partial: true, directory: pathIdentity(directory.identity),
                        ...Object.fromEntries(sources.map(({ path, identity }) => [basename(path), fileIdentity(identity, false)]))
                    }), { mode: 0o600, flag: 'wx' })
                    const path = join(acpSessionDir, LEGACY_RESUME_MARKER)
                    const identity = lstatSync(stagedMarker, { bigint: true })
                    linkSync(stagedMarker, path)
                    ownedCopy.files.push({ path, identity })
                }
                const link = deps.link ?? linkSync
                for (const { source, path, identity } of sources) {
                    link(source, path)
                    // Remove the marker last so partial rollback stays recoverable.
                    ownedCopy.files.unshift({ path, identity })
                }
                if (expired()) {
                    removeLegacyResumeCopy(ownedCopy, false)
                    return timeout()
                }
            }
        } catch (err) {
            if (!ownedCopy && intent && !createdDestination && matchesOwnedFile(intent, false)) unlinkSync(intent.path)
            if (!createdDestination && (err as NodeJS.ErrnoException).code === 'EEXIST') {
                return failure('target_already_exists', 'ACP destination already exists; refusing to overwrite')
            }
            if (ownedCopy) removeLegacyResumeCopy(ownedCopy, false)
            else if (!strict && createdDestination) rmtreeSafe(acpSessionDir)
            return failure('internal_error', `failed to place ACP session dir: ${err instanceof Error ? err.message : String(err)}`)
        } finally {
            if (stage) rmtreeSafe(stage)
        }
        if (ownedCopy && options.attemptId) {
            try {
                if (expired()) {
                    removeLegacyResumeCopy(ownedCopy, false)
                    return timeout()
                }
                // Removing staging links changes ctime, so record the final identities here.
                ownedCopy.files = ownedCopy.files.map(file => {
                    const identity = lstatSync(file.path, { bigint: true })
                    if (!sameLinkedFile(identity, file.identity)) throw new Error('ACP copy changed during publication')
                    return { path: file.path, identity }
                })
                const attemptId = options.attemptId
                if (ownedCopy.intent) {
                    const { path, identity: initial } = ownedCopy.intent
                    const identity = lstatSync(path, { bigint: true })
                    if (!sameLinkedFile(identity, initial)) throw new Error('ACP copy intent changed during publication')
                    ownedCopy.intent = { path, identity }
                }
                legacyResumeCopies.set(attemptId, ownedCopy)
                setTimeout(() => legacyResumeCopies.delete(attemptId), 60_000).unref()
            } catch {
                removeLegacyResumeCopy(ownedCopy, false)
                return failure('internal_error', 'Could not verify ownership of the prepared ACP copy')
            }
        }
        log.info('[cursor-import] transplanted legacy store to ACP location', { uuid: options.uuid, acpStorePath })
    }

    const title = (strict ? strictTitle : readMetaTitleSafe(join(acpSessionDir, 'store.db')) ?? readMetaTitleSafe(sourceStorePath))
        ?? `cursor:${options.uuid.slice(0, 8)}`
    return {
        success: true,
        uuid: options.uuid,
        sourceFormat,
        ...(strict ? { verifiedLegacyCopy: true as const, preparedAttemptId: options.attemptId } : {}),
        workspacePath: resolvedWorkspacePath,
        title,
        hostName: hostNameFn(),
        durationMs: now() - start
    }
}
