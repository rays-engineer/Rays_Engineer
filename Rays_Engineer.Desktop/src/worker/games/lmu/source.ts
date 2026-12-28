/**
 * Polls LMU's shared memory (LMU_Data, layout.ts) for the player's car and feeds the circuit
 * tracker. LMU writes its own recordings, so nothing is recorded here: the tracker's sink is the
 * voice feedback's tap (src/worker/feedback) with a sink behind it that only keeps the run state.
 *
 * Read without LMU's lock (its interlocked spin lock cannot be taken from JS): a torn sample at
 * most disturbs one frame. Freshness = the player's telemetry clock moving.
 */
import { CircuitTracker } from '../kunos/circuit'
import { SharedPage, setHighResolutionTimer, sharedMemoryAvailable } from '../kunos/shm'
import { CaptureWriter } from '../live/capture'
import { PauseClock } from '../live/pause-clock'
import type { RunSink } from '../live/sink'
import { RateMeter, type LiveSource } from '../live/source'
import {
    LMU_MAPPING, LMU_SIZE, SCORING, TELEMETRY, decodeScoringInfo, decodeTelemetry, decodeVehicleScoring,
    type LmuScoringInfo, type LmuTelemetry, type LmuVehicleScoring,
} from './layout'
import { LmuObserver } from './observe'

const POLL_MS = 10
const SCORING_EVERY_MS = 50
const REOPEN_EVERY_MS = 2000
const STALE_MS = 5000
/** Telemetry frozen this long: the mapping is closed and opened again (LMU restarted or gone). */
const REOPEN_STALE_MS = 15_000

/** Compound names LMU shows, per car and index (TelemInfoV01) — reported once per new pair. */
export type CompoundListener = (car: string, index: number, name: string) => void

export class LmuSource implements LiveSource {
    private readonly page = new SharedPage(LMU_MAPPING, LMU_SIZE)
    private readonly clock: PauseClock
    private readonly tracker: CircuitTracker
    private readonly observer = new LmuObserver()
    private readonly meter = new RateMeter()
    private readonly t0 = performance.now()
    private timer: NodeJS.Timeout | null = null
    private lastOpenTry = 0
    private lastElapsed: number | null = null
    private lastFreshAt = 0
    private lastFreshT: number | null = null
    private lastScoringAt = 0
    private scoring: { info: LmuScoringInfo; player: LmuVehicleScoring | null } | null = null
    private capture: CaptureWriter | null = null
    private captureTick = 0
    private readonly compounds = new Set<string>()

    constructor(sink: RunSink, private readonly onCompound: CompoundListener = () => {}) {
        this.clock = new PauseClock(sink)
        this.tracker = new CircuitTracker(this.clock)
    }

    get connected(): boolean {
        return this.page.isOpen && Date.now() - this.lastFreshAt < STALE_MS
    }

    get rate(): number {
        return this.meter.rate
    }

    get problem(): string | null {
        if (process.platform !== 'win32') return 'LMU live data needs Windows.'
        if (!sharedMemoryAvailable()) return 'Shared memory access (koffi) could not be loaded.'
        return null
    }

    async start(): Promise<void> {
        if (this.timer || this.problem) return
        setHighResolutionTimer(true)
        this.timer = setInterval(() => this.poll(), POLL_MS)
    }

    async stop(): Promise<void> {
        if (this.timer) {
            clearInterval(this.timer)
            setHighResolutionTimer(false)
        }
        this.timer = null
        this.tracker.disconnected()
        this.page.close()
        this.observer.reset()
        await this.stopCapture()
    }

    private poll(): void {
        const now = Date.now()
        if (!this.page.isOpen) {
            if (now - this.lastOpenTry < REOPEN_EVERY_MS) return
            this.lastOpenTry = now
            if (!this.page.open()) return
            this.lastElapsed = null
            this.lastFreshAt = now - STALE_MS
        }

        const head = this.page.readAt(TELEMETRY.base, TELEMETRY.vehiclesOffset)
        if (!head) return
        const hasVehicle = head.getUint8(TELEMETRY.playerHasVehicle) !== 0
        const idx = head.getUint8(TELEMETRY.playerVehicleIdx)
        const tv = hasVehicle && idx < 104
            ? this.page.readAt(TELEMETRY.base + TELEMETRY.vehiclesOffset + idx * TELEMETRY.vehicle.size, TELEMETRY.vehicle.size)
            : null
        const telem = tv ? decodeTelemetry(tv) : null

        if (!this.scoring || now - this.lastScoringAt >= SCORING_EVERY_MS) {
            this.lastScoringAt = now
            this.scoring = this.readScoring()
        }

        const fresh = telem !== null && this.lastElapsed !== null && telem.elapsedTime !== this.lastElapsed
        if (telem) this.lastElapsed = telem.elapsedTime
        if (fresh) {
            this.lastFreshAt = now
            this.meter.tick(now)
        } else if (now - this.lastFreshAt > REOPEN_STALE_MS) {
            // Frozen: our handle may keep a closed game's mapping alive — look again from scratch.
            this.tracker.disconnected()
            this.page.close()
            this.observer.reset()
            this.lastOpenTry = now
            return
        }
        if (!telem || !this.scoring?.player) return
        if (!fresh && now - this.lastFreshAt < 500) return // between two physics updates

        const t = (performance.now() - this.t0) / 1000
        if (fresh) {
            this.clock.resume(t)
            this.lastFreshT = t
        } else if (this.lastFreshT !== null) {
            this.clock.pauseFrom(this.lastFreshT + POLL_MS / 1000)
        }
        this.noteCompounds(telem, this.scoring.player.vehicleName)
        if (this.capture && fresh) this.captureSample(telem, this.scoring.info, this.scoring.player)
        this.tracker.update(this.observer.observe(t, fresh, telem, this.scoring.info, this.scoring.player))
    }

    /** Scoring info and the player's vehicle (isPlayer, or the local player in control). */
    private readScoring(): { info: LmuScoringInfo; player: LmuVehicleScoring | null } | null {
        const iv = this.page.readAt(SCORING.base, SCORING.info.size)
        if (!iv) return null
        const info = decodeScoringInfo(iv)
        if (info.numVehicles === 0) return { info, player: null }
        const vv = this.page.readAt(SCORING.base + SCORING.vehiclesOffset, info.numVehicles * SCORING.vehicle.size)
        if (!vv) return { info, player: null }
        let player: LmuVehicleScoring | null = null
        for (let i = 0; i < info.numVehicles; i++) {
            const v = decodeVehicleScoring(new DataView(vv.buffer, vv.byteOffset + i * SCORING.vehicle.size, SCORING.vehicle.size))
            if (v.isPlayer) { player = v; break }
        }
        return { info, player }
    }

    private noteCompounds(telem: LmuTelemetry, car: string): void {
        for (const c of [telem.frontCompound, telem.rearCompound]) {
            if (!c.name || !car) continue
            const key = `${car}\u0000${c.index}\u0000${c.name}`
            if (this.compounds.has(key)) continue
            this.compounds.add(key)
            this.onCompound(car, c.index, c.name)
        }
    }

    get capturing(): CaptureWriter | null {
        return this.capture
    }

    /** Decoded samples (~20 Hz) and the raw player telemetry, to verify layout.ts against the game. */
    async startCapture(dir: string): Promise<void> {
        if (this.problem) throw new Error(this.problem)
        if (this.capture) return
        this.capture = await CaptureWriter.open(dir)
        this.captureTick = 0
    }

    async stopCapture(): Promise<{ dir: string; samples: number } | null> {
        const c = this.capture
        if (!c) return null
        this.capture = null
        return c.close([
            'Rays Engineer raw capture: lmu (shared memory LMU_Data)',
            `telemetry.bin: the player's TelemInfoV01 (${TELEMETRY.vehicle.size} bytes per record), back to back`,
            `scoring.bin: ScoringInfoV01 (${SCORING.info.size} bytes) + the player's VehicleScoringInfoV01 (${SCORING.vehicle.size} bytes) per record`,
            'samples.jsonl: the same records decoded with src/worker/games/lmu/layout.ts',
        ])
    }

    private captureSample(telem: LmuTelemetry, info: LmuScoringInfo, player: LmuVehicleScoring): void {
        const c = this.capture!
        if (this.captureTick++ % 5 !== 0) return
        const head = this.page.readAt(TELEMETRY.base, TELEMETRY.vehiclesOffset)
        const idx = head?.getUint8(TELEMETRY.playerVehicleIdx) ?? 0
        const raw = this.page.readAt(TELEMETRY.base + TELEMETRY.vehiclesOffset + idx * TELEMETRY.vehicle.size, TELEMETRY.vehicle.size)
        const iv = this.page.readAt(SCORING.base, SCORING.info.size)
        const bytes = (v: DataView) => new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength))
        if (raw) c.add('telemetry.bin', bytes(raw))
        if (iv) c.add('scoring.bin', bytes(iv))
        // Steam id and the other drivers stay out: only the player's own scoring fields.
        c.add('samples.jsonl', JSON.stringify({ at: Date.now(), telemetry: telem, scoringInfo: info, player }))
        c.samples++
    }
}
