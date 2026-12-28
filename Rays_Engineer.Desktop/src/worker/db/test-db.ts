/**
 * Tests only: the index schema on Node's built-in SQLite. better-sqlite3 in node_modules is built
 * for Electron and does not load under plain Node (vitest), so this wraps `node:sqlite` in the few
 * better-sqlite3 calls the db code uses (prepare / exec / transaction / pragma / close).
 */
import { DatabaseSync } from 'node:sqlite'
import { migrate, type Db } from './index'

export function openTestDb(): Db {
    const raw = new DatabaseSync(':memory:')
    raw.exec('PRAGMA foreign_keys = ON')
    const db = {
        prepare: (sql: string) => raw.prepare(sql),
        exec: (sql: string) => { raw.exec(sql); return db },
        transaction: <A extends unknown[], R>(fn: (...args: A) => R) => (...args: A): R => {
            raw.exec('BEGIN')
            try {
                const r = fn(...args)
                raw.exec('COMMIT')
                return r
            } catch (err) {
                raw.exec('ROLLBACK')
                throw err
            }
        },
        pragma: (source: string, opts?: { simple?: boolean }) => {
            if (source.includes('=')) { raw.exec(`PRAGMA ${source}`); return [] }
            const rows = raw.prepare(`PRAGMA ${source}`).all() as Record<string, unknown>[]
            return opts?.simple ? (rows[0] ? Object.values(rows[0])[0] : undefined) : rows
        },
        close: () => raw.close(),
    }
    const d = db as unknown as Db
    migrate(d)
    return d
}
