import { describe, expect, it } from 'vitest'
import { detectImpacts } from './impacts'
import type { LapTrace } from './lap-trace'

/** 50 Hz at 100 km/h; `events` put a G spike at a sample and the speed it falls to. */
function trace(events: { at: number; gLat: number; gLon: number; toKmh: number }[], n = 1000): LapTrace {
    const speed = new Float32Array(n).fill(100)
    const gLat = new Float32Array(n)
    const gLon = new Float32Array(n)
    for (const e of events) {
        gLat[e.at] = e.gLat
        gLon[e.at] = e.gLon
        for (let i = e.at + 1; i < Math.min(n, e.at + 40); i++) speed[i] = e.toKmh
    }
    return {
        track: 't', count: n,
        timeMs: Float64Array.from({ length: n }, (_, i) => i * 20),
        norPos: new Float32Array(n),
        distM: Float32Array.from({ length: n }, (_, i) => i * 0.556),
        speed, throttle: new Float32Array(n), brake: new Float32Array(n), steer: new Float32Array(n), gLat, gLon,
    }
}

describe('detectImpacts', () => {
    it('finds a hit: a horizontal spike with the car losing speed', () => {
        const hits = detectImpacts(trace([{ at: 500, gLat: 6.3, gLon: -7.5, toKmh: 15 }]))
        expect(hits).toHaveLength(1)
        expect(hits[0]!.atM).toBeCloseTo(278, 0)
        expect(hits[0]!.g).toBeCloseTo(9.8, 1)
        expect(hits[0]).toMatchObject({ fromKmh: 100, toKmh: 15 })
    })

    it('ignores spikes without speed loss (landings) and hard braking below the threshold', () => {
        expect(detectImpacts(trace([{ at: 300, gLat: 6, gLon: 5, toKmh: 95 }, { at: 600, gLat: 0, gLon: 3.5, toKmh: 40 }]))).toEqual([])
    })

    it('merges spikes within 2 s into one impact', () => {
        const hits = detectImpacts(trace([{ at: 300, gLat: 7, gLon: 0, toKmh: 60 }, { at: 330, gLat: 0, gLon: 12, toKmh: 5 }]))
        expect(hits).toHaveLength(1)
        expect(hits[0]).toMatchObject({ g: 12, toKmh: 5 })
    })
})
