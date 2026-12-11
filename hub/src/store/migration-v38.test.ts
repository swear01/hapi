import { expect, it, spyOn } from 'bun:test'
import { Database } from 'bun:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SCHEMA_VERSION, Store } from '.'

it('adds preferences_json to fcm_devices when upgrading a v37 database', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hapi-push-prefs-v38-migration-'))
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
        const path = join(dir, 'hub.db')
        const seed = new Store(path)
        const pushKey = Buffer.alloc(32, 7).toString('base64')
        seed.fcm.upsertDevice('default', {
            token: 'apns-existing',
            platform: 'ios',
            deviceId: 'iphone-existing',
            pushKey
        })
        seed.close()
        expect(log).not.toHaveBeenCalled()

        const legacy = new Database(path)
        legacy.exec('ALTER TABLE fcm_devices DROP COLUMN preferences_json; PRAGMA user_version = 37;')
        legacy.close()

        const migrated = new Store(path)
        try {
            expect(log.mock.calls).toEqual([
                ['[Store] Migrating database schema from v37 to v42...'],
                ['[Store] Database schema migration complete (v37 to v42).']
            ])
            const internalDb = (migrated as unknown as { db: Database }).db
            expect((internalDb.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(42)

            const devices = migrated.fcm.getDevicesByNamespace('default', ['ios'])
            expect(devices).toHaveLength(1)
            expect(devices[0]).toMatchObject({
                token: 'apns-existing',
                deviceId: 'iphone-existing',
                pushKey,
                preferences: null
            })

            migrated.fcm.upsertDevice('default', {
                token: 'apns-existing',
                platform: 'ios',
                deviceId: 'iphone-existing',
                pushKey,
                preferences: { ready: false, modelError: true }
            })
            expect(migrated.fcm.getDevicesByNamespace('default', ['ios'])[0].preferences).toEqual({
                ready: false,
                permissionRequest: true,
                inputRequest: true,
                modelError: true
            })
        } finally {
            migrated.close()
        }
    } finally {
        log.mockRestore()
        Bun.gc(true)
        rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
    }
})

it('adds preferences_json to fcm_devices and backfills null session_jobs.run_id when upgrading a maintained v38 database', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hapi-maintained-v38-fcm-prefs-'))
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
        const path = join(dir, 'hub.db')
        const seed = new Store(path)
        const pushKey = Buffer.alloc(32, 9).toString('base64')
        seed.fcm.upsertDevice('default', {
            token: 'apns-maintained',
            platform: 'ios',
            deviceId: 'iphone-maintained',
            pushKey
        })
        seed.close()

        const maintainedV38 = new Database(path)
        const now = Date.now()
        maintainedV38.exec('ALTER TABLE fcm_devices DROP COLUMN preferences_json;')
        maintainedV38.prepare(
            `INSERT INTO sessions (id, namespace, tag, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?)`
        ).run('sess-1', 'default', 'tag-1', now, now)
        maintainedV38.prepare(
            `INSERT INTO session_jobs (session_id, job_key, label, status, heartbeat_at, started_at, updated_at, run_id)
             VALUES (?, ?, ?, 'running', ?, ?, ?, NULL)`
        ).run('sess-1', 'job-1', 'Job 1', now, now, now)
        maintainedV38.exec('PRAGMA user_version = 38;')
        maintainedV38.close()

        const reopened = new Store(path)
        try {
            expect(log.mock.calls).toEqual([
                [`[Store] Migrating database schema from v38 to v${SCHEMA_VERSION}...`],
                [`[Store] Database schema migration complete (v38 to v${SCHEMA_VERSION}).`]
            ])
            const internalDb = (reopened as unknown as { db: Database }).db
            expect((internalDb.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(SCHEMA_VERSION)
            const jobRow = internalDb.prepare(
                'SELECT run_id FROM session_jobs WHERE session_id = ? AND job_key = ?'
            ).get('sess-1', 'job-1') as { run_id: string | null }
            expect(jobRow.run_id).toBeTruthy()
            const devices = reopened.fcm.getDevicesByNamespace('default', ['ios'])
            expect(devices).toHaveLength(1)
            expect(devices[0]).toMatchObject({
                token: 'apns-maintained',
                deviceId: 'iphone-maintained',
                pushKey,
                preferences: null
            })
            reopened.fcm.upsertDevice('default', {
                token: 'apns-maintained',
                platform: 'ios',
                deviceId: 'iphone-maintained',
                pushKey,
                preferences: { ready: false }
            })
            expect(reopened.fcm.getDevicesByNamespace('default', ['ios'])[0].preferences).toEqual({
                ready: false,
                permissionRequest: true,
                inputRequest: true,
                modelError: true
            })
        } finally {
            reopened.close()
        }
    } finally {
        log.mockRestore()
        Bun.gc(true)
        rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
    }
})

function planUsesUninvokedLocalIndex(db: Database): boolean {
    const plan = db.prepare(`
        EXPLAIN QUERY PLAN
        SELECT * FROM messages
        WHERE session_id = ? AND invoked_at IS NULL AND local_id IS NOT NULL
        ORDER BY seq ASC
    `).all('s') as Array<{ detail: string }>
    return plan.some((row) => row.detail.includes('idx_messages_uninvoked_local'))
}

it.each([26, 37, 38, SCHEMA_VERSION])('indexes the uninvoked-local-message lookup on a fresh database and on reopening a v%i database without it', (version) => {
    const dir = mkdtempSync(join(tmpdir(), 'hapi-uninvoked-local-index-'))
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
        const path = join(dir, 'hub.db')
        const fresh = new Store(path)
        try {
            expect(planUsesUninvokedLocalIndex((fresh as unknown as { db: Database }).db)).toBe(true)
        } finally {
            fresh.close()
        }

        const legacy = new Database(path)
        legacy.exec(`DROP INDEX idx_messages_uninvoked_local; PRAGMA user_version = ${version};`)
        legacy.close()

        const reopened = new Store(path)
        try {
            const db = (reopened as unknown as { db: Database }).db
            expect((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(SCHEMA_VERSION)
            expect(planUsesUninvokedLocalIndex(db)).toBe(true)
        } finally {
            reopened.close()
        }
    } finally {
        log.mockRestore()
        Bun.gc(true)
        rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
    }
})
