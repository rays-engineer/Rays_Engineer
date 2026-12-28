import { DuckDBInstance } from '@duckdb/node-api'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { detectCorners } from '../analysis/corners'
import { addTimeOfDay, EmptyRecordingError, readLapConditions, readLapTrace, readPositionsAt, readRecordingSession } from './reader'

const SAMPLES = join(__dirname, '..', '..', '..', '..', 'samples')
const sample = (name: string) => join(SAMPLES, `${name}.duckdb`)
const RACE = sample('Bahrain International Circuit_R_2026-09-18T14_44_00Z')
const QUALI = sample('Bahrain International Circuit_Q_2026-09-18T14_34_20Z')
const SPA_Q = sample('Circuit de Spa-Francorchamps_Q_2026-09-29T16_05_27Z')

describe('reader on real LMU recordings', () => {
    it('reads metadata', async () => {
        const s = await readRecordingSession(RACE)
        expect(s).toMatchObject({
            track: 'Bahrain International Circuit',
            sessionType: 'Race',
            car: 'Team WRT 2024 #46:LM',
            carClass: 'GT3',
            recordedAt: '2026-09-18T14:44:00Z',
            t0: 17.96,
        })
        expect(JSON.parse(s.setupJson!)['VM_BRAKE_BALANCE']).toBeTruthy()
        expect(s.trackLengthM).toBeGreaterThan(5380)
        expect(s.channels.find(c => c.name === 'Throttle Pos')?.frequency).toBe(50)
    })

    it('segments a race including the rolling start', async () => {
        const { laps } = await readRecordingSession(RACE)
        expect(laps.map(l => l.kind)).toEqual(['partial', 'lap', 'lap', 'lap', 'lap', 'lap', 'partial'])
        expect(laps[0]).toMatchObject({ startTs: 17.96, endTs: 128.625 }) // formation lap
        expect(laps.slice(1, 6).map(l => [l.lapTimeMs, l.isValid])).toEqual([
            [132247, true], [124265, true], [124454, true], [123568, true], [123720, false],
        ])
        expect(laps[1]).toMatchObject({ sectorMs: [42734, 55337, 34176] })
        expect(laps[5]).toMatchObject({ sectorMs: [null, null, null] })
    })

    it('handles invalid laps and sectors in qualifying', async () => {
        const { laps } = await readRecordingSession(QUALI)
        expect(laps.map(l => l.kind)).toEqual(['partial', 'lap', 'lap', 'lap', 'partial'])
        expect(laps[0]!.inPits).toBe(true)
        expect(laps[1]).toMatchObject({ lapTimeMs: 122453, isValid: true })
        expect(laps[2]).toMatchObject({ isValid: false, sectorMs: [37965, null, null] })
        expect(laps[3]).toMatchObject({ isValid: false, sectorMs: [null, null, null] })
    })

    it('reads a Spa lap with cumulative sector 2', async () => {
        const { laps } = await readRecordingSession(SPA_Q)
        expect(laps.filter(l => l.kind === 'lap')).toHaveLength(1)
        expect(laps[1]).toMatchObject({ lapTimeMs: 165316, isValid: true, sectorMs: [43540, 74604, 47172] })
    })

    it('treats short recordings as one partial segment and rejects empty files', async () => {
        const { laps } = await readRecordingSession(sample('Bahrain International Circuit_Q_2026-09-18T14_33_56Z'))
        expect(laps.map(l => l.kind)).toEqual(['partial'])
        await expect(readRecordingSession(sample('Circuit de Spa-Francorchamps_R_2026-09-29T16_14_46Z'))).rejects.toBeInstanceOf(EmptyRecordingError)
    })

    it('reads a lap trace aligned to lap distance', async () => {
        const s = await readRecordingSession(RACE)
        const lap = s.laps[2]!
        const t = await readLapTrace(RACE, s, lap, 10)
        expect(t.count).toBe(Math.ceil((lap.endTs - lap.startTs) * 10) + 1)
        expect(Math.abs(t.timeMs[t.count - 1]! - lap.lapTimeMs!)).toBeLessThan(15)
        expect(t.distM![0]).toBeLessThan(15)
        expect(t.distM![t.count - 1]).toBeGreaterThan(5360)
        expect(Math.max(...t.speed)).toBeGreaterThan(240)
        expect(Math.max(...t.throttle)).toBeLessThanOrEqual(1)
        expect(Math.min(...t.gear!)).toBeGreaterThanOrEqual(1)
    })

    it('detects corners at the real speed minima of a Bahrain lap', async () => {
        const s = await readRecordingSession(RACE)
        const t = await readLapTrace(RACE, s, s.laps[2]!, 10)
        const corners = detectCorners(t)
        expect(corners.length).toBeGreaterThanOrEqual(9)
        let prevExit = 0
        for (const c of corners) {
            // the slowest point of the corner lies within 3 % of the lap around the detected apex
            let iMin = 0
            for (let i = 0; i < t.count; i++) {
                if (t.norPos[i]! >= c.entryNorPos && t.norPos[i]! <= c.exitNorPos && t.speed[i]! < t.speed[iMin]! + (iMin === 0 ? Infinity : 0)) iMin = i
            }
            expect(Math.abs(t.norPos[iMin]! - c.apexNorPos)).toBeLessThan(0.03)
            if (c.brakePointNorPos !== null) {
                expect(c.brakePointNorPos).toBeGreaterThanOrEqual(prevExit)
                expect(c.brakePointNorPos).toBeLessThanOrEqual(c.apexNorPos)
            }
            prevExit = c.exitNorPos
        }
    })

    it('normalises the swapped G channels: gLat follows steering, gLon follows braking', async () => {
        const s = await readRecordingSession(QUALI)
        const t = await readLapTrace(QUALI, s, s.laps[1]!, 10)
        const corr = (a: Float32Array, b: Float32Array) => {
            let ma = 0, mb = 0
            for (let i = 0; i < a.length; i++) { ma += a[i]!; mb += b[i]! }
            ma /= a.length; mb /= b.length
            let ab = 0, aa = 0, bb = 0
            for (let i = 0; i < a.length; i++) { const x = a[i]! - ma, y = b[i]! - mb; ab += x * y; aa += x * x; bb += y * y }
            return ab / Math.sqrt(aa * bb)
        }
        const steerV2 = Float32Array.from(t.steer, (st, i) => st * (t.speed[i]! / 3.6) ** 2)
        expect(corr(t.gLat!, steerV2)).toBeGreaterThan(0.9)
        expect(corr(t.gLon!, t.brake)).toBeGreaterThan(0.9)
    })

    it('gets corner directions right (T1 Bahrain and La Source are right-handers)', async () => {
        for (const [path, idx] of [[RACE, 2], [SPA_Q, 1]] as const) {
            const s = await readRecordingSession(path)
            const corners = detectCorners(await readLapTrace(path, s, s.laps[idx]!, 10))
            expect(corners[0]!.isLeft).toBe(false)
            expect(corners.some(c => c.isLeft)).toBe(true)
        }
    })

    it('reads the conditions of a wet Spa lap', async () => {
        const s = await readRecordingSession(SPA_Q)
        const lap = s.laps[1]!
        const c = await readLapConditions(SPA_Q, s, lap)
        // SessionTime 14:46:43 is the in-game clock at t0
        expect(c.timeOfDay).toBe(addTimeOfDay('14:46:43', lap.startTs - s.t0))
        expect(c.weather).toBe('Overcast & Light Rain')
        expect(c.wetnessPct).toBeCloseTo(12.5)
        expect(c.airTempC).toBeCloseTo(16.02, 1)
        expect(c.trackTempC).toBeGreaterThan(17)
        expect(c.trackTempC).toBeLessThan(20)
        expect(c.windKmh).toBeCloseTo(25.2)
        // LMU: compound from the setup (without the tread prefix), wear = tread left.
        expect(c.tyreCompound).toBe('Wet')
        expect(c.tyreWearPct).toBeGreaterThan(90)
        expect(c.tyreWearPct).toBeLessThan(100)
    })

    it('follows an LMU tyre change in the TyresCompound event', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'rays-lmu-tyres-'))
        try {
            const path = join(dir, 'change.duckdb')
            const db = await DuckDBInstance.create(path)
            const c = await db.connect()
            await c.run('CREATE TABLE "TyresCompound" (ts DOUBLE, value1 TINYINT, value2 TINYINT, value3 TINYINT, value4 TINYINT)')
            // Medium at the start, wets fitted at 100 s, then wets in front and mediums at the rear.
            await c.run('INSERT INTO "TyresCompound" VALUES (10, 0, 0, 0, 0), (100, 1, 1, 1, 1), (200, 1, 1, 0, 0)')
            c.closeSync()
            db.closeSync()
            const session = { meta: { CarSetup: JSON.stringify({ 'WM_COMPOUND-W_FL': { stringValue: '99% Medium', value: 1 } }) }, t0: 10, channels: [], weather: null }
            const lap = async (startTs: number, endTs: number) => (await readLapConditions(path, session, { startTs, endTs })).tyreCompound
            expect(await lap(10, 90)).toBe('Medium')
            expect(await lap(110, 190)).toBe('Compound #1')
            expect(await lap(210, 290)).toBe('Compound #1 / Medium')
        } finally {
            await rm(dir, { recursive: true, force: true })
        }
    })

    it('adds seconds to an in-game time of day', () => {
        expect(addTimeOfDay('14:46:43', 100)).toBe('14:48')
        expect(addTimeOfDay('23:59:30', 60)).toBe('00:00')
        expect(addTimeOfDay('', 0)).toBeNull()
    })
})

describe('map orientation of recorded games', () => {
    const recorded = (name: string) => join(SAMPLES, 'recorded', `${name}.duckdb`)
    // Both circuits run clockwise: the lap's signed area (east, north) is negative.
    it.each([
        ['AC, Red Bull Ring', recorded('oesterreichring1979_urd_redbull_x2010_s1_2026-10-30T12_02_43Z')],
        ['ACC, Zolder (RecorderVersion 1, stored mirrored)', recorded('Zolder_ferrari_296_gt3_2026-10-27T17_07_04Z')],
    ])('%s runs clockwise', async (_, path) => {
        const s = await readRecordingSession(path)
        const lap = s.laps.find(l => l.lapTimeMs !== null)!
        const t = await readLapTrace(path, s, lap, 10)
        let area = 0
        for (let i = 1; i < t.count; i++) area += t.posX![i - 1]! * t.posY![i]! - t.posX![i]! * t.posY![i - 1]!
        expect(area).toBeLessThan(0)
    })
})

describe('readPositionsAt', () => {
    it('reads map positions at session times from the GPS channels (Spa qualifying sample)', async () => {
        const file = join(__dirname, '..', '..', '..', '..', 'samples', 'Circuit de Spa-Francorchamps_Q_2026-09-29T16_05_27Z.duckdb')
        const [line, mid, before] = await readPositionsAt(file, [291.42, 380, 1])
        expect(line).not.toBeNull()
        expect(mid).not.toBeNull()
        expect(before).toBeNull() // before the recording started
        // 380 s is ~89 s into the lap that starts at the line: hundreds of metres away from it
        expect(Math.hypot(mid![0] - line![0], mid![1] - line![1])).toBeGreaterThan(200)
        // LMU's GPS projection: map y ≈ world z + 6 632 400, world z of Spa is within a few km
        expect(Math.abs(line![1] - 6_632_400)).toBeLessThan(5000)
    })
})
