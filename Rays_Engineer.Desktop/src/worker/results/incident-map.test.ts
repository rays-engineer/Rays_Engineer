import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { insertSession } from '../db'
import { openTestDb } from '../db/test-db'
import { incidentMap } from './incident-map'
import { parseResultLog } from './parser'
import { RESULTS_DIR } from './parser.test'
import { lapValidity, saveResultFile } from './store'

const SAMPLES = join(RESULTS_DIR, '..')
const ME = 'Test Driver'
const VENUE = 'Circuit de Spa-Francorchamps'

function setup() {
    const db = openTestDb()
    const log = join(RESULTS_DIR, '2026_09_29_18_13_49-61Q1.xml')
    saveResultFile(db, { path: log, size: 1, mtimeMs: 0, parserVersion: 2 }, parseResultLog(readFileSync(log, 'utf8')), null)
    // The real recording of that qualifying, with its two laps as the reader finds them.
    const file = join(SAMPLES, 'Circuit de Spa-Francorchamps_Q_2026-09-29T16_05_27Z.duckdb')
    const id = insertSession(db, { filePath: file, fileHash: 'q', fileSize: 1, fileMtimeMs: 0, origin: 'lmu', game: 'lmu' })
    db.prepare(`UPDATE sessions SET status = 'parsed', track = ?, track_layout = ?, session_type = 'Qualify', recorded_at = '2026-09-29T16:05:27Z', driver = ? WHERE id = ?`)
        .run(VENUE, VENUE, ME, id)
    const lap = (n: number, a: number, b: number, ms: number | null, valid: number) =>
        db.prepare(`INSERT INTO laps (session_id, lap_number, kind, lap_time_ms, is_valid, in_pits, start_ts, end_ts, sectors_json) VALUES (?, ?, 'lap', ?, ?, 0, ?, ?, '[]')`)
            .run(id, n, ms, valid, a, b)
    lap(1, 104.35, 291.42, null, 0)
    lap(2, 291.42, 456.74, 165_316, 1)
    return { db, id }
}

describe('incident map', () => {
    it('places the contact with the wall and the damage on the track (Spa qualifying)', async () => {
        const { db, id } = setup()
        const m = await incidentMap(db, VENUE, new Set([ME]), null, false)
        expect(m.track).toBe(VENUE)
        expect(m.points.map(p => [p.type, p.et])).toEqual([['damage', 263], ['contact', 263.1], ['damage', 263.1]])
        expect(m.unplaced).toBe(0)
        const contact = m.points.find(p => p.type === 'contact')!
        expect(contact).toMatchObject({ other: 'Immovable', sessionId: id, lapNumber: 1, sessionType: 'Qualify' })
        expect(contact.offsetS).toBeCloseTo(263.1 - 104.35)
        // all three within a few metres of each other, on the driven line of the fastest lap
        for (const p of m.points) expect(Math.hypot(p.x - contact.x, p.y - contact.y)).toBeLessThan(15)
        expect(m.line.length).toBeGreaterThan(200)
        let nearest = Infinity
        for (let k = 0; k + 1 < m.line.length; k += 2) nearest = Math.min(nearest, Math.hypot(m.line[k]! - contact.x, m.line[k + 1]! - contact.y))
        expect(nearest).toBeLessThan(40)
        expect(m.outline).toBeNull()
        db.close()
    })

    it('counts incidents without telemetry as unplaced', async () => {
        const db = openTestDb()
        const log = join(RESULTS_DIR, '2026_09_29_18_13_49-61Q1.xml')
        saveResultFile(db, { path: log, size: 1, mtimeMs: 0, parserVersion: 2 }, parseResultLog(readFileSync(log, 'utf8')), null)
        const m = await incidentMap(db, VENUE, new Set([ME]), null, false)
        expect(m.points).toEqual([])
        expect(m.unplaced).toBe(3)
        expect(m.line.length).toBe(0)
        db.close()
    })

    it('counts complete laps and invalid ones of the matched telemetry', () => {
        const { db, id } = setup()
        expect(lapValidity(db, [id])).toEqual({ telemetryLaps: 2, invalidLaps: 1 })
        expect(lapValidity(db, [])).toEqual({ telemetryLaps: 0, invalidLaps: 0 })
        db.close()
    })
})
