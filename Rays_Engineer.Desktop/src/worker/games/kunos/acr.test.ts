import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { TestSink, lapsOf } from '../live/test-sink'
import { AcrStageTracker, parseClock, type StageObs } from './acr'
import { kunosSetupJson, stageObs } from './observe'

const info = { track: 'Monte Carlo', trackLayout: null, car: 'alpine_a110', driver: null, sessionType: 'Stage', trackLengthM: null }

/** 20 Hz: standing `wait` s at the start, `driveS` s at 72 km/h (20 m/s), then standing still. */
function* stage(opts: { wait: number; driveS: number; after: number; officialMs?: number; gfxDistance?: boolean }): Generator<StageObs> {
    const { wait, driveS, after } = opts
    for (let k = 0; k <= (wait + driveS + after) * 20; k++) {
        const t = 100 + k / 20
        const driving = t - 100 > wait && t - 100 <= wait + driveS
        const d = Math.min(Math.max(0, t - 100 - wait), driveS) * 20
        const finished = t - 100 > wait + driveS
        yield {
            t,
            live: true,
            frame: { t, scalars: { speed: driving ? 72 : 0 }, wheels: {} },
            info,
            named: true,
            speedKmh: driving ? 72 : 0,
            pos: { x: 1000 + d, y: 500 },
            gfx: { completedLaps: finished && opts.officialMs ? 1 : 0, lastLapMs: finished && opts.officialMs ? opts.officialMs : 0, distanceTraveled: opts.gfxDistance ? 5000 + d : 0, clockS: null },
        }
    }
}

/** Runs that are kept: after a finish the tracker opens a new run at once, which is discarded if nothing happens. */
function run(obs: Iterable<StageObs>): { runs: TestSink['runs'] } {
    const sink = new TestSink()
    const tr = new AcrStageTracker(sink)
    for (const o of obs) tr.update(o)
    tr.disconnected()
    return { runs: sink.runs.filter(r => !r.end?.discard) }
}

describe('AcrStageTracker', () => {
    it('times a stage from moving off to standing still when the game gives no time', () => {
        const sink = run(stage({ wait: 3, driveS: 120, after: 10 }))
        expect(sink.runs).toHaveLength(1)
        const r = sink.runs[0]!
        expect(r.end?.timing).toBe('measured')
        expect(r.end?.trackLengthM).toBeCloseTo(2400, -1)
        const laps = lapsOf(r).filter(l => l.kind === 'lap')
        expect(laps).toHaveLength(1)
        expect(laps[0]!.lapTimeMs! / 1000).toBeCloseTo(120, 0)
        // Lap Dist runs from 0 at the start.
        const mid = r.frames.find(f => f.t >= 100 + 3 + 60)!
        expect(mid.scalars.lapDist).toBeCloseTo(1200, -1)
    })

    it('restarts the open run when another stage is picked after a finish', () => {
        const wales = { ...info, track: 'Wales Ospreys' }
        const first = [...stage({ wait: 3, driveS: 120, after: 10 })]
        const second = [...stage({ wait: 3, driveS: 60, after: 10 })].map(o => ({
            // The same road on: no jump that would restart the run on its own.
            ...o, t: o.t + 200, info: wales, frame: { ...o.frame, t: o.frame.t + 200 }, pos: { x: o.pos!.x + 2400, y: o.pos!.y },
        }))
        const { runs } = run([...first, ...second])
        expect(runs.map(r => r.info.track)).toEqual(['Monte Carlo', 'Wales Ospreys'])
        expect(lapsOf(runs[1]!).filter(l => l.kind === 'lap')[0]!.lapTimeMs! / 1000).toBeCloseTo(60, 0)
    })

    it('stores the setup the physics page showed at the stage start', () => {
        const setup = kunosSetupJson({ brakeBias: 0.52, fuel: 30, wheelsPressure: [27.4, 27.4, 27.3, 27.3] })!
        expect(JSON.parse(setup)).toMatchObject({
            VM_BRAKE_BALANCE: { stringValue: '52.0:48.0' },
            'WM_PRESSURE-W_FL': { stringValue: '189 kPa' },
            VM_FUEL_LEVEL: { stringValue: '30.0 L' },
        })
        expect(kunosSetupJson({ brakeBias: 0, fuel: 0, wheelsPressure: [0, 0, 0, 0] })).toBeNull()
        const sink = run([...stage({ wait: 3, driveS: 120, after: 10 })].map(o => ({ ...o, setupJson: setup })))
        expect(sink.runs[0]!.end?.meta?.['CarSetup']).toBe(setup)
    })

    it('uses the official stage time and distance when the graphics page has them', () => {
        const sink = run(stage({ wait: 3, driveS: 120, after: 10, officialMs: 119_870, gfxDistance: true }))
        const r = sink.runs[0]!
        expect(r.end?.timing).toBe('official')
        const laps = lapsOf(r).filter(l => l.kind === 'lap')
        expect(laps[0]!.lapTimeMs).toBe(119_870)
    })

    it('drops a run that never left the start', () => {
        expect(run(stage({ wait: 30, driveS: 0, after: 0 })).runs).toHaveLength(0)
    })

    it('ends the run on a reset (teleport) and starts a new one', () => {
        const obs = [...stage({ wait: 3, driveS: 60, after: 0 })]
        const last = obs[obs.length - 1]!
        const restart = [...stage({ wait: 3, driveS: 30, after: 10 })].map(o => ({ ...o, t: o.t + last.t - 100 + 1, frame: { ...o.frame, t: o.t + last.t - 100 + 1 } }))
        const sink = run([...obs, ...restart])
        expect(sink.runs).toHaveLength(2)
        expect(lapsOf(sink.runs[0]!).filter(l => l.kind === 'lap')).toHaveLength(0) // no finish: partial
        expect(lapsOf(sink.runs[1]!).filter(l => l.kind === 'lap')).toHaveLength(1)
    })

    it('keeps one run across a pause and adds no distance while paused', () => {
        const obs = [...stage({ wait: 3, driveS: 120, after: 10 })]
        const at = obs.findIndex(o => o.t >= 100 + 3 + 60)
        // 2 minutes frozen at 72 km/h: the page keeps showing the last sample.
        const frozen = Array.from({ length: 4 * 120 }, (_, k) => ({ ...obs[at]!, t: obs[at]!.t + (k + 1) / 4, live: false, frame: { ...obs[at]!.frame, t: obs[at]!.t + (k + 1) / 4 } }))
        const shift = (o: StageObs) => ({ ...o, t: o.t + 120.25, frame: { ...o.frame, t: o.t + 120.25 } })
        const sink = run([...obs.slice(0, at + 1), ...frozen, ...obs.slice(at + 1).map(shift)])
        expect(sink.runs).toHaveLength(1)
        expect(sink.runs[0]!.end?.trackLengthM).toBeCloseTo(2400, -1)
    })

    it('parses the stage clock text', () => {
        expect(parseClock('02:46.562')).toBeCloseTo(166.562, 3)
        expect(parseClock('1:02:46.562')).toBeCloseTo(3766.562, 3)
        expect(parseClock('00:00.000')).toBe(0)
        expect(parseClock('')).toBeNull()
        expect(parseClock('0:38:821')).toBeNull() // AC's format, from a page left over by AC
    })
})

/**
 * 20 Hz with the stage clock: standing 3 s, then driving at 72 km/h with the clock running.
 * At `stopAt` s into the stage the clock stops; `frozen` = the car stands frozen too (restart
 * menu), else it drives on through the run-out. With `restartAt` the clock then jumps back to 0.
 */
function* clockStage(opts: { stopAt: number; frozen: boolean; restartAt?: number; endAt: number }): Generator<StageObs> {
    let d = 0
    for (let k = 0; k <= opts.endAt * 20; k++) {
        const s = k / 20 - 3 // stage time
        const t = 100 + k / 20
        const restarted = opts.restartAt !== undefined && s >= opts.restartAt
        const stopped = s >= opts.stopAt && !restarted
        const moving = s > 0 && !restarted && !(stopped && opts.frozen)
        if (moving) d += 1
        const clockS = restarted || s <= 0 ? 0 : Math.min(s, opts.stopAt)
        yield {
            t, live: true, frame: { t, scalars: { speed: moving ? 72 : 0 }, wheels: {} }, info, named: true,
            speedKmh: moving ? 72 : 0, pos: { x: 1000 + d, y: 500 },
            gfx: { completedLaps: 0, lastLapMs: 0, distanceTraveled: 5000 + d, clockS },
        }
    }
}

describe('AcrStageTracker with the stage clock', () => {
    it('finishes when the clock stops while the car drives on', () => {
        const { runs } = run(clockStage({ stopAt: 60, frozen: false, endAt: 70 }))
        const laps = runs.flatMap(r => lapsOf(r)).filter(l => l.kind === 'lap')
        expect(laps).toHaveLength(1)
        expect(laps[0]!.lapTimeMs).toBe(60_000)
    })

    it('does not take the restart menu (clock and car frozen) for a finish', () => {
        const { runs } = run(clockStage({ stopAt: 16, frozen: true, restartAt: 25, endAt: 30 }))
        expect(runs.flatMap(r => lapsOf(r)).filter(l => l.kind === 'lap')).toHaveLength(0)
    })

    it('does not finish when the car rolls again while the clock still stands', () => {
        const obs = [...clockStage({ stopAt: 16, frozen: true, endAt: 22 })]
        // The car moves off again at 20 s, the clock stays at 16 s.
        let d = 0
        const rolled = obs.map(o => (o.t - 103 >= 20 ? { ...o, speedKmh: 48, pos: { x: 1300 + ++d, y: 500 } } : o))
        expect(run(rolled).runs.flatMap(r => lapsOf(r)).filter(l => l.kind === 'lap')).toHaveLength(0)
    })
})

/**
 * samples/acr/stage.json: AC Rally, Alsace La Mossig, Skoda Fabia RS Rally2, 2026-10-09.
 * Static page empty until 32 s; creep to the start line at 44–53 s; stage clock from 61.0 s;
 * stuck at 208–216 s, then a reset onto the road (9 m jump); clock stops at 02:46.562
 * (~227.7 s); the game leaves the stage at 237 s.
 */
describe('real capture: AC Rally stage (samples/acr/stage.json)', () => {
    const c = JSON.parse(readFileSync(join(__dirname, '..', '..', '..', '..', '..', 'samples', 'acr', 'stage.json'), 'utf8')) as {
        tMs: number[]; packetId: number[]; speedKmh: number[]; posX: number[]; posZ: number[]
        currentTime: string[]; distanceTraveled: number[]; completedLaps: number[]; iLastTime: number[]
        statics: { tMs: number; track: string; carModel: string; playerName: string; trackSplineLength: number }[]
    }

    it('records one stage, timed by the game clock, with names, across the reset', () => {
        const sink = new TestSink()
        const tr = new AcrStageTracker(sink)
        c.tMs.forEach((ms, i) => {
            const statics = [...c.statics].reverse().find(s => s.tMs <= ms) ?? null
            const x = c.posX[i]!, z = c.posZ[i]!
            const physics = { speedKmh: c.speedKmh[i]!, tyreContactPoint: [x, 0, z, x, 0, z, x, 0, z, x, 0, z] }
            const graphics = { currentTime: c.currentTime[i]!, distanceTraveled: c.distanceTraveled[i]!, completedLaps: c.completedLaps[i]!, iLastTime: c.iLastTime[i]! }
            tr.update(stageObs(ms / 1000, i > 0 && c.packetId[i] !== c.packetId[i - 1], physics, graphics, statics))
        })
        tr.disconnected()
        const kept = sink.runs.filter(r => !r.end?.discard)
        expect(kept).toHaveLength(1)
        const r = kept[0]!
        expect(r.info.track).toBe('Alsace La Mossig')
        expect(r.info.car).toBe('Skoda Fabia RS Rally2')
        expect(r.end?.timing).toBe('official')
        const laps = lapsOf(r).filter(l => l.kind === 'lap')
        expect(laps).toHaveLength(1)
        expect(laps[0]!.lapTimeMs).toBe(166_562)
        expect(laps[0]!.startTs).toBeCloseTo(61.0, 0)
        expect(r.end?.trackLengthM).toBeGreaterThan(4500)
        expect(r.end?.trackLengthM).toBeLessThan(4800)
        // One session: the drive to the start line, the stage, the run-out to the stop (237 s).
        expect(lapsOf(r).map(l => l.kind)).toEqual(['partial', 'lap', 'partial'])
        expect(r.t0).toBeCloseTo(32, 0)
        expect(r.tEnd).toBeGreaterThan(236)
        expect(r.tEnd).toBeLessThan(240)
    })
})

describe('stageObs', () => {
    it('ignores a static page left over by AC (it has AC\'s version fields)', () => {
        const physics = { speedKmh: 50, tyreContactPoint: [10, 0, 20, 10, 0, 20, 10, 0, 20, 10, 0, 20] }
        const left = { smVersion: '1.7', acVersion: '1.16.4', track: 'oesterreichring1979', carModel: 'urd_redbull_x2010_s1' }
        const o = stageObs(1, true, physics, null, left)
        expect(o.named).toBe(false)
        expect(o.info.track).not.toBe('oesterreichring1979')
        expect(o.info.car).not.toBe('urd_redbull_x2010_s1')
        const own = stageObs(1, true, physics, null, { smVersion: '', acVersion: '', track: 'Alsace Sommet', carModel: 'Hyundai i20N Rally2' })
        expect(own.named).toBe(true)
        expect(own.info.track).toBe('Alsace Sommet')
    })
})
