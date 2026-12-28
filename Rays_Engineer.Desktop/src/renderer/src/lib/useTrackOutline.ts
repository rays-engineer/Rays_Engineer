import type { AnalysisResult } from '@shared/analysis'
import { useEffect, useState } from 'react'
import { callWorker } from './worker'

export interface TrackOutline {
    name: string
    /** Centre line (closed loop) and pit lane, x, y pairs in map coordinates. */
    track: Float32Array
    pit: Float32Array
}

/** Up to `max` points (x, y pairs) of the reference lap's line, positions only. */
function drivenSample(r: AnalysisResult, max = 600): Float32Array {
    const lap = r.laps[0]!
    const n = lap.mapX.length
    const step = Math.max(1, Math.ceil(n / max))
    const out: number[] = []
    for (let i = 0; i < n; i += step) if (lap.mapX[i] !== 0 || lap.mapY[i] !== 0) out.push(lap.mapX[i]!, lap.mapY[i]!)
    return Float32Array.from(out)
}

/** LMU's official map of the analysed layout (only LMU; the worker answers null for other games or without a cached / fetchable map). */
export function useTrackOutline(result: AnalysisResult | null): TrackOutline | null {
    const [outline, setOutline] = useState<TrackOutline | null>(null)
    const sessionId = result?.laps[0]?.sessionId ?? null
    useEffect(() => {
        setOutline(null)
        if (!result || sessionId === null) return
        let cancelled = false
        callWorker('getTrackOutline', { sessionId, driven: drivenSample(result) })
            .then(o => { if (!cancelled) setOutline(o) })
            .catch(() => {})
        return () => { cancelled = true }
    }, [result, sessionId])
    return outline
}
