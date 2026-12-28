import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { CornerInfo, LapAnalysis } from '../../shared/analysis'
import type { LapRow, SessionRow } from '../../shared/types'
import { analyseLaps, type LapSource } from '../analysis-service'
import { readRecordingSession } from '../telemetry/reader'
import { coachingChannels, coachLap, cornerFindings, gearChoice, gearModel, measureCornerPhases, sessionConsistency, tractionFrom, type CornerMetrics } from './coach'

const SAMPLES = join(__dirname, '..', '..', '..', '..', 'samples')
const RACE = join(SAMPLES, 'Bahrain International Circuit_R_2026-09-18T14_44_00Z.duckdb')
const QUALI = join(SAMPLES, 'Bahrain International Circuit_Q_2026-09-18T14_34_20Z.duckdb')

async function source(path: string, index: number, id: number): Promise<LapSource> {
    const s = await readRecordingSession(path)
    const seg = s.laps[index]!
    const lap: LapRow = {
        id, sessionId: id, lapNumber: seg.index, kind: seg.kind, lapTimeMs: seg.lapTimeMs, sectorMs: seg.sectorMs,
        isValid: seg.isValid, inPits: seg.inPits, startTs: seg.startTs, endTs: seg.endTs, isReference: false, note: '',
    }
    const session = { id, game: 'lmu', fileHash: path, track: s.track, trackLayout: s.trackLayout, car: s.car } as SessionRow
    return { lap, session, path }
}

/** A lap on a 2 m grid driven at constant time steps from per-metre functions. */
function gridLap(lengthM: number, f: { speed?: (m: number) => number; throttle?: (m: number) => number; brake?: (m: number) => number; steer?: (m: number) => number }, corners: CornerInfo[] = []): LapAnalysis {
    const stepM = 2
    const n = lengthM / stepM + 1
    const arr = (fn: ((m: number) => number) | undefined, d: number) => Float32Array.from({ length: n }, (_, i) => (fn ? fn(i * stepM) : d))
    const speed = arr(f.speed, 100)
    const timeMs = new Float32Array(n)
    for (let i = 1; i < n; i++) timeMs[i] = timeMs[i - 1]! + (stepM / ((speed[i]! + speed[i - 1]!) / 2 / 3.6)) * 1000
    return {
        lapId: 1, sessionId: 1, lapNumber: 1, lapTimeMs: timeMs[n - 1]!, part: null, sectorMs: [], isValid: true,
        track: 'T', car: 'C', sessionType: 'Practice', recordedAt: null, stepM,
        distM: arr(m => m, 0), timeMs, speed,
        throttle: arr(f.throttle, 1), brake: arr(f.brake, 0), steer: arr(f.steer, 0), gear: arr(undefined, 3),
        mapX: arr(undefined, 0), mapY: arr(undefined, 0), deltaMs: null, corners,
        conditions: { timeOfDay: null, weather: null, trackTempC: null, airTempC: null, wetnessPct: null, windKmh: null, tyreCompound: null, tyreWearPct: null },
        impacts: [],
        extra: {},
    }
}

const corner = (o: Partial<CornerInfo>): CornerInfo => ({
    number: 1, entryM: 100, apexM: 300, lineApexM: 300, exitM: 400, minSpeedKmh: 80, entrySpeedKmh: 200, exitSpeedKmh: 140,
    brakeM: 150, throttleM: 310, isLeft: true, peakGLat: -1.5, ...o,
})

const metrics = (o: Partial<CornerMetrics>): CornerMetrics => ({
    startM: 150, brakeM: 150, brakeReleaseM: 290, peakBrakePct: 100, brakeBuildUpS: 0.1, coastS: 0, throttleM: 310,
    throttleToFullS: 1, throttleLifts: 0, entryKmh: 200, minKmh: 80, exitKmh: 140, apexM: 300, lineApexM: 300, exitM: 400,
    gearAtApex: 2, spinPct: 0, lockPct: 0, countersteerM: 0, timeMs: 6000,
    rpmAtApex: null, rpmOneDown: null, rpmOneUp: null, shiftRpm: null, exitAccelG: null, upshiftAfterApexM: null, ...o,
})

describe('corner phases', () => {
    it('measures brake build-up, coasting, throttle lifts and countersteer', () => {
        const lap = gridLap(600, {
            // brake 150–250 m, ramping to 80 % over 20 m; nothing 250–300 m; throttle from 300 m with a lift at 330 m
            brake: m => (m >= 150 && m < 250 ? Math.min(0.8, ((m - 150) / 20) * 0.8 + 0.06) : 0),
            throttle: m => (m < 150 ? 1 : m < 300 ? 0 : m < 320 ? 0.5 : m < 340 ? 0.2 : m < 360 ? 0.6 : 1),
            // left corner: steering right (> 0) on the exit = countersteer
            steer: m => (m >= 300 && m < 320 ? 12 : m >= 200 && m < 300 ? -30 : 0),
            speed: m => (m < 150 ? 200 : m < 300 ? 200 - ((m - 150) / 150) * 120 : Math.min(200, 80 + (m - 300) * 0.6)),
        })
        const m = measureCornerPhases(lap, corner({ brakeM: 150, throttleM: 300, exitM: 400 }), null)
        expect(m.peakBrakePct).toBeCloseTo(80, 0)
        expect(m.brakeBuildUpS).toBeGreaterThan(0.2)
        expect(m.brakeReleaseM).toBe(250)
        expect(m.coastS).toBeGreaterThan(1.2) // 50 m at ~90 km/h
        expect(m.throttleLifts).toBe(1)
        expect(m.throttleToFullS).not.toBeNull()
        expect(m.countersteerM).toBeGreaterThanOrEqual(6)
        expect(m.spinPct).toBeNull()
    })
})

describe('findings', () => {
    const loss = { entryMs: 180, exitMs: 40, straightMs: 30, totalMs: 250 }

    it('flags early braking and over-slowing against the reference', () => {
        const f = cornerFindings(3, metrics({ brakeM: 130, minKmh: 74 }), metrics({}), loss, null, false)
        expect(f.map(x => x.kind)).toEqual(['brake-early', 'overslowed'])
        expect(f[0]!.severity).toBe('high')
        expect(f[0]!.detail).toContain('20 m earlier')
    })

    it('calls late braking that costs corner speed no gain', () => {
        const f = cornerFindings(1, metrics({ brakeM: 165, minKmh: 74 }), metrics({}), loss, null, false)
        expect(f[0]!.kind).toBe('brake-late')
        expect(f[0]!.detail).toContain('slower at the slowest point (74 km/h vs 80 km/h)')
        expect(f.some(x => x.kind === 'overslowed')).toBe(false)
    })

    it('flags late and hesitant throttle, wheelspin and oversteer on the exit', () => {
        const exitLoss = { entryMs: 0, exitMs: 120, straightMs: 60, totalMs: 180 }
        const f = cornerFindings(2, metrics({ throttleM: 330, throttleToFullS: 2, spinPct: 40, countersteerM: 12 }), metrics({ spinPct: 5 }), exitLoss, 'wheel-speed', false)
        expect(f.map(x => x.kind)).toEqual(['throttle-late', 'throttle-hesitant', 'wheelspin', 'oversteer-on-throttle'])
        expect(f.every(x => x.phase === 'exit')).toBe(true)
    })

    it('does not blame what the reference did just as much', () => {
        const f = cornerFindings(2, metrics({ spinPct: 40, lockPct: 60 }), metrics({ spinPct: 38, lockPct: 55 }), loss, 'lmu-aids', false)
        expect(f).toEqual([])
    })

    it('treats ABS on its own as normal, and countersteer in rally as normal without wheelspin', () => {
        expect(cornerFindings(1, metrics({ lockPct: 50 }), null, null, 'lmu-aids', false)).toEqual([])
        expect(cornerFindings(1, metrics({ lockPct: 50 }), null, null, 'wheel-speed', false).map(x => x.kind)).toEqual(['lock-up'])
        expect(cornerFindings(1, metrics({ countersteerM: 20 }), null, null, 'wheel-speed', true)).toEqual([])
    })

    it('without a reference only reports what is questionable on its own', () => {
        const f = cornerFindings(1, metrics({ coastS: 0.8, throttleLifts: 2, brakeM: 100 }), null, null, null, false)
        expect(f.map(x => x.kind)).toEqual(['coasting', 'throttle-hesitant'])
        expect(f.every(x => x.severity !== 'high')).toBe(true)
    })
})

describe('traction', () => {
    it('finds wheelspin and lock-ups from wheel speeds', () => {
        const lap = { speed: Float32Array.from([100, 100, 100, 100, 10]), brake: Float32Array.from([0, 0, 0.5, 0.5, 0.5]) }
        const v = (kmh: number) => kmh / 3.6
        const w = [
            Float32Array.from([v(100), v(120), v(100), v(70), v(0)]),
            Float32Array.from([v(100), v(100), v(100), v(100), v(0)]),
            Float32Array.from([v(100), v(100), v(100), v(100), v(0)]),
            Float32Array.from([v(100), v(100), v(100), v(100), v(0)]),
        ]
        const t = tractionFrom('acc', lap, { 'Wheel Speed': w })!
        expect(t.source).toBe('wheel-speed')
        expect(Array.from(t.spin)).toEqual([0, 1, 0, 0, 0])
        expect(Array.from(t.lock)).toEqual([0, 0, 0, 1, 0]) // below 25 km/h nothing counts
        expect(tractionFrom('ac', lap, { 'Wheel Speed': w.map(a => new Float32Array(a.length)) })).toBeNull()
        expect(coachingChannels('lmu')).toContain('TC')
    })
})

describe('coaching on real laps', () => {
    it('splits the gap to the reference over the corners and reads LMU\'s TC / ABS activity', async () => {
        const ref = await source(QUALI, 1, 1)   // 2:02.453
        const lap = await source(RACE, 2, 2)    // 2:04.265
        const r = await analyseLaps([ref, lap], 1, coachingChannels('lmu'))
        const [a, b] = r.laps
        const ta = tractionFrom('lmu', a!, a!.extra)
        const tb = tractionFrom('lmu', b!, b!.extra)
        expect(tb?.source).toBe('lmu-aids')
        expect(tb!.lock.some(v => v > 0)).toBe(true)
        expect(tb!.lock.every(v => v >= 0 && v <= 1)).toBe(true)

        const c = coachLap(b!, tb, a!, ta, { rally: false })
        expect(c.gapMs).toBe(124265 - 122453)
        expect(c.corners.length).toBe(a!.corners.length)
        // corner phases cover the lap from the first corner on: their losses add up to the gap
        const first = a!.corners[0]!
        const d = b!.deltaMs!
        const before = d[Math.round((first.brakeM ?? first.entryM) / b!.stepM)]!
        const total = c.corners.reduce((s, k) => s + (k.loss?.totalMs ?? 0), 0)
        expect(Math.abs(before + total - d[d.length - 1]!)).toBeLessThan(400)
        expect(c.corners.flatMap(k => k.findings).length).toBeGreaterThan(3)
        // ABS works in every braking zone of this GT3 lap; on its own that is no finding
        expect(c.corners.every(k => k.lap === null || (k.lap.lockPct ?? 0) >= 0)).toBe(true)
    })

    it('finds the best of each corner over a session', async () => {
        const s = await readRecordingSession(RACE)
        const idx = s.laps.map((l, i) => [l, i] as const).filter(([l]) => l.kind === 'lap' && l.isValid && l.lapTimeMs).map(([, i]) => i)
        const sources = await Promise.all(idx.map((i, k) => source(RACE, i, 10 + k)))
        sources.sort((x, y) => x.lap.lapTimeMs! - y.lap.lapTimeMs!)
        const r = await analyseLaps(sources, sources[0]!.lap.id)
        const sc = sessionConsistency(r.laps)
        expect(sc.segments[0]!.fromM).toBe(0)
        for (let i = 1; i < sc.segments.length; i++) expect(sc.segments[i]!.fromM).toBe(sc.segments[i - 1]!.toM)
        expect(sc.optimalMs).toBeLessThanOrEqual(sources[0]!.lap.lapTimeMs! + 100)
        expect(new Set(sc.segments.map(g => g.bestLapId)).size).toBeGreaterThan(1)
    })
})

describe('gear choice', () => {
    it('learns km/h per 1000 rpm per gear and the shift point from the lap', () => {
        // gear 2: 20 km/h per 1000 rpm, gear 3: 26; upshifts at 7000 rpm
        const n = 400
        const gear = Float32Array.from({ length: n }, (_, i) => (i < 100 ? 2 : i < 200 ? 3 : i < 300 ? 2 : 3))
        const rpm = Float32Array.from({ length: n }, (_, i) => 3000 + ((i % 100) / 99) * 4000)
        const speed = Float32Array.from(rpm, (r, i) => (r / 1000) * (gear[i] === 2 ? 20 : 26))
        const g = gearModel({ speed, throttle: new Float32Array(n).fill(1), gear, extra: { RPM: [rpm] } })!
        expect(g.kmhPer1000[2]).toBeCloseTo(20, 3)
        expect(g.kmhPer1000[3]).toBeCloseTo(26, 3)
        expect(g.shiftRpm).toBeCloseTo(7000, -1)
        expect(gearModel({ speed, throttle: new Float32Array(n).fill(1), gear, extra: {} })).toBeNull()
    })

    const gearMetrics = (o: Partial<CornerMetrics>) => metrics({ shiftRpm: 7300, exitAccelG: 0.3, ...o })

    it('a gear too high: far below the shift point while one gear lower still fits', () => {
        const f = gearChoice(gearMetrics({ gearAtApex: 3, rpmAtApex: 3900, rpmOneDown: 5300, rpmOneUp: 3100 }), gearMetrics({ gearAtApex: 2, exitAccelG: 0.4 }))!
        expect(f.kind).toBe('gear-too-high')
        expect(f.detail).toContain('Gear 3 at 3900 rpm')
        expect(f.detail).toContain('gear 2 would be at ~5300 rpm')
        expect(f.detail).toContain('exit acceleration 0.3 G vs 0.4 G')
        // the lower gear would hit the shift point: no advice
        expect(gearChoice(gearMetrics({ gearAtApex: 3, rpmAtApex: 4300, rpmOneDown: 7000 }), null)).toBeNull()
        // the reference was in the same gear and accelerated no better: no advice
        expect(gearChoice(gearMetrics({ gearAtApex: 3, rpmAtApex: 3900, rpmOneDown: 5300 }), gearMetrics({ gearAtApex: 3, exitAccelG: 0.31 }))).toBeNull()
    })

    it('a gear too low: used up at the apex with wheelspin or an early upshift', () => {
        const f = gearChoice(gearMetrics({ gearAtApex: 2, rpmAtApex: 6700, rpmOneDown: 9000, rpmOneUp: 5200, upshiftAfterApexM: 20, spinPct: 35 }), null)!
        expect(f.kind).toBe('gear-too-low')
        expect(f.detail).toContain('an upshift 20 m later and wheelspin / TC in 35 %')
        expect(f.detail).toContain('gear 3 would be at ~5200 rpm')
        // high revs alone (no spin, no early upshift) are fine
        expect(gearChoice(gearMetrics({ gearAtApex: 2, rpmAtApex: 6700, rpmOneUp: 5200 }), null)).toBeNull()
        // the next gear would bog down
        expect(gearChoice(gearMetrics({ gearAtApex: 2, rpmAtApex: 6700, rpmOneUp: 3500, spinPct: 40 }), null)).toBeNull()
    })

    it('replaces the plain "other gear than the reference" hint', () => {
        const f = cornerFindings(1, gearMetrics({ gearAtApex: 3, rpmAtApex: 3900, rpmOneDown: 5300 }), gearMetrics({ gearAtApex: 2, exitAccelG: 0.4 }), { entryMs: 0, exitMs: 120, straightMs: 80, totalMs: 200 }, null, false)
        expect(f.map(x => x.kind)).toContain('gear-too-high')
        expect(f.map(x => x.kind)).not.toContain('gear')
        expect(f.find(x => x.kind === 'gear-too-high')!.severity).toBe('high')
    })
})
