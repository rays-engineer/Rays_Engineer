import { describe, expect, it } from 'vitest'
import { bestAngle, cornerWallAt, nearestPoint, placeLabels, pointAt, project, snapTo, wallHeight, wallProfile, type ModelShape } from './model'

const size = { w: 900, h: 500 }

/** A round track of 1 km radius with one wall. */
function circle(wall: (m: number) => number = () => 0): ModelShape {
    const points = Array.from({ length: 360 }, (_, i) => {
        const a = (i * Math.PI) / 180
        const x = 1000 * Math.cos(a), y = 1000 * Math.sin(a)
        return { m: i * 17.45, x, y, wx: x, wy: y, wall: wall(i * 17.45) }
    })
    return { points, closed: true, plateM: null }
}

describe('walls', () => {
    it('rises to the slowest point and runs out before the next corner', () => {
        expect(wallProfile(100, 100, 200, 400)).toBe(0)
        expect(wallProfile(200, 100, 200, 400)).toBe(1)
        expect(wallProfile(300, 100, 200, 400)).toBeLessThan(0.5)
        expect(wallProfile(400, 100, 200, 400)).toBe(0)
    })

    it('is as high as the corner is expensive; small differences stay small', () => {
        const walls = [{ startM: 100, apexM: 200, nextM: 900, lossMs: 800 }, { startM: 900, apexM: 1000, nextM: 2000, lossMs: -200 }]
        expect(cornerWallAt(walls, 200, 800, 400)).toBeCloseTo(1)
        expect(cornerWallAt(walls, 1000, 800, 400)).toBeCloseTo(-0.25)
        expect(cornerWallAt([{ ...walls[0]!, lossMs: 25 }], 200, 25, 400)).toBeCloseTo(0.1)
    })
})

describe('projection', () => {
    it('keeps track and walls inside the drawing at any angle', () => {
        const shape = circle(m => cornerWallAt([{ startM: 1000, apexM: 1400, nextM: 3000, lossMs: 900 }], m, 900, 800))
        for (let deg = 0; deg < 360; deg += 45) {
            for (const q of project(shape, size, (deg * Math.PI) / 180).points) {
                expect(q.x).toBeGreaterThanOrEqual(0)
                expect(q.x).toBeLessThanOrEqual(size.w)
                expect(q.y).toBeLessThanOrEqual(size.h)
                expect(q.wy - q.z).toBeGreaterThanOrEqual(0)
            }
        }
    })

    it('fits the whole official line when the lap covers only part of the track', () => {
        const whole = Float32Array.from(circle().points.flatMap(p => [p.x, p.y]))
        const p = project({ points: circle().points.slice(0, 60), closed: false, plateM: null, circuit: whole }, size, 0.4)
        expect(p.circuit).toHaveLength(360)
        expect(p.circuit.every(([x, y]) => x >= 0 && x <= size.w && y >= 0 && y <= size.h)).toBe(true)
    })

    it('puts the line on the official centre line, unless it is far away', () => {
        const line = Float32Array.from([0, 0, 100, 0, 100, 100, 0, 100])
        expect(snapTo(line, 50, 8, 40)).toEqual([50, 0])
        expect(snapTo(line, 50, -80, 40)).toEqual([50, -80])
    })

    it('turns an edge-on wall towards the viewer', () => {
        // A straight line going north with a wall on it: seen from the south only its edge shows.
        const points = Array.from({ length: 50 }, (_, i) => ({ m: i * 10, x: 0, y: i * 10, wx: 0, wy: i * 10, wall: 0.8 }))
        const a = bestAngle({ points, closed: false, plateM: null }, size)
        expect(Math.abs(Math.sin(a))).toBeGreaterThan(0.8)
    })

    it('finds the point under the mouse, also high up on a wall', () => {
        const shape = circle(m => (Math.abs(m - 4712) < 200 ? 1 : 0))
        const p = project(shape, size, 0)
        const q = pointAt(p, 4712)!
        expect(q.z).toBeCloseTo(wallHeight(size))
        expect(Math.abs(nearestPoint(p, q.wx, q.wy - q.z + 2, 20)!.m - 4712)).toBeLessThan(30)
        expect(nearestPoint(p, 0, 0, 20)).toBeNull()
    })
})

describe('labels', () => {
    it('never overlap; the important one wins', () => {
        const box = { x: 100, y: 200, w: 60, h: 20 }
        const placed = placeLabels([{ ...box, key: 1, priority: 1 }, { ...box, key: 2, priority: 9 }, ...Array.from({ length: 8 }, (_, i) => ({ ...box, key: 10 + i, priority: 0 }))], size)
        expect(placed[0]!.key).toBe(2)
        for (const a of placed) for (const b of placed) if (a !== b) expect(Math.abs(a.left - b.left) >= 60 || Math.abs(a.top - b.top) >= 20).toBe(true)
        expect(placed.length).toBeLessThan(10)
    })
})
