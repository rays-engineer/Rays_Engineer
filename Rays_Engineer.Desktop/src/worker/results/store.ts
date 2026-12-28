/**
 * LMU result logs in the index (tables result_files / results, schema v7) and their match to
 * telemetry sessions: same track, same session type, recording time inside the result's time
 * window (± the match tolerance). Shared by the worker and the Claude MCP server.
 */
import { basename } from 'node:path'
import type { SessionRow } from '../../shared/types'
import {
    isOffence, type CareerEntry, type ParsedResult, type ResultDriver, type ResultEvent, type SessionResult,
} from '../../shared/results'
import { getSetting, type Db } from '../db'
import { involves } from './parser'

export const KEY_MATCH_WINDOW = 'resultMatchWindowMin'
export const DEFAULT_MATCH_WINDOW_MIN = 5

export function matchWindowMs(db: Db): number {
    const v = getSetting(db, KEY_MATCH_WINDOW, DEFAULT_MATCH_WINDOW_MIN)
    return (typeof v === 'number' && v >= 0 && v <= 120 ? v : DEFAULT_MATCH_WINDOW_MIN) * 60_000
}

// ── Files ────────────────────────────────────────────────────────────────────

export interface ResultFileRow {
    id: number
    file_path: string
    file_size: number
    file_mtime_ms: number
    parser_version: number
    error: string | null
}

export function listResultFiles(db: Db): ResultFileRow[] {
    return db.prepare('SELECT * FROM result_files').all() as ResultFileRow[]
}

/** Stores a parsed log (or the parse error) for `path`, replacing an earlier version of the file. */
export function saveResultFile(db: Db, f: { path: string; size: number; mtimeMs: number; parserVersion: number }, result: ParsedResult | null, error: string | null): void {
    db.transaction(() => {
        db.prepare(
            `INSERT INTO result_files (file_path, file_size, file_mtime_ms, parser_version, error) VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(file_path) DO UPDATE SET file_size = excluded.file_size, file_mtime_ms = excluded.file_mtime_ms,
                parser_version = excluded.parser_version, error = excluded.error`,
        ).run(f.path, f.size, f.mtimeMs, f.parserVersion, error)
        const fileId = (db.prepare('SELECT id FROM result_files WHERE file_path = ?').get(f.path) as { id: number }).id
        db.prepare('DELETE FROM results WHERE file_id = ?').run(fileId)
        if (!result) return
        db.prepare(
            `INSERT INTO results (file_id, game, setting, track_venue, track_course, track_event, track_length_m, game_version,
                session_type, session_key, started_at, ended_at, minutes, data_json)
             VALUES (?, 'lmu', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(fileId, result.setting, result.trackVenue, result.trackCourse, result.trackEvent, result.trackLengthM, result.gameVersion,
            result.sessionType, result.sessionKey, result.startedAt, result.endedAt, result.minutes,
            JSON.stringify({ drivers: result.drivers, events: result.events }))
    })()
}

export function countResults(db: Db): { files: number; sessions: number } {
    const files = (db.prepare('SELECT COUNT(*) AS n FROM result_files').get() as { n: number }).n
    const sessions = (db.prepare('SELECT COUNT(*) AS n FROM results').get() as { n: number }).n
    return { files, sessions }
}

// ── Results ──────────────────────────────────────────────────────────────────

interface ResultDbRow {
    id: number
    file_path: string
    file_mtime_ms: number
    setting: string | null
    track_venue: string | null
    track_course: string | null
    track_event: string | null
    track_length_m: number | null
    game_version: string | null
    session_type: ParsedResult['sessionType']
    session_key: string
    started_at: string
    ended_at: string
    minutes: number | null
    data_json: string
}

export interface StoredResult extends ParsedResult {
    id: number
    filePath: string
    /** mtime of the log: LMU writes it together with the session's replay. */
    fileMtimeMs: number
}

const SELECT_RESULT = 'SELECT r.*, f.file_path, f.file_mtime_ms FROM results r JOIN result_files f ON f.id = r.file_id'

function toStored(r: ResultDbRow): StoredResult {
    const data = JSON.parse(r.data_json) as { drivers: ResultDriver[]; events: ResultEvent[] }
    return {
        id: r.id,
        filePath: r.file_path,
        fileMtimeMs: r.file_mtime_ms,
        setting: r.setting,
        trackVenue: r.track_venue,
        trackCourse: r.track_course,
        trackEvent: r.track_event,
        trackLengthM: r.track_length_m,
        gameVersion: r.game_version,
        sessionType: r.session_type,
        sessionKey: r.session_key,
        startedAt: r.started_at,
        endedAt: r.ended_at,
        minutes: r.minutes,
        drivers: data.drivers,
        events: data.events,
    }
}

export function getResult(db: Db, id: number): StoredResult | null {
    const r = db.prepare(`${SELECT_RESULT} WHERE r.id = ?`).get(id) as ResultDbRow | undefined
    return r ? toStored(r) : null
}

export function listResults(db: Db): StoredResult[] {
    return (db.prepare(`${SELECT_RESULT} WHERE r.game = 'lmu' ORDER BY r.started_at DESC`).all() as ResultDbRow[]).map(toStored)
}

const shift = (iso: string, ms: number) => new Date(Date.parse(iso) + ms).toISOString()

/** The result log of an LMU telemetry session: same track and type, recording time inside the session (± window). */
export function resultForSession(db: Db, s: Pick<SessionRow, 'game' | 'track' | 'trackLayout' | 'sessionType' | 'recordedAt'>): StoredResult | null {
    if (s.game !== 'lmu' || !s.recordedAt || !s.sessionType) return null
    const w = matchWindowMs(db)
    const rows = db.prepare(
        `${SELECT_RESULT} WHERE r.game = 'lmu' AND r.session_type = ? AND (r.track_venue = ? OR r.track_course = ? OR r.track_venue = ?)
           AND julianday(r.started_at) <= julianday(?) AND julianday(r.ended_at) >= julianday(?)
         ORDER BY abs(julianday(r.started_at) - julianday(?)) LIMIT 1`,
    ).all(s.sessionType, s.track, s.trackLayout, s.trackLayout, shift(s.recordedAt, w), shift(s.recordedAt, -w), s.recordedAt) as ResultDbRow[]
    return rows[0] ? toStored(rows[0]) : null
}

/** LMU telemetry sessions recorded during `r` (± window). */
export function sessionIdsForResult(db: Db, r: Pick<StoredResult, 'sessionType' | 'trackVenue' | 'trackCourse' | 'startedAt' | 'endedAt'>): number[] {
    const w = matchWindowMs(db)
    return (db.prepare(
        `SELECT id FROM sessions WHERE game = 'lmu' AND session_type = ? AND (track = ? OR track_layout = ? OR track = ?)
           AND julianday(recorded_at) >= julianday(?) AND julianday(recorded_at) <= julianday(?) ORDER BY recorded_at`,
    ).all(r.sessionType, r.trackVenue, r.trackCourse, r.trackCourse, shift(r.startedAt, -w), shift(r.endedAt, w)) as { id: number }[]).map(x => x.id)
}

// ── The user in a result ─────────────────────────────────────────────────────

/** Driver names the user drives under: telemetry `DriverName`s of the index, LMU's "Player Name". */
export function knownPlayerNames(db: Db, settingsName: string | null): Set<string> {
    const names = new Set<string>()
    if (settingsName) names.add(settingsName)
    for (const r of db.prepare(`SELECT DISTINCT driver FROM sessions WHERE game = 'lmu' AND driver IS NOT NULL AND driver <> ''`).all() as { driver: string }[])
        names.add(r.driver)
    return names
}

/**
 * The user's entry: the driver with the session's own telemetry name, else one of the known names,
 * else the only human (offline sessions). Online `isPlayer` marks every human, so it alone is not enough.
 */
export function findPlayer(drivers: ResultDriver[], preferred: string | null, known: Set<string>): ResultDriver | null {
    if (preferred) {
        const d = drivers.find(x => x.name === preferred)
        if (d) return d
    }
    const byName = drivers.filter(x => known.has(x.name))
    if (byName.length === 1) return byName[0]!
    const humans = drivers.filter(x => x.isHuman)
    return humans.length === 1 ? humans[0]! : null
}

function bestOf(drivers: ResultDriver[]): number | null {
    const v = drivers.map(d => d.bestLapMs).filter((x): x is number => x !== null)
    return v.length ? Math.min(...v) : null
}

export function toSessionResult(r: StoredResult, player: ResultDriver | null, replay: SessionResult['replay']): SessionResult {
    return {
        resultId: r.id,
        fileName: basename(r.filePath),
        setting: r.setting,
        trackEvent: r.trackEvent,
        sessionType: r.sessionType,
        startedAt: r.startedAt,
        endedAt: r.endedAt,
        online: r.setting === 'Multiplayer',
        player,
        drivers: r.drivers,
        events: r.events.map(e => ({ ...e, involvesPlayer: player !== null && involves(e, player.name) })),
        fieldBestMs: bestOf(r.drivers),
        classBestMs: player ? bestOf(r.drivers.filter(d => d.carClass === player.carClass)) : null,
        replay,
    }
}

/** Distance (km) the driver had covered at session time `et`: completed laps plus the share of the current one. */
export function kmAt(d: Pick<ResultDriver, 'laps'>, et: number, trackLengthM: number): number {
    let laps = 0
    for (const l of d.laps) {
        if (et < l.startEt) break
        const dur = l.timeMs !== null ? l.timeMs / 1000 : null
        const next = d.laps.find(x => x.num === l.num + 1)?.startEt ?? null
        const len = dur ?? (next !== null ? next - l.startEt : null)
        laps += len && len > 0 ? Math.min(1, (et - l.startEt) / len) : 0
        if (len === null || et < l.startEt + len) break
    }
    return laps * trackLengthM / 1000
}

/** Complete laps outside the pits in these telemetry sessions, and the invalid ones among them. */
export function lapValidity(db: Db, sessionIds: number[]): { telemetryLaps: number; invalidLaps: number } {
    if (!sessionIds.length) return { telemetryLaps: 0, invalidLaps: 0 }
    const r = db.prepare(
        `SELECT COUNT(*) AS n, SUM(CASE WHEN is_valid = 0 THEN 1 ELSE 0 END) AS bad FROM laps
         WHERE kind = 'lap' AND in_pits = 0 AND session_id IN (${sessionIds.map(() => '?').join(',')})`,
    ).get(...sessionIds) as { n: number; bad: number | null }
    return { telemetryLaps: r.n, invalidLaps: r.bad ?? 0 }
}

/** One career row per result the user drove in (newest first). */
export function careerEntries(db: Db, known: Set<string>): CareerEntry[] {
    const out: CareerEntry[] = []
    for (const r of listResults(db)) {
        const me = findPlayer(r.drivers, null, known)
        if (!me || (me.lapsCompleted === 0 && me.laps.length === 0)) continue
        const mine = r.events.filter(e => involves(e, me.name))
        const cls = r.drivers.filter(d => d.carClass === me.carClass)
        const sessionIds = sessionIdsForResult(db, r)
        const laps = Math.max(me.lapsCompleted, me.laps.filter(l => l.timeMs !== null || l.num > 0).length)
        out.push({
            resultId: r.id,
            startedAt: r.startedAt,
            sessionType: r.sessionType,
            online: r.setting === 'Multiplayer',
            track: r.trackVenue,
            trackEvent: r.trackEvent,
            car: me.carType,
            carClass: me.carClass,
            gridPos: me.gridPos,
            position: me.position,
            classGridPos: me.classGridPos,
            classPosition: me.classPosition,
            fieldSize: r.drivers.length,
            classSize: cls.length,
            bestLapMs: me.bestLapMs,
            lapsCompleted: laps,
            distanceKm: r.trackLengthM ? laps * r.trackLengthM / 1000 : 0,
            finishStatus: me.finishStatus,
            contacts: mine.filter(e => e.type === 'contact').length,
            penalties: mine.filter(e => e.type === 'penalty').length,
            trackLimits: mine.filter(e => e.type === 'track-limits' && isOffence(e)).length,
            penaltyReasons: mine.filter(e => e.type === 'penalty').map(e => e.reason ?? e.kind ?? 'Penalty'),
            incidentKm: r.trackLengthM ? mine.filter(isOffence).map(e => kmAt(me, e.et, r.trackLengthM!)) : [],
            sessionIds,
            ...lapValidity(db, sessionIds),
        })
    }
    return out
}
