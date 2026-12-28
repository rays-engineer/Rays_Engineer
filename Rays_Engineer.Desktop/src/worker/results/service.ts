/**
 * Result views for the worker RPC and the Claude MCP server: a session's result with its events
 * placed on the telemetry laps, a result on its own, and the career overview.
 */
import type { CareerEntry, PlacedEvent, SessionResult, SessionResultDetail } from '../../shared/results'
import type { LapRow, SessionRow } from '../../shared/types'
import type { Db } from '../db'
import { findReplay, listReplays } from './replays'
import { sanitizeResult } from './sanitize'
import { careerEntries, findPlayer, getResult, knownPlayerNames, resultForSession, toSessionResult, type StoredResult } from './store'

export interface ResultContext {
    /** LMU's "Player Name" (Settings.JSON), null if unknown. */
    playerName: string | null
    /** UserData\Replays, null if unknown. */
    replaysFolder: string | null
}

async function replayOf(r: StoredResult, ctx: ResultContext) {
    return findReplay(await listReplays(ctx.replaysFolder), r.fileMtimeMs, r.sessionKey)
}

/** The telemetry lap an event time falls into, and the time since its start. */
export function placeOnLaps(et: number, laps: Pick<LapRow, 'id' | 'lapNumber' | 'startTs' | 'endTs'>[]): Omit<PlacedEvent, 'index'> | null {
    const lap = laps.find(l => et >= l.startTs && et < l.endTs)
    return lap ? { lapId: lap.id, lapNumber: lap.lapNumber, offsetS: et - lap.startTs } : null
}

/** Position at the end of each telemetry lap: the log lap that starts within 1 s of the telemetry lap. */
export function lapPositions(result: SessionResult, laps: Pick<LapRow, 'id' | 'startTs'>[]): Record<number, number> {
    const out: Record<number, number> = {}
    for (const l of result.player?.laps ?? []) {
        if (l.position === null) continue
        const t = laps.find(x => Math.abs(x.startTs - l.startEt) < 1)
        if (t) out[t.id] = l.position
    }
    return out
}

/** The result saved in an imported .rses package (shared/package.ts › result), null if none. */
export function packagedResult(manifestJson: string | null): SessionResult | null {
    if (!manifestJson) return null
    try {
        // Someone else's file: rebuilt with checked types and limits.
        return sanitizeResult((JSON.parse(manifestJson) as { result?: unknown }).result)
    } catch {
        return null
    }
}

export async function sessionResultDetail(db: Db, session: SessionRow, laps: LapRow[], ctx: ResultContext, manifestJson: string | null = null): Promise<SessionResultDetail | null> {
    const r = resultForSession(db, session)
    let result: SessionResult
    if (r) {
        const player = findPlayer(r.drivers, session.driver, knownPlayerNames(db, ctx.playerName))
        result = toSessionResult(r, player, await replayOf(r, ctx))
    } else {
        const packaged = packagedResult(manifestJson)
        if (!packaged) return null
        result = packaged
    }
    const placed: PlacedEvent[] = []
    result.events.forEach((e, index) => {
        const p = placeOnLaps(e.et, laps)
        if (p) placed.push({ index, ...p })
    })
    return { result, placed, lapPositions: lapPositions(result, laps) }
}

export async function resultById(db: Db, id: number, ctx: ResultContext): Promise<SessionResult | null> {
    const r = getResult(db, id)
    if (!r) return null
    return toSessionResult(r, findPlayer(r.drivers, null, knownPlayerNames(db, ctx.playerName)), await replayOf(r, ctx))
}

export function career(db: Db, ctx: Pick<ResultContext, 'playerName'>): CareerEntry[] {
    return careerEntries(db, knownPlayerNames(db, ctx.playerName))
}
