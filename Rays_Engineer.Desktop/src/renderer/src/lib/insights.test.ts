import { describe, expect, it } from 'vitest'
import type { AnalysisResult, CornerInfo, LapAnalysis } from '../../../shared/analysis'
import { cornerZoom, rankCorners, shownLap } from './insights'

const corner = (number: number, entryM: number): CornerInfo => ({ number, entryM, brakeM: entryM, apexM: entryM + 80, lineApexM: entryM + 80, exitM: entryM + 160, minSpeedKmh: 80, entrySpeedKmh: 200, exitSpeedKmh: 120, throttleM: null, isLeft: false, peakGLat: 1 })
const loss = (totalMs: number) => ({ entryMs: 0, exitMs: 0, straightMs: totalMs, totalMs })
const laps = [{ lapId: 1, corners: [corner(1, 100), corner(2, 900)] }, { lapId: 2, corners: [] }, { lapId: 3, corners: [] }] as unknown as LapAnalysis[]
const result = { laps, insights: { 2: { corners: [{ corner: 1, loss: loss(50), cause: null }, { corner: 2, loss: loss(300), cause: null }] } } } as unknown as AnalysisResult

describe('insights', () => {
    it('ranks corners by lost time', () => {
        expect(rankCorners(result, laps[1]!).map(r => r.corner.number)).toEqual([2, 1])
        expect(rankCorners(result, laps[2]!)).toEqual([])
    })

    it('shows the picked lap, never the reference while laps are compared', () => {
        expect(shownLap(result, 3).lapId).toBe(3)
        expect(shownLap(result, 1).lapId).toBe(2)
        expect(shownLap(result, null).lapId).toBe(2)
        expect(shownLap({ ...result, laps: laps.slice(0, 1) }, null).lapId).toBe(1)
    })

    it('shows a corner with the run onto the next straight', () => {
        expect(cornerZoom(corner(1, 100), corner(2, 500), 2000)).toEqual({ min: 40, max: 500 })
        expect(cornerZoom(corner(2, 900), undefined, 2000)).toEqual({ min: 840, max: 1460 })
    })
})
