/**
 * Compact summaries of a finished lap / stage run for the live voice feedback (src/worker/feedback):
 * times and deltas, the most expensive corners with one cause each, the best improvement.
 * Built on the same per-corner analysis as Claude's MCP tools (coach.ts); thresholds in thresholds.ts.
 */
import type { CornerInfo, LapAnalysis } from '../../shared/analysis'
import type { LapTrace } from '../analysis/lap-trace'
import { coachLap, type CornerReport, type Finding, type FindingKind, type Traction } from './coach'
import { FEEDBACK_THRESHOLDS as T } from './thresholds'

export type LossCause = 'EARLY_BRAKING' | 'LATE_BRAKING' | 'LOW_MIN_SPEED' | 'LATE_THROTTLE' | 'WIDE_LINE' | 'UNKNOWN'
/** Rally adds what a stage run's telemetry shows besides driving technique. */
export type StageLossCause = LossCause | 'OFF_TRACK' | 'SPIN' | 'HEAVY_IMPACT'

export interface Loss<C extends string = LossCause> {
    /** Corner number (of the comparison lap when there is one); null for an incident between corners. */
    corner: number | null
    /** "L" / "R" or the co-driver's call (AC Rally). */
    label: string
    atM: number
    /** Seconds lost against the comparison lap; null without one. */
    timeLost: number | null
    cause: C
    /** The finding behind the cause (e.g. "wheelspin" with cause UNKNOWN), for the wording. */
    finding: FindingKind | null
    /** How much that finding weighs on its own (used without a comparison lap). */
    severity: Finding['severity'] | null
}

export interface LapSummary {
    kind: 'lap'
    lapNumber: number
    /** Seconds. */
    lapTime: number
    /** Against the best lap before this one (same track + car); null if there was none. */
    deltaToBest: number | null
    /** Against the previous valid lap of the session. */
    deltaToPrevious: number | null
    isPersonalBest: boolean
    sectors: { index: number; time: number; deltaToBest: number | null }[]
    /** At most FEEDBACK_THRESHOLDS.lapLosses, the most expensive first, each ≥ minLossS. */
    losses: Loss[]
    /** The corner gained most against the previous lap (≥ minGainS). */
    gain: { corner: number; label: string; atM: number; timeGained: number } | null
}

export interface StageSplit {
    index: number
    fromM: number
    toM: number
    time: number
    /** Against the comparison run; null without one. */
    delta: number | null
    /** game = the game's own splits; distance = FEEDBACK_THRESHOLDS.stageSegmentM segments. */
    source: 'game' | 'distance'
}

export interface StageSummary {
    kind: 'stage'
    stageTime: number
    lengthM: number
    /** Against the previous run of this stage (same car). */
    deltaToPrevious: number | null
    /** Against the best run before this one. */
    deltaToBest: number | null
    isPersonalBest: boolean
    splits: StageSplit[]
    /** At most FEEDBACK_THRESHOLDS.stageLosses: incidents and the most expensive corners. */
    losses: Loss<StageLossCause>[]
    /** The best section (largest gain, or without a comparison the fastest clean one). */
    strongest: { index: number; fromM: number; toM: number; timeGained: number | null } | null
}

// ── helpers ──────────────────────────────────────────────────────────────────

function idx(l: LapAnalysis, m: number): number {
    return Math.max(0, Math.min(l.distM.length - 1, Math.round(m / l.stepM)))
}

/** Seconds since the lap start at a distance. */
function timeAt(l: LapAnalysis, m: number): number {
    return l.timeMs[idx(l, m)]! / 1000
}

function lengthOf(l: LapAnalysis): number {
    return (l.distM.length - 1) * l.stepM
}

const labelOf = (c: Pick<CornerInfo, 'isLeft'>) => (c.isLeft ? 'L' : 'R')
const cornerStart = (c: CornerInfo) => Math.max(0, c.brakeM ?? c.entryM)

const ENTRY_ORDER: FindingKind[] = ['brake-late', 'brake-early', 'overslowed', 'entry-too-fast', 'lock-up', 'brake-soft', 'brake-slow-build-up', 'coasting']
const EXIT_ORDER: FindingKind[] = ['throttle-late', 'wheelspin', 'gear-too-low', 'gear-too-high', 'oversteer-on-throttle', 'throttle-hesitant', 'exit-slow', 'brake-past-apex', 'brake-late', 'entry-too-fast']
const CAUSE: Partial<Record<FindingKind, LossCause>> = {
    'brake-early': 'EARLY_BRAKING',
    'brake-soft': 'EARLY_BRAKING',
    'brake-slow-build-up': 'EARLY_BRAKING',
    'brake-late': 'LATE_BRAKING',
    'entry-too-fast': 'LATE_BRAKING',
    'lock-up': 'LATE_BRAKING',
    'brake-past-apex': 'LATE_BRAKING',
    'overslowed': 'LOW_MIN_SPEED',
    'coasting': 'LOW_MIN_SPEED',
    'throttle-late': 'LATE_THROTTLE',
    'throttle-hesitant': 'LATE_THROTTLE',
    'exit-slow': 'LATE_THROTTLE',
}

function pick(findings: Finding[], phase: Finding['phase'], order: FindingKind[]): Finding | null {
    for (const k of order) {
        const f = findings.find(x => x.kind === k && x.phase === phase)
        if (f) return f
    }
    return null
}

/** Largest distance between the two lines through a corner, m; null without positions. */
export function lineOffset(lap: LapAnalysis, ref: LapAnalysis, c: CornerInfo): number | null {
    let max: number | null = null
    for (let i = idx(ref, c.entryM); i <= idx(ref, c.exitM); i++) {
        if (i >= lap.mapX.length) break
        const a = lap.mapX[i]!, b = lap.mapY[i]!, x = ref.mapX[i]!, y = ref.mapY[i]!
        if ((a === 0 && b === 0) || (x === 0 && y === 0)) return null
        max = Math.max(max ?? 0, Math.hypot(a - x, b - y))
    }
    return max
}

/** The one cause of a corner's loss: the finding of the more expensive phase, else the line or the corner speed. */
export function lossCause(r: CornerReport, lap: LapAnalysis, ref: LapAnalysis | null, refCorner: CornerInfo): { cause: LossCause; finding: Finding | null } {
    const entryFirst = !r.loss || r.loss.entryMs >= r.loss.exitMs + Math.max(0, r.loss.straightMs)
    const f = entryFirst
        ? pick(r.findings, 'entry', ENTRY_ORDER) ?? pick(r.findings, 'exit', EXIT_ORDER)
        : pick(r.findings, 'exit', EXIT_ORDER) ?? pick(r.findings, 'entry', ENTRY_ORDER)
    if (f) return { cause: CAUSE[f.kind] ?? 'UNKNOWN', finding: f }
    if (ref) {
        const off = lineOffset(lap, ref, refCorner)
        if (off !== null && off > T.wideLineM) return { cause: 'WIDE_LINE', finding: null }
    }
    if (r.lap && r.reference && r.lap.minKmh < r.reference.minKmh - T.lowMinSpeedKmh) return { cause: 'LOW_MIN_SPEED', finding: null }
    return { cause: 'UNKNOWN', finding: null }
}

function cornerLosses(lap: LapAnalysis, lapTraction: Traction | null, ref: LapAnalysis | null, refTraction: Traction | null, rally: boolean): Loss[] {
    const base = ref ?? lap
    return coachLap(lap, lapTraction, ref, refTraction, { rally }).corners.map((r, k): Loss => {
        const c = base.corners[k]!
        const { cause, finding } = lossCause(r, lap, ref, c)
        return { corner: r.corner, label: r.label, atM: Math.round(cornerStart(c)), timeLost: r.loss ? r.loss.totalMs / 1000 : null, cause, finding: finding?.kind ?? null, severity: finding?.severity ?? null }
    })
}

// ── laps ─────────────────────────────────────────────────────────────────────

export interface LapSummaryInput {
    lap: LapAnalysis
    lapTraction: Traction | null
    /** The best lap before this one, on the lap's grid (lap.deltaMs is to it); null if there is none. */
    best: LapAnalysis | null
    bestTraction: Traction | null
    previous: LapAnalysis | null
}

export function summarizeLap(i: LapSummaryInput): LapSummary {
    const { lap, best, previous } = i
    const lapTime = (lap.lapTimeMs ?? 0) / 1000
    const bestTime = best?.lapTimeMs != null ? best.lapTimeMs / 1000 : null
    const prevTime = previous?.lapTimeMs != null ? previous.lapTimeMs / 1000 : null

    const losses = best
        ? cornerLosses(lap, i.lapTraction, best, i.bestTraction, false)
            .filter(l => l.timeLost !== null && l.timeLost >= T.minLossS)
            .sort((a, b) => b.timeLost! - a.timeLost!)
            .slice(0, T.lapLosses)
        : []

    const sectors = sectorTimes(lap).map((time, index) => {
        const ref = best ? sectorTimes(best)[index] : undefined
        return { index, time, deltaToBest: ref === undefined || best!.sectorMs.length !== lap.sectorMs.length ? null : time - ref }
    })

    let gain: LapSummary['gain'] = null
    if (previous) {
        const base = best ?? lap
        const marks = base.corners.map(cornerStart)
        base.corners.forEach((c, k) => {
            const from = marks[k]!
            const to = Math.min(marks[k + 1] ?? lengthOf(lap), lengthOf(lap), lengthOf(previous))
            if (to <= from) return
            const g = (timeAt(previous, to) - timeAt(previous, from)) - (timeAt(lap, to) - timeAt(lap, from))
            if (g >= T.minGainS && (!gain || g > gain.timeGained)) gain = { corner: c.number, label: labelOf(c), atM: Math.round(from), timeGained: g }
        })
    }

    return {
        kind: 'lap',
        lapNumber: lap.lapNumber,
        lapTime,
        deltaToBest: bestTime === null ? null : lapTime - bestTime,
        deltaToPrevious: prevTime === null ? null : lapTime - prevTime,
        isPersonalBest: bestTime === null || lapTime < bestTime,
        sectors,
        losses,
        gain,
    }
}

/** Sector durations of a lap (s); [] if any is missing. */
function sectorTimes(l: LapAnalysis): number[] {
    return l.sectorMs.length && l.sectorMs.every(s => s !== null) ? l.sectorMs.map(s => s! / 1000) : []
}

// ── stages ───────────────────────────────────────────────────────────────────

export interface Incident {
    cause: 'OFF_TRACK' | 'SPIN' | 'HEAVY_IMPACT'
    atM: number
}

/**
 * Incidents in a stage run's time trace (heuristics, see thresholds.ts): a deceleration far beyond
 * braking = impact; slowing to a near stop mid-stage = spin (with big steering before) or off the
 * road; the car jumping = reset onto the road.
 */
export function detectIncidents(t: LapTrace): Incident[] {
    const out: Incident[] = []
    const d = t.distM
    if (!d || t.count < 3) return out
    const end = d[t.count - 1]!
    const inside = (m: number) => m > T.incidentMarginM && m < end - T.incidentMarginM
    const add = (cause: Incident['cause'], i: number) => {
        const atM = Math.round(d[i]!)
        if (!out.some(x => Math.abs(x.atM - atM) < 50)) out.push({ cause, atM })
    }
    let armed = false
    let quietUntil = -Infinity
    for (let i = 1; i < t.count; i++) {
        const ms = t.timeMs[i]!
        const v = t.speed[i]!
        // reset onto the road
        const x0 = t.posX?.[i - 1] ?? 0, y0 = t.posY?.[i - 1] ?? 0, x1 = t.posX?.[i] ?? 0, y1 = t.posY?.[i] ?? 0
        if ((x0 !== 0 || y0 !== 0) && (x1 !== 0 || y1 !== 0) && Math.hypot(x1 - x0, y1 - y0) > T.resetJumpM && inside(d[i]!)) {
            add('OFF_TRACK', i)
            quietUntil = ms + 3000
        }
        // impact: deceleration over ~0.1 s far beyond braking
        let j = i
        while (j > 0 && ms - t.timeMs[j - 1]! <= 100) j--
        const dt = (ms - t.timeMs[j]!) / 1000
        if (dt > 0.05 && ms > quietUntil) {
            const decelG = ((t.speed[j]! - v) / 3.6) / dt / 9.81
            if (decelG > T.impactG && t.speed[j]! > 30 && t.brake[i]! < 0.5 && inside(d[i]!)) {
                add('HEAVY_IMPACT', i)
                quietUntil = ms + 3000
            }
        }
        // near stop mid-stage
        if (v > T.spinFromKmh) armed = true
        if (armed && v < T.stoppedKmh && inside(d[i]!) && ms > quietUntil) {
            armed = false
            let steer = 0
            for (let k = i; k >= 0 && ms - t.timeMs[k]! <= 3000; k--) steer = Math.max(steer, Math.abs(t.steer[k]!))
            add(steer > T.spinSteerPct ? 'SPIN' : 'OFF_TRACK', i)
        }
    }
    return out
}

export interface StageSummaryInput {
    stage: LapAnalysis
    traction: Traction | null
    /** The best run before this one, on the stage's grid (stage.deltaMs is to it); null if there is none. */
    best: LapAnalysis | null
    bestTraction: Traction | null
    /** Time of the previous run of this stage (s), if any. */
    previousTime: number | null
    /** The run's time trace (for incidents). */
    trace: LapTrace
}

export function summarizeStage(i: StageSummaryInput): StageSummary {
    const { stage, best } = i
    const stageTime = (stage.lapTimeMs ?? 0) / 1000
    const bestTime = best?.lapTimeMs != null ? best.lapTimeMs / 1000 : null
    const length = lengthOf(stage)
    const comparable = best !== null ? Math.min(length, lengthOf(best)) : length

    // splits: the game's, else fixed segments
    const splits: StageSplit[] = []
    const game = sectorTimes(stage)
    if (game.length >= 2) {
        let cum = 0
        let from = 0
        game.forEach((time, index) => {
            cum += time
            const k = stage.timeMs.findIndex(ms => ms / 1000 >= cum)
            const to = index === game.length - 1 || k < 0 ? length : k * stage.stepM
            const bestSplit = best && best.sectorMs.length === stage.sectorMs.length ? sectorTimes(best)[index] : undefined
            const delta = bestSplit !== undefined ? time - bestSplit
                : best && to <= comparable ? time - (timeAt(best, to) - timeAt(best, from)) : null
            splits.push({ index, fromM: Math.round(from), toM: Math.round(to), time, delta, source: 'game' })
            from = to
        })
    } else {
        for (let from = 0, index = 0; from < length - 1; from += T.stageSegmentM, index++) {
            const to = Math.min(length, from + T.stageSegmentM)
            const time = timeAt(stage, to) - timeAt(stage, from)
            const delta = best && to <= comparable ? time - (timeAt(best, to) - timeAt(best, from)) : null
            splits.push({ index, fromM: Math.round(from), toM: Math.round(to), time, delta, source: 'distance' })
        }
    }

    // incidents first (they explain more than technique), then corners
    const incidents = detectIncidents(i.trace)
    const corners: Loss<StageLossCause>[] = cornerLosses(stage, i.traction, best, i.bestTraction, true)
    const lossAround = (m: number) => {
        if (!best || !stage.deltaMs) return null
        const d = stage.deltaMs
        const at = (x: number) => d[Math.max(0, Math.min(d.length - 1, Math.round(x / stage.stepM)))]!
        return (at(Math.min(comparable, m + 300)) - at(Math.max(0, m - 50))) / 1000
    }
    const incidentLosses: Loss<StageLossCause>[] = incidents.map(x => {
        const near = (best ?? stage).corners.find(c => x.atM >= cornerStart(c) - 50 && x.atM <= c.exitM + 50)
        return { corner: near?.number ?? null, label: near ? labelOf(near) : '', atM: x.atM, timeLost: lossAround(x.atM), cause: x.cause, finding: null, severity: null }
    })
    const cornerList = corners.filter(c => !incidentLosses.some(x => x.corner !== null && x.corner === c.corner))
    const ranked = best
        ? cornerList.filter(l => l.timeLost !== null && l.timeLost >= T.minLossS).sort((a, b) => b.timeLost! - a.timeLost!)
        // without a comparison only what weighs on its own, away from the start and the finish
        : cornerList.filter(l => (l.severity === 'medium' || l.severity === 'high') && l.atM > T.incidentMarginM && l.atM < length - T.incidentMarginM)
    // With a comparison run everything is ranked by time; without one incidents come first, then corners in order.
    const all = [...incidentLosses, ...ranked]
    const ordered = best ? all.sort((a, b) => (b.timeLost ?? 0) - (a.timeLost ?? 0)) : all
    // one mention per place: the same cause in neighbouring corners is one mistake
    const losses: Loss<StageLossCause>[] = []
    for (const l of ordered) if (!losses.some(k => k.cause === l.cause && Math.abs(k.atM - l.atM) < T.sameMistakeM)) losses.push(l)
    losses.splice(T.stageLosses)

    let strongest: StageSummary['strongest'] = null
    if (best) {
        for (const s of splits) {
            if (s.delta !== null && -s.delta >= T.minGainS && (!strongest || -s.delta > strongest.timeGained!)) strongest = { index: s.index, fromM: s.fromM, toM: s.toM, timeGained: -s.delta }
        }
    } else {
        let bestSpeed = 0
        for (const s of splits) {
            if (incidents.some(x => x.atM >= s.fromM && x.atM < s.toM) || s.time <= 0) continue
            const v = (s.toM - s.fromM) / s.time
            if (v > bestSpeed) { bestSpeed = v; strongest = { index: s.index, fromM: s.fromM, toM: s.toM, timeGained: null } }
        }
    }

    return {
        kind: 'stage',
        stageTime,
        lengthM: Math.round(length),
        deltaToPrevious: i.previousTime === null ? null : stageTime - i.previousTime,
        deltaToBest: bestTime === null ? null : stageTime - bestTime,
        isPersonalBest: bestTime === null || stageTime < bestTime,
        splits,
        losses,
        strongest,
    }
}
