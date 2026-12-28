/** Personal bests per track + car of one game, from the telemetry index (Career › Tracks). */
import type { GameId } from '../shared/games'
import type { TrackRecord } from '../shared/results'
import type { Db } from './db'

interface Row {
    track: string
    car: string
    car_class: string | null
    session_id: number
    recorded_at: string | null
    lap_id: number | null
    lap_time_ms: number | null
    is_valid: number | null
    kind: string | null
    sectors_json: string | null
}

export function trackRecords(db: Db, game: GameId): TrackRecord[] {
    const rows = db.prepare(
        `SELECT COALESCE(s.track_layout, s.track) AS track, s.car, s.car_class, s.id AS session_id, s.recorded_at,
                l.id AS lap_id, l.lap_time_ms, l.is_valid, l.kind, l.sectors_json
         FROM sessions s LEFT JOIN laps l ON l.session_id = s.id
         WHERE s.game = ? AND s.status = 'parsed' AND COALESCE(s.track_layout, s.track) IS NOT NULL AND s.car IS NOT NULL`,
    ).all(game) as Row[]

    const groups = new Map<string, { rec: TrackRecord; sessions: Set<number>; sectors: (number | null)[] }>()
    for (const r of rows) {
        const key = `${r.track}\u0000${r.car}`
        let g = groups.get(key)
        if (!g) {
            g = {
                rec: { track: r.track, car: r.car, carClass: r.car_class, bestLapMs: null, bestLapId: null, bestSessionId: null, theoreticalMs: null, laps: 0, sessions: 0, lastDriven: null },
                sessions: new Set(),
                sectors: [],
            }
            groups.set(key, g)
        }
        g.sessions.add(r.session_id)
        if (r.recorded_at && (!g.rec.lastDriven || r.recorded_at > g.rec.lastDriven)) g.rec.lastDriven = r.recorded_at
        if (r.lap_id === null || r.kind !== 'lap') continue
        g.rec.laps++
        if (!r.is_valid || r.lap_time_ms === null) continue
        if (g.rec.bestLapMs === null || r.lap_time_ms < g.rec.bestLapMs) {
            g.rec.bestLapMs = r.lap_time_ms
            g.rec.bestLapId = r.lap_id
            g.rec.bestSessionId = r.session_id
        }
        let sectors: (number | null)[] = []
        try { sectors = r.sectors_json ? JSON.parse(r.sectors_json) as (number | null)[] : [] } catch { /* ignore */ }
        sectors.forEach((v, k) => {
            if (v !== null && v > 0 && (g!.sectors[k] === undefined || g!.sectors[k] === null || v < g!.sectors[k]!)) g!.sectors[k] = v
        })
    }

    return [...groups.values()].map(({ rec, sessions, sectors }) => {
        rec.sessions = sessions.size
        rec.theoreticalMs = sectors.length >= 2 && sectors.every(v => v !== null && v !== undefined)
            ? sectors.reduce<number>((a, b) => a + b!, 0)
            : null
        return rec
    }).sort((a, b) => (b.lastDriven ?? '').localeCompare(a.lastDriven ?? ''))
}
