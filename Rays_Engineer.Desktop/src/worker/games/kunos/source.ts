/**
 * Polls the Kunos shared memory pages (AC, ACC, AC Rally share the names
 * Local\acpmf_physics / _graphics / _static; the layout follows the game
 * chosen in the app) and feeds the game's tracker.
 */
import { CaptureWriter } from '../live/capture'
import { PauseClock } from '../live/pause-clock'
import type { RunSink } from '../live/sink'
import { RateMeter, type LiveSource } from '../live/source'
import { AcrStageTracker } from './acr'
import { CircuitTracker } from './circuit'
import { GRAPHICS_AC, GRAPHICS_ACC, PHYSICS, STATIC, decode, type Layout } from './layout'
import { circuitObs, stageObs, type KunosGame, type Page } from './observe'
import { TyreRadiusEstimator } from './radius'
import { SharedPage, setHighResolutionTimer, sharedMemoryAvailable } from './shm'

const POLL_MS = 10
const STATIC_EVERY_MS = 1000
const REOPEN_EVERY_MS = 1000
/** No new physics packet for this long = not connected (paused, menu or game closed). */
const STALE_MS = 5000
/**
 * Frozen this long = the game is gone: the run ends. Before that a freeze counts as a pause
 * (the pages stay mapped; a restarted game writes into the same mapping).
 */
const GONE_MS = 10 * 60_000
/**
 * While frozen the physics page is reopened this often: our own handle keeps a closed game's
 * mapping alive, so only a failing reopen shows it is gone (unless another tool holds it too;
 * then GONE_MS ends the run).
 */
const PROBE_EVERY_MS = 2000

/** The page's bytes after the packetId (a copy: read() returns a fresh buffer). */
function content(v: DataView): Uint8Array {
    return new Uint8Array(v.buffer, v.byteOffset + 4, v.byteLength - 4)
}

export class KunosSource implements LiveSource {
    private readonly physics = new SharedPage('Local\\acpmf_physics', PHYSICS.size)
    private readonly graphics: SharedPage
    private readonly statics = new SharedPage('Local\\acpmf_static', STATIC.size)
    private readonly graphicsLayout: Layout
    private readonly circuit: CircuitTracker | null
    private readonly stage: AcrStageTracker | null
    /** Between the trackers and the sink: recordings leave out the time the game was paused. */
    private readonly clock: PauseClock
    /** Source time of the last new physics packet. */
    private lastFreshT: number | null = null
    /** AC Rally names no tyre radii; estimated while driving, per car. */
    private readonly radii = new TyreRadiusEstimator()
    private radiiCar = ''
    private timer: NodeJS.Timeout | null = null
    private lastPacket = -1
    private lastPacketAt = 0
    private lastStaticAt = 0
    private lastOpenTry = 0
    private lastStaleObserve = 0
    private lastProbe = 0
    /** The physics page after its packetId, as last read. */
    private lastContent: Uint8Array | null = null
    private staticPage: Page | null = null
    private readonly meter = new RateMeter()
    private readonly t0 = performance.now()
    private capture: CaptureWriter | null = null
    private captureTick = 0
    /** Last captured static page (base64), to write it again only when it changes. */
    private captureStatic = ''

    constructor(private readonly game: KunosGame, sink: RunSink) {
        this.graphicsLayout = game === 'ac' ? GRAPHICS_AC : GRAPHICS_ACC
        this.graphics = new SharedPage('Local\\acpmf_graphics', this.graphicsLayout.size)
        this.clock = new PauseClock(sink)
        this.circuit = game === 'acr' ? null : new CircuitTracker(this.clock)
        this.stage = game === 'acr' ? new AcrStageTracker(this.clock) : null
    }

    get connected(): boolean {
        return this.physics.isOpen && Date.now() - this.lastPacketAt < STALE_MS
    }

    get rate(): number {
        return this.meter.rate
    }

    get problem(): string | null {
        if (process.platform !== 'win32') return 'Live recording from shared memory needs Windows.'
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
        this.circuit?.disconnected()
        this.stage?.disconnected()
        this.closePages()
    }

    private closePages(): void {
        this.physics.close()
        this.graphics.close()
        this.statics.close()
        this.staticPage = null
        this.lastPacket = -1
    }

    private poll(): void {
        const now = Date.now()
        if (!this.physics.isOpen) {
            if (now - this.lastOpenTry < REOPEN_EVERY_MS) return
            this.lastOpenTry = now
            if (!this.physics.open()) return
            this.graphics.open()
            this.statics.open()
            // The page may be frozen (a paused or closed game's, or an empty one another tool such as
            // a wheel driver created): only a packet after the one found now counts as data.
            const first = this.physics.read()
            this.lastPacket = first ? first.getInt32(0, true) : -1
            if (first) this.lastContent = content(first)
            this.lastPacketAt = now - STALE_MS
            return
        }
        const pv = this.physics.read()
        if (!pv) return
        const packetId = pv.getInt32(0, true)
        // AC Rally's pause menu goes on counting packets but leaves every value as it is
        // (seen in a recording: nothing changed for 39 s): that is a pause too.
        const values = content(pv)
        const sameValues = this.lastContent !== null && Buffer.compare(values, this.lastContent) === 0
        this.lastContent = values
        if (packetId === this.lastPacket || sameValues) {
            if (now - this.lastPacketAt > GONE_MS || (now - this.lastPacketAt > STALE_MS && this.pageGone(now))) {
                this.circuit?.disconnected()
                this.stage?.disconnected()
                this.closePages()
                return
            }
            // Paused: the trackers still see time pass (they end runs after long breaks).
            if (now - this.lastPacketAt > 500 && now - this.lastStaleObserve > 250) {
                this.lastStaleObserve = now
                this.observe(pv, now, false)
            }
            return
        }
        this.lastPacket = packetId
        this.lastPacketAt = now
        this.meter.tick(now)
        this.observe(pv, now, true)
    }

    /** Reopens the frozen physics page (at most every PROBE_EVERY_MS); true if the game no longer holds it. */
    private pageGone(now: number): boolean {
        if (now - this.lastProbe < PROBE_EVERY_MS) return false
        this.lastProbe = now
        this.physics.close()
        return !this.physics.open()
    }

    /** `fresh` = a new physics packet (the game is running, not paused). */
    private observe(pv: DataView, now: number, fresh: boolean): void {
        if (!this.staticPage || now - this.lastStaticAt > STATIC_EVERY_MS) {
            if (!this.statics.isOpen) this.statics.open()
            const sv = this.statics.read()
            this.staticPage = sv ? decode(STATIC, sv) : null
            this.lastStaticAt = now
        }
        if (!this.graphics.isOpen) this.graphics.open()
        const gv = this.graphics.read()
        const physics = decode(PHYSICS, pv)
        const graphics = gv ? decode(this.graphicsLayout, gv) : null
        const t = (performance.now() - this.t0) / 1000
        // Stale observations only come after a gap of 500 ms: the game is paused since its last packet.
        if (fresh) {
            this.clock.resume(t)
            this.lastFreshT = t
        } else if (this.lastFreshT !== null) {
            this.clock.pauseFrom(this.lastFreshT + POLL_MS / 1000)
        }
        if (this.capture) this.captureSample(pv, gv)
        if (this.circuit) {
            if (graphics) this.circuit.update(circuitObs(this.game as 'ac' | 'acc', t, fresh, physics, graphics, this.staticPage))
        } else {
            const car = typeof this.staticPage?.['carModel'] === 'string' ? this.staticPage['carModel'] : ''
            if (car !== this.radiiCar) { this.radii.reset(); this.radiiCar = car }
            if (fresh && Array.isArray(physics['wheelAngularSpeed']) && Array.isArray(physics['slipRatio']))
                this.radii.add(Number(physics['speedKmh']) || 0, physics['wheelAngularSpeed'], physics['slipRatio'])
            this.stage!.update(stageObs(t, fresh, physics, graphics, this.staticPage, this.radii.radii))
        }
    }

    get capturing(): CaptureWriter | null {
        return this.capture
    }

    /** Raw pages at ~20 Hz (every 5th poll) until stopCapture(); waiting for the game is fine. */
    async startCapture(dir: string): Promise<void> {
        if (this.problem) throw new Error(this.problem)
        if (this.capture) return
        this.capture = await CaptureWriter.open(dir)
        this.captureTick = 0
        this.captureStatic = ''
    }

    async stopCapture(): Promise<{ dir: string; samples: number } | null> {
        const c = this.capture
        if (!c) return null
        this.capture = null
        const region = (p: SharedPage, known: number) => `${p.regionSize || known} bytes (the whole mapped page; the known struct is ${known})`
        return c.close([
            `Rays Engineer raw capture: ${this.game}`,
            `physics.bin: records of ${region(this.physics, PHYSICS.size)}, back to back`,
            `graphics.bin: records of ${region(this.graphics, this.graphicsLayout.size)}, back to back`,
            `static.bin / static.jsonl: every version of the static page, ${region(this.statics, STATIC.size)} (written when it changes)`,
            '*.jsonl: the same records decoded with src/worker/games/kunos/layout.ts, one per line',
            'Summary of what changes: npm run capture-fields -- <this folder>',
        ])
    }

    private captureSample(pv: DataView, gv: DataView | null): void {
        const c = this.capture!
        if (this.captureTick++ % 5 !== 0) return
        const bytes = (v: DataView) => new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength))
        // Whole pages: a game may write past the struct we know (AC Rally's own additions).
        pv = this.physics.read(true) ?? pv
        gv = this.graphics.read(true) ?? gv
        // Every version of the static page: games fill it late (or never), and a page left over
        // from another Kunos game stays mapped until the new one overwrites it.
        const sv = this.statics.read(true)
        if (sv) {
            const raw = bytes(sv)
            const key = Buffer.from(raw).toString('base64')
            if (key !== this.captureStatic) {
                this.captureStatic = key
                c.add('static.bin', raw)
                c.add('static.jsonl', JSON.stringify({ at: Date.now(), ...decode(STATIC, sv) }))
            }
        }
        c.add('physics.bin', bytes(pv))
        c.add('physics.jsonl', JSON.stringify({ at: Date.now(), ...decode(PHYSICS, pv) }))
        if (gv) {
            c.add('graphics.bin', bytes(gv))
            c.add('graphics.jsonl', JSON.stringify({ at: Date.now(), ...decode(this.graphicsLayout, gv) }))
        }
        c.samples++
    }
}
