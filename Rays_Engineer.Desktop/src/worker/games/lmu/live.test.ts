import { describe, expect, it } from 'vitest'
import { FeedbackTap, type CompletedRun, type TapListener } from '../../feedback/tap'
import { CircuitTracker } from '../kunos/circuit'
import type { LmuScoringInfo, LmuTelemetry, LmuVehicleScoring } from './layout'
import { StateOnlySink } from './live'
import { LmuObserver } from './observe'

const info: LmuScoringInfo = { trackName: 'Spa', session: 2, currentET: 0, trackLengthM: 7000, numVehicles: 1, gamePhase: 5, inRealtime: true, playerName: 'Me', ambientTemp: 20, trackTemp: 25 }

describe('LMU live → voice feedback tap', () => {
    it('reports a completed valid lap from LMU shared memory data, nothing recorded', () => {
        const laps: CompletedRun[] = []
        const listener: TapListener = { frame: () => {}, runStarted: () => {}, lapCompleted: l => laps.push(l), stageStarted: () => {}, stageCompleted: () => {} }
        const sink = new StateOnlySink()
        const tracker = new CircuitTracker(new FeedbackTap(sink, 'circuit', listener, () => true))
        const obs = new LmuObserver()
        // 50 m/s → a 7000 m lap takes 140 s; out lap from 6000 m, sampled at 20 Hz.
        let lapStart = 0
        let completed = 0
        let lastLap = 0
        for (let k = 0; k <= 20 * 300; k++) {
            const t = k / 20
            const driven = 6000 + 50 * t
            const lapIndex = Math.floor(driven / 7000)
            const dist = driven % 7000
            if (lapIndex > completed) { completed = lapIndex; lastLap = completed >= 2 ? 140 : 0; lapStart = t }
            const telem = {
                elapsedTime: t, lapNumber: completed + 1, lapStartET: lapStart, vehicleName: 'Car', trackName: 'Spa',
                pos: { x: 0, y: 0, z: 0 }, localVel: { x: 0, y: 0, z: -50 }, localAccel: { x: 0, y: 0, z: 0 },
                gear: 5, rpm: 7000, throttle: 1, brake: 0, steering: 0, clutch: 0, fuel: 50, lastImpactET: 0, lastImpactMagnitude: 0,
                frontCompound: { index: 0, name: 'Medium' }, rearCompound: { index: 0, name: 'Medium' }, lapInvalidated: false,
            } satisfies LmuTelemetry
            // scoring at 5 Hz
            const veh = {
                id: 1, driverName: 'Me', vehicleName: 'Car', totalLaps: completed, sector: dist < 2333 ? 1 : dist < 4666 ? 2 : 0,
                lapDist: Math.floor(t * 5) / 5 * 50 % 7000, lastSector1: 0, lastSector2: 0, lastLapTime: lastLap, curSector1: 0, curSector2: 0,
                isPlayer: true, control: 0, inPits: false, place: 1, vehicleClass: 'GT3', lapStartET: lapStart,
            } satisfies LmuVehicleScoring
            tracker.update(obs.observe(t, true, telem, info, veh))
        }
        expect(sink.recording).toBe(true)
        expect(laps).toHaveLength(1)
        expect(laps[0]).toMatchObject({ number: 1, timeS: 140 })
        expect(laps[0]!.endT - laps[0]!.startT).toBeCloseTo(140, 0)
        expect(laps[0]!.info).toMatchObject({ track: 'Spa', car: 'Car', sessionType: 'Practice' })
    })
})
