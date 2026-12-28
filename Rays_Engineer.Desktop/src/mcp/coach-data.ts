/**
 * What the Claude MCP server reads and writes: the app's index (opened, never migrated,
 * see openExistingDb) and the recordings behind it, through the same analysis code as the app.
 */
import { join } from 'node:path'
import type { ChannelOption, LapAnalysis } from '../shared/analysis'
import { GAMES, isReleasedGame, RELEASED_GAME_IDS, type GameId } from '../shared/games'
import { parseSetupJson, type SetupEntry } from '../shared/setup'
import type { LapRow, ReferenceLap, SessionRow } from '../shared/types'
import { analyseLaps, type LapSource } from '../worker/analysis-service'
import { coachingChannels, coachLap, sessionConsistency, tractionFrom, type LapCoaching, type SessionConsistency, type Traction } from '../worker/coaching/coach'
import {
    getLap, getReferenceForSession, getSession, getSessionManifest, getSessionNote, getSessionSetupJson, listLaps, listSessions,
    openExistingDb, setLapNote, setSessionNote, type Db,
} from '../worker/db'
import { dbTraceCache, lapSource } from '../worker/lap-source'
import type { SessionResultDetail } from '../shared/results'
import { incidentFindings, type IncidentFinding, type LapShape } from '../worker/results/findings'
import { sessionResultDetail } from '../worker/results/service'

/** Most incidents get_session_result places on the track (each needs the lap's analysis). */
export const MAX_PLACED_INCIDENTS = 12

export const LAP_NOTE_MAX = 2_000
export const SESSION_NOTE_MAX = 20_000
/** Most laps a session overview analyses (the fastest ones). */
export const OVERVIEW_LAPS = 20

export interface SessionFilter {
    game?: GameId
    track?: string
    car?: string
    limit?: number
}

export interface LapComparison {
    lap: LapAnalysis
    ref: LapAnalysis | null
    lapSource: LapSource
    refSource: LapSource | null
    lapTraction: Traction | null
    refTraction: Traction | null
    coaching: LapCoaching
    /** How the reference was chosen. */
    referenceReason: 'requested' | 'track-reference' | 'best-other-lap' | null
    /** Continuous channels of the lap's recording. */
    channels: ChannelOption[]
    /** LMU driver aids during the lap (mean of the setting), if recorded. */
    aids: { tcLevel: number | null; absLevel: number | null }
}

export interface SessionOverview {
    session: SessionRow
    laps: LapRow[]
    analysed: LapAnalysis[]
    consistency: SessionConsistency | null
}

export class CoachData {
    private db: Db | null = null

    constructor(private readonly userDataDir: string) {}

    /** Opened on first use, so the server starts (and explains the problem) even without an index. */
    private index(): Db {
        if (!this.db) {
            try {
                this.db = openExistingDb(join(this.userDataDir, 'index.sqlite'))
            } catch (err) {
                const msg = err instanceof Error ? err.message : String(err)
                if (/fileMustExist|does not exist|unable to open|SQLITE_CANTOPEN/i.test(msg))
                    throw new Error(`No Rays Engineer index found in ${this.userDataDir}. Start Rays Engineer once and record or import a session.`)
                throw err
            }
        }
        return this.db
    }

    close(): void {
        this.db?.close()
        this.db = null
    }

    sessions(f: SessionFilter): SessionRow[] {
        const db = this.index()
        const games: readonly GameId[] = f.game ? [f.game] : RELEASED_GAME_IDS
        const like = (v: string | null, q: string | undefined) => !q || (v ?? '').toLowerCase().includes(q.toLowerCase())
        return games.flatMap(g => listSessions(db, g))
            .filter(s => s.status === 'parsed' && like(s.trackLayout ?? s.track, f.track) && like(s.car, f.car))
            .sort((a, b) => (b.recordedAt ?? '').localeCompare(a.recordedAt ?? '') || b.id - a.id)
            .slice(0, Math.max(1, Math.min(100, f.limit ?? 20)))
    }

    session(id: number): { session: SessionRow; laps: LapRow[]; reference: ReferenceLap | null; note: string } {
        const db = this.index()
        const session = getSession(db, id)
        if (!session) throw new Error(`Session ${id} not found`)
        return { session, laps: listLaps(db, id), reference: getReferenceForSession(db, id), note: getSessionNote(db, id) }
    }

    lapRow(lapId: number): LapRow {
        const lap = getLap(this.index(), lapId)
        if (!lap) throw new Error(`Lap ${lapId} not found`)
        return lap
    }

    setup(sessionId: number): SetupEntry[] | null {
        if (!getSession(this.index(), sessionId)) throw new Error(`Session ${sessionId} not found`)
        return parseSetupJson(getSessionSetupJson(this.index(), sessionId))
    }

    /**
     * The lap to compare with: the track + car reference (best valid lap), or — when the lap is
     * that reference itself — the best other valid lap of the same game, track and car.
     */
    pickReference(lapId: number): { lapId: number; reason: 'track-reference' | 'best-other-lap' } | null {
        const db = this.index()
        const lap = this.lapRow(lapId)
        if (lap.kind !== 'lap') return null
        const ref = getReferenceForSession(db, lap.sessionId)
        if (ref && ref.lapId !== lapId) return { lapId: ref.lapId, reason: 'track-reference' }
        const s = getSession(db, lap.sessionId)!
        const other = db.prepare(
            `SELECT l.id FROM laps l JOIN sessions s ON s.id = l.session_id
             WHERE s.game = ? AND COALESCE(s.track_layout, s.track) IS ? AND s.car IS ? AND l.kind = 'lap'
               AND l.is_valid = 1 AND l.lap_time_ms IS NOT NULL AND l.id <> ?
             ORDER BY l.lap_time_ms, l.id LIMIT 1`,
        ).get(s.game, s.trackLayout ?? s.track, s.car, lapId) as { id: number } | undefined
        return other ? { lapId: other.id, reason: 'best-other-lap' } : null
    }

    /** One lap measured corner by corner, against a reference when there is one (`referenceLapId` null = automatic, 0 = none). */
    async compare(lapId: number, referenceLapId: number | null, extraChannels: string[] = []): Promise<LapComparison> {
        const db = this.index()
        const src = lapSource(db, lapId)
        let refId: number | null = null
        let reason: LapComparison['referenceReason'] = null
        if (referenceLapId === null) {
            const pick = this.pickReference(lapId)
            if (pick) ({ lapId: refId, reason } = pick)
        } else if (referenceLapId !== 0 && referenceLapId !== lapId) {
            refId = referenceLapId
            reason = 'requested'
        }
        const refSrc = refId === null ? null : lapSource(db, refId)
        if (refSrc && src.lap.kind !== 'lap') throw new Error('Warmup, cooldown and incomplete laps can only be analysed on their own (reference_lap_id: 0)')
        const game = src.session.game
        const channels = [...new Set([...coachingChannels(game), ...extraChannels])]
        const sources = refSrc ? [refSrc, src] : [src]
        const r = await analyseLaps(sources, refSrc ? refSrc.lap.id : src.lap.id, channels, dbTraceCache(db))
        const ref = refSrc ? r.laps[0]! : null
        const lap = refSrc ? r.laps[1]! : r.laps[0]!
        const lapTraction = tractionFrom(game, lap, lap.extra)
        const refTraction = ref && refSrc ? tractionFrom(refSrc.session.game, ref, ref.extra) : null
        const coaching = coachLap(lap, lapTraction, ref, refTraction, { rally: GAMES[game].lapModel === 'stage' })
        const mean = (a: Float32Array[] | undefined) => (a?.[0]?.length ? a[0].reduce((x, y) => x + y, 0) / a[0].length : null)
        return {
            lap, ref, lapSource: src, refSource: refSrc, lapTraction, refTraction, coaching, referenceReason: reason, channels: r.channels,
            aids: { tcLevel: mean(lap.extra['TCLevel']), absLevel: mean(lap.extra['ABSLevel']) },
        }
    }

    /** The fastest complete laps of a session on one grid, plus consistency per corner. */
    async overview(sessionId: number): Promise<SessionOverview> {
        const db = this.index()
        const { session, laps } = this.session(sessionId)
        const timed = laps.filter(l => l.kind === 'lap' && l.lapTimeMs !== null && !l.inPits)
        const valid = timed.filter(l => l.isValid)
        const pick = (valid.length >= 2 ? valid : timed).sort((a, b) => a.lapTimeMs! - b.lapTimeMs!).slice(0, OVERVIEW_LAPS)
        if (pick.length < 2) return { session, laps, analysed: [], consistency: null }
        const r = await analyseLaps(pick.map(l => lapSource(db, l.id)), pick[0]!.id, [], dbTraceCache(db))
        return { session, laps, analysed: r.laps, consistency: sessionConsistency(r.laps) }
    }

    /**
     * The LMU result log of a session (positions, laps of the field, incidents) and the user's incidents
     * with places lost and the corner (from the lap's analysis). Replays are not looked up here.
     */
    async sessionResult(sessionId: number): Promise<{ detail: SessionResultDetail; findings: IncidentFinding[] } | null> {
        const db = this.index()
        const { session, laps } = this.session(sessionId)
        const detail = await sessionResultDetail(db, session, laps, { playerName: null, replaysFolder: null }, getSessionManifest(db, sessionId))
        if (!detail) return null
        const shapes = new Map<number, LapShape | null>()
        const wanted = detail.placed.filter(p => detail.result.events[p.index]!.involvesPlayer).slice(0, MAX_PLACED_INCIDENTS)
        for (const lapId of new Set(wanted.map(p => p.lapId))) {
            try {
                const r = await analyseLaps([lapSource(db, lapId)], lapId, [], dbTraceCache(db))
                const lap = r.laps[0]!
                shapes.set(lapId, { timeMs: lap.timeMs, distM: lap.distM, corners: lap.corners })
            } catch {
                shapes.set(lapId, null)
            }
        }
        return { detail, findings: incidentFindings(detail.result, wanted, id => shapes.get(id) ?? null) }
    }

    /** Lap notes are one line in the app (an inline field): line breaks become " · ". */
    setLapNote(lapId: number, text: string, mode: 'append' | 'replace'): string {
        const lap = this.lapRow(lapId)
        const line = text.split(/\s*\n\s*/).map(t => t.trim()).filter(Boolean).join(' · ')
        const body = mode === 'append' && lap.note.trim() ? `${lap.note.trim()} · ${line}` : line
        if (body.length > LAP_NOTE_MAX) throw new Error(`A lap note holds at most ${LAP_NOTE_MAX} characters (this would be ${body.length}). Shorten it or use mode "replace".`)
        setLapNote(this.index(), lapId, body)
        return body
    }

    setSessionNote(sessionId: number, text: string, mode: 'append' | 'replace'): string {
        const { note } = this.session(sessionId)
        const body = mode === 'append' && note.trim() ? `${note.trimEnd()}\n\n${text.trim()}` : text.trim()
        if (body.length > SESSION_NOTE_MAX) throw new Error(`A session note holds at most ${SESSION_NOTE_MAX} characters (this would be ${body.length}).`)
        setSessionNote(this.index(), sessionId, body)
        return body
    }
}

export function parseGame(v: unknown): GameId | undefined {
    if (v === undefined || v === null || v === '') return undefined
    const s = String(v).toLowerCase()
    if (isReleasedGame(s)) return s
    const byName = RELEASED_GAME_IDS.find(g => GAMES[g].name.toLowerCase() === s || GAMES[g].shortName.toLowerCase() === s)
    if (!byName) throw new Error(`Unknown game "${String(v)}" (use one of ${RELEASED_GAME_IDS.join(', ')})`)
    return byName
}
