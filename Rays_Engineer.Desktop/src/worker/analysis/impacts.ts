/**
 * Impacts (crashes, hitting something) from the G channels: no game reports damage (AC Rally's
 * damage fields stay 0 through a crash, verified 2026-10-21), but a hit shows as a spike of the
 * horizontal acceleration far above what tyres can grip, with the car losing speed right after.
 * Jump landings (vertical spike, no speed lost) and hard braking (a few G, built up gradually)
 * do not count. Checked on AC Rally recordings of 2026-10-21 (50 Hz): the crash 2.9 km into
 * Wales Ospreys is found (2875 m, 86 → 3 km/h), three clean runs of Alsace Sommet give none.
 * Reported peaks can be absurd (100+ G when the game resets the car): show them as "hard".
 */
import type { Impact } from '../../shared/analysis'
import type { LapTrace } from './lap-trace'

/** Horizontal G no car reaches by grip alone. */
const IMPACT_G = 6
/** Speed lost within LOSS_WINDOW_S after the spike (from the highest speed just before it). */
const MIN_LOSS_KMH = 20
const BEFORE_S = 0.3
const LOSS_WINDOW_S = 1.5
/** Spikes this close together are one impact. */
const MERGE_S = 2

export function detectImpacts(lap: LapTrace): Impact[] {
    const { gLat, gLon, distM, timeMs, speed } = lap
    if (!gLat || !gLon || !distM) return []
    const out: Impact[] = []
    let lastT = -Infinity
    for (let i = 0; i < lap.count; i++) {
        const g = Math.hypot(gLat[i]!, gLon[i]!)
        if (!(g >= IMPACT_G)) continue
        const t = timeMs[i]! / 1000
        let from = speed[i]!
        for (let j = i; j >= 0 && timeMs[j]! / 1000 >= t - BEFORE_S; j--) from = Math.max(from, speed[j]!)
        let to = speed[i]!
        for (let j = i; j < lap.count && timeMs[j]! / 1000 <= t + LOSS_WINDOW_S; j++) to = Math.min(to, speed[j]!)
        if (from - to < MIN_LOSS_KMH) continue
        const prev = out[out.length - 1]
        if (prev && t - lastT <= MERGE_S) {
            if (g > prev.g) prev.g = g
            prev.fromKmh = Math.max(prev.fromKmh, from)
            prev.toKmh = Math.min(prev.toKmh, to)
        } else {
            out.push({ atM: distM[i]!, g, fromKmh: from, toKmh: to })
        }
        lastT = t
    }
    return out
}
