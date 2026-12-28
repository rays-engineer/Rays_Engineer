import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { RAYS_EVENTS } from '../../../shared/channels'
import { TestSink, lapsOf } from '../live/test-sink'
import { CircuitTracker, type CircuitObs } from './circuit'
import { GRAPHICS_AC, PHYSICS, decode, type Layout } from './layout'
import { circuitObs, kunosFrame } from './observe'

const info = { track: 'monza', trackLayout: null, car: 'ferrari_296_gt3', driver: null, sessionType: 'Practice', trackLengthM: 5793 }

/** A session sampled at 10 Hz: laps of `lapS` seconds starting at `firstCross`, sectors at 1/3 and 2/3 of a lap. */
function* session(opts: { lapS: number; firstCross: number; laps: number; invalidLap?: number; lapTimeDelay?: number; splineLengthM?: number | null; cumulativeSectors?: boolean }): Generator<CircuitObs> {
    const { lapS, firstCross, laps } = opts
    let lastLapMs = 0
    for (let k = 0; k <= Math.round((firstCross + laps * lapS + 5) * 10); k++) {
        const t = k / 10
        const since = t - firstCross
        const completed = since < 0 ? 0 : Math.min(laps, Math.floor(since / lapS) + 1)
        // The car stops before the line after the last counted lap (no further crossing).
        const inLap = since < 0 ? (t % lapS) / lapS : Math.min(since, (laps - 0.05) * lapS) % lapS / lapS
        const lapIndex = since < 0 ? 0 : Math.floor(since / lapS) // 0 = out lap
        // iLastTime updates a little after the crossing.
        if (completed >= 2 && since - (completed - 1) * lapS >= (opts.lapTimeDelay ?? 0)) lastLapMs = lapS * 1000 + (completed - 1)
        yield {
            t,
            live: true,
            paused: false,
            frame: { t, scalars: { speed: 150 }, wheels: {} },
            sessionKey: 'monza|ferrari|0',
            info,
            completedLaps: completed,
            lastLapMs,
            currentLapMs: inLap * lapS * 1000,
            lapPos: inLap,
            splineLengthM: opts.splineLengthM === undefined ? 5793 : opts.splineLengthM,
            lapValid: lapIndex === opts.invalidLap ? false : true,
            sectorIndex: inLap < 1 / 3 ? 0 : inLap < 2 / 3 ? 1 : 2,
            // ACC: the time since the lap start at the last boundary.
            lastSectorMs: opts.cumulativeSectors ? (inLap < 1 / 3 ? lapS : inLap < 2 / 3 ? lapS / 3 : (2 * lapS) / 3) * 1000 : (lapS / 3) * 1000,
            lastSectorCumulative: opts.cumulativeSectors,
            inPits: false,
        }
    }
}

describe('CircuitTracker', () => {
    it('writes laps with official times, validity and sectors', () => {
        const sink = new TestSink()
        const tr = new CircuitTracker(sink)
        for (const o of session({ lapS: 90, firstCross: 30, laps: 4, invalidLap: 2, lapTimeDelay: 0.3 })) tr.update(o)
        tr.disconnected()
        expect(sink.runs).toHaveLength(1)
        const laps = lapsOf(sink.runs[0]!).filter(l => l.kind === 'lap')
        expect(laps).toHaveLength(3)
        // Lap 3 was flagged invalid: no official time, crossing to crossing instead.
        expect(laps.map(l => l.lapTimeMs)).toEqual([90_001, 90_002, 90_000])
        expect(laps.map(l => l.isValid)).toEqual([true, true, false])
        expect(laps[0]!.sectorMs).toEqual([30_000, 30_000, 30_001])
        expect(laps[0]!.startTs).toBeCloseTo(30, 5)
    })

    it("takes ACC's split times as is (time since the lap start, not summed up)", () => {
        const sink = new TestSink()
        const tr = new CircuitTracker(sink)
        for (const o of session({ lapS: 90, firstCross: 30, laps: 3, cumulativeSectors: true })) tr.update(o)
        tr.disconnected()
        const laps = lapsOf(sink.runs[0]!).filter(l => l.kind === 'lap')
        expect(laps[0]!.sectorMs).toEqual([30_000, 30_000, 30_001])
    })

    it('marks a lap without fresh iLastTime invalid', () => {
        const sink = new TestSink()
        const tr = new CircuitTracker(sink)
        for (const o of session({ lapS: 60, firstCross: 10, laps: 2, lapTimeDelay: 5 })) tr.update(o)
        tr.disconnected()
        const laps = lapsOf(sink.runs[0]!).filter(l => l.kind === 'lap')
        expect(laps).toHaveLength(1)
        expect(laps[0]!.isValid).toBe(false)
        expect(laps[0]!.lapTimeMs).toBe(60_000) // measured crossing to crossing
    })

    it('starts a new recording when the session changes and ends after 30 s off track', () => {
        const sink = new TestSink()
        const tr = new CircuitTracker(sink)
        const base = [...session({ lapS: 60, firstCross: 10, laps: 1 })]
        for (const o of base.slice(0, 100)) tr.update(o)
        for (const o of base.slice(100, 200)) tr.update({ ...o, sessionKey: 'monza|ferrari|1' })
        expect(sink.runs).toHaveLength(2)
        const t = base[199]!.t
        for (let k = 1; k <= 320; k++) tr.update({ ...base[199]!, t: t + k / 10, live: false, sessionKey: 'monza|ferrari|1' })
        expect(sink.recording).toBe(false)
        expect(sink.runs[1]!.end).toEqual({ timing: 'official' })
    })

    it('measures the lap length when the game has no spline length (ACC)', () => {
        const sink = new TestSink()
        const tr = new CircuitTracker(sink)
        for (const o of session({ lapS: 90, firstCross: 30, laps: 3, splineLengthM: null })) tr.update(o)
        tr.disconnected()
        const run = sink.runs[0]!
        // 150 km/h for 90 s per lap.
        expect(run.end!.trackLengthM).toBeCloseTo(3750, 0)
        expect(run.end!.lapDistScale).toBe(run.end!.trackLengthM)
        // Lap Dist is written as the lap fraction until the writer scales it.
        expect(run.frames.every(f => f.scalars.lapDist! >= 0 && f.scalars.lapDist! < 1)).toBe(true)
        expect(lapsOf(run).filter(l => l.kind === 'lap')).toHaveLength(2)
    })

    it('drops Lap Dist when a run without spline length covers too little of a lap', () => {
        const sink = new TestSink()
        const tr = new CircuitTracker(sink)
        for (const o of [...session({ lapS: 600, firstCross: 300, laps: 1, splineLengthM: null })].slice(0, 1000)) tr.update(o)
        tr.disconnected()
        expect(sink.runs[0]!.end).toEqual({ timing: 'official', trackLengthM: null, lapDistScale: null })
    })
})

describe('map orientation', () => {
    it('north is −z in AC and AC Rally, east is −x in ACC', () => {
        const physics = { tyreContactPoint: [10, 0, 20, 10, 0, 20, 10, 0, 20, 10, 0, 20] }
        const graphics = { carCoordinates: [10, 0, 20] }
        expect(kunosFrame('acr', 0, physics, null, null).scalars).toMatchObject({ posX: 10, posY: -20 })
        expect(kunosFrame('ac', 0, physics, graphics, null).scalars).toMatchObject({ posX: 10, posY: -20 })
        expect(kunosFrame('acc', 0, physics, { ...graphics, carID: [0], playerCarID: 0 }, null).scalars).toMatchObject({ posX: -10, posY: 20 })
    })
})

/**
 * samples/ac: AC 1.16.4 hotlap, Red Bull Ring National, Ferrari F2004, 2026-10-08, sampled
 * at ~12 Hz. 7 laps: 40.138, 38.984 valid; 38.559, 38.528, 50.412, 44.217 invalid (tyres off
 * track); 38.821 valid. The static page was still empty when the capture started.
 */
describe('real capture: AC hotlap (samples/ac)', () => {
    const dir = join(__dirname, '..', '..', '..', '..', '..', 'samples', 'ac')
    const records = (file: string, l: Layout) => {
        const raw = readFileSync(join(dir, file))
        return Array.from({ length: raw.byteLength / l.size }, (_, i) => decode(l, new DataView(raw.buffer, raw.byteOffset + i * l.size, l.size)))
    }
    const physics = records('physics.bin', PHYSICS)
    const graphics = records('graphics.bin', GRAPHICS_AC)
    const times = JSON.parse(readFileSync(join(dir, 'times.json'), 'utf8')) as number[]
    const statics = { track: 'ks_red_bull_ring', trackConfiguration: 'layout_national', carModel: 'ks_ferrari_f2004', trackSplineLength: 2317.4475 }

    it('records all 7 laps with official times, AC\'s validity and both sectors', () => {
        const sink = new TestSink()
        const tr = new CircuitTracker(sink)
        physics.forEach((p, i) => tr.update(circuitObs('ac', times[i]! / 1000, true, p, graphics[i]!, statics)))
        tr.disconnected()
        expect(sink.runs).toHaveLength(1)
        const laps = lapsOf(sink.runs[0]!).filter(l => l.kind === 'lap')
        // The first crossing of the hotlap (completedLaps stays 0) starts lap 1.
        expect(laps).toHaveLength(7)
        expect(laps.map(l => l.isValid)).toEqual([true, true, false, false, false, false, true])
        expect(laps.filter(l => l.isValid).map(l => l.lapTimeMs)).toEqual([40_138, 38_984, 38_821])
        // Red Bull Ring National has 2 sectors: currentSectorIndex 0 → 1 → 0.
        expect(laps[0]!.sectorMs).toEqual([22_966, 17_172])
        expect(laps[6]!.sectorMs).toEqual([21_843, 16_978])
    })

    it('measures the lap length from speed when trackSplineLength is missing (as in ACC)', () => {
        const sink = new TestSink()
        const tr = new CircuitTracker(sink)
        const noLength = { ...statics, trackSplineLength: 0 }
        physics.forEach((p, i) => tr.update(circuitObs('ac', times[i]! / 1000, true, p, graphics[i]!, noLength)))
        tr.disconnected()
        expect(sink.runs).toHaveLength(1)
        const length = sink.runs[0]!.end!.trackLengthM!
        expect(Math.abs(length / statics.trackSplineLength - 1)).toBeLessThan(0.02)
        expect(lapsOf(sink.runs[0]!).filter(l => l.kind === 'lap')).toHaveLength(7)
    })

    it('decodes plausible values; the map turns clockwise like the real track', () => {
        const live = physics.map((p, i) => ({ p, g: graphics[i]! })).filter(s => s.g['status'] === 2 && (s.p['speedKmh'] as number) > 30)
        const max = (k: string) => Math.max(...live.map(s => s.p[k] as number))
        expect(max('speedKmh')).toBeGreaterThan(250)
        expect(max('speedKmh')).toBeLessThan(330)
        expect(max('gas')).toBeLessThanOrEqual(1)
        expect(max('rpms')).toBeLessThan(20_000)
        // Shoelace area of lap 1 on the app's map (x east, y north): < 0 = clockwise.
        const lap = live.filter(s => s.g['completedLaps'] === 1).map(s => kunosFrame('ac', 0, s.p, s.g, statics).scalars)
        let area = 0
        for (let i = 1; i < lap.length; i++) area += lap[i - 1]!.posX! * lap[i]!.posY! - lap[i]!.posX! * lap[i - 1]!.posY!
        expect(area).toBeLessThan(0)
    })
})

describe('flashbacks (games that rewind time)', () => {
    const LAP_S = 90
    interface Drive {
        k: number
        pos: number
        completed: number
        lastLapMs: number
    }
    const obs = (s: Drive): CircuitObs => {
        const t = s.k / 10
        return {
            t,
            live: true,
            paused: false,
            frame: { t, scalars: { speed: 200 }, wheels: {} },
            sessionKey: 'game|monza',
            info,
            completedLaps: s.completed,
            lastLapMs: s.lastLapMs,
            currentLapMs: s.pos * LAP_S * 1000,
            lapPos: s.pos,
            splineLengthM: 5793,
            lapValid: true,
            sectorIndex: s.pos < 1 / 3 ? 0 : s.pos < 2 / 3 ? 1 : 2,
            lastSectorMs: (LAP_S / 3) * 1000,
            inPits: false,
        }
    }
    /** Drives at 10 Hz; each line crossing counts a lap and reports the next of `lapTimes` as lastLapMs. */
    const drive = (tr: CircuitTracker, s: Drive, seconds: number, lapTimes: number[] = []) => {
        for (let i = 0; i < seconds * 10; i++) {
            s.k++
            s.pos += 1 / (LAP_S * 10)
            if (s.pos >= 1 - 1e-9) {
                s.pos = Math.max(0, s.pos - 1)
                s.completed++
                s.lastLapMs = lapTimes.shift() ?? s.lastLapMs
            }
            tr.update(obs(s))
        }
    }
    const start = (tr: CircuitTracker): Drive => {
        const s = { k: 0, pos: 0.5, completed: 0, lastLapMs: 0 }
        tr.update(obs(s))
        return s
    }

    it('flashback mid-lap: the interrupted lap and the stretch after it are invalid, the next lap is timed', () => {
        const sink = new TestSink()
        const tr = new CircuitTracker(sink, { endRunOnLapDrop: false })
        const s = start(tr)
        drive(tr, s, 45 + 90 + 36, [50_000, 90_000]) // out lap, lap 1, 40 % of lap 2
        expect(s.completed).toBe(2)
        // Rewound to 20 % of lap 2; the wall clock goes on.
        s.k++
        s.pos = 0.2
        tr.flashback(obs(s))
        drive(tr, s, 72 + 90 + 5, [108_000, 89_500])
        tr.disconnected()
        expect(sink.runs).toHaveLength(1)
        const laps = lapsOf(sink.runs[0]!)
        expect(laps.map(l => l.kind)).toEqual(['partial', 'lap', 'lap', 'lap', 'lap', 'partial'])
        expect(laps.map(l => l.isValid)).toEqual([false, true, false, false, true, false])
        expect(laps[1]!.lapTimeMs).toBe(90_000)
        expect(laps[2]!.endTs).toBeCloseTo(171.1, 5) // ends at the flashback
        expect(laps[4]!.lapTimeMs).toBe(89_500)
        // The lap after the flashback starts with no splits; lap 4 has all three.
        expect(laps[3]!.sectorMs.every(x => x === null)).toBe(true)
        expect(laps[4]!.sectorMs).toEqual([30_000, 30_000, 29_500])
    })

    it('flashback across the line: the completed lap keeps its time, the next lap gets the time of its own crossing', () => {
        const sink = new TestSink()
        const tr = new CircuitTracker(sink, { endRunOnLapDrop: false })
        const s = start(tr)
        drive(tr, s, 45 + 90 + 3, [50_000, 90_000]) // out lap, lap 1, 3 s into lap 2
        expect(s.completed).toBe(2)
        // Rewound to 95 % of lap 1: the lap counter and lastLapMs go back with it.
        s.k++
        s.pos = 0.95
        s.completed = 1
        s.lastLapMs = 50_000
        tr.flashback(obs(s))
        drive(tr, s, 4.5 + 90 + 5, [90_000, 89_000])
        tr.disconnected()
        expect(sink.runs).toHaveLength(1)
        const laps = lapsOf(sink.runs[0]!)
        expect(laps.map(l => l.kind)).toEqual(['partial', 'lap', 'lap', 'lap', 'lap', 'partial'])
        expect(laps.map(l => l.isValid)).toEqual([false, true, false, false, true, false])
        expect(laps[1]!.lapTimeMs).toBe(90_000)
        expect(laps[4]!.lapTimeMs).toBe(89_000)
    })

    it('flashback across the line: without a fresh lastLapMs the next lap is not timed with the old one', () => {
        const sink = new TestSink()
        const tr = new CircuitTracker(sink, { endRunOnLapDrop: false })
        const s = start(tr)
        drive(tr, s, 45 + 90 + 3, [50_000, 90_000])
        // The game keeps lastLapMs at 90 s over the flashback and the re-driven crossing, then never updates it.
        s.k++
        s.pos = 0.95
        s.completed = 1
        tr.flashback(obs(s))
        drive(tr, s, 4.5 + 90 + 5, [90_000, 90_000])
        tr.disconnected()
        const laps = lapsOf(sink.runs[0]!).filter(l => l.kind === 'lap')
        expect(laps.map(l => l.isValid)).toEqual([true, false, false, false])
    })

    it('a flashback before the lap time arrives writes the lap completed before it as invalid', () => {
        const sink = new TestSink()
        const tr = new CircuitTracker(sink, { endRunOnLapDrop: false })
        const s = start(tr)
        // Lap 1 ends at 135 s; the game would report its time 0.5 s later, the flashback comes at 0.3 s.
        drive(tr, s, 45 + 90 + 0.3, [50_000])
        expect(s.completed).toBe(2)
        expect(s.lastLapMs).toBe(50_000)
        s.k++
        s.pos = 0.95
        s.completed = 1
        tr.flashback(obs(s))
        drive(tr, s, 4.5 + 90 + 5, [91_000, 89_000])
        tr.disconnected()
        expect(sink.runs).toHaveLength(1)
        const laps = lapsOf(sink.runs[0]!).filter(l => l.kind === 'lap')
        // Append-only: lap 1 was written without a time at the flashback. The flashback came
        // within 0.5 s of the crossing: no extra crossing, one invalid stretch up to the re-driven line.
        expect(laps.map(l => l.isValid)).toEqual([false, false, true])
        expect(laps[2]!.lapTimeMs).toBe(89_000)
    })

    it.each([2, 3])('%i flashbacks in a row make one invalid stretch', n => {
        const sink = new TestSink()
        const tr = new CircuitTracker(sink, { endRunOnLapDrop: false })
        const s = start(tr)
        drive(tr, s, 45 + 90 + 36, [50_000, 90_000]) // 40 % of lap 2
        const first = (s.k + 1) / 10
        for (let i = 0; i < n; i++) {
            // Each one rewinds 2 s worth of track after 1 s of driving.
            s.k++
            s.pos -= 0.02
            tr.flashback(obs(s))
            drive(tr, s, 1)
        }
        drive(tr, s, (1 - s.pos) * LAP_S + 90 + 5, [108_000, 89_500])
        tr.disconnected()
        expect(sink.runs).toHaveLength(1)
        const laps = lapsOf(sink.runs[0]!)
        expect(laps.map(l => l.kind)).toEqual(['partial', 'lap', 'lap', 'lap', 'lap', 'partial'])
        expect(laps.map(l => l.isValid)).toEqual([false, true, false, false, true, false])
        expect(laps[1]!.lapTimeMs).toBe(90_000)
        expect(laps[2]!.endTs).toBeCloseTo(first, 5) // lap 2 ends at the first flashback
        expect(laps[3]!.sectorMs.every(x => x === null)).toBe(true)
        expect(laps[4]!.lapTimeMs).toBe(89_500)
        expect(laps[4]!.sectorMs).toEqual([30_000, 30_000, 29_500])
        // One Lap Time 0 for lap 2, one for the stretch; no rows for the later flashbacks.
        expect(sink.runs[0]!.events.get(RAYS_EVENTS.lapTime)!.filter(e => e.ts > first - 0.5 && e.ts < first + n + 0.5)).toHaveLength(1)
    })

    it('a lap drop without flashback does not end the run when disabled', () => {
        const sink = new TestSink()
        const tr = new CircuitTracker(sink, { endRunOnLapDrop: false })
        const s = start(tr)
        drive(tr, s, 45 + 90 + 10, [50_000, 90_000])
        s.completed = 1
        drive(tr, s, 80 + 90 + 5, [88_000, 89_000])
        tr.disconnected()
        expect(sink.runs).toHaveLength(1)
        const laps = lapsOf(sink.runs[0]!).filter(l => l.kind === 'lap')
        // Counting goes on from the lower counter: both later crossings count. The lap the drop
        // happened in is invalid (timed crossing to crossing), the next one is timed again.
        expect(laps).toHaveLength(3)
        expect(laps.map(l => l.isValid)).toEqual([true, false, true])
        expect(laps[0]!.lapTimeMs).toBe(90_000)
        expect(laps[2]!.lapTimeMs).toBe(89_000)
    })

    it('a flashback within 0.5 s after a valid crossing keeps the lap time and adds no crossing', () => {
        const sink = new TestSink()
        const tr = new CircuitTracker(sink, { endRunOnLapDrop: false })
        const s = start(tr)
        drive(tr, s, 45 + 90 + 0.2, [50_000, 90_000]) // lap 1 ends at 135 s, its time arrives with the crossing
        expect(s.completed).toBe(2)
        const crossingsBefore = sink.runs[0]!.events.get(RAYS_EVENTS.currentSector)!.filter(e => e.value === 1).length
        // 0.3 s after the crossing: rewound to 95 % of lap 1.
        s.k++
        s.pos = 0.95
        s.completed = 1
        s.lastLapMs = 50_000
        tr.flashback(obs(s))
        expect(sink.runs[0]!.events.get(RAYS_EVENTS.currentSector)!.filter(e => e.value === 1).length).toBe(crossingsBefore)
        drive(tr, s, 4.5 + 90 + 5, [90_000, 89_000])
        tr.disconnected()
        const laps = lapsOf(sink.runs[0]!).filter(l => l.kind === 'lap')
        // Lap 1 keeps its official time; the stretch with the rewind is invalid; the next lap is timed.
        expect(laps.map(l => l.isValid)).toEqual([true, false, true])
        expect(laps[0]!.lapTimeMs).toBe(90_000)
        expect(laps[2]!.lapTimeMs).toBe(89_000)
    })

    it('a lap drop still ends the run by default (AC/ACC)', () => {
        const sink = new TestSink()
        const tr = new CircuitTracker(sink)
        const s = start(tr)
        drive(tr, s, 45 + 90 + 10, [50_000, 90_000])
        s.completed = 1
        drive(tr, s, 10)
        expect(sink.runs).toHaveLength(2)
    })
})
