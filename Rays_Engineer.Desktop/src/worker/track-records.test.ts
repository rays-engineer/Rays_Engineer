import { describe, expect, it } from 'vitest'
import { insertSession } from './db'
import { openTestDb } from './db/test-db'
import { trackRecords } from './track-records'

describe('trackRecords', () => {
    it('finds the best valid lap and the theoretical best per track + car', () => {
        const db = openTestDb()
        const s = (car: string, at: string) => {
            const id = insertSession(db, { filePath: `${car}${at}`, fileHash: `${car}${at}`, fileSize: 1, fileMtimeMs: 0, origin: 'lmu', game: 'lmu' })
            db.prepare(`UPDATE sessions SET status = 'parsed', track = 'Spa', car = ?, recorded_at = ? WHERE id = ?`).run(car, at, id)
            return id
        }
        const lap = (sid: number, n: number, ms: number | null, valid: number, sectors: (number | null)[]) =>
            db.prepare(`INSERT INTO laps (session_id, lap_number, lap_time_ms, is_valid, kind, sectors_json) VALUES (?, ?, ?, ?, 'lap', ?)`)
                .run(sid, n, ms, valid, JSON.stringify(sectors))
        const a = s('GT3', '2026-01-01T00:00:00Z')
        const b = s('GT3', '2026-02-01T00:00:00Z')
        lap(a, 1, 140_000, 1, [40_000, 60_000, 40_000])
        lap(b, 1, 139_500, 1, [39_000, 61_000, 39_500])
        lap(b, 2, 130_000, 0, [30_000, 50_000, 50_000]) // invalid: ignored
        s('LMP2', '2026-03-01T00:00:00Z')

        const recs = trackRecords(db, 'lmu')
        expect(recs.map(r => r.car)).toEqual(['LMP2', 'GT3'])
        const gt3 = recs[1]!
        expect(gt3).toMatchObject({ bestLapMs: 139_500, bestSessionId: b, theoreticalMs: 39_000 + 60_000 + 39_500, laps: 3, sessions: 2, lastDriven: '2026-02-01T00:00:00Z' })
        expect(recs[0]).toMatchObject({ bestLapMs: null, laps: 0, sessions: 1 })
    })
})
