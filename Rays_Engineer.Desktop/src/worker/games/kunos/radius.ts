/**
 * Tyre radii for games whose static page leaves `tyreRadius` at 0 (AC Rally, verified
 * 2026-10-21). Rolling radius = speed / wheel angular speed while the tyre barely slips
 * (|slipRatio| < MAX_SLIP); the median of the last samples per wheel. Four captures (tarmac
 * dry / wet / snow, gravel; Hyundai i20 N Rally2) gave 0.319–0.333 m with p10–p90 within ±2 %
 * on tarmac.
 */

const MIN_MS = 6
const MAX_SLIP = 0.02
/** Samples kept per wheel (a few seconds of rolling). */
const WINDOW = 301
/** Samples per wheel before a (first, rough) estimate is given; the traction analysis starts at 25 km/h. */
const MIN_SAMPLES = 5
/** Plausible rolling radii, m. */
const MIN_R = 0.2
const MAX_R = 0.6

export class TyreRadiusEstimator {
    private readonly samples: number[][] = [[], [], [], []]
    private cached: number[] | null = null
    private dirty = 0

    /** Feeds one physics sample. */
    add(speedKmh: number, angular: readonly number[], slipRatio: readonly number[]): void {
        const v = speedKmh / 3.6
        if (v < MIN_MS) return
        for (let k = 0; k < 4; k++) {
            const w = Math.abs(angular[k] ?? 0)
            const s = slipRatio[k]
            if (w < 1 || s === undefined || Math.abs(s) > MAX_SLIP) continue
            const r = v / w
            if (r < MIN_R || r > MAX_R) continue
            const list = this.samples[k]!
            list.push(r)
            if (list.length > WINDOW) list.shift()
            this.dirty++
        }
    }

    /** Radius per wheel (FL, FR, RL, RR), or null until every wheel has enough samples. */
    get radii(): number[] | null {
        if (this.samples.some(s => s.length < MIN_SAMPLES)) return null
        // Recomputing the medians every sample is wasted work: once per ~second of samples.
        if (!this.cached || this.dirty >= 100) {
            this.cached = this.samples.map(s => {
                const sorted = [...s].sort((a, b) => a - b)
                return sorted[sorted.length >> 1]!
            })
            this.dirty = 0
        }
        return this.cached
    }

    reset(): void {
        for (const s of this.samples) s.length = 0
        this.cached = null
        this.dirty = 0
    }
}
