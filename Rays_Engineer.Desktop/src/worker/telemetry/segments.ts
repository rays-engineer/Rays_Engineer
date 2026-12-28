/**
 * Lap segmentation from LMU's event tables (see docs/SCHEMA.md):
 * finish-line crossings are changes of "Current Sector" to 1; lap time and
 * validity come from "Lap Time" at the closing crossing (0 = invalid), sector
 * times from "Last Sector1" and the cumulative "Last Sector2" (3 sectors).
 * The app's own recordings (any number of sectors, e.g. AC's 2) write
 * "Split Time" instead: one row per split boundary, at the
 * boundary, with the cumulative time since the lap start.
 */

export interface Event {
    ts: number
    value: number
}

export type LapKind = 'lap' | 'partial'

export interface LapSegment {
    /** 0-based position within the recording. */
    index: number
    kind: LapKind
    startTs: number
    endTs: number
    /** Official lap time (valid laps) or measured crossing-to-crossing time; null for partial segments. */
    lapTimeMs: number | null
    isValid: boolean
    /** One entry per sector (null = no valid time); empty for partial segments. */
    sectorMs: (number | null)[]
    /** Car was in the pit lane at some point during the segment. */
    inPits: boolean
}

export interface SegmentInput {
    t0: number
    tEnd: number
    currentSector: Event[]
    lapTime: Event[]
    lastSector1: Event[]
    lastSector2: Event[]
    /** "Split Time" (app recordings only); takes precedence over Last Sector1/2. */
    splitTime?: Event[]
    /**
     * ACC recordings before RecorderVersion 4: each "Split Time" was the previous one plus
     * ACC's split time (already since the lap start); the differences are the true split times.
     */
    splitsSummed?: boolean
    inPits: Event[]
}

/** Events at a crossing are written with the crossing's ts; allow for clock jitter. */
const AT_TOLERANCE_S = 0.25

/** Value in effect at time t (last event with ts ≤ t + tolerance), or `fallback`. */
export function stateAt(events: Event[], t: number, fallback = 0): number {
    let v = fallback
    for (const e of events) {
        if (e.ts <= t + AT_TOLERANCE_S) v = e.value
        else break
    }
    return v
}

function anyActive(events: Event[], from: number, to: number): boolean {
    if (stateAt(events, from) !== 0) return true
    return events.some(e => e.ts > from && e.ts < to && e.value !== 0)
}

export function finishLineCrossings(currentSector: Event[], t0: number): number[] {
    const out: number[] = []
    let prev: number | null = null
    for (const e of currentSector) {
        // The first row is the state at recording start, not a crossing.
        if (prev !== null && e.value === 1 && prev !== 1 && e.ts > t0) out.push(e.ts)
        prev = e.value
    }
    return out
}

const ms = (s: number) => Math.round(s * 1000)

export function segmentLaps(input: SegmentInput): LapSegment[] {
    const ev = (a: Event[]) => [...a].sort((x, y) => x.ts - y.ts)
    const lapTime = ev(input.lapTime)
    const s1 = ev(input.lastSector1)
    const s2 = ev(input.lastSector2)
    const splits = ev(input.splitTime ?? [])
    const pits = ev(input.inPits)
    const crossings = finishLineCrossings(ev(input.currentSector), input.t0)
    const bounds = [input.t0, ...crossings.filter(c => c < input.tEnd), input.tEnd]

    const out: LapSegment[] = []
    for (let i = 0; i < bounds.length - 1; i++) {
        const startTs = bounds[i]!
        const endTs = bounds[i + 1]!
        if (endTs - startTs <= 0) continue
        const complete = i > 0 && i < bounds.length - 2
        const base = { index: out.length, startTs, endTs, inPits: anyActive(pits, startTs, endTs) }
        if (!complete) {
            out.push({ ...base, kind: 'partial', lapTimeMs: null, isValid: false, sectorMs: [] })
            continue
        }
        const official = stateAt(lapTime, endTs)
        const isValid = official > 0
        let lapSplits = splits.filter(e => e.ts > startTs && e.ts < endTs).map(e => e.value)
        if (input.splitsSummed) lapSplits = lapSplits.map((v, k) => v - (lapSplits[k - 1] ?? 0))
        out.push({
            ...base,
            kind: 'lap',
            lapTimeMs: ms(isValid ? official : endTs - startTs),
            isValid,
            sectorMs: lapSplits.length
                ? sectorsFromSplits(lapSplits, isValid ? official : null)
                : sectorsFromLmu(stateAt(s1, endTs), stateAt(s2, endTs), official),
        })
    }
    return out
}

/** Cumulative split times (+ the lap time, if valid) → time per sector. */
function sectorsFromSplits(splits: number[], official: number | null): (number | null)[] {
    const bounds = [0, ...splits, official ?? NaN]
    return bounds.slice(1).map((b, i) => (b > bounds[i]! ? ms(b - bounds[i]!) : null))
}

/** LMU: sector 1, cumulative sector 1 + 2, lap time (0 = invalid). */
function sectorsFromLmu(sec1: number, sec12: number, official: number): (number | null)[] {
    return [
        sec1 > 0 ? ms(sec1) : null,
        sec1 > 0 && sec12 > sec1 ? ms(sec12 - sec1) : null,
        official > 0 && sec12 > 0 && official > sec12 ? ms(official - sec12) : null,
    ]
}
