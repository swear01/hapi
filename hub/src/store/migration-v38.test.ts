import { expect, it } from 'bun:test'
import { Database } from 'bun:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '.'

it('converts maintained 0.36.7.2 row-based chat folders when upgrading from v37', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hapi-migration-v38-'))
    try {
        const path = join(dir, 'hapi.db')
        new Store(path).close()

        const legacy = new Database(path)
        legacy.exec(`
            DROP TABLE session_folders;
            CREATE TABLE session_folders (
                namespace TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, parent_id TEXT,
                PRIMARY KEY (namespace, id),
                FOREIGN KEY (namespace, parent_id) REFERENCES session_folders(namespace, id)
            );
            CREATE TABLE session_folder_assignments (
                session_id TEXT PRIMARY KEY, namespace TEXT NOT NULL, folder_id TEXT NOT NULL
            );
            INSERT INTO session_folders VALUES ('default', 'a', 'Work', NULL), ('default', 'b', 'Nested', 'a'), ('other', 'c', 'Solo', NULL);
            INSERT INTO session_folder_assignments VALUES ('s1', 'default', 'b');
            PRAGMA user_version = 37;
        `)
        legacy.close()

        const store = new Store(path)
        try {
            expect(JSON.parse(store.getSessionFolders('default')!)).toEqual({
                folders: [
                    { id: 'a', name: 'Work', parentId: null },
                    { id: 'b', name: 'Nested', parentId: 'a' }
                ],
                assignments: { s1: 'b' }
            })
            expect(JSON.parse(store.getSessionFolders('other')!)).toEqual({
                folders: [{ id: 'c', name: 'Solo', parentId: null }],
                assignments: {}
            })
            const db = (store as unknown as { db: Database }).db
            expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'session_folder_assignments'").get()).toBeNull()
            expect((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(38)
        } finally { store.close() }
    } finally { Bun.gc(true); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }) }
})
