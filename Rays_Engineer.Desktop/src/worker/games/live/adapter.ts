/**
 * A game without recording files: a live source (shared memory) feeds a
 * tracker, the recorder writes each run into <userData>/recordings/<game>/, and
 * an indexer on that folder adds the runs to the session list.
 */
import { join } from 'node:path'
import type { GameId } from '../../../shared/games'
import type { LiveSettings, LiveStatus } from '../../../shared/types'
import { countSessions, getSetting, setSetting, type Db } from '../../db'
import { Indexer } from '../../indexer/indexer'
import { KunosSource } from '../kunos/source'
import type { AdapterEvents, GameAdapter } from '../types'
import { formatRecordingTime } from '../../../shared/format'
import { LiveRecorder } from './recorder'
import type { LiveSource } from './source'
import type { RunSink } from './sink'
import type { FeedbackSettings } from '../../../shared/feedback'
import { LiveFeedback } from '../../feedback/live-feedback'
import { IndexComparisonSource } from '../../feedback/index-source'
import { readFeedbackSettings } from '../../feedback/settings'
import { dbTraceCache } from '../../lap-source'

/** A forgotten raw capture stops by itself after this long. */
const MAX_CAPTURE_MS = 60 * 60_000

export const DEFAULT_LIVE_SETTINGS: LiveSettings = { paused: false, sampleHz: 50 }

export function liveSettingsKey(game: GameId): string {
    return `game.${game}.live`
}

export function readLiveSettings(db: Db, game: GameId): LiveSettings {
    const s = { ...DEFAULT_LIVE_SETTINGS, ...getSetting<Partial<LiveSettings>>(db, liveSettingsKey(game), {}) }
    return {
        paused: !!s.paused,
        sampleHz: s.sampleHz === 25 || s.sampleHz === 100 ? s.sampleHz : 50,
    }
}

export class LiveGameAdapter implements GameAdapter {
    private readonly recorder: LiveRecorder
    private readonly feedback: LiveFeedback
    /** The recorder behind the voice feedback's tap: what the trackers write to. */
    private readonly sink: RunSink
    private readonly indexer: Indexer
    private readonly source: LiveSource
    private statusTimer: NodeJS.Timeout | null = null
    private captureLimit: NodeJS.Timeout | null = null
    private lastCapture: { dir: string; samples: number } | null = null
    private lastConnected = false
    readonly dir: string

    constructor(
        readonly game: Exclude<GameId, 'lmu'>,
        private readonly db: Db,
        recordingsRoot: string,
        private readonly events: AdapterEvents,
    ) {
        this.dir = join(recordingsRoot, game)
        const settings = readLiveSettings(db, game)
        this.indexer = new Indexer(db, join(recordingsRoot, '.archive'), events, { origin: 'recorded', game })
        this.recorder = new LiveRecorder(game, this.dir, settings.sampleHz, {
            statusChanged: () => events.statusChanged(),
            runSaved: () => void this.indexer.scan(),
        })
        this.recorder.paused = settings.paused
        this.feedback = new LiveFeedback(game, new IndexComparisonSource(db, dbTraceCache(db)), readFeedbackSettings(db), e => events.feedback(e))
        this.sink = this.feedback.wrap(this.recorder)
        this.source = new KunosSource(game, this.sink)
    }

    async start(): Promise<void> {
        await this.recorder.start()
        this.indexer.setFolder(this.dir)
        await this.source.start()
        // Connection state is polled: sources do not push it.
        this.statusTimer = setInterval(() => {
            const c = this.source.connected
            if (c !== this.lastConnected) {
                this.lastConnected = c
                this.events.statusChanged()
            }
        }, 1000)
    }

    async stop(): Promise<void> {
        if (this.statusTimer) clearInterval(this.statusTimer)
        this.statusTimer = null
        await this.stopCapture()
        await this.source.stop()
        await this.recorder.stop()
        this.indexer.stop()
    }

    async updateSettings(next: Partial<LiveSettings>): Promise<void> {
        setSetting(this.db, liveSettingsKey(this.game), { ...readLiveSettings(this.db, this.game), ...next })
        const s = readLiveSettings(this.db, this.game)
        this.recorder.setSampleHz(s.sampleHz)
        this.recorder.setPaused(s.paused)
        this.events.statusChanged()
    }

    updateFeedbackSettings(s: FeedbackSettings): void {
        this.feedback.updateSettings(s)
    }

    /** Starts a raw capture (until stopCapture, at most MAX_CAPTURE_MS); returns its folder. */
    async startCapture(documentsDir: string | null): Promise<string> {
        const running = this.source.capturing
        if (running) return running.dir
        const base = documentsDir ? join(documentsDir, 'Rays Engineer', 'Captures') : join(this.dir, '..', 'captures')
        const dir = join(base, `${this.game}-${formatRecordingTime(new Date())}`)
        await this.source.startCapture(dir)
        if (this.captureLimit) clearTimeout(this.captureLimit)
        this.captureLimit = setTimeout(() => void this.stopCapture(), MAX_CAPTURE_MS)
        this.events.statusChanged()
        return dir
    }

    async stopCapture(): Promise<{ dir: string; samples: number } | null> {
        if (this.captureLimit) clearTimeout(this.captureLimit)
        this.captureLimit = null
        const r = await this.source.stopCapture()
        if (r) this.lastCapture = r
        this.events.statusChanged()
        return r
    }

    filesStatus(): null {
        return null
    }

    liveStatus(): LiveStatus {
        const run = this.recorder.currentRun
        const problem = this.source.problem
        return {
            connection: problem && !this.source.connected ? 'unavailable'
                : run ? 'recording' : this.source.connected ? 'connected' : 'waiting',
            problem,
            rate: this.source.rate,
            run: run ? { track: run.info.trackLayout ?? run.info.track, car: run.info.car, startedAt: new Date(run.startedAt).toISOString() } : null,
            settings: readLiveSettings(this.db, this.game),
            recordingsDir: this.dir,
            lastSavedAt: this.recorder.lastSavedAt,
            lastError: this.recorder.lastError ?? this.source.capturing?.error ?? this.indexer.lastError,
            capture: this.source.capturing
                ? { running: true, dir: this.source.capturing.dir, samples: this.source.capturing.samples, startedAt: this.source.capturing.startedAt.toISOString() }
                : this.lastCapture ? { running: false, ...this.lastCapture, startedAt: null } : null,
            sessionCount: countSessions(this.db, this.game),
        }
    }
}
