import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { LapRow, SessionRow } from '../../shared/types'
import { analyseLaps, type LapSource } from '../analysis-service'
import { readRecordingSession } from '../telemetry/reader'
import { coachingChannels } from './coach'
import { lapInsights } from './insights'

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

describe('lapInsights (Bahrain, LMU)', () => {
    it('counts the following straight: turn 1 costs race lap 2 about 0.87 s, half of its gap', async () => {
        const r = await analyseLaps([await source(QUALI, 1, 1), await source(RACE, 2, 2)], 1, coachingChannels('lmu'))
        const insight = lapInsights(r.laps, 'lmu')[2]!
        const worst = [...insight.corners].sort((a, b) => b.loss!.totalMs - a.loss!.totalMs)[0]!
        expect(worst.corner).toBe(1)
        expect(worst.loss!.totalMs).toBeGreaterThan(800)
        expect(worst.loss!.straightMs).toBeGreaterThan(500)
        expect(worst.cause).toMatchObject({ title: 'Hesitant throttle', channel: 'throttle' })
        // Every metre belongs to one corner: together they are the delta from the first corner to the line.
        const lap = r.laps[1]!, first = r.laps[0]!.corners[0]!, own = lap.corners[0]!
        const start = Math.min(first.brakeM ?? first.entryM, own.brakeM ?? own.entryM)
        const sum = insight.corners.reduce((a, c) => a + c.loss!.totalMs, 0)
        expect(sum).toBeCloseTo(lap.deltaMs![lap.deltaMs!.length - 1]! - lap.deltaMs![Math.round(start / lap.stepM)]!, 1)
    })

    it('a lap on its own has no losses', async () => {
        const r = await analyseLaps([await source(RACE, 2, 2)], 2, coachingChannels('lmu'))
        const insight = lapInsights(r.laps, 'lmu')[2]!
        expect(insight.corners.length).toBeGreaterThan(5)
        expect(insight.corners.every(c => c.loss === null)).toBe(true)
    })
})
