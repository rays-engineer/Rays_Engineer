import type { AnalysisResult, CornerInfo, LapAnalysis } from '@shared/analysis'
import { formatDelta } from '@shared/format'
import { useMemo } from 'react'
import { useAnalysisStore } from '../../lib/analysisStore'
import { cornerAt } from '../../lib/corners'
import { insightOf, NEUTRAL_MS, rankCorners } from '../../lib/insights'
import { cornerWallAt, snapTo, type CornerWall, type ModelPoint, type ModelShape } from '../../lib/model'
import type { TrackOutline } from '../../lib/useTrackOutline'
import ModelView, { type ModelLabel } from './ModelView'

/** At most this many points make up the model: enough for smooth corners, fast enough to turn. */
const MAX_POINTS = 1000
/** The corners that cost the most are always named; the others when the mouse is on them. */
const NAMED = 3
/** The lap's line is drawn on the official centre line up to this distance from it. */
const SNAP_M = 40

/** The ends of a circuit lap are close together; a stage ends somewhere else. */
function isCircuit(l: LapAnalysis): boolean {
    const n = l.mapX.length - 1
    return Math.hypot(l.mapX[n]! - l.mapX[0]!, l.mapY[n]! - l.mapY[0]!) < 80
}

function wallsOf(result: AnalysisResult, lap: LapAnalysis): CornerWall[] {
    const ref = result.laps[0]!
    const end = (ref.distM.length - 1) * ref.stepM
    return insightOf(result, lap).corners.flatMap((c, k) => {
        const info = ref.corners[k]
        if (!info || !c.loss) return []
        const next = ref.corners[k + 1]
        return [{ startM: info.brakeM ?? info.entryM, apexM: info.apexM, nextM: next ? (next.brakeM ?? next.entryM) : end, lossMs: c.loss.totalMs }]
    })
}

function shapeOf(result: AnalysisResult, laps: LapAnalysis[], outline?: TrackOutline | null): ModelShape {
    const ref = result.laps[0]!
    const n = ref.mapX.length
    const step = Math.max(1, Math.ceil(n / MAX_POINTS))
    const lengthM = (n - 1) * ref.stepM
    const walls = laps.map(l => wallsOf(result, l))
    // One scale for all compared laps, so switching between them compares their walls too.
    const max = Math.max(0, ...result.laps.slice(1).flatMap(l => wallsOf(result, l).map(w => Math.abs(w.lossMs))))
    const points: ModelPoint[] = []
    for (let i = 0; i < n; i += step) {
        const x = ref.mapX[i]!, y = ref.mapY[i]!
        if (x === 0 && y === 0) continue
        const m = i * ref.stepM
        const [cx, cy] = outline ? snapTo(outline.track, x, y, SNAP_M) : [x, y]
        let wall = 0
        for (const w of walls) {
            const v = cornerWallAt(w, m, max, lengthM * 0.08)
            if (Math.abs(v) > Math.abs(wall)) wall = v
        }
        points.push({ m, x: cx, y: cy, wx: cx, wy: cy, wall })
    }
    const closed = isCircuit(ref)
    return { points, closed, plateM: null, pit: outline?.pit, circuit: closed ? undefined : outline?.track }
}

interface Props {
    result: AnalysisResult
    /** The lap whose lost time stands on the track; the reference itself when no lap is compared. */
    lap: LapAnalysis
    /** LMU's official centre line and pit lane; without it the reference lap's line is the track. */
    outline?: TrackOutline | null
    onCorner: (c: CornerInfo) => void
}

/**
 * The track as a model with the time `lap` loses (or gains, blue) per corner standing on it. Hovering moves the
 * shared cursor, a click on a corner zooms the charts to it, dragging turns the model.
 */
export default function TrackModel({ result, lap, outline, onCorner }: Props) {
    const ref = result.laps[0]!
    const compared = lap !== ref
    const ranked = useMemo(() => rankCorners(result, lap), [result, lap])
    const shape = useMemo(() => shapeOf(result, compared ? [lap] : [], outline), [result, lap, compared, outline])
    const angleShape = useMemo(() => shapeOf(result, result.laps.slice(1), outline), [result, outline])
    const live = useAnalysisStore(s => cornerAt(ref.corners, s.cursorM)?.number ?? null)

    const labels = useMemo<ModelLabel[]>(() => {
        const top = new Set(ranked.filter(r => r.lossMs > NEUTRAL_MS).slice(0, NAMED).map(r => r.corner.number))
        return ref.corners.flatMap(c => {
            const r = ranked.find(x => x.corner === c)
            const strong = top.has(c.number)
            if (compared && !strong && c.number !== live) return []
            return [{
                key: c.number, m: c.apexM, text: `T${c.number}`, strong: strong || c.number === live,
                value: r && formatDelta(r.lossMs), tone: r && r.lossMs < 0 ? 'gain' as const : 'loss' as const,
                priority: (c.number === live ? 2e9 : strong ? 1e9 : 0) + Math.abs(r?.lossMs ?? 0),
                title: [r?.insight.cause && r.lossMs > NEUTRAL_MS && `${r.insight.cause.title}: ${r.insight.cause.detail}`, 'Click to zoom the charts to this corner'].filter(Boolean).join('\n'),
                onClick: () => onCorner(c),
            }]
        })
    }, [ref, ranked, compared, live, onCorner])

    function pick(m: number) {
        const c = cornerAt(ref.corners, m)
        if (c) onCorner(c)
    }

    return (
        <ModelView shape={shape} angleShape={angleShape} labels={labels} source="map" showZoom onPick={pick}
            ariaLabel={compared ? `Track model: wall height is the time lap ${lap.lapNumber} loses per corner` : 'Track model'} />
    )
}
