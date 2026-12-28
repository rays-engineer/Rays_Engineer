import { describe, expect, it } from 'vitest'
import { CircuitTracker } from '../kunos/circuit'
import { RAYS_EVENTS } from '../../../shared/channels'
import { TestSink, lapsOf } from '../live/test-sink'
import type { LmuScoringInfo, LmuTelemetry, LmuVehicleScoring } from './layout'
import { LmuObserver, sectorIndex } from './observe'

const info: LmuScoringInfo = { trackName: 'Spa', session: 6, currentET: 0, trackLengthM: 7000, numVehicles: 1, gamePhase: 5, inRealtime: true, playerName: 'Me', ambientTemp: 20, trackTemp: 25 }
const telem = (o: Partial<LmuTelemetry>): LmuTelemetry => ({
    elapsedTime: 0, lapNumber: 1, lapStartET: 0, vehicleName: 'Car', trackName: 'Spa',
    pos: { x: 1, y: 0, z: 2 }, localVel: { x: 0, y: 0, z: -50 }, localAccel: { x: -9.80665, y: 0, z: 9.80665 * 2 },
    gear: 4, rpm: 7000, throttle: 0.5, brake: 0.25, steering: -0.1, clutch: 0, fuel: 50, lastImpactET: 0, lastImpactMagnitude: 0,
    frontCompound: { index: 0, name: 'Medium' }, rearCompound: { index: 0, name: 'Medium' }, lapInvalidated: false, ...o,
})
const veh = (o: Partial<LmuVehicleScoring>): LmuVehicleScoring => ({
    id: 3, driverName: 'Me', vehicleName: 'Team #1:LM', totalLaps: 0, sector: 1, lapDist: 0, lastSector1: 0, lastSector2: 0, lastLapTime: 0,
    curSector1: 0, curSector2: 0, isPlayer: true, control: 0, inPits: false, place: 1, vehicleClass: 'GT3', lapStartET: 0, ...o,
})

describe('LMU observation', () => {
    it('maps sectors 1, 2, 0 to 0, 1, 2', () => {
        expect([1, 2, 0].map(sectorIndex)).toEqual([0, 1, 2])
    })

    it('converts units and axes into a frame', () => {
        const o = new LmuObserver().observe(0, true, telem({}), info, veh({ lapDist: 100 }))
        expect(o.frame.scalars).toMatchObject({ speed: 180, throttle: 50, brake: 25, steer: -10, gLat: 1, gLon: 2, lapDist: 100, posX: 1, posY: 2 })
        expect(o).toMatchObject({ live: true, sessionKey: 'Spa|Team #1:LM|6', lapPos: 100 / 7000, sectorIndex: 0, lapValid: true })
        expect(o.info).toMatchObject({ track: 'Spa', car: 'Team #1:LM', driver: 'Me', sessionType: 'Qualify', trackLengthM: 7000 })
        expect(o.frame.compound).toBe('Medium')
    })

    it('carries the lap distance forward between scoring updates and restarts it at a new lap', () => {
        const obs = new LmuObserver()
        obs.observe(0, true, telem({}), info, veh({ lapDist: 6900 }))
        expect(obs.observe(0.1, true, telem({}), info, veh({ lapDist: 6900 })).frame.scalars.lapDist).toBeCloseTo(6905)
        const o = obs.observe(0.2, true, telem({ lapStartET: 140, elapsedTime: 140 }), info, veh({ lapDist: 6900 }))
        expect(o.frame.scalars.lapDist).toBe(0)
        expect(o.currentLapMs).toBe(0)
    })

    it('gives the time of each completed sector', () => {
        const obs = new LmuObserver()
        obs.observe(0, true, telem({}), info, veh({ sector: 1 }))
        expect(obs.observe(1, true, telem({}), info, veh({ sector: 2, curSector1: 40 })).lastSectorMs).toBe(40_000)
        expect(obs.observe(2, true, telem({}), info, veh({ sector: 0, curSector1: 40, curSector2: 100 })).lastSectorMs).toBe(60_000)
        expect(obs.observe(3, true, telem({}), info, veh({ sector: 1, lastSector2: 100, lastLapTime: 140 })).lastSectorMs).toBe(40_000)
    })

    it('drives the circuit tracker: a timed lap with splits from LMU data', () => {
        const sink = new TestSink()
        const tracker = new CircuitTracker(sink)
        const obs = new LmuObserver()
        const step = (t: number, tl: Partial<LmuTelemetry>, vs: Partial<LmuVehicleScoring>) => tracker.update(obs.observe(t, true, telem({ elapsedTime: t, ...tl }), info, veh(vs)))
        // out lap
        step(0, { lapStartET: 0 }, { lapDist: 6800, sector: 0 })
        step(1, { lapStartET: 0 }, { lapDist: 6850, sector: 0 })
        // crossing: telemetry starts lap 2 at t = 2
        step(2, { lapStartET: 2 }, { lapDist: 6990, sector: 0 })
        step(2.2, { lapStartET: 2 }, { lapDist: 10, sector: 1, totalLaps: 1 })
        step(40, { lapStartET: 2 }, { lapDist: 2500, sector: 2, totalLaps: 1, curSector1: 38 })
        step(100, { lapStartET: 2 }, { lapDist: 5000, sector: 0, totalLaps: 1, curSector1: 38, curSector2: 98 })
        step(141.9, { lapStartET: 2 }, { lapDist: 6990, sector: 0, totalLaps: 1, curSector1: 38, curSector2: 98 })
        // next crossing at t = 142, lap time 140 arrives with the scoring update
        step(142, { lapStartET: 142 }, { lapDist: 6995, sector: 0, totalLaps: 1, curSector1: 38, curSector2: 98 })
        step(142.2, { lapStartET: 142 }, { lapDist: 5, sector: 1, totalLaps: 2, lastSector2: 98, lastLapTime: 140 })
        const run = sink.runs[0]!
        const ev = (n: string) => (run.events.get(n) ?? []).map(e => [e.ts, e.value])
        expect(ev(RAYS_EVENTS.currentSector).filter(([, v]) => v === 1).map(([t]) => t)).toEqual([2, 142])
        expect(ev(RAYS_EVENTS.lapTime)).toEqual([[2, 0], [142, 140]]) // the out lap has no time
        expect(ev(RAYS_EVENTS.splitTime).map(([, v]) => v)).toEqual([38, 98])
        const lap = lapsOf(run).find(l => l.kind === 'lap')!
        expect(lap).toMatchObject({ startTs: 2, endTs: 142 })
    })
})
