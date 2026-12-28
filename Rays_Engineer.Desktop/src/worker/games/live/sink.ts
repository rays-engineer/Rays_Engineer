/**
 * Interface between a game's run tracker (decides when a run starts and ends,
 * where laps / stages begin and finish) and the recorder that writes runs.
 * Trackers are pure state machines over decoded samples, so they are tested
 * without a game (see *.test.ts).
 */
import type { LiveFrame, RunInfo } from './frame'

export interface RunEnd {
    /** official = lap/stage times came from the game; measured = derived by the tracker. */
    timing: 'official' | 'measured'
    /** Overrides RunInfo.trackLengthM (e.g. a stage length measured at the finish). */
    trackLengthM?: number | null
    /** Lap Dist was written as a fraction of the lap: multiply it by this (m); null = drop the channel. */
    lapDistScale?: number | null
    /** Throw the run away (nothing worth keeping). */
    discard?: boolean
    /** Extra metadata rows known only during the run (e.g. `CarSetup`). */
    meta?: Record<string, string>
}

export interface RunSink {
    /** Every sample, recording or not; the recorder keeps a short pre-roll before a run starts. */
    frame(f: LiveFrame): void
    begin(info: RunInfo): void
    event(name: string, t: number, value: number, onChange?: boolean): void
    /** Lap or stage start/finish crossing (LMU semantics: "Current Sector" changes to 1). */
    crossing(t: number): void
    end(opts: RunEnd): void
    readonly recording: boolean
}
