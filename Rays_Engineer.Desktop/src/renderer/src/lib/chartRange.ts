/**
 * Symmetric y range for the steering chart, fitted to the laps shown: ACC's steering is a share of
 * the car's full lock and rarely passes ±40 %, so a fixed ±100 % flattens the trace. Rounded up to
 * 10 %, at least ±10 %, at most ±100 %.
 */
export function steerRange(laps: ArrayLike<number>[]): [number, number] {
    let peak = 0
    for (const lap of laps) for (let i = 0; i < lap.length; i++) peak = Math.max(peak, Math.abs(lap[i]!))
    const r = Math.min(100, Math.max(10, Math.ceil(peak / 10) * 10))
    return [-r, r]
}

export { distanceAtTime } from '../../../shared/analysis'
