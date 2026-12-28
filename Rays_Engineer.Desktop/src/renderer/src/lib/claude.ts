import type { LapAnalysis } from '../../../shared/analysis'
import { formatLapTime } from '../../../shared/format'

type Lap = Pick<LapAnalysis, 'lapId' | 'lapNumber' | 'lapTimeMs' | 'track' | 'car' | 'part'>

function describe(l: Lap, noun: string): string {
    const what = l.part ?? `${noun} ${l.lapNumber}`
    return `${what}, ${formatLapTime(l.lapTimeMs)} (lap_id ${l.lapId})`
}

/**
 * The request "Ask Claude" copies for the laps in Analysis (the reference first, as analyseLaps returns them):
 * names the lap ids so Claude's Rays Engineer tools find exactly these laps.
 */
export function claudeRequest(laps: Lap[], noun: string): string {
    const [ref, lap, ...more] = laps
    if (!ref) return ''
    const where = `${ref.track ?? 'unknown track'}${ref.car ? `, ${ref.car}` : ''}`
    const ask = 'Where do I lose time, and what should I do differently? Use the Rays Engineer tools.'
    if (!lap) return `Analyse my ${describe(ref, noun)} at ${where}. ${ask}`
    const also = more.length ? ` Also look at ${more.map(l => describe(l, noun)).join('; ')}.` : ''
    return `Analyse my ${describe(lap, noun)} at ${where} against ${describe(ref, noun)}.${also} ${ask}`
}
