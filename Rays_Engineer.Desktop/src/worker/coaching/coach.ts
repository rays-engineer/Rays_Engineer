/**
 * Driving analysis for the Claude integration (src/mcp): measures every corner of a lap
 * (braking, coasting, throttle, traction) and, against a reference lap on the same
 * distance grid, how much time each phase costs. Deterministic and game-agnostic —
 * Claude only turns the findings into advice, it does not compute them.
 */
import { matchCorner, type CornerInfo, type LapAnalysis, type PhaseLoss } from '../../shared/analysis'
import { RAYS } from '../../shared/channels'
import type { GameId } from '../../shared/games'

const BRAKE_ON = 0.05
const THROTTLE_ON = 0.10
const FULL_THROTTLE = 0.95
/** Wheel faster / slower than the car by this ratio = spinning / locking (wheel-speed traction). */
const SPIN_RATIO = 1.10
const LOCK_RATIO = 0.85
const TRACTION_MIN_KMH = 25

/** Differences below these are noise. */
const BRAKE_POINT_M = 8
const SPEED_KMH = 3
const THROTTLE_POINT_M = 10
const PEAK_BRAKE = 0.15
const MIN_LOSS_MS = 20

// ── Traction (wheelspin / lock-up) ───────────────────────────────────────────

/**
 * Where the car had no grip, 0…1 per grid point. LMU records no wheel slip (docs/SCHEMA.md) but
 * marks traction control and ABS interventions (`TC`, `ABS` events); the app's own recordings
 * carry real wheel speeds (wheel rotation × tyre radius), compared with the car's speed.
 */
export interface Traction {
    source: 'lmu-aids' | 'wheel-speed'
    /** TC intervening / a wheel spinning. */
    spin: Float32Array
    /** ABS intervening / a wheel locking. */
    lock: Float32Array
}

/** Extra channels coaching reads per game (see `tractionFrom`, `gearModel`). */
export function coachingChannels(game: GameId): string[] {
    return game === 'lmu' ? ['TC', 'ABS', 'TCLevel', 'ABSLevel', LMU_RPM] : [RAYS.wheelSpeed, RAYS.rpm]
}

// ── Gears (engine speed per gear) ────────────────────────────────────────────

const LMU_RPM = 'Engine RPM'
/** Below this share of the shift point at the slowest point the engine is off its strong range. */
const LOW_RPM_SHARE = 0.6
/** A lower gear must stay below this share of the shift point at the slowest point. */
const LOWER_GEAR_MAX_SHARE = 0.92
/** At or above this share at the slowest point the gear is nearly used up. */
const HIGH_RPM_SHARE = 0.85
/** A higher gear must still pull: at least this share of the shift point. */
const HIGHER_GEAR_MIN_SHARE = 0.55
/** An upshift this soon after the slowest point means the gear was used up in the corner. */
const EARLY_UPSHIFT_M = 40

/** The lap's engine speed on its grid (LMU "Engine RPM", the app's recordings "RPM"), if recorded. */
export function rpmOf(l: Pick<LapAnalysis, 'extra'>): Float32Array | null {
    return l.extra[LMU_RPM]?.[0] ?? l.extra[RAYS.rpm]?.[0] ?? null
}

/**
 * What the lap tells about the gearbox: km/h per 1000 rpm in each gear (median while driving on
 * the throttle) and where the driver shifts up (median rpm just before upshifts). No torque curve
 * is known — the shift point stands in for "the top of the useful rev range".
 */
export interface GearModel {
    kmhPer1000: Record<number, number>
    shiftRpm: number | null
    maxRpm: number
}

function median(v: number[]): number {
    const s = [...v].sort((a, b) => a - b)
    const k = s.length >> 1
    return s.length % 2 ? s[k]! : (s[k - 1]! + s[k]!) / 2
}

export function gearModel(l: Pick<LapAnalysis, 'speed' | 'throttle' | 'gear' | 'extra'>): GearModel | null {
    const rpm = rpmOf(l)
    if (!rpm) return null
    const per = new Map<number, number[]>()
    const shifts: number[] = []
    let maxRpm = 0
    for (let i = 0; i < l.gear.length; i++) {
        const g = l.gear[i]!, r = rpm[i]!, v = l.speed[i]!
        maxRpm = Math.max(maxRpm, r)
        if (g >= 1 && r > 1500 && v > 15 && l.throttle[i]! > 0.5) {
            const list = per.get(g) ?? []
            list.push((v / r) * 1000)
            per.set(g, list)
        }
        if (i > 0 && g > l.gear[i - 1]! && l.gear[i - 1]! >= 1) {
            let before = 0
            for (let k = Math.max(0, i - 6); k < i; k++) before = Math.max(before, rpm[k]!)
            if (before > 1500) shifts.push(before)
        }
    }
    const kmhPer1000: Record<number, number> = {}
    for (const [g, list] of per) if (list.length >= 15) kmhPer1000[g] = median(list)
    if (!Object.keys(kmhPer1000).length) return null
    return { kmhPer1000, shiftRpm: shifts.length >= 2 ? median(shifts) : null, maxRpm }
}

export function tractionFrom(game: GameId, lap: Pick<LapAnalysis, 'speed' | 'brake'>, extra: Record<string, Float32Array[]>): Traction | null {
    const n = lap.speed.length
    if (game === 'lmu') {
        const tc = extra['TC']?.[0]
        const abs = extra['ABS']?.[0]
        if (!tc && !abs) return null
        return { source: 'lmu-aids', spin: tc ?? new Float32Array(n), lock: abs ?? new Float32Array(n) }
    }
    const wheels = extra[RAYS.wheelSpeed]
    if (!wheels || wheels.length !== 4) return null
    // A game without tyre radii leaves the wheel speeds at 0.
    let sum = 0
    for (const w of wheels) for (let i = 0; i < w.length; i++) sum += w[i]!
    if (sum < n) return null
    const spin = new Float32Array(n)
    const lock = new Float32Array(n)
    for (let i = 0; i < n; i++) {
        const v = lap.speed[i]!
        if (v < TRACTION_MIN_KMH) continue
        let hi = 0
        let lo = Infinity
        for (const w of wheels) {
            const r = ((w[i] ?? 0) * 3.6) / v
            hi = Math.max(hi, r)
            lo = Math.min(lo, r)
        }
        if (hi > SPIN_RATIO) spin[i] = 1
        if (lo < LOCK_RATIO && lap.brake[i]! > BRAKE_ON) lock[i] = 1
    }
    return { source: 'wheel-speed', spin, lock }
}

// ── Per-corner measurements ──────────────────────────────────────────────────

export interface CornerMetrics {
    /** Where the corner starts for timing: the brake point, else the entry. */
    startM: number
    brakeM: number | null
    /** Brake below 5 % again after the brake point. */
    brakeReleaseM: number | null
    /** Highest brake pressure, %. */
    peakBrakePct: number | null
    /** Brake point → 90 % of the peak pressure, s. */
    brakeBuildUpS: number | null
    /** Neither brake nor throttle between brake release and throttle on, s. */
    coastS: number
    throttleM: number | null
    /** Throttle on → full throttle (≥ 95 %), s; null if full throttle is not reached by the exit. */
    throttleToFullS: number | null
    /** Times the throttle dropped by ≥ 20 % on the way to full throttle. */
    throttleLifts: number
    entryKmh: number
    minKmh: number
    exitKmh: number
    apexM: number
    lineApexM: number
    exitM: number
    gearAtApex: number | null
    /** Share of the throttle phase with wheelspin / TC, %; null without traction data. */
    spinPct: number | null
    /** Share of the braking phase with lock-up / ABS, %; null without traction data. */
    lockPct: number | null
    /** Metres of steering against the corner while on the throttle (catching a sliding rear). */
    countersteerM: number
    /** Corner start → exit, ms. */
    timeMs: number
    /** Engine speed at the slowest point; null without an rpm channel. */
    rpmAtApex: number | null
    /** The same speed one gear lower / higher, from the lap's gear ratios; null if unknown. */
    rpmOneDown: number | null
    rpmOneUp: number | null
    /** Where the driver usually shifts up (whole lap). */
    shiftRpm: number | null
    /** Mean acceleration from the slowest point to the exit, G. */
    exitAccelG: number | null
    /** Metres from the slowest point to the first upshift before the exit; null if none. */
    upshiftAfterApexM: number | null
}

function idx(l: LapAnalysis, m: number): number {
    return Math.max(0, Math.min(l.distM.length - 1, Math.round(m / l.stepM)))
}

function timeAt(l: LapAnalysis, m: number): number {
    return l.timeMs[idx(l, m)]!
}

function round(v: number, digits = 0): number {
    const f = 10 ** digits
    return Math.round(v * f) / f
}

export function measureCornerPhases(l: LapAnalysis, c: CornerInfo, traction: Traction | null, gears: GearModel | null = null): CornerMetrics {
    const startM = c.brakeM ?? c.entryM
    const exitI = idx(l, c.exitM)
    const apexI = idx(l, c.apexM)

    let releaseI: number | null = null
    let peak: number | null = null
    let buildUpS: number | null = null
    let lockPct: number | null = null
    if (c.brakeM !== null) {
        const b0 = idx(l, c.brakeM)
        releaseI = exitI
        for (let i = b0 + 1; i < exitI; i++) {
            if (l.brake[i]! < BRAKE_ON && l.brake[i + 1]! < BRAKE_ON) { releaseI = i; break }
        }
        peak = 0
        for (let i = b0; i <= releaseI; i++) peak = Math.max(peak, l.brake[i]!)
        for (let i = b0; i <= releaseI; i++) {
            if (l.brake[i]! >= 0.9 * peak) { buildUpS = (l.timeMs[i]! - l.timeMs[b0]!) / 1000; break }
        }
        if (traction) {
            let n = 0
            let hit = 0
            for (let i = b0; i <= releaseI; i++) if (l.brake[i]! > 0.2) { n++; hit += traction.lock[i]! }
            lockPct = n ? (100 * hit) / n : 0
        }
    }

    const throttleI = c.throttleM === null ? null : idx(l, c.throttleM)
    // Coasting: both pedals off between the end of braking (or the entry) and the throttle.
    let coastS = 0
    const coastFrom = releaseI ?? idx(l, c.entryM)
    const coastTo = throttleI ?? exitI
    for (let i = coastFrom; i < coastTo; i++) {
        if (l.brake[i]! < BRAKE_ON && l.throttle[i]! < THROTTLE_ON) coastS += (l.timeMs[i + 1]! - l.timeMs[i]!) / 1000
    }

    let toFullS: number | null = null
    let lifts = 0
    let spinPct: number | null = null
    if (throttleI !== null) {
        const limit = Math.min(l.distM.length - 1, exitI + Math.round(100 / l.stepM))
        let fullI: number | null = null
        let runMax = 0
        for (let i = throttleI; i <= limit; i++) {
            const t = l.throttle[i]!
            if (t >= FULL_THROTTLE) { fullI = i; break }
            if (t > runMax) runMax = t
            else if (runMax - t >= 0.2) { lifts++; runMax = t }
        }
        if (fullI !== null) toFullS = (l.timeMs[fullI]! - l.timeMs[throttleI]!) / 1000
        if (traction) {
            const to = Math.min(l.distM.length - 1, exitI + Math.round(50 / l.stepM))
            let n = 0
            let hit = 0
            for (let i = throttleI; i <= to; i++) if (l.throttle[i]! > 0.2) { n++; hit += traction.spin[i]! }
            spinPct = n ? (100 * hit) / n : 0
        }
    }

    // Steering against the corner direction while on the throttle: the rear stepping out.
    let counter = 0
    const csTo = Math.min(l.distM.length - 1, exitI + Math.round(30 / l.stepM))
    for (let i = apexI; i <= csTo; i++) {
        if (l.throttle[i]! < 0.3) continue
        const s = l.steer[i]!
        if (c.isLeft ? s > 5 : s < -5) counter++
    }

    const gear = l.gear[apexI]
    const rpm = rpmOf(l)
    const rpmAtApex = rpm ? rpm[apexI]! : null
    const at = (g: number) => (gears?.kmhPer1000[g] ? (c.minSpeedKmh / gears.kmhPer1000[g]!) * 1000 : null)
    const g0 = gear !== undefined && gear > 0 ? gear : null
    const dt = (l.timeMs[exitI]! - l.timeMs[apexI]!) / 1000
    let upshift: number | null = null
    for (let i = apexI + 1; i <= exitI && upshift === null; i++) if (l.gear[i]! > l.gear[i - 1]! && l.gear[i - 1]! >= 1) upshift = (i - apexI) * l.stepM
    return {
        startM,
        brakeM: c.brakeM,
        brakeReleaseM: releaseI === null ? null : releaseI * l.stepM,
        peakBrakePct: peak === null ? null : peak * 100,
        brakeBuildUpS: buildUpS,
        coastS,
        throttleM: c.throttleM,
        throttleToFullS: toFullS,
        throttleLifts: lifts,
        entryKmh: c.entrySpeedKmh,
        minKmh: c.minSpeedKmh,
        exitKmh: c.exitSpeedKmh,
        apexM: c.apexM,
        lineApexM: c.lineApexM,
        exitM: c.exitM,
        gearAtApex: gear !== undefined && gear > 0 ? gear : null,
        spinPct,
        lockPct,
        countersteerM: counter * l.stepM,
        timeMs: timeAt(l, c.exitM) - timeAt(l, startM),
        rpmAtApex,
        rpmOneDown: g0 !== null && g0 > 1 ? at(g0 - 1) : null,
        rpmOneUp: g0 !== null ? at(g0 + 1) : null,
        shiftRpm: gears?.shiftRpm ?? null,
        exitAccelG: dt > 0.2 ? ((c.exitSpeedKmh - c.minSpeedKmh) / 3.6) / dt / 9.81 : null,
        upshiftAfterApexM: upshift,
    }
}

// ── Findings ─────────────────────────────────────────────────────────────────

export type FindingKind =
    | 'brake-early' | 'brake-late' | 'brake-soft' | 'brake-slow-build-up' | 'brake-past-apex' | 'lock-up'
    | 'coasting' | 'overslowed' | 'entry-too-fast'
    | 'throttle-late' | 'throttle-hesitant' | 'wheelspin' | 'oversteer-on-throttle' | 'exit-slow'
    | 'gear' | 'gear-too-high' | 'gear-too-low'

export interface Finding {
    kind: FindingKind
    /** Corner number (of the reference lap when compared). */
    corner: number
    /** Part of the corner: entry = braking up to the slowest point, exit = from there to the next corner. */
    phase: 'entry' | 'exit'
    /** Where on the lap, m. */
    atM: number
    severity: 'high' | 'medium' | 'low'
    /** One factual sentence (English); Claude phrases the advice. */
    detail: string
}

export interface CornerReport {
    corner: number
    /** Co-driver's call (AC Rally) or L / R. */
    label: string
    lap: CornerMetrics | null
    reference: CornerMetrics | null
    loss: PhaseLoss | null
    findings: Finding[]
}

export interface LapCoaching {
    lapId: number
    referenceLapId: number | null
    /** Lap time minus reference lap time, ms (positive = slower). */
    gapMs: number | null
    traction: Traction['source'] | null
    /** The lap's gear ratios and shift point; null without an rpm channel. */
    gears: GearModel | null
    /** In lap order. */
    corners: CornerReport[]
}

/** Severity from the time the phase costs; without a reference the finding's own weight. */
function severityOf(lossMs: number | null, fallback: Finding['severity']): Finding['severity'] {
    if (lossMs === null) return fallback
    return lossMs >= 150 ? 'high' : lossMs >= 60 ? 'medium' : 'low'
}

function phaseLoss(lap: LapAnalysis, c: CornerInfo, nextStartM: number, lapStartM: number): PhaseLoss | null {
    const d = lap.deltaMs
    if (!d) return null
    const at = (m: number) => d[Math.max(0, Math.min(d.length - 1, Math.round(m / lap.stepM)))]!
    const start = Math.min(lapStartM, c.brakeM ?? c.entryM)
    const entryMs = at(c.apexM) - at(start)
    const exitMs = at(c.exitM) - at(c.apexM)
    const straightMs = at(Math.max(c.exitM, nextStartM)) - at(c.exitM)
    return { entryMs, exitMs, straightMs, totalMs: entryMs + exitMs + straightMs }
}

const rpmText = (v: number) => `${Math.round(v / 100) * 100} rpm`

/**
 * Would another gear suit the corner? Too high: the engine is far below where the driver shifts up,
 * and one gear lower still fits below it. Too low: the gear is used up at the slowest point (near
 * the shift point, an upshift right after) while the next gear still pulls — and wheelspin or an
 * early upshift show it. Against a reference the exit acceleration has to confirm it.
 */
export function gearChoice(m: CornerMetrics, r: CornerMetrics | null): { kind: 'gear-too-high' | 'gear-too-low'; fallback: Finding['severity']; detail: string } | null {
    const g = m.gearAtApex
    if (g === null || m.rpmAtApex === null || m.shiftRpm === null) return null
    const accel = m.exitAccelG !== null && r?.exitAccelG != null
        ? `; exit acceleration ${round(m.exitAccelG, 2)} G vs ${round(r.exitAccelG, 2)} G on the reference` : ''
    const weakerExit = !r || r.exitAccelG === null || m.exitAccelG === null || m.exitAccelG < r.exitAccelG - 0.03 || (r.gearAtApex !== null && r.gearAtApex < g)
    if (m.rpmOneDown !== null && m.rpmAtApex < LOW_RPM_SHARE * m.shiftRpm && m.rpmOneDown <= LOWER_GEAR_MAX_SHARE * m.shiftRpm && weakerExit) {
        return {
            kind: 'gear-too-high',
            fallback: r ? 'medium' : 'low',
            detail: `Gear ${g} at ${rpmText(m.rpmAtApex)} at the slowest point, well below the ~${rpmText(m.shiftRpm)} you shift up at: gear ${g - 1} would be at ~${rpmText(m.rpmOneDown)}, in the stronger part of the rev range${accel}.`,
        }
    }
    const usedUp = m.rpmAtApex >= HIGH_RPM_SHARE * m.shiftRpm || (m.upshiftAfterApexM !== null && m.upshiftAfterApexM <= EARLY_UPSHIFT_M)
    const evidence = (m.spinPct ?? 0) >= 20 || (m.upshiftAfterApexM !== null && m.upshiftAfterApexM <= EARLY_UPSHIFT_M)
    const strongerExit = !r || r.exitAccelG === null || m.exitAccelG === null || m.exitAccelG < r.exitAccelG - 0.03 || (r.gearAtApex !== null && r.gearAtApex > g)
    if (m.rpmOneUp !== null && usedUp && evidence && m.rpmOneUp >= HIGHER_GEAR_MIN_SHARE * m.shiftRpm && strongerExit) {
        const why = [
            m.upshiftAfterApexM !== null && m.upshiftAfterApexM <= EARLY_UPSHIFT_M ? `an upshift ${round(m.upshiftAfterApexM)} m later` : '',
            (m.spinPct ?? 0) >= 20 ? `wheelspin / TC in ${round(m.spinPct!)} % of the throttle phase` : '',
        ].filter(Boolean).join(' and ')
        return {
            kind: 'gear-too-low',
            fallback: r ? 'medium' : 'low',
            detail: `Gear ${g} at ${rpmText(m.rpmAtApex)} at the slowest point with ${why} (you shift up at ~${rpmText(m.shiftRpm)}): gear ${g + 1} would be at ~${rpmText(m.rpmOneUp)} — one shift less in the corner and gentler on the tyres${accel}.`,
        }
    }
    return null
}

/** Findings of one corner from its own measurements and, if given, the reference's (and the time each phase cost). */
export function cornerFindings(corner: number, m: CornerMetrics, r: CornerMetrics | null, loss: PhaseLoss | null, traction: Traction['source'] | null, rally: boolean): Finding[] {
    const out: Finding[] = []
    const entryLoss = loss ? loss.entryMs : null
    const exitLoss = loss ? loss.exitMs + Math.max(0, loss.straightMs) : null
    const add = (kind: FindingKind, phase: Finding['phase'], atM: number, fallback: Finding['severity'], detail: string) => {
        const l = phase === 'entry' ? entryLoss : exitLoss
        // A different gear is a hint, never the cause of the phase's loss on its own.
        const severity = kind === 'gear' ? 'low' : severityOf(l === null ? null : Math.max(0, l), fallback)
        out.push({ kind, corner, phase, atM: Math.round(atM), severity, detail })
    }
    const kmh = (v: number) => `${round(v)} km/h`

    if (r) {
        // ── braking point and pressure
        if (m.brakeM !== null && r.brakeM !== null) {
            const earlier = r.brakeM - m.brakeM
            const slowerMin = m.minKmh < r.minKmh - SPEED_KMH
            const slowerExit = m.exitKmh < r.exitKmh - SPEED_KMH
            if (earlier >= BRAKE_POINT_M && (entryLoss ?? 0) >= MIN_LOSS_MS) {
                add('brake-early', 'entry', m.brakeM, 'medium',
                    `Braked ${round(earlier)} m earlier than the reference (slowest point ${kmh(m.minKmh)} vs ${kmh(r.minKmh)}).`)
            } else if (-earlier >= BRAKE_POINT_M && (slowerMin || slowerExit)) {
                const why = slowerMin ? `slower at the slowest point (${kmh(m.minKmh)} vs ${kmh(r.minKmh)})` : `slower out of the corner (${kmh(m.exitKmh)} vs ${kmh(r.exitKmh)})`
                add('brake-late', slowerMin ? 'entry' : 'exit', m.brakeM, 'medium',
                    `Braked ${round(-earlier)} m later than the reference but was ${why}: the late braking did not pay off.`)
            }
        }
        if (m.peakBrakePct !== null && r.peakBrakePct !== null && m.peakBrakePct < r.peakBrakePct - PEAK_BRAKE * 100 && m.brakeM !== null) {
            add('brake-soft', 'entry', m.brakeM, 'medium',
                `Peak brake pressure ${round(m.peakBrakePct)} % vs ${round(r.peakBrakePct)} % on the reference: not braking hard enough.`)
        }
        if (m.brakeBuildUpS !== null && r.brakeBuildUpS !== null && m.brakeBuildUpS > r.brakeBuildUpS + 0.15 && m.brakeM !== null) {
            add('brake-slow-build-up', 'entry', m.brakeM, 'low',
                `Brake pressure took ${round(m.brakeBuildUpS, 2)} s to build up vs ${round(r.brakeBuildUpS, 2)} s on the reference.`)
        }
        // ── corner speed
        if (m.minKmh < r.minKmh - SPEED_KMH && !out.some(f => f.kind === 'brake-late')) {
            add('overslowed', 'entry', m.apexM, 'medium',
                `Slowest point ${kmh(m.minKmh)} vs ${kmh(r.minKmh)} on the reference: too much speed scrubbed off.`)
        } else if (m.minKmh > r.minKmh + SPEED_KMH && m.exitKmh < r.exitKmh - SPEED_KMH) {
            add('entry-too-fast', 'exit', m.apexM, 'medium',
                `Carried more speed through the slowest point (${kmh(m.minKmh)} vs ${kmh(r.minKmh)}) but left the corner slower (${kmh(m.exitKmh)} vs ${kmh(r.exitKmh)}): the entry compromised the exit.`)
        }
        if (m.coastS > r.coastS + 0.25 && m.coastS >= 0.3) {
            add('coasting', 'entry', m.brakeReleaseM ?? m.apexM, 'medium',
                `Coasted ${round(m.coastS, 2)} s without brake or throttle (reference ${round(r.coastS, 2)} s).`)
        }
        // ── throttle
        if (m.throttleM !== null && r.throttleM !== null) {
            const later = (m.throttleM - m.lineApexM) - (r.throttleM - r.lineApexM)
            if (later >= THROTTLE_POINT_M && (exitLoss ?? 0) >= MIN_LOSS_MS) {
                add('throttle-late', 'exit', m.throttleM, 'medium',
                    `Back on the throttle ${round(later)} m later (relative to the apex) than the reference.`)
            }
        }
        if (m.throttleToFullS !== null && r.throttleToFullS !== null && m.throttleToFullS > r.throttleToFullS + 0.3 && m.throttleM !== null) {
            add('throttle-hesitant', 'exit', m.throttleM, 'low',
                `Took ${round(m.throttleToFullS, 2)} s from throttle on to full throttle (reference ${round(r.throttleToFullS, 2)} s)${m.throttleLifts ? `, lifting ${m.throttleLifts}×` : ''}.`)
        }
        if (m.exitKmh < r.exitKmh - SPEED_KMH && loss && loss.straightMs >= MIN_LOSS_MS && !out.some(f => f.phase === 'exit')) {
            add('exit-slow', 'exit', m.exitM, 'medium',
                `Exit speed ${kmh(m.exitKmh)} vs ${kmh(r.exitKmh)} on the reference; the deficit costs time on the following straight.`)
        }
    }

    // ── gear choice: engine speed at the slowest point against where the driver shifts up
    const gearFinding = gearChoice(m, r)
    if (gearFinding) add(gearFinding.kind, 'exit', m.apexM, gearFinding.fallback, gearFinding.detail)

    if (r) {
        if (!gearFinding && m.gearAtApex !== null && r.gearAtApex !== null && m.gearAtApex !== r.gearAtApex) {
            add('gear', 'exit', m.apexM, 'low', `Gear ${m.gearAtApex} at the slowest point, the reference used gear ${r.gearAtApex}.`)
        }
    } else {
        // ── without a reference: only what is questionable on its own
        if (m.coastS >= 0.5) {
            add('coasting', 'entry', m.brakeReleaseM ?? m.apexM, 'medium', `Coasted ${round(m.coastS, 2)} s without brake or throttle.`)
        }
        if (m.throttleLifts >= 2 && m.throttleM !== null) {
            add('throttle-hesitant', 'exit', m.throttleM, 'low', `Lifted ${m.throttleLifts}× on the way to full throttle.`)
        }
    }

    // ── traction and brake release, with or without a reference (only where the reference did better)
    const aids = traction === 'lmu-aids'
    const better = (a: number | null, b: number | null, margin: number) => a !== null && b !== null && b >= a - margin
    if (m.spinPct !== null && m.spinPct >= (aids ? 30 : 20) && m.throttleM !== null && !better(m.spinPct, r?.spinPct ?? null, 10)) {
        add('wheelspin', 'exit', m.throttleM, 'medium',
            `${aids ? 'Traction control intervened' : 'Wheelspin'} during ${round(m.spinPct)} % of the throttle phase${r?.spinPct != null ? ` (reference ${round(r.spinPct)} %)` : ''}: more throttle than the tyres could take.`)
    }
    if (m.countersteerM >= (r ? 6 : 10) && m.throttleM !== null && (!rally || (m.spinPct ?? 0) >= 20) && !(r && r.countersteerM >= m.countersteerM - 2)) {
        add('oversteer-on-throttle', 'exit', m.throttleM, rally ? 'low' : 'medium',
            `Countersteered over ${round(m.countersteerM)} m on the throttle${r ? ` (reference ${round(r.countersteerM)} m)` : ''}: the rear stepped out under power.`)
    }
    // ABS working through much of the braking is normal with ABS; flag it only well beyond the reference or near-constant.
    if (m.lockPct !== null && m.brakeM !== null && (r ? m.lockPct >= (r.lockPct ?? 0) + (aids ? 25 : 10) : m.lockPct >= (aids ? 70 : 15))) {
        add('lock-up', 'entry', m.brakeM, aids ? 'low' : 'medium',
            `${aids ? 'ABS active' : 'Wheels locking'} during ${round(m.lockPct)} % of the braking${r?.lockPct != null ? ` (reference ${round(r.lockPct)} %)` : ''}: more brake pressure than grip.`)
    }
    if (m.brakeReleaseM !== null && m.brakeReleaseM > m.apexM + 15 && !(r && r.brakeReleaseM !== null && r.brakeReleaseM - r.apexM >= m.brakeReleaseM - m.apexM - 5)) {
        add('brake-past-apex', 'exit', m.apexM, 'low', `Still braking ${round(m.brakeReleaseM - m.apexM)} m past the slowest point.`)
    }
    return out
}

/**
 * Coaching for `lap` against `ref` (both from one analyseLaps call: same grid, `lap.deltaMs` to `ref`),
 * or for `lap` on its own. Corners are the reference's when compared.
 */
export function coachLap(
    lap: LapAnalysis, lapTraction: Traction | null,
    ref: LapAnalysis | null, refTraction: Traction | null,
    opts: { rally: boolean },
): LapCoaching {
    const corners: CornerReport[] = []
    const base = ref ?? lap
    const lapGears = gearModel(lap)
    const refGears = ref ? gearModel(ref) : null
    for (let k = 0; k < base.corners.length; k++) {
        const bc = base.corners[k]!
        const label = bc.isLeft ? 'L' : 'R'
        const lc = ref ? matchCorner(lap.corners, bc) : bc
        const m = lc ? measureCornerPhases(lap, lc, lapTraction, lapGears) : null
        const r = ref ? measureCornerPhases(ref, bc, refTraction, refGears) : null
        const next = base.corners[k + 1]
        const nextStart = next ? (next.brakeM ?? next.entryM) : base.distM.length * base.stepM
        const loss = ref ? phaseLoss(lap, bc, nextStart, lc ? (lc.brakeM ?? lc.entryM) : Infinity) : null
        const findings = m ? cornerFindings(bc.number, m, r, loss, lapTraction?.source ?? null, opts.rally) : []
        corners.push({ corner: bc.number, label, lap: m, reference: r, loss, findings })
    }
    const gapMs = ref && lap.lapTimeMs !== null && ref.lapTimeMs !== null ? lap.lapTimeMs - ref.lapTimeMs : null
    return {
        lapId: lap.lapId,
        referenceLapId: ref?.lapId ?? null,
        gapMs,
        traction: lapTraction?.source ?? null,
        gears: lapGears,
        corners,
    }
}

// ── Session: consistency and the best of each corner ─────────────────────────

export interface SegmentStat {
    /** Corner number of the first lap (the reference), or 0 for the run from the start to the first corner. */
    corner: number
    label: string
    fromM: number
    toM: number
    bestMs: number
    bestLapId: number
    meanMs: number
    sdMs: number
    /** Spread of the brake point over the laps (sd, m); null where fewer than 2 laps brake. */
    brakePointSdM: number | null
    minSpeedSdKmh: number | null
}

export interface SessionConsistency {
    lapIds: number[]
    /** Segments from corner start to the next corner start (the first one from the line). */
    segments: SegmentStat[]
    /** Sum of every segment's best time = what the laps together show is possible, ms. */
    optimalMs: number
}

function sd(v: number[]): number {
    if (v.length < 2) return 0
    const m = v.reduce((a, b) => a + b, 0) / v.length
    return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (v.length - 1))
}

/** `laps[0]` defines the corners; all laps must be complete laps on one distance grid (one analyseLaps call). */
export function sessionConsistency(laps: LapAnalysis[]): SessionConsistency {
    const base = laps[0]!
    const end = Math.min(...laps.map(l => (l.distM.length - 1) * l.stepM))
    const marks: { m: number; c: CornerInfo | null }[] = [{ m: 0, c: null }, ...base.corners.map(c => ({ m: Math.max(0, c.brakeM ?? c.entryM), c }))]
    const segments: SegmentStat[] = []
    for (let s = 0; s < marks.length; s++) {
        const fromM = marks[s]!.m
        const toM = Math.min(end, marks[s + 1]?.m ?? end)
        if (toM - fromM < base.stepM) continue
        const bc = marks[s]!.c
        const times = laps.map(l => timeAt(l, toM) - timeAt(l, fromM))
        const best = times.indexOf(Math.min(...times))
        const brakes: number[] = []
        const mins: number[] = []
        if (bc) for (const l of laps) {
            const c = matchCorner(l.corners, bc)
            if (c?.brakeM != null) brakes.push(c.brakeM)
            if (c) mins.push(c.minSpeedKmh)
        }
        segments.push({
            corner: bc?.number ?? 0,
            label: bc ? (bc.isLeft ? 'L' : 'R') : 'start',
            fromM,
            toM,
            bestMs: times[best]!,
            bestLapId: laps[best]!.lapId,
            meanMs: times.reduce((a, b) => a + b, 0) / times.length,
            sdMs: sd(times),
            brakePointSdM: brakes.length >= 2 ? sd(brakes) : null,
            minSpeedSdKmh: mins.length >= 2 ? sd(mins) : null,
        })
    }
    return { lapIds: laps.map(l => l.lapId), segments, optimalMs: segments.reduce((a, s) => a + s.bestMs, 0) }
}
