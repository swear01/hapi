import { createHash } from 'node:crypto'
import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { CursorChatStoreStatus } from '@hapi/protocol/apiTypes'

type InspectCursorChatStoreOptions = {
    home: string
    workspacePath: string
    cursorSessionId: string
}

function isSafeCursorSessionId(value: string): boolean {
    return value !== '.'
        && value !== '..'
        && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value)
}

async function isFile(path: string): Promise<boolean> {
    try {
        return (await stat(path)).isFile()
    } catch {
        return false
    }
}

async function findLegacyStores(home: string, cursorSessionId: string): Promise<{ paths: string[]; reliable: boolean }> {
    const chatsRoot = join(home, '.cursor', 'chats')
    let workspaceDrawers: string[]
    try {
        workspaceDrawers = await readdir(chatsRoot)
    } catch (error) {
        return { paths: [], reliable: (error as NodeJS.ErrnoException).code === 'ENOENT' }
    }

    const paths: string[] = []
    let reliable = true
    for (const workspaceDrawer of workspaceDrawers) {
        const candidate = join(chatsRoot, workspaceDrawer, cursorSessionId, 'store.db')
        try {
            if ((await stat(candidate)).isFile()) paths.push(candidate)
        } catch (error) {
            const code = (error as NodeJS.ErrnoException).code
            if (code !== 'ENOENT' && code !== 'ENOTDIR') reliable = false
        }
    }
    return { paths, reliable }
}

/** The database and pending SQLite writes must both be unchanged to reuse a todo baseline. */
export async function fingerprintCursorChatStore(options: InspectCursorChatStoreOptions): Promise<string | null> {
    const { home, workspacePath, cursorSessionId } = options
    if (!isSafeCursorSessionId(cursorSessionId) || !workspacePath) return null

    const acp = join(home, '.cursor', 'acp-sessions', cursorSessionId, 'store.db')
    const legacy = await findLegacyStores(home, cursorSessionId)
    if (!legacy.reliable) return null
    const candidates = [acp, ...legacy.paths.sort()]
    const fingerprint: string[][] = []
    let hasDatabase = false
    for (const path of candidates) {
        for (const suffix of ['', '-wal', '-journal']) {
            try {
                const file = await stat(path + suffix, { bigint: true })
                if (!file.isFile()) return null
                if (!suffix) hasDatabase = true
                fingerprint.push([path + suffix, file.dev, file.ino, file.size, file.mtimeNs, file.ctimeNs].map(String))
            } catch (error) {
                if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return null
            }
        }
    }
    return hasDatabase ? JSON.stringify(fingerprint) : null
}

export async function inspectCursorChatStore(
    options: InspectCursorChatStoreOptions
): Promise<CursorChatStoreStatus> {
    const cursorSessionId = options.cursorSessionId.trim()
    const workspacePath = options.workspacePath
    if (!isSafeCursorSessionId(cursorSessionId) || workspacePath.length === 0) {
        return { onDisk: false, store: null }
    }

    const acpStore = join(
        options.home,
        '.cursor',
        'acp-sessions',
        cursorSessionId,
        'store.db'
    )
    if (await isFile(acpStore)) {
        return { onDisk: true, store: 'acp' }
    }

    const workspaceHash = createHash('md5').update(workspacePath).digest('hex')
    const legacyStore = join(
        options.home,
        '.cursor',
        'chats',
        workspaceHash,
        cursorSessionId,
        'store.db'
    )
    if (await isFile(legacyStore)) {
        return { onDisk: true, store: 'legacy' }
    }

    if ((await findLegacyStores(options.home, cursorSessionId)).paths.length === 1) {
        return { onDisk: true, store: 'legacy' }
    }

    if (await isFile(join(options.home, '.cursor', 'acp-sessions', cursorSessionId, 'meta.json'))) {
        return { onDisk: true, store: 'empty' }
    }

    return { onDisk: false, store: null }
}
