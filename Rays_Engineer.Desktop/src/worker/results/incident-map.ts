/**
 * Career › Incident map: where on a track the user's incidents happened, over all LMU result logs
 * of that venue. Each incident (contact, penalty, track-limit offence, damage) is placed with its
 * session time on the telemetry recorded during that session (same clock, SCHEMA.md › Result logs)
 * and read as a map position from the recording's GPS channels. The track is drawn from LMU's
 * official map when known, else from the fastest recorded lap's line.
 */
import { isOffence, type IncidentMap, type IncidentPoint } from '../../shared/results'
import { getSession, listLaps, type Db } from '../db'
import { recordingPath } from '../lap-source'
import type { TrackMaps } from '../lmu-tracks'
import { readLineBetween, readPositionsAt } from '../telemetry/reader'
import { involves } from './parser'
import { placeOnLaps } from './service'
import { findPlayer, listResults, sessionIdsForResult } from './store'

type Pending = Omit<IncidentPoint, 'x' | 'y'>

export async function incidentMap(db: Db, venue: string, known: Set<string>, maps: TrackMaps | null, fetchMaps: boolean): Promise<IncidentMap> {
    const bySession = new Map<number, Pending[]>()
    const sessionsSeen = new Set<number>()
    let total = 0
    for (const r of listResults(db)) {
        if (r.trackVenue !== venue) continue
        const me = findPlayer(r.drivers, null, known)
        if (!me) continue
        const mine = r.events.filter(e => involves(e, me.name) && isOffence(e))
        if (!mine.length) continue
        total += mine.length
        const sessions = sessionIdsForResult(db, r).map(id => ({ id, laps: listLaps(db, id) }))
        for (const s of sessions) sessionsSeen.add(s.id)
        for (const e of mine) {
            for (const s of sessions) {
                const p = placeOnLaps(e.et, s.laps)
                if (!p) continue
                const list = bySession.get(s.id) ?? []
                list.push({
                    type: e.type, kind: e.kind, reason: e.reason, other: e.otherIsCar && e.other === me.name ? e.driver : e.other, otherIsCar: e.otherIsCar,
                    impact: e.impact, et: e.et, startedAt: r.startedAt, sessionType: r.sessionType,
                    sessionId: s.id, lapId: p.lapId, lapNumber: p.lapNumber, offsetS: p.offsetS,
                })
                bySession.set(s.id, list)
                break
            }
        }
    }

    const points: IncidentPoint[] = []
    for (const [sessionId, list] of bySession) {
        const s = getSession(db, sessionId)
        const path = s ? recordingPath(s) : null
        if (!path) continue
        try {
            const pos = await readPositionsAt(path, list.map(e => e.et))
            list.forEach((e, i) => { const p = pos[i]; if (p) points.push({ ...e, x: p[0], y: p[1] }) })
        } catch { /* unreadable recording: its incidents stay unplaced */ }
    }
    points.sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.et - b.et)

    // The track: the fastest valid lap of these sessions (else of any LMU session at the venue).
    const line = await fastestLine(db, venue, [...sessionsSeen])
    const outline = maps && line.length >= 20 ? await maps.outline(venue, line, fetchMaps) : null
    return {
        track: venue,
        points,
        unplaced: total - points.length,
        line,
        outline: outline ? { name: outline.name, track: outline.track, pit: outline.pit } : null,
    }
}

async function fastestLine(db: Db, venue: string, sessionIds: number[]): Promise<Float32Array> {
    const pick = (where: string, params: unknown[]) => db.prepare(
        `SELECT l.session_id AS sid, l.start_ts AS a, l.end_ts AS b FROM laps l JOIN sessions s ON s.id = l.session_id
         WHERE ${where} AND l.kind = 'lap' AND l.is_valid = 1 AND l.lap_time_ms IS NOT NULL ORDER BY l.lap_time_ms LIMIT 1`,
    ).get(...params) as { sid: number; a: number; b: number } | undefined
    const lap = (sessionIds.length ? pick(`l.session_id IN (${sessionIds.map(() => '?').join(',')})`, sessionIds) : undefined)
        ?? pick(`s.game = 'lmu' AND s.track = ?`, [venue])
    if (!lap) return new Float32Array()
    const s = getSession(db, lap.sid)
    const path = s ? recordingPath(s) : null
    if (!path) return new Float32Array()
    try { return await readLineBetween(path, lap.a, lap.b) } catch { return new Float32Array() }
}
