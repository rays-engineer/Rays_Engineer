/**
 * What the Analysis page shows per corner: the time it costs against the reference — the following
 * straight included, so a slow exit counts where it happened — and one cause in plain words. Built on
 * the same corner analysis as Claude's MCP tools and the voice feedback (coach.ts, summary.ts).
 */
import { matchCorner, type CauseChannel, type CornerInsight, type LapAnalysis, type LapInsight, type PhaseLoss } from '../../shared/analysis'
import { GAMES, type GameId } from '../../shared/games'
import { coachLap, tractionFrom, type FindingKind } from './coach'
import { lineOffset, lossCause } from './summary'

const FINDINGS: Record<FindingKind, [title: string, channel: CauseChannel]> = {
    'brake-early': ['Early braking', 'brake'],
    'brake-late': ['Late braking', 'brake'],
    'brake-soft': ['Not enough brake pressure', 'brake'],
    'brake-slow-build-up': ['Slow brake build-up', 'brake'],
    'brake-past-apex': ['Braking past the apex', 'brake'],
    'lock-up': ['Too much brake pressure', 'brake'],
    'coasting': ['Coasting', 'throttle'],
    'overslowed': ['Too slow at the apex', 'speed'],
    'entry-too-fast': ['Too fast into the corner', 'speed'],
    'throttle-late': ['Late throttle', 'throttle'],
    'throttle-hesitant': ['Hesitant throttle', 'throttle'],
    'wheelspin': ['Wheelspin', 'throttle'],
    'oversteer-on-throttle': ['Oversteer on throttle', 'throttle'],
    'exit-slow': ['Slow exit', 'speed'],
    'gear': ['Different gear', 'speed'],
    'gear-too-high': ['Gear too high', 'speed'],
    'gear-too-low': ['Gear too low', 'speed'],
}

/**
 * The coach's losses made to add up: where the lap brakes earlier than the reference, the coach counts that stretch
 * for the corner and for the straight before it. Here every metre belongs to one corner, from its start to the next one's.
 */
function withoutOverlap(lap: LapAnalysis, ref: LapAnalysis, losses: (PhaseLoss | null)[]): (PhaseLoss | null)[] {
    const d = lap.deltaMs
    if (!d?.length) return losses
    const starts = ref.corners.map(c => {
        const own = matchCorner(lap.corners, c)
        return Math.min(c.brakeM ?? c.entryM, own ? (own.brakeM ?? own.entryM) : Infinity)
    })
    const at = (m: number) => d[Math.max(0, Math.min(d.length - 1, Math.round(m / lap.stepM)))]!
    return losses.map((loss, k) => {
        if (!loss) return null
        const totalMs = (k + 1 < starts.length ? at(starts[k + 1]!) : d[d.length - 1]!) - at(starts[k]!)
        return { ...loss, totalMs, straightMs: totalMs - loss.entryMs - loss.exitMs }
    })
}

/** Corners and causes of `lap` against `ref`, or of `lap` on its own. */
export function lapInsight(lap: LapAnalysis, ref: LapAnalysis | null, game: GameId): LapInsight {
    const base = ref ?? lap
    const coaching = coachLap(lap, tractionFrom(game, lap, lap.extra), ref, ref ? tractionFrom(game, ref, ref.extra) : null, { rally: GAMES[game].lapModel === 'stage' })
    const reported = coaching.corners.map(r => r.loss)
    const losses = ref ? withoutOverlap(lap, ref, reported) : reported
    const corners = coaching.corners.map((r, k): CornerInsight => {
        const c = base.corners[k]!
        const loss = losses[k] ?? null
        const { cause, finding } = lossCause(r, lap, ref, c)
        if (finding) {
            const [title, channel] = FINDINGS[finding.kind]
            return { corner: r.corner, loss, cause: { title, channel, detail: finding.detail } }
        }
        if (cause === 'WIDE_LINE' && ref)
            return { corner: r.corner, loss, cause: { title: 'Different line', channel: 'speed', detail: `Up to ${Math.round(lineOffset(lap, ref, c)!)} m away from the reference line.` } }
        if (cause === 'LOW_MIN_SPEED' && r.lap && r.reference)
            return { corner: r.corner, loss, cause: { title: 'Too slow at the apex', channel: 'speed', detail: `Slowest point ${Math.round(r.lap.minKmh)} km/h vs ${Math.round(r.reference.minKmh)} km/h on the reference.` } }
        return { corner: r.corner, loss, cause: null }
    })
    return { corners }
}

/** `laps[0]` is the reference; the laps need the game's `coachingChannels` in `extra` for traction causes. */
export function lapInsights(laps: LapAnalysis[], game: GameId): Record<number, LapInsight> {
    const ref = laps[0]
    if (!ref) return {}
    const out: Record<number, LapInsight> = { [ref.lapId]: lapInsight(ref, null, game) }
    for (const lap of laps.slice(1)) out[lap.lapId] = lapInsight(lap, ref, game)
    return out
}
