/**
 * Deterministic findings from a session's result log for Claude (get_session_result): what each of
 * the user's incidents cost in positions, and where on the lap it happened. Claude interprets, never computes.
 */
import { distanceAtTime, type CornerInfo } from '../../shared/analysis'
import { isOffence, type PlacedEvent, type ResultDriver, type SessionResult } from '../../shared/results'

export interface IncidentFinding {
    type: 'contact' | 'penalty' | 'track-limits' | 'damage'
    et: number
    /** Lap of the result log (1 = first lap). */
    logLap: number | null
    lapId: number | null
    secondsIntoLap: number | null
    distanceM: number | null
    corner: number | null
    other: string | null
    impact: number | null
    detail: string | null
    positionBefore: number | null
    positionAfter: number | null
    /** positionAfter − positionBefore: > 0 = places lost. */
    placesLost: number | null
}

/** The log lap an event time falls into (laps start at `startEt`). */
export function logLapAt(d: Pick<ResultDriver, 'laps'>, et: number): number | null {
    let lap: number | null = null
    for (const l of d.laps) if (et >= l.startEt) lap = l.num
    return lap
}

/**
 * Position before the incident (end of the previous lap, the grid slot on lap 1) and after it
 * (end of the following lap, so a penalty served or a spin on the next lap counts too).
 */
export function positionsAround(d: Pick<ResultDriver, 'laps' | 'gridPos'>, lap: number): { before: number | null; after: number | null } {
    const p = (n: number) => d.laps.find(l => l.num === n)?.position ?? null
    const before = lap <= 1 ? d.gridPos : p(lap - 1)
    const after = p(lap + 1) ?? p(lap)
    return { before, after }
}

/** The corner a distance lies in (entry − 50 m … exit + 50 m, nearest apex), or null. */
export function cornerAt(corners: Pick<CornerInfo, 'number' | 'entryM' | 'exitM' | 'apexM'>[], d: number): number | null {
    let best: (typeof corners)[number] | null = null
    for (const c of corners) {
        if (d < c.entryM - 50 || d > c.exitM + 50) continue
        if (!best || Math.abs(c.apexM - d) < Math.abs(best.apexM - d)) best = c
    }
    return best?.number ?? null
}

export type LapShape = { timeMs: ArrayLike<number>; distM: ArrayLike<number>; corners: CornerInfo[] }

export function incidentFindings(r: SessionResult, placed: PlacedEvent[], lapShape: (lapId: number) => LapShape | null): IncidentFinding[] {
    const me = r.player
    if (!me) return []
    const byIndex = new Map(placed.map(p => [p.index, p]))
    const out: IncidentFinding[] = []
    r.events.forEach((e, index) => {
        if (!e.involvesPlayer || !isOffence(e)) return
        const p = byIndex.get(index) ?? null
        const logLap = logLapAt(me, e.et)
        const around = logLap !== null && r.sessionType === 'Race' ? positionsAround(me, logLap) : { before: null, after: null }
        const shape = p ? lapShape(p.lapId) : null
        const distanceM = shape && p ? distanceAtTime(shape.timeMs, shape.distM, p.offsetS * 1000) : null
        out.push({
            type: e.type,
            et: e.et,
            logLap,
            lapId: p?.lapId ?? null,
            secondsIntoLap: p ? Math.round(p.offsetS * 10) / 10 : null,
            distanceM: distanceM !== null ? Math.round(distanceM) : null,
            corner: shape && distanceM !== null ? cornerAt(shape.corners, distanceM) : null,
            other: e.type === 'contact' ? (e.otherIsCar && e.other === me.name ? e.driver : e.other) : null,
            impact: e.impact,
            detail: [e.kind, e.reason].filter(Boolean).join(' — ') || null,
            positionBefore: around.before,
            positionAfter: around.after,
            placesLost: around.before !== null && around.after !== null ? around.after - around.before : null,
        })
    })
    return out
}
