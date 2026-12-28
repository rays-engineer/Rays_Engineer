/**
 * Turns a tracker's runs into recording files: keeps a short pre-roll of
 * samples, writes each run to <dir>/.inprogress/ and moves finished runs into
 * <dir>, where the indexer picks them up. Short or motionless runs are deleted.
 */
import { randomUUID } from 'node:crypto'
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { formatRecordingTime } from '../../../shared/format'
import type { GameId } from '../../../shared/games'
import type { LiveFrame, RunInfo } from './frame'
import type { RunEnd, RunSink } from './sink'
import { RecordingWriter } from './writer'

const PREROLL_S = 2
/** Runs shorter than this, or without reaching MIN_TOP_SPEED_KMH, are not kept. */
const MIN_RUN_S = 20
const MIN_TOP_SPEED_KMH = 5
const FLUSH_MS = 2000
export const IN_PROGRESS_DIR = '.inprogress'

export interface RecorderEvents {
    statusChanged(): void
    runSaved(path: string): void
}

/** A run being written; operations queue up until the file is open. */
class Run {
    private writer: RecordingWriter | null = null
    private queue: ((w: RecordingWriter) => void)[] = []
    private failed: unknown = null
    readonly ready: Promise<void>
    readonly startedAt = Date.now()

    constructor(readonly path: string, hz: number, readonly info: RunInfo, readonly meta: Record<string, string>) {
        this.ready = RecordingWriter.create(path, hz, meta, info.channels).then(w => {
            this.writer = w
            for (const op of this.queue) op(w)
            this.queue = []
        }, err => { this.failed = err })
    }

    do(op: (w: RecordingWriter) => void): void {
        if (this.writer) op(this.writer)
        else if (!this.failed) this.queue.push(op)
    }

    async finish(meta: Record<string, string>, keep: (w: RecordingWriter) => boolean, lapDistScale?: number | null): Promise<boolean> {
        await this.ready
        if (this.failed || !this.writer) throw this.failed ?? new Error('Recording could not be created')
        if (!keep(this.writer)) {
            await this.writer.abort()
            return false
        }
        await this.writer.finish(meta, lapDistScale)
        return true
    }

    async flush(): Promise<void> {
        await this.ready
        await this.writer?.flush()
    }
}

export class LiveRecorder implements RunSink {
    private run: Run | null = null
    private preroll: LiveFrame[] = []
    private flushTimer: NodeJS.Timeout | null = null
    private saving: Promise<void> = Promise.resolve()

    paused = false
    lastError: string | null = null
    lastSavedAt: string | null = null
    lastFrameAt: number | null = null

    constructor(
        private readonly game: GameId,
        readonly dir: string,
        private hz: number,
        private readonly events: RecorderEvents,
    ) {}

    /** Moves runs left over from a crash (they have metadata from the start) into the recordings folder. */
    async start(): Promise<void> {
        const inProgress = join(this.dir, IN_PROGRESS_DIR)
        await mkdir(inProgress, { recursive: true })
        for (const name of await readdir(inProgress)) {
            const from = join(inProgress, name)
            try {
                const st = await stat(from)
                if (name.endsWith('.duckdb') && st.size > 64 * 1024) await rename(from, join(this.dir, name))
                else if (name.endsWith('.duckdb.wal') && (await exists(join(inProgress, name.slice(0, -4))) || (await exists(join(this.dir, name.slice(0, -4))))))
                    await rename(from, join(this.dir, name))
                else await rm(from, { force: true })
            } catch { /* leave it */ }
        }
        this.flushTimer = setInterval(() => void this.run?.flush().catch(() => {}), FLUSH_MS)
    }

    async stop(): Promise<void> {
        if (this.flushTimer) clearInterval(this.flushTimer)
        this.flushTimer = null
        if (this.run) this.end({ timing: 'official' })
        await this.saving
    }

    setSampleHz(hz: number): void {
        this.hz = hz
    }

    setPaused(paused: boolean): void {
        if (paused === this.paused) return
        this.paused = paused
        if (paused && this.run) this.end({ timing: 'official' })
        this.events.statusChanged()
    }

    get recording(): boolean {
        return this.run !== null
    }

    get currentRun(): { info: RunInfo; startedAt: number } | null {
        return this.run ? { info: this.run.info, startedAt: this.run.startedAt } : null
    }

    frame(f: LiveFrame): void {
        this.lastFrameAt = Date.now()
        if (this.run) {
            this.run.do(w => w.frame(f))
            return
        }
        this.preroll.push(f)
        while (this.preroll.length > 1 && f.t - this.preroll[0]!.t > PREROLL_S) this.preroll.shift()
        if (this.preroll.length > 1 && f.t < this.preroll[this.preroll.length - 2]!.t) this.preroll = [f] // clock reset
    }

    begin(info: RunInfo): void {
        if (this.paused || this.run) return
        const recordedAt = new Date()
        const meta: Record<string, string> = {
            ...info.extra,
            Game: this.game,
            TrackName: info.track,
            TrackLayout: info.trackLayout ?? info.track,
            CarName: info.car,
            RecordingTime: formatRecordingTime(recordedAt),
            ...(info.driver ? { DriverName: info.driver } : {}),
            ...(info.sessionType ? { SessionType: info.sessionType } : {}),
            ...(info.trackLengthM ? { TrackLength: String(info.trackLengthM) } : {}),
        }
        const path = join(this.dir, IN_PROGRESS_DIR, `${randomUUID()}.duckdb`)
        const run = new Run(path, this.hz, info, meta)
        const pre = this.preroll
        this.preroll = []
        run.do(w => { for (const f of pre) w.frame(f) })
        this.run = run
        this.events.statusChanged()
    }

    event(name: string, t: number, value: number, onChange = false): void {
        this.run?.do(w => w.event(name, t, value, onChange))
    }

    crossing(t: number): void {
        this.run?.do(w => w.crossing(t))
    }

    end(opts: RunEnd): void {
        const run = this.run
        if (!run) return
        this.run = null
        this.events.statusChanged()
        const meta: Record<string, string> = { ...run.meta, ...opts.meta, TimingSource: opts.timing }
        if (opts.trackLengthM) meta['TrackLength'] = String(opts.trackLengthM)
        this.saving = this.saving.then(async () => {
            try {
                const kept = await run.finish(meta, w => !opts.discard && w.duration >= MIN_RUN_S && w.topSpeedKmh >= MIN_TOP_SPEED_KMH, opts.lapDistScale)
                if (!kept) {
                    await rm(run.path, { force: true })
                    await rm(`${run.path}.wal`, { force: true })
                    return
                }
                const target = join(this.dir, fileName(run.info, meta['RecordingTime']!))
                await rename(run.path, target)
                await rm(`${run.path}.wal`, { force: true }) // checkpointed: the WAL is empty
                this.lastSavedAt = new Date().toISOString()
                this.lastError = null
                this.events.runSaved(target)
            } catch (err) {
                this.lastError = `Recording failed: ${err instanceof Error ? err.message : String(err)}`
            }
            this.events.statusChanged()
        })
    }
}

function fileName(info: RunInfo, recordingTime: string): string {
    const clean = (s: string) => [...s].map(c => (c < ' ' || '<>:"/\\|?*'.includes(c) ? ' ' : c)).join('').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Unknown'
    return `${clean(info.track)}_${clean(info.car)}_${recordingTime}.duckdb`
}

async function exists(p: string): Promise<boolean> {
    try { await stat(p); return true } catch { return false }
}
