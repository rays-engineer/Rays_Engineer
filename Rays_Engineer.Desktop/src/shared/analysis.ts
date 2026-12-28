/** Analysis payloads worker → renderer. Arrays are typed so they travel as binary. */
import type { SetupEntry } from './setup'

/** What a stage recording's segment is: it runs from the drive to the start line to the stop after the finish. */
export type StagePart = 'Warmup' | 'Stage' | 'Cooldown'

export function stagePart(l: { kind: 'lap' | 'partial'; startTs: number; endTs: number }, laps: readonly { kind: 'lap' | 'partial'; startTs: number; endTs: number }[]): StagePart {
    if (l.kind === 'lap') return 'Stage'
    const timed = laps.filter(x => x.kind === 'lap')
    if (timed.length && l.endTs <= timed[0]!.startTs + 0.01) return 'Warmup'
    if (timed.length && l.startTs >= timed[timed.length - 1]!.endTs - 0.01) return 'Cooldown'
    return 'Stage'
}

export interface CornerInfo {
    number: number
    entryM: number
    /** Slowest point of the corner. */
    apexM: number
    /** Geometric apex: the tightest point of this lap's GPS line between entry and exit. */
    lineApexM: number
    exitM: number
    minSpeedKmh: number
    entrySpeedKmh: number
    exitSpeedKmh: number
    brakeM: number | null
    throttleM: number | null
    isLeft: boolean
    peakGLat: number
}

export interface ChannelOption {
    name: string
    unit: string
    wheels: boolean
}

/** Conditions during a lap (docs/SCHEMA.md, "Conditions"); null = not recorded. */
export interface LapConditions {
    /** In-game time of day at the lap start, "HH:MM". */
    timeOfDay: string | null
    weather: string | null
    /** Means over the lap, °C. */
    trackTempC: number | null
    airTempC: number | null
    /** Highest "Minimum Path Wetness" during the lap, %. */
    wetnessPct: number | null
    windKmh: number | null
    /** Tyre compound during the lap (AC, ACC: from the game, per lap; LMU: the setup's front compound); "Dry · set 3" with ACC's tyre set. */
    tyreCompound: string | null
    /**
     * Mean of the four tyres over the lap, %, 100 = best. LMU ("Tyres Wear"): tread left.
     * AC ("Tyre Wear"): the grip of its wear curve — 99.5 new, 100 scrubbed in, falling as the tyre wears.
     */
    tyreWearPct: number | null
}

/** A hit (crash, contact) found in the G channels (worker/analysis/impacts.ts). */
export interface Impact {
    /** Lap distance, m. */
    atM: number
    /** Peak horizontal acceleration, G. */
    g: number
    /** Speed just before and the lowest right after, km/h. */
    fromKmh: number
    toKmh: number
}

export interface LapAnalysis {
    lapId: number
    sessionId: number
    lapNumber: number
    /** Official lap time; for a segment viewed on its own (`part`), its duration. */
    lapTimeMs: number | null
    /**
     * Set when an untimed segment is viewed on its own (never compared): 'Warmup' / 'Cooldown'
     * of a stage, 'Partial lap' on circuits. Distance is then travelled distance from its start.
     */
    part: string | null
    /** Sector times from the game's own timing (any number); null = not recorded or invalid sector. */
    sectorMs: (number | null)[]
    isValid: boolean
    track: string | null
    car: string | null
    sessionType: string | null
    recordedAt: string | null
    stepM: number
    /** Distance grid in metres from the finish line. */
    distM: Float32Array
    timeMs: Float32Array
    speed: Float32Array
    throttle: Float32Array
    brake: Float32Array
    steer: Float32Array
    gear: Float32Array
    /** Track map in metres (east, north) on the same grid. */
    mapX: Float32Array
    mapY: Float32Array
    /** Time delta to the reference lap (ms, positive = slower); null for the reference itself. */
    deltaMs: Float32Array | null
    corners: CornerInfo[]
    conditions: LapConditions
    impacts: Impact[]
    /** Requested extra channels on the distance grid: 1 array, or 4 for wheel channels (FL, FR, RL, RR). */
    extra: Record<string, Float32Array[]>
}

/** Time a compared lap loses (positive) or gains (negative) in one corner, split by phase. */
export interface PhaseLoss {
    /** Corner start (brake point) → slowest point. */
    entryMs: number
    /** Slowest point → exit. */
    exitMs: number
    /** Exit → start of the next corner (shows a slow exit). */
    straightMs: number
    totalMs: number
}

/** The input trace that shows a cause best. */
export type CauseChannel = 'speed' | 'throttle' | 'brake'

/** One corner of a lap: what it costs against the reference, and the most likely reason. */
export interface CornerInsight {
    /** Corner number of the reference lap. */
    corner: number
    /** Null for a lap viewed on its own. */
    loss: PhaseLoss | null
    /** Null when the telemetry shows no clear reason. */
    cause: { title: string; detail: string; channel: CauseChannel } | null
}

export interface LapInsight {
    /** In lap order. */
    corners: CornerInsight[]
}

export interface AnalysisResult {
    trackLengthM: number | null
    referenceLapId: number
    laps: LapAnalysis[]
    /** Car setup per session of the compared laps (LapAnalysis.sessionId); null if the recording has none. */
    setups: Record<number, SetupEntry[] | null>
    /** Continuous channels recorded in the reference lap's session, for the "+ Channel" picker. */
    channels: ChannelOption[]
    /** Per lap id: every lap against the reference, a lap on its own by itself. Filled by the app's `analyseLaps` call. */
    insights?: Record<number, LapInsight>
}

/** Apexes further apart than this are different corners. */
const MATCH_M = 120

/** The corner of another lap that is the same corner as the reference's (the closest apex within 120 m), or null. */
export function matchCorner(corners: CornerInfo[], ref: Pick<CornerInfo, 'apexM'>): CornerInfo | null {
    let best: CornerInfo | null = null
    for (const c of corners) if (Math.abs(c.apexM - ref.apexM) < MATCH_M && (!best || Math.abs(c.apexM - ref.apexM) < Math.abs(best.apexM - ref.apexM))) best = c
    return best
}

/** Distance (m) at `ms` since the lap start, interpolated on the lap's distance grid; null outside the lap. */
export function distanceAtTime(timeMs: ArrayLike<number>, distM: ArrayLike<number>, ms: number): number | null {
    const n = Math.min(timeMs.length, distM.length)
    if (n === 0 || ms < timeMs[0]! || ms > timeMs[n - 1]!) return null
    let lo = 0
    let hi = n - 1
    while (hi - lo > 1) {
        const mid = (lo + hi) >> 1
        if (timeMs[mid]! <= ms) lo = mid
        else hi = mid
    }
    const t0 = timeMs[lo]!
    const t1 = timeMs[hi]!
    const f = t1 > t0 ? (ms - t0) / (t1 - t0) : 0
    return distM[lo]! + f * (distM[hi]! - distM[lo]!)
}
