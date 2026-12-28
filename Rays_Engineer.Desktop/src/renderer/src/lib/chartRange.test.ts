import { describe, expect, it } from 'vitest'
import { distanceAtTime, steerRange } from './chartRange'

describe('steerRange', () => {
    it('fits the largest steering of all laps, rounded up to 10 %', () => {
        expect(steerRange([Float32Array.from([-12, 31.5]), Float32Array.from([-28, 5])])).toEqual([-40, 40])
    })
    it('stays within ±10 … ±100 %', () => {
        expect(steerRange([Float32Array.from([0, 2])])).toEqual([-10, 10])
        expect(steerRange([Float32Array.from([-100, 100])])).toEqual([-100, 100])
        expect(steerRange([])).toEqual([-10, 10])
    })
})

describe('distanceAtTime', () => {
    const t = [0, 1000, 2000, 3000]
    const d = [0, 50, 110, 180]
    it('interpolates on the lap grid', () => {
        expect(distanceAtTime(t, d, 1500)).toBe(80)
        expect(distanceAtTime(t, d, 0)).toBe(0)
        expect(distanceAtTime(t, d, 3000)).toBe(180)
    })
    it('is null outside the lap', () => {
        expect(distanceAtTime(t, d, -1)).toBeNull()
        expect(distanceAtTime(t, d, 3001)).toBeNull()
        expect(distanceAtTime([], [], 0)).toBeNull()
    })
})
