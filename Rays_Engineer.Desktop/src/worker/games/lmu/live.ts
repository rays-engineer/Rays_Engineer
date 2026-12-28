/**
 * LMU live: voice feedback while driving. Shared memory (source.ts) → circuit tracker → feedback
 * tap → a sink that records nothing (LMU writes its own recordings into the telemetry folder).
 * Started with the LMU adapter; the source idles until LMU runs.
 */
import type { FeedbackEvent, FeedbackSettings } from '../../../shared/feedback'
import type { Db } from '../../db'
import { IndexComparisonSource } from '../../feedback/index-source'
import { LiveFeedback } from '../../feedback/live-feedback'
import { readFeedbackSettings } from '../../feedback/settings'
import { dbTraceCache } from '../../lap-source'
import { rememberCompound } from '../../results/compounds'
import type { RunSink } from '../live/sink'
import { LmuSource } from './source'

/** Keeps only whether a run is open: the tracker needs that, nothing is written. */
export class StateOnlySink implements RunSink {
    private open = false
    get recording(): boolean { return this.open }
    frame(): void {}
    begin(): void { this.open = true }
    event(): void {}
    crossing(): void {}
    end(): void { this.open = false }
}

export class LmuLive {
    private readonly feedback: LiveFeedback
    readonly source: LmuSource

    constructor(db: Db, emit: (e: FeedbackEvent) => void) {
        this.feedback = new LiveFeedback('lmu', new IndexComparisonSource(db, dbTraceCache(db)), readFeedbackSettings(db), emit)
        this.source = new LmuSource(this.feedback.wrap(new StateOnlySink()), (car, index, name) => rememberCompound(db, car, index, name))
    }

    start(): Promise<void> {
        return this.source.start()
    }

    stop(): Promise<void> {
        return this.source.stop()
    }

    updateFeedbackSettings(s: FeedbackSettings): void {
        this.feedback.updateSettings(s)
    }
}
