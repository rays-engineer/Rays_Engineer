import { describe, expect, it } from 'vitest'
import { segmentLaps, type SegmentInput } from './segments'

/** One lap from 10 to 110 s (crossings), recording 0…120 s. */
function input(over: Partial<SegmentInput>): SegmentInput {
    return {
        t0: 0, tEnd: 120,
        currentSector: [{ ts: 0, value: 0 }, { ts: 10, value: 1 }, { ts: 109.999, value: 0 }, { ts: 110, value: 1 }],
        lapTime: [{ ts: 110, value: 100 }],
        lastSector1: [], lastSector2: [], inPits: [],
        ...over,
    }
}

describe('segmentLaps sectors', () => {
    it('takes any number of sectors from "Split Time"', () => {
        const splits = [12.5, 25, 37.5, 50, 62.5, 75, 87.5].map(v => ({ ts: 10 + v, value: v }))
        const lap = segmentLaps(input({ splitTime: splits })).find(l => l.kind === 'lap')!
        expect(lap.sectorMs).toEqual(Array(8).fill(12_500))
    })

    it('leaves the last sector open on an invalid lap', () => {
        const lap = segmentLaps(input({ lapTime: [{ ts: 110, value: 0 }], splitTime: [{ ts: 40, value: 30 }] })).find(l => l.kind === 'lap')!
        expect(lap.sectorMs).toEqual([30_000, null])
    })

    it('falls back to LMU\'s Last Sector1 / cumulative Last Sector2 (3 sectors)', () => {
        const lap = segmentLaps(input({ lastSector1: [{ ts: 110, value: 30 }], lastSector2: [{ ts: 110, value: 70 }] })).find(l => l.kind === 'lap')!
        expect(lap.sectorMs).toEqual([30_000, 40_000, 30_000])
    })

    it('repairs older ACC recordings whose split times were summed up', () => {
        // A user's Monza lap 7 (1:46.600): ACC split times 34.620 and 71.905 were written as 34.620 and 106.525.
        const lap = segmentLaps(input({
            lapTime: [{ ts: 110, value: 106.6 }],
            splitTime: [{ ts: 44, value: 34.62 }, { ts: 80, value: 106.525 }],
            splitsSummed: true,
        })).find(l => l.kind === 'lap')!
        expect(lap.sectorMs).toEqual([34_620, 37_285, 34_695])
    })

    it('partial segments have no sectors', () => {
        expect(segmentLaps(input({})).filter(l => l.kind === 'partial').every(l => l.sectorMs.length === 0)).toBe(true)
    })
})
