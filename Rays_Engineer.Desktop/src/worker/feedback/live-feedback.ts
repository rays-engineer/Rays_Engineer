/**
 * Live voice feedback of the active live game: taps the tracker → recorder line (FeedbackTap),
 * analyses each valid lap / finished stage (FeedbackEngine) and sends the announcement to the
 * renderer, which speaks it. Circuits: on the next straight (SpeechGate); rally: right after the
 * finish, cancelled when the next stage starts. Off unless enabled in Settings.
 */
import type { FeedbackEvent, FeedbackMessage, FeedbackSettings } from '../../shared/feedback'
import { GAMES, type GameId } from '../../shared/games'
import type { LiveFrame, RunInfo } from '../games/live/frame'
import type { RunSink } from '../games/live/sink'
import { FeedbackEngine, type ComparisonSource } from './engine'
import type { FeedbackGenerator, FeedbackOptions } from './generator'
import { SpeechGate, quietWindows } from './speech-gate'
import { FeedbackTap, type CompletedRun, type TapListener } from './tap'
import { TemplateFeedbackGenerator } from './templates'

let nextId = 1

/** Rule-based and local (the app stays offline). Another local generator would be wrapped as FallbackFeedbackGenerator(other, templates, timeout). */
export function createGenerator(options: FeedbackOptions): FeedbackGenerator {
    return new TemplateFeedbackGenerator(options)
}

export class LiveFeedback implements TapListener {
    private readonly engine: FeedbackEngine
    private readonly gate = new SpeechGate<FeedbackMessage>()
    private readonly mode: 'circuit' | 'stage'
    private work: Promise<void> = Promise.resolve()

    constructor(
        readonly game: GameId,
        source: ComparisonSource,
        private settings: FeedbackSettings,
        private readonly emit: (e: FeedbackEvent) => void,
        private readonly makeGenerator: (o: FeedbackOptions) => FeedbackGenerator = createGenerator,
    ) {
        this.engine = new FeedbackEngine(game, source)
        this.mode = GAMES[game].lapModel === 'stage' ? 'stage' : 'circuit'
    }

    /** The sink the game's tracker writes to: everything goes on to `sink`. */
    wrap(sink: RunSink): RunSink {
        return new FeedbackTap(sink, this.mode, this, () => this.settings.enabled)
    }

    updateSettings(s: FeedbackSettings): void {
        this.settings = s
        if (!s.enabled) this.gate.clear()
    }

    /** Resolves when the analyses queued so far are done (tests). */
    idle(): Promise<void> {
        return this.work
    }

    get lastSkipped(): string | null {
        return this.engine.lastSkipped
    }

    frame(f: LiveFrame): void {
        if (!this.gate.waiting) return
        const d = f.scalars.lapDist
        const scale = this.engine.lapDistScale
        const m = this.gate.position(d === undefined ? null : scale ? d * scale : d)
        if (m) this.say({ ...m, createdAt: Date.now() })
    }

    runStarted(info: RunInfo): void {
        if (this.mode === 'circuit') this.engine.prepare(info)
    }

    lapCompleted(lap: CompletedRun): void {
        const language = this.settings.language
        const generator = this.makeGenerator({ language, verbosity: this.settings.circuitVerbosity })
        this.queue(async () => {
            const r = await this.engine.lap(lap, generator)
            if (!r?.text) return
            const message = this.message('lap', r.text, language, Math.round(lap.timeS * 1000))
            this.gate.offer(message, r.text, quietWindows(r.lap), (r.lap.distM.length - 1) * r.lap.stepM)
        })
    }

    stageStarted(): void {
        this.emit({ type: 'cancel', kind: 'stage' })
    }

    stageCompleted(stage: CompletedRun): void {
        const language = this.settings.language
        const generator = this.makeGenerator({ language, verbosity: this.settings.rallyVerbosity })
        this.queue(async () => {
            const r = await this.engine.stage(stage, generator)
            // The cool-down lasts a few minutes at most; the next start cancels it anyway.
            if (r?.text) this.say(this.message('stage', r.text, language, 5 * 60_000))
        })
    }

    private message(kind: FeedbackMessage['kind'], text: string, language: FeedbackMessage['language'], maxAgeMs: number): FeedbackMessage {
        return { id: nextId++, kind, text, language, createdAt: Date.now(), maxAgeMs }
    }

    private say(message: FeedbackMessage): void {
        if (this.settings.enabled) this.emit({ type: 'say', message })
    }

    /** Analyses run one after the other, off the tracker's call stack; a failure only costs that announcement. */
    private queue(job: () => Promise<void>): void {
        this.work = this.work.then(job).catch(err => console.error('[feedback]', err))
    }
}
