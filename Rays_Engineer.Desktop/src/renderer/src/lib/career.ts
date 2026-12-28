import type { CareerEntry, TrackRecord } from '@shared/results'

export interface CareerStats {
    races: number
    wins: number
    podiums: number
    /** Positions gained over all races (finish vs grid, class positions in multi-class races). */
    gained: number
    bestComeback: { gained: number; entry: CareerEntry } | null
    distanceKm: number
    incidents: number
    /** Contacts + penalties + track-limit offences per 100 km driven. */
    incidentsPer100Km: number | null
    /** Longest distance without an incident, across sessions in time order. */
    longestCleanKm: number
    /** Distance since the last incident. */
    currentCleanKm: number
    penaltiesByReason: [string, number][]
    dnfs: number
    /** Complete laps outside the pits in the matched telemetry, and the invalid ones (track limits, cuts). */
    telemetryLaps: number
    invalidLaps: number
    /** invalidLaps / telemetryLaps, null without telemetry. */
    invalidShare: number | null
}

/** Class position if the race had several classes, else overall. */
function pos(e: CareerEntry): { grid: number | null; finish: number } {
    return e.classSize < e.fieldSize && e.classPosition !== null
        ? { grid: e.classGridPos, finish: e.classPosition }
        : { grid: e.gridPos, finish: e.position }
}

export function careerStats(entries: CareerEntry[]): CareerStats {
    const races = entries.filter(e => e.sessionType === 'Race')
    let gained = 0
    let bestComeback: CareerStats['bestComeback'] = null
    for (const e of races) {
        const p = pos(e)
        if (p.grid === null || e.finishStatus === 'DNF' || e.finishStatus === 'DQ') continue
        const g = p.grid - p.finish
        gained += g
        if (g > 0 && (!bestComeback || g > bestComeback.gained)) bestComeback = { gained: g, entry: e }
    }
    const finished = races.filter(e => e.finishStatus !== 'DNF' && e.finishStatus !== 'DQ')

    const distanceKm = entries.reduce((a, e) => a + e.distanceKm, 0)
    const incidents = entries.reduce((a, e) => a + e.contacts + e.penalties + e.trackLimits, 0)

    // Clean stretches: oldest session first, incidents at their km within the session.
    let longest = 0
    let running = 0
    for (const e of [...entries].sort((a, b) => a.startedAt.localeCompare(b.startedAt))) {
        let prev = 0
        for (const km of [...e.incidentKm].sort((a, b) => a - b)) {
            running += Math.max(0, km - prev)
            longest = Math.max(longest, running)
            running = 0
            prev = km
        }
        running += Math.max(0, e.distanceKm - prev)
    }
    longest = Math.max(longest, running)

    const telemetryLaps = entries.reduce((a, e) => a + e.telemetryLaps, 0)
    const invalidLaps = entries.reduce((a, e) => a + e.invalidLaps, 0)

    const reasons = new Map<string, number>()
    for (const e of entries) for (const r of e.penaltyReasons) reasons.set(r, (reasons.get(r) ?? 0) + 1)

    return {
        races: races.length,
        wins: finished.filter(e => pos(e).finish === 1).length,
        podiums: finished.filter(e => pos(e).finish <= 3).length,
        gained,
        bestComeback,
        distanceKm,
        incidents,
        incidentsPer100Km: distanceKm >= 1 ? incidents / distanceKm * 100 : null,
        longestCleanKm: longest,
        currentCleanKm: running,
        penaltiesByReason: [...reasons].sort((a, b) => b[1] - a[1]),
        dnfs: races.filter(e => e.finishStatus === 'DNF').length,
        telemetryLaps,
        invalidLaps,
        invalidShare: telemetryLaps > 0 ? invalidLaps / telemetryLaps : null,
    }
}

// ── Personal bests table ─────────────────────────────────────────────────────

export type RecordSortKey = 'track' | 'car' | 'best' | 'theoretical' | 'gap' | 'laps' | 'lastDriven'
export interface RecordSort { key: RecordSortKey; dir: 'asc' | 'desc' }

export const DEFAULT_RECORD_SORT: RecordSort = { key: 'track', dir: 'asc' }

/** Same column again flips the direction; a new column starts where it makes sense (most laps / latest first). */
export function nextRecordSort(cur: RecordSort, key: RecordSortKey): RecordSort {
    if (cur.key === key) return { key, dir: cur.dir === 'asc' ? 'desc' : 'asc' }
    return { key, dir: key === 'laps' || key === 'lastDriven' ? 'desc' : 'asc' }
}

function recordValue(r: TrackRecord, key: RecordSortKey): string | number | null {
    switch (key) {
        case 'track': return r.track
        case 'car': return r.car
        case 'best': return r.bestLapMs
        case 'theoretical': return r.theoreticalMs
        case 'gap': return r.bestLapMs !== null && r.theoreticalMs !== null ? r.bestLapMs - r.theoreticalMs : null
        case 'laps': return r.laps
        case 'lastDriven': return r.lastDriven
    }
}

/** Sorted copy; empty values always last, ties by track, then car. */
export function sortRecords(records: TrackRecord[], sort: RecordSort): TrackRecord[] {
    const dir = sort.dir === 'asc' ? 1 : -1
    const text = (a: string, b: string) => a.localeCompare(b, 'en', { sensitivity: 'base' })
    return [...records].sort((a, b) => {
        const va = recordValue(a, sort.key)
        const vb = recordValue(b, sort.key)
        if (va === null && vb !== null) return 1
        if (vb === null && va !== null) return -1
        const c = va === null || vb === null ? 0
            : typeof va === 'number' && typeof vb === 'number' ? va - vb : text(String(va), String(vb))
        return c !== 0 ? dir * c : text(a.track, b.track) || text(a.car, b.car)
    })
}

/** Venues with placeable incidents (recorded telemetry), most incidents first. */
export function incidentTracks(entries: CareerEntry[]): { track: string; incidents: number }[] {
    const by = new Map<string, number>()
    for (const e of entries) {
        const n = e.contacts + e.penalties + e.trackLimits
        if (!e.track || !n || !e.sessionIds.length) continue
        by.set(e.track, (by.get(e.track) ?? 0) + n)
    }
    return [...by].map(([track, incidents]) => ({ track, incidents })).sort((a, b) => b.incidents - a.incidents || a.track.localeCompare(b.track))
}
