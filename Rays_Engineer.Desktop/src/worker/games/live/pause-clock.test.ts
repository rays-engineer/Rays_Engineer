import { describe, expect, it } from 'vitest'
import { RAYS_EVENTS } from '../../../shared/channels'
import type { LiveFrame } from './frame'
import { PauseClock } from './pause-clock'
import { TestSink } from './test-sink'

const frame = (t: number, lapDist: number): LiveFrame => ({ t, scalars: { lapDist }, wheels: {} })

describe('PauseClock', () => {
    it('leaves a pause out of frames, events and crossings', () => {
        const sink = new TestSink()
        const clock = new PauseClock(sink)
        clock.frame(frame(0, 0))
        clock.begin({ track: 'T', trackLayout: null, car: 'C', driver: null, sessionType: null, trackLengthM: null })
        clock.crossing(1)
        for (let t = 1; t <= 10; t++) clock.frame(frame(t, (t - 1) * 20))
        // Paused from 10.01 to 50: frames in between are dropped, events land at the pause's start.
        clock.pauseFrom(10.01)
        clock.frame(frame(20, 180))
        clock.event(RAYS_EVENTS.inPits, 30, 0)
        clock.resume(50)
        for (let t = 50; t <= 55; t++) clock.frame(frame(t, 180 + (t - 49) * 20))
        clock.event(RAYS_EVENTS.lapTime, 55, 14)
        clock.crossing(55)

        const run = sink.runs[0]!
        const times = run.frames.map(f => +f.t.toFixed(2))
        expect(times).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 10.01, 11.01, 12.01, 13.01, 14.01, 15.01])
        expect(run.events.get(RAYS_EVENTS.inPits)![0]!.ts).toBeCloseTo(10.01)
        expect(run.events.get(RAYS_EVENTS.lapTime)![0]!.ts).toBeCloseTo(15.01)
        // Crossing to crossing = the game's own lap time (14 s), not 54 s of wall clock.
        const crossings = run.events.get(RAYS_EVENTS.currentSector)!.filter(e => e.value === 1).map(e => e.ts)
        expect(crossings[1]! - crossings[0]!).toBeCloseTo(14.01)
    })

    it('maps times before, inside and after several pauses', () => {
        const clock = new PauseClock(new TestSink())
        clock.pauseFrom(10)
        clock.resume(20)
        clock.pauseFrom(30)
        clock.resume(35)
        expect(clock.map(5)).toBe(5)
        expect(clock.map(15)).toBe(10)
        expect(clock.map(25)).toBe(15)
        expect(clock.map(32)).toBe(20)
        expect(clock.map(40)).toBe(25)
        clock.pauseFrom(50)
        expect(clock.map(60)).toBe(35)
    })
})
