/**
 * From a completed live lap / stage run to a summary and the words to say: builds the lap from its
 * frames, compares it with the best lap (from the index or this session) and the previous one,
 * and lets the generator phrase it. One engine per game; session state resets with track or car.
 */
import type { LapAnalysis } from '../../shared/analysis'
import type { GameId } from '../../shared/games'
import { ANALYSIS_HZ, TRACE_HZ, assembleLaps, lapCoreFromTraces, resampleExtras, type AnalysisEntry } from '../analysis-service'
import { RAYS } from '../../shared/channels'
import { tractionFrom } from '../coaching/coach'
import { summarizeLap, summarizeStage, type LapSummary, type StageSummary } from '../coaching/summary'
import type { RunInfo } from '../games/live/frame'
import { emptyHistory, remember, type FeedbackGenerator, type FeedbackHistory } from './generator'
import { fractionLapLength, incompleteReason, traceFromFrames, type LiveTrace } from './live-trace'
import type { CompletedRun } from './tap'

export interface ComparisonSource {
    /** The best lap / stage run of the index for this game, track and car, or null. */
    bestEntry(game: GameId, info: RunInfo): Promise<AnalysisEntry | null>
    /** Time (s) of the latest finished run of this stage and car in the index, or null. */
    previousTime(game: GameId, info: RunInfo): number | null
}

const NO_CONDITIONS = { timeOfDay: null, weather: null, trackTempC: null, airTempC: null, wetnessPct: null, windKmh: null, tyreCompound: null, tyreWearPct: null }

export interface LapResult { summary: LapSummary; text: string; lap: LapAnalysis }
export interface StageResult { summary: StageSummary; text: string }

/** Session key: a new track, layout or car starts a new session. */
function keyOf(info: RunInfo): string {
    return `${info.track}\u001f${info.trackLayout ?? ''}\u001f${info.car}`
}

/** Cumulative split times + the total → sector durations (ms). */
function sectorMs(splits: number[], timeS: number): number[] {
    if (!splits.length) return []
    const marks = [0, ...splits, timeS]
    return marks.slice(1).map((m, i) => Math.round((m - marks[i]!) * 1000))
}

export class FeedbackEngine {
    private key: string | null = null
    private indexBest: Promise<AnalysisEntry | null> | null = null
    private sessionBest: AnalysisEntry | null = null
    private previous: AnalysisEntry | null = null
    private history: FeedbackHistory = emptyHistory()
    /** Why the last lap was not analysed (diagnostics, tests). */
    lastSkipped: string | null = null
    /** ACC: metres per unit of the live Lap Dist (a lap fraction), once a lap was measured; null = metres. */
    lapDistScale: number | null = null

    constructor(readonly game: GameId, private readonly source: ComparisonSource) {}

    /** Starts loading the comparison lap of `info` (circuits: once per session). */
    prepare(info: RunInfo): void {
        if (keyOf(info) === this.key && this.indexBest) return
        this.key = keyOf(info)
        this.lapDistScale = null
        this.sessionBest = null
        this.previous = null
        this.history = emptyHistory()
        this.indexBest = this.source.bestEntry(this.game, info).catch(() => null)
    }

    /** The live lap as an analysis input; null if its telemetry is incomplete. */
    private liveEntry(run: CompletedRun, circuit: boolean): { entry: AnalysisEntry; live: LiveTrace } | null {
        // ACC: Lap Dist in lap fractions → metres, with the length this lap measured.
        const scale = circuit && !run.info.trackLengthM ? fractionLapLength(run.frames, run.startT, run.endT) : null
        if (scale) this.lapDistScale = scale
        const frames = scale
            ? run.frames.map(f => (f.scalars.lapDist === undefined ? f : { ...f, scalars: { ...f.scalars, lapDist: f.scalars.lapDist * scale } }))
            : run.frames
        const lengthM = circuit ? run.info.trackLengthM ?? scale : null
        const opts = { track: run.info.track, trackLengthM: lengthM, circuit }
        const fine = traceFromFrames(frames, run.startT, run.endT, TRACE_HZ, opts)
        const reason = incompleteReason(frames, run.startT, run.endT, lengthM, fine.trace.distM ?? null)
            ?? (fine.trace.distM ? null : 'no lap distance')
        if (reason) { this.lastSkipped = reason; return null }
        const coarse = traceFromFrames(frames, run.startT, run.endT, ANALYSIS_HZ, opts)
        try {
            const core = lapCoreFromTraces(fine.trace, coarse.trace, {
                partial: false,
                trackLengthM: circuit ? lengthM : fine.trace.distM![fine.trace.count - 1]!,
                channels: [],
                conditions: NO_CONDITIONS,
            })
            const raw = new Map<string, Float32Array[]>()
            if (fine.wheelSpeed) raw.set(RAYS.wheelSpeed, fine.wheelSpeed)
            if (fine.trace.rpm) raw.set(RAYS.rpm, [fine.trace.rpm])
            const extra = resampleExtras(fine.trace, raw, core.n)
            const entry: AnalysisEntry = {
                core,
                extra,
                meta: {
                    lapId: -run.number, sessionId: -1, lapNumber: run.number, lapTimeMs: Math.round(run.timeS * 1000), part: null,
                    sectorMs: sectorMs(run.splits, run.timeS), isValid: true, track: run.info.trackLayout ?? run.info.track,
                    car: run.info.car, sessionType: run.info.sessionType, recordedAt: null,
                },
            }
            this.lastSkipped = null
            return { entry, live: fine }
        } catch (err) {
            this.lastSkipped = err instanceof Error ? err.message : String(err)
            return null
        }
    }

    async lap(run: CompletedRun, generator: FeedbackGenerator): Promise<LapResult | null> {
        this.prepare(run.info)
        const live = this.liveEntry(run, true)
        if (!live) return null
        const indexBest = await this.indexBest
        const candidates = [indexBest, this.sessionBest].filter((e): e is AnalysisEntry => e !== null && e.meta.lapTimeMs !== null)
        const best = candidates.sort((a, b) => a.meta.lapTimeMs! - b.meta.lapTimeMs!)[0] ?? null

        const entries = [...(best ? [best] : []), live.entry, ...(this.previous ? [this.previous] : [])]
        const laps = assembleLaps(entries)
        const bestLap = best ? laps[0]! : null
        const lap = laps[best ? 1 : 0]!
        const previous = this.previous ? laps[laps.length - 1]! : null
        const summary = summarizeLap({
            lap,
            lapTraction: tractionFrom(this.game, lap, lap.extra),
            best: bestLap,
            bestTraction: bestLap ? tractionFrom(this.game, bestLap, bestLap.extra) : null,
            previous,
        })
        const text = (await generator.generate(summary, this.history)).trim()
        this.history = remember(this.history, text, summary)
        this.previous = live.entry
        if (!best || live.entry.meta.lapTimeMs! < best.meta.lapTimeMs!) this.sessionBest = live.entry
        return { summary, text, lap }
    }

    async stage(run: CompletedRun, generator: FeedbackGenerator): Promise<StageResult | null> {
        // Stages: the index changes between runs (the last run was saved meanwhile), so load fresh each time.
        this.prepare(run.info)
        this.indexBest = this.source.bestEntry(this.game, run.info).catch(() => null)
        const live = this.liveEntry(run, false)
        if (!live) return null
        const best = await this.indexBest
        const laps = assembleLaps(best ? [best, live.entry] : [live.entry])
        const bestRun = best ? laps[0]! : null
        const stage = laps[best ? 1 : 0]!
        const summary = summarizeStage({
            stage,
            traction: tractionFrom(this.game, stage, stage.extra),
            best: bestRun,
            bestTraction: bestRun ? tractionFrom(this.game, bestRun, bestRun.extra) : null,
            previousTime: this.source.previousTime(this.game, run.info),
            trace: live.live.trace,
        })
        const text = (await generator.generate(summary, this.history)).trim()
        this.history = remember(this.history, text, summary)
        return { summary, text }
    }
}
