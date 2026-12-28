/**
 * A live lap / stage run from the frames the tracker saw — in memory, before the recording is
 * saved — as the same traces the recordings give (LapTrace), so the shared analysis applies.
 */
import type { LapTrace, Wheels } from '../analysis/lap-trace'
import { FEEDBACK_THRESHOLDS as T } from '../coaching/thresholds'
import type { LiveFrame, ScalarKey } from '../games/live/frame'

export interface LiveTrace {
    trace: LapTrace
    /** Wheel speeds (m/s, FL FR RL RR) on the trace's timeline, if the game sends them. */
    wheelSpeed: Float32Array[] | null
}

/**
 * ACC sends no track length, so its live Lap Dist is the lap fraction until the run is saved
 * (kunos/circuit.ts). This measures the lap like the tracker does: metres driven (speed) over the
 * fraction covered. Null when Lap Dist is in metres or too little of the lap was seen.
 */
export function fractionLapLength(frames: LiveFrame[], startT: number, endT: number): number | null {
    const inside = frames.filter(f => f.t >= startT && f.t <= endT)
    const pos = inside.map(f => f.scalars.lapDist).filter((d): d is number => d !== undefined)
    if (pos.length < 2 || pos.some(d => d < 0 || d > 1.001)) return null
    let metres = 0
    let covered = 0
    for (let i = 1; i < inside.length; i++) {
        const a = inside[i - 1]!, b = inside[i]!
        const dt = b.t - a.t
        if (dt <= 0 || dt > T.maxFrameGapS) continue
        metres += ((a.scalars.speed ?? 0) / 3.6) * dt
        if (a.scalars.lapDist === undefined || b.scalars.lapDist === undefined) continue
        let step = b.scalars.lapDist - a.scalars.lapDist
        if (step < -0.5) step += 1 // over the line
        if (step > 0) covered += step
    }
    return covered >= 0.5 ? metres / covered : null
}

/** Why a lap cannot be analysed, or null if it can. */
export function incompleteReason(frames: LiveFrame[], startT: number, endT: number, lapLengthM: number | null, dist: Float32Array | null): string | null {
    const inside = frames.filter(f => f.t >= startT - 0.5 && f.t <= endT + 0.5)
    if (inside.length < 10) return 'too few samples'
    if (inside[0]!.t > startT + T.maxFrameGapS || inside[inside.length - 1]!.t < endT - T.maxFrameGapS) return 'samples missing at the start or end'
    for (let i = 1; i < inside.length; i++) if (inside[i]!.t - inside[i - 1]!.t > T.maxFrameGapS) return 'gap in the samples'
    if (lapLengthM && dist) {
        const covered = dist[dist.length - 1]! - dist[0]!
        if (covered < T.minLapCoverage * lapLengthM) return 'lap distance incomplete'
    }
    return null
}

function interpolate(frames: LiveFrame[], times: Float64Array, get: (f: LiveFrame) => number | undefined): Float32Array | undefined {
    const out = new Float32Array(times.length)
    let j = 0
    let seen = false
    for (let k = 0; k < times.length; k++) {
        const t = times[k]!
        while (j < frames.length - 2 && frames[j + 1]!.t <= t) j++
        const a = frames[j]!, b = frames[j + 1] ?? a
        const va = get(a), vb = get(b)
        if (va === undefined && vb === undefined) { out[k] = k ? out[k - 1]! : 0; continue }
        seen = true
        if (va === undefined || vb === undefined || b.t === a.t || t <= a.t) out[k] = (va ?? vb)!
        else if (t >= b.t) out[k] = vb
        else out[k] = va + ((vb - va) * (t - a.t)) / (b.t - a.t)
    }
    return seen ? out : undefined
}

/**
 * Frames between `startT` and `endT` resampled to `hz`. Lap Dist is unwrapped across the line on
 * circuits (it restarts at 0 each lap) and starts at ≈ 0; on stages it already counts from the start.
 */
export function traceFromFrames(frames: LiveFrame[], startT: number, endT: number, hz: number, opts: { track: string; trackLengthM: number | null; circuit: boolean }): LiveTrace {
    const n = Math.max(2, Math.ceil((endT - startT) * hz) + 1)
    const times = Float64Array.from({ length: n }, (_, k) => Math.min(startT + k / hz, endT))
    const sorted = frames.filter(f => f.t >= startT - 1 && f.t <= endT + 1)
    const zeros = () => new Float32Array(n)
    const scalar = (k: ScalarKey, scale = 1) => interpolate(sorted, times, f => {
        const v = f.scalars[k]
        return v === undefined ? undefined : v * scale
    })

    // Lap distance: unwrap the raw samples first (no blending across the reset), then resample.
    let distM: Float32Array | undefined
    const L = opts.trackLengthM
    const raw = sorted.filter(f => f.scalars.lapDist !== undefined).map(f => ({ t: f.t, d: f.scalars.lapDist! }))
    if (raw.length >= 2) {
        if (opts.circuit && L) {
            let offset = 0
            for (let i = 1; i < raw.length; i++) {
                const prev = raw[i - 1]!.d - offset
                if (raw[i]!.d - prev < -L / 2) offset += L
                raw[i]!.d += offset
            }
            const first = raw.findIndex(r => r.t >= startT)
            const shift = L * Math.round(raw[Math.max(0, first)]!.d / L)
            for (const r of raw) r.d -= shift
        }
        distM = interpolate(raw.map(r => ({ t: r.t, scalars: { lapDist: r.d }, wheels: {} })), times, f => f.scalars.lapDist)
    }
    const total = distM ? distM[n - 1]! : 0
    const norm = L ?? (total > 0 ? total : null)

    const gearSamples = sorted.filter(f => f.gear !== undefined)
    const gear = gearSamples.length ? Float32Array.from(times, t => {
        let g = gearSamples[0]!.gear!
        for (const f of gearSamples) { if (f.t > t) break; g = f.gear! }
        return g
    }) : undefined

    const ws = sorted.some(f => f.wheels.wheelSpeed)
        ? [0, 1, 2, 3].map(w => interpolate(sorted, times, f => f.wheels.wheelSpeed?.[w]) ?? zeros())
        : null

    const posX = scalar('posX')
    const posY = scalar('posY')
    const trace: LapTrace = {
        track: opts.track,
        count: n,
        timeMs: Float64Array.from(times, t => (t - startT) * 1000),
        norPos: distM && norm ? Float32Array.from(distM, d => Math.min(1, Math.max(0, d / norm))) : Float32Array.from(times, t => (t - startT) / Math.max(1e-6, endT - startT)),
        distM,
        speed: scalar('speed') ?? zeros(),
        throttle: scalar('throttle', 0.01) ?? zeros(),
        brake: scalar('brake', 0.01) ?? zeros(),
        steer: scalar('steer') ?? zeros(),
        gear,
        rpm: scalar('rpm'),
        gLon: scalar('gLon'),
        gLat: scalar('gLat'),
        gVert: scalar('gVert'),
        posX,
        posY,
        ...(ws ? { wheelSpeed: ws as unknown as Wheels } : {}),
    }
    return { trace, wheelSpeed: ws }
}
