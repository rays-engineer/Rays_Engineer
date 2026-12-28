import { describe, expect, it } from 'vitest'
import { TyreRadiusEstimator } from './radius'

describe('TyreRadiusEstimator', () => {
    it('estimates the rolling radius from low-slip samples and ignores slipping or slow ones', () => {
        const e = new TyreRadiusEstimator()
        const r = [0.32, 0.32, 0.33, 0.33]
        e.add(100, r.map(x => 100 / 3.6 / x), [0, 0, 0, 0])
        expect(e.radii).toBeNull()
        for (let i = 0; i < 20; i++) {
            const kmh = 40 + i * 5
            e.add(kmh, r.map(x => kmh / 3.6 / x), [0.01, -0.01, 0, 0.005])
            // Wheelspin (slip 0.3) and a crawl below 6 m/s must not count.
            e.add(kmh, r.map(x => (kmh / 3.6 / x) * 1.3), [0.3, 0.3, 0.3, 0.3])
            e.add(10, r.map(x => 10 / 3.6 / x / 2), [0, 0, 0, 0])
        }
        expect(e.radii!.map(x => x.toFixed(3))).toEqual(['0.320', '0.320', '0.330', '0.330'])
        e.reset()
        expect(e.radii).toBeNull()
    })
})
