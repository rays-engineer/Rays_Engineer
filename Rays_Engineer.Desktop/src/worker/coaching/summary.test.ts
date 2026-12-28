import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { LapRow, SessionRow } from '../../shared/types'
import { analyseLaps, type LapSource } from '../analysis-service'
import { readRecordingSession } from '../telemetry/reader'
import { coachingChannels, tractionFrom } from './coach'
import { detectIncidents, summarizeLap, summarizeStage } from './summary'
import { FEEDBACK_THRESHOLDS } from './thresholds'
import type { LapTrace } from '../analysis/lap-trace'
import { makeLap } from '../analysis/test-helpers'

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
    return { lap, session: { id, game: 'lmu', fileHash: path, track: s.track, trackLayout: s.trackLayout, car: s.car } as SessionRow, path }
}

const CAUSES = ['EARLY_BRAKING', 'LATE_BRAKING', 'LOW_MIN_SPEED', 'LATE_THROTTLE', 'WIDE_LINE', 'UNKNOWN']

describe('LapSummary from recorded laps (Bahrain, LMU)', () => {
    it('times, sectors, the 3 most expensive corners with a cause, the best gain on the previous lap', async () => {
        // best = qualifying 2:02.453, lap = race lap 3 (2:04.454), previous = race lap 2 (2:04.265)
        const r = await analyseLaps([await source(QUALI, 1, 1), await source(RACE, 3, 3), await source(RACE, 2, 2)], 1, coachingChannels('lmu'))
        const [best, lap, previous] = r.laps
        const s = summarizeLap({ lap: lap!, lapTraction: tractionFrom('lmu', lap!, lap!.extra), best: best!, bestTraction: tractionFrom('lmu', best!, best!.extra), previous: previous! })
        expect(s.lapTime).toBeCloseTo(124.454, 3)
        expect(s.deltaToBest).toBeCloseTo(124.454 - 122.453, 3)
        expect(s.deltaToPrevious).toBeCloseTo(124.454 - 124.265, 3)
        expect(s.isPersonalBest).toBe(false)
        expect(s.sectors.map(x => x.index)).toEqual([0, 1, 2])
        expect(s.sectors.reduce((a, x) => a + x.time, 0)).toBeCloseTo(124.454, 1)
        expect(s.sectors.reduce((a, x) => a + x.deltaToBest!, 0)).toBeCloseTo(124.454 - 122.453, 1)
        expect(s.losses.length).toBeGreaterThan(0)
        expect(s.losses.length).toBeLessThanOrEqual(FEEDBACK_THRESHOLDS.lapLosses)
        for (const l of s.losses) {
            expect(l.timeLost!).toBeGreaterThanOrEqual(FEEDBACK_THRESHOLDS.minLossS)
            expect(CAUSES).toContain(l.cause)
        }
        expect([...s.losses].sort((a, b) => b.timeLost! - a.timeLost!)).toEqual(s.losses)
        // the corner losses explain most of the 2 s
        expect(s.losses.reduce((a, l) => a + l.timeLost!, 0)).toBeGreaterThan(0.5)
        expect(s.gain === null || s.gain.timeGained >= FEEDBACK_THRESHOLDS.minGainS).toBe(true)
    })

    it('a faster lap than the best is a personal best; without a best there are no losses', async () => {
        const r = await analyseLaps([await source(RACE, 2, 2), await source(QUALI, 1, 1)], 2)
        const [slower, faster] = r.laps
        const s = summarizeLap({ lap: faster!, lapTraction: null, best: slower!, bestTraction: null, previous: null })
        expect(s.isPersonalBest).toBe(true)
        expect(s.deltaToBest).toBeLessThan(0)
        const alone = summarizeLap({ lap: faster!, lapTraction: null, best: null, bestTraction: null, previous: null })
        expect(alone).toMatchObject({ isPersonalBest: true, deltaToBest: null, losses: [], gain: null })
    })
})

describe('incidents in a stage trace', () => {
    const at10Hz = (speed: (i: number) => number, extra: Partial<Record<'steer' | 'brake', (i: number) => number>> = {}, n = 1200): LapTrace => {
        let d = 0
        const dist = Float32Array.from({ length: n }, (_, i) => (d += speed(i) / 3.6 / 10))
        return makeLap(n, { speed, steer: extra.steer, brake: extra.brake }, { distM: dist })
    }

    it('a deceleration far beyond braking is an impact', () => {
        const t = at10Hz(i => (i < 600 ? 120 : 40))
        expect(detectIncidents(t)).toEqual([{ cause: 'HEAVY_IMPACT', atM: expect.any(Number) }])
    })

    it('a near stop with big steering is a spin, without it off the road', () => {
        // down to 5 km/h and back over 3 s each way (≈ 0.7 G, a hard but normal slow-down)
        const ramp = (i: number) => 80 - 75 * Math.max(0, 1 - Math.abs(i - 520) / 30)
        expect(detectIncidents(at10Hz(ramp, { steer: i => (i > 480 && i < 520 ? 90 : 0) })).map(x => x.cause)).toEqual(['SPIN'])
        expect(detectIncidents(at10Hz(ramp)).map(x => x.cause)).toEqual(['OFF_TRACK'])
    })

    it('ignores the start and the finish', () => {
        expect(detectIncidents(at10Hz(i => (i < 5 ? 5 : 80)))).toEqual([])
    })
})

describe('StageSummary', () => {
    it('uses the game\'s splits, else 1 km segments; ranks incidents with corner losses', async () => {
        const r = await analyseLaps([await source(RACE, 2, 2)], 2)
        const lap = r.laps[0]!
        const trace = at10(lap.speed)
        const withSplits = summarizeStage({ stage: lap, traction: null, best: null, bestTraction: null, previousTime: 126, trace })
        expect(withSplits.splits.map(x => x.source)).toEqual(['game', 'game', 'game'])
        expect(withSplits.splits.reduce((a, x) => a + x.time, 0)).toBeCloseTo(124.265, 1)
        expect(withSplits.deltaToPrevious).toBeCloseTo(124.265 - 126, 3)
        expect(withSplits.isPersonalBest).toBe(true)
        expect(withSplits.strongest).not.toBeNull()

        const noSplits = summarizeStage({ stage: { ...lap, sectorMs: [] }, traction: null, best: null, bestTraction: null, previousTime: null, trace })
        expect(noSplits.splits.every(x => x.source === 'distance')).toBe(true)
        expect(noSplits.splits[0]!.toM - noSplits.splits[0]!.fromM).toBe(FEEDBACK_THRESHOLDS.stageSegmentM)
        expect(noSplits.splits.length).toBe(Math.ceil(noSplits.lengthM / FEEDBACK_THRESHOLDS.stageSegmentM))
    })

    it('against a comparison run: split deltas and the strongest section', async () => {
        const r = await analyseLaps([await source(QUALI, 1, 1), await source(RACE, 2, 2)], 1)
        const [best, lap] = r.laps
        const s = summarizeStage({ stage: lap!, traction: null, best: best!, bestTraction: null, previousTime: null, trace: at10(lap!.speed) })
        expect(s.deltaToBest).toBeCloseTo(124.265 - 122.453, 3)
        expect(s.splits.every(x => x.delta !== null)).toBe(true)
        expect(s.losses.length).toBeLessThanOrEqual(FEEDBACK_THRESHOLDS.stageLosses)
        expect(s.losses.every(l => l.timeLost! >= FEEDBACK_THRESHOLDS.minLossS)).toBe(true)
    })
})

/** A calm time trace (no incidents) of a lap's speeds. */
function at10(speed: Float32Array): LapTrace {
    let d = 0
    return makeLap(speed.length, { speed: i => speed[i]! }, { distM: Float32Array.from(speed, v => (d += v / 3.6 / 10)) })
}
