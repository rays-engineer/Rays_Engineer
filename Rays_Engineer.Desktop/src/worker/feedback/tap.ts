/**
 * Sits between a game's run tracker and the recorder (both RunSinks) and passes everything on
 * unchanged. On the way it keeps the frames of the current lap / stage and tells when one is
 * complete — from the same signals the recording gets:
 * - circuit: the crossing (the tracker's lap counter / position wrap), then the lap's "Lap Time"
 *   event: > 0 = valid official time, 0 = invalid. Out-laps (no crossing before) and laps with the
 *   car in the pits are skipped,
 * - stage: the start crossing (→ stageStarted, also when the next stage starts), then the finish
 *   crossing with its "Lap Time" event. Restarts and retirements never finish.
 */
import { RAYS_EVENTS } from '../../shared/channels'
import type { LiveFrame, RunInfo } from '../games/live/frame'
import type { RunEnd, RunSink } from '../games/live/sink'

/** Frames kept at most this often (the analysis resamples to 50 Hz). */
const MIN_FRAME_STEP_S = 0.01
/** Frames before a lap start kept for interpolation. */
const KEEP_BEFORE_S = 1

export interface CompletedRun {
    info: RunInfo
    /** 1 = the first lap after the out-lap / the stage. */
    number: number
    startT: number
    endT: number
    /** Official time, s. */
    timeS: number
    /** Cumulative split times since the start, s. */
    splits: number[]
    frames: LiveFrame[]
}

export interface TapListener {
    /** Every frame (for timing the announcement on track). */
    frame(f: LiveFrame): void
    /** A recording began (time to load the comparison lap). */
    runStarted(info: RunInfo): void
    lapCompleted(lap: CompletedRun): void
    stageStarted(): void
    stageCompleted(stage: CompletedRun): void
}

export class FeedbackTap implements RunSink {
    private info: RunInfo | null = null
    private frames: LiveFrame[] = []
    private startT: number | null = null
    private count = 0
    private splits: number[] = []
    private inPits = false
    private pitDuringLap = false
    /** Circuit: the lap that ended at the last crossing, waiting for its Lap Time event. */
    private pending: Omit<CompletedRun, 'timeS'> & { pit: boolean } | null = null
    /** Stage: the finish crossing, waiting for the Lap Time event. */
    private finishT: number | null = null

    constructor(
        private readonly inner: RunSink,
        private readonly mode: 'circuit' | 'stage',
        private readonly listener: TapListener,
        private readonly enabled: () => boolean,
    ) {}

    get recording(): boolean {
        return this.inner.recording
    }

    frame(f: LiveFrame): void {
        this.inner.frame(f)
        if (!this.enabled()) return
        this.listener.frame(f)
        if (!this.info) return
        const last = this.frames[this.frames.length - 1]
        if (last && f.t < last.t) return // clocks never run backwards (like the writer)
        // The feedback needs only the normalised channels: the raw extras would hold a lap of every game value in memory.
        if (!last || f.t - last.t >= MIN_FRAME_STEP_S) this.frames.push(f.extra ? { t: f.t, scalars: f.scalars, wheels: f.wheels, gear: f.gear } : f)
    }

    begin(info: RunInfo): void {
        this.inner.begin(info)
        this.info = this.inner.recording ? info : null
        this.frames = []
        this.startT = null
        this.count = 0
        this.splits = []
        this.pending = null
        this.finishT = null
        this.pitDuringLap = this.inPits
        if (this.info && this.enabled()) this.listener.runStarted(info)
    }

    event(name: string, t: number, value: number, onChange?: boolean): void {
        this.inner.event(name, t, value, onChange)
        if (!this.info || !this.enabled()) return
        if (name === RAYS_EVENTS.inPits) {
            this.inPits = value !== 0
            if (this.inPits) this.pitDuringLap = true
        } else if (name === RAYS_EVENTS.splitTime) {
            this.splits.push(value)
        } else if (name === RAYS_EVENTS.lapTime) {
            if (this.mode === 'circuit') this.lapTime(t, value)
            else this.stageTime(t, value)
        }
    }

    crossing(t: number): void {
        this.inner.crossing(t)
        // Switched off: nothing is tracked; once on again the first lap lacks its frames and is skipped.
        if (!this.info || !this.enabled()) return
        if (this.mode === 'circuit') {
            if (this.startT !== null) {
                this.count++
                this.pending = { info: this.info, number: this.count, startT: this.startT, endT: t, splits: this.splits, frames: this.frames, pit: this.pitDuringLap || this.inPits }
            }
            this.startLap(t)
        } else if (this.startT === null || this.finishT !== null) {
            this.count++
            this.startLap(t)
            this.finishT = null
            this.listener.stageStarted()
        } else {
            this.finishT = t
        }
    }

    end(opts: RunEnd): void {
        this.inner.end(opts)
        this.info = null
        this.frames = []
        this.pending = null
        this.startT = null
        this.finishT = null
    }

    private startLap(t: number): void {
        this.startT = t
        this.frames = this.frames.filter(f => f.t >= t - KEEP_BEFORE_S)
        this.splits = []
        this.pitDuringLap = this.inPits
    }

    private lapTime(t: number, value: number): void {
        const p = this.pending
        if (!p || Math.abs(p.endT - t) > 0.01) return
        this.pending = null
        // 0 = invalid (track limits, no official time); a lap through the pit lane is no lap to coach.
        if (!(value > 0) || p.pit) return
        const { pit: _pit, ...lap } = p
        void _pit
        this.listener.lapCompleted({ ...lap, timeS: value })
    }

    private stageTime(t: number, value: number): void {
        if (this.startT === null || this.finishT === null || Math.abs(this.finishT - t) > 0.01 || !(value > 0) || !this.info) return
        this.listener.stageCompleted({
            info: this.info, number: this.count, startT: this.startT, endT: t, timeS: value, splits: this.splits,
            frames: this.frames.filter(f => f.t <= t + KEEP_BEFORE_S),
        })
    }
}
