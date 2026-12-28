import type { AnalysisResult, CornerInfo, CornerInsight, LapAnalysis, LapInsight } from '../../../shared/analysis'

/** A corner of the reference lap with what it costs the shown lap. */
export interface RankedCorner {
    corner: CornerInfo
    insight: CornerInsight
    lossMs: number
}

const EMPTY: LapInsight = { corners: [] }

export function insightOf(result: AnalysisResult, lap: LapAnalysis): LapInsight {
    return result.insights?.[lap.lapId] ?? EMPTY
}

/** Differences up to this are shown as neutral: neither lost nor gained. */
export const NEUTRAL_MS = 20

/** All corners, the most expensive first. */
export function rankCorners(result: AnalysisResult, lap: LapAnalysis): RankedCorner[] {
    const ref = result.laps[0]!
    return insightOf(result, lap).corners
        .flatMap(insight => {
            const corner = ref.corners.find(c => c.number === insight.corner)
            return corner && insight.loss ? [{ corner, insight, lossMs: insight.loss.totalMs }] : []
        })
        .sort((a, b) => b.lossMs - a.lossMs)
}

/** The lap whose losses the models show: the picked one, else the first compared lap, else the only lap. */
export function shownLap(result: AnalysisResult, pickedId: number | null): LapAnalysis {
    return result.laps.find((l, i) => i > 0 && l.lapId === pickedId) ?? result.laps[1] ?? result.laps[0]!
}

/** The part of the track that shows one corner: its braking zone and the run onto the next straight. */
export function cornerZoom(c: CornerInfo, next: CornerInfo | undefined, lengthM: number): { min: number; max: number } {
    const end = next ? (next.brakeM ?? next.entryM) : lengthM
    return { min: Math.max(0, (c.brakeM ?? c.entryM) - 60), max: Math.min(lengthM, Math.max(c.exitM + 60, Math.min(end, c.exitM + 400))) }
}
