/**
 * Run tracking for Assetto Corsa Rally (Kunos shared memory, ACC layout).
 * Verified with a capture (2026-10-09, docs/GAMES.md): physics is filled, the static
 * page only once the stage has loaded (names), and of the graphics page only
 * `currentTime` (the stage clock as text, "02:46.562") and `distanceTraveled`.
 * - start = the stage clock leaving 0 (at t − clock); without a clock the car moving
 *   off after standing still,
 * - finish = the clock standing still for CLOCK_STOP_S while the game runs and the car still
 *   moves (official time = the clock; penalties are not in the telemetry — in the restart
 *   menu the clock stops too, with the car frozen at 0 km/h); else graphics completedLaps /
 *   iLastTime, else the car standing still for STOP_S after a real distance (measured),
 * - restart = the clock going back; without a clock a jump (teleport). With a clock a
 *   jump is a reset onto the road and the run goes on,
 * - Lap Dist = graphics distanceTraveled since the start when it counts, else the
 *   integrated speed.
 * One recording per stage run, from the drive to the start line to the stop after the
 * finish (segments: before the start, the stage, after the finish). It begins once the
 * static page names the stage (a run begun before, or one begun under other names — the next
 * run opens right after a finish, before another stage is picked — is restarted then, unless
 * the stage has already started).
 */
import { RAYS_EVENTS } from '../../../shared/channels'
import type { LiveFrame, RunInfo } from '../live/frame'
import type { RunSink } from '../live/sink'

export interface StageObs {
    t: number
    /** Physics packets are advancing (false = paused or the game is gone). */
    live: boolean
    frame: LiveFrame
    info: RunInfo
    /** The static page names track / car (AC Rally fills it only once the stage has loaded). */
    named: boolean
    speedKmh: number
    /** Setup values the physics page shows (`CarSetup` JSON, see kunosSetupJson); null if none. */
    setupJson?: string | null
    pos: { x: number; y: number } | null
    gfx: {
        completedLaps: number
        lastLapMs: number
        distanceTraveled: number
        /** Stage clock in s (graphics `currentTime`); null where the game shows none. */
        clockS: number | null
    } | null
}

const MOVING_KMH = 2
const STILL_KMH = 0.5
/** The car must stand this long before a move counts as a stage start. */
const ARMED_S = 1
/** Standing this long after MIN_STAGE_M ends a stage without official timing. */
const STOP_S = 5
const MIN_STAGE_M = 300
/** A jump this far between two samples is a reset / restart, not driving. */
const TELEPORT_M = 30
/** The stage clock unchanged this long (while the game runs) = finished. */
const CLOCK_STOP_S = 1.5
/** The clock falling by more than this = the stage was restarted. */
const CLOCK_BACK_S = 0.5
/**
 * After the finish the recording goes on through the run-out to the stop control (one session:
 * before the start, the stage, after the finish). It ends when the game leaves the stage
 * (position gone), the car has stood AFTER_STOP_S (at least POST_ROLL_S after the line), or
 * after AFTER_MAX_S.
 */
const POST_ROLL_S = 3
const AFTER_STOP_S = 2
const AFTER_MAX_S = 120
/** Paused this long ends the run. */
const NOT_LIVE_END_S = 600

type Phase = 'waiting' | 'armed' | 'running' | 'finished'

/**
 * "02:46.562" / "1:02:46.562" → seconds; null if not such a time (AC's own "0:38:821" from
 * a page left over by AC does not match).
 */
export function parseClock(text: unknown): number | null {
    if (typeof text !== 'string' || !/^(\d+:)?\d+:\d{2}\.\d{3}$/.test(text.trim())) return null
    return text.trim().split(':').reduce((s, part) => s * 60 + Number(part), 0)
}

export class AcrStageTracker {
    private phase: Phase = 'waiting'
    /** Track + car the open recording carries; null = begun before the static page named them. */
    private names: string | null = null
    private stillSince: number | null = null
    /** Last sample the car stood still: a stage start is timed from here. */
    private lastStillT: number | null = null
    private startT = 0
    private dist = 0
    private gfxDist0: number | null = null
    private lastT: number | null = null
    private lastPos: { x: number; y: number } | null = null
    private hadPos = false
    private laps0 = 0
    private lastLap0 = 0
    private clock: number | null = null
    private clockChangedT = 0
    /** Time the clock has stood still while the game ran. */
    private clockStill = 0
    /** The car stood still (frozen in a menu) since the clock last changed. */
    private stoodSinceClock = false
    private finishedAt = 0
    private notLiveSince: number | null = null
    private timing: 'official' | 'measured' = 'official'
    /** The setup as it was at the stage start. */
    private setupJson: string | null = null

    constructor(private readonly sink: RunSink) {}

    update(o: StageObs): void {
        const dt = this.lastT === null ? 0 : Math.max(0, Math.min(0.5, o.t - this.lastT))
        this.lastT = o.t
        const teleport = !!(o.pos && this.lastPos && Math.hypot(o.pos.x - this.lastPos.x, o.pos.y - this.lastPos.y) > TELEPORT_M)
        // Leaving the stage: the position falls to 0/0 (no position).
        const posLost = o.live && !o.pos && this.hadPos
        this.hadPos = o.pos !== null
        if (o.pos) this.lastPos = o.pos
        const clock = o.gfx?.clockS ?? null
        const prevClock = this.clock
        if (clock !== prevClock) { this.clockChangedT = o.t; this.clockStill = 0; this.stoodSinceClock = false } else if (o.live) {
            this.clockStill += dt
            if (o.speedKmh < STILL_KMH) this.stoodSinceClock = true
        }
        this.clock = clock

        if (this.sink.recording && !o.live) {
            this.notLiveSince ??= o.t
            if (o.t - this.notLiveSince > NOT_LIVE_END_S) this.endRun()
        } else {
            this.notLiveSince = null
        }
        const clockBack = clock !== null && prevClock !== null && clock < prevClock - CLOCK_BACK_S
        if (this.sink.recording && (clockBack || (teleport && clock === null))) this.endRun()
        // The names arrived or changed (another stage / car picked after a finish, the next run was
        // already open): start the recording again so it carries them (nothing timed yet).
        const names = o.named ? JSON.stringify([o.info.track, o.info.car]) : null
        if (this.sink.recording && names && names !== this.names && (this.phase === 'waiting' || this.phase === 'armed')) this.endRun()

        const still = o.speedKmh < STILL_KMH
        if (still) this.stillSince ??= o.t
        else if (o.speedKmh > MOVING_KMH) this.stillSince = null

        if (o.live && !this.sink.recording) {
            this.sink.begin(o.info)
            this.sink.event(RAYS_EVENTS.currentSector, o.t, 0)
            this.phase = 'waiting'
            this.names = names
        }

        if (this.phase === 'running' && o.live) {
            // While paused the frozen page still shows the last speed: no distance then.
            this.dist += (o.speedKmh / 3.6) * dt
            const gd = o.gfx?.distanceTraveled ?? 0
            if (this.gfxDist0 !== null && gd > this.gfxDist0) this.dist = gd - this.gfxDist0
        }
        o.frame.scalars.lapDist = this.phase === 'running' || this.phase === 'finished' ? this.dist : 0
        this.sink.frame(o.frame)
        if (!this.sink.recording) return

        switch (this.phase) {
            case 'waiting':
            case 'armed':
                if (clock !== null) {
                    if (clock > 0 && (prevClock === 0 || prevClock === null) && o.live) this.start(o, o.t - clock)
                    break
                }
                if (this.phase === 'waiting') {
                    if (this.stillSince !== null && o.t - this.stillSince >= ARMED_S) this.phase = 'armed'
                } else if (o.speedKmh > MOVING_KMH) {
                    // The move started when the car left standstill.
                    this.start(o, this.lastStillT ?? o.t)
                }
                break
            case 'running': {
                const g = o.gfx
                if (clock !== null) {
                    // At the line the car drives on; in the pause / restart / retire menu the clock also stops,
                    // but the car stands frozen (0 km/h). That is no finish: the restart then ends the run.
                    if (clock > 0 && this.clockStill >= CLOCK_STOP_S && !this.stoodSinceClock) this.finish(this.clockChangedT, clock, true)
                } else if (g && (g.completedLaps > this.laps0 || (g.lastLapMs > 0 && g.lastLapMs !== this.lastLap0))) {
                    this.finish(o.t, g.lastLapMs > 0 ? g.lastLapMs / 1000 : o.t - this.startT, g.lastLapMs > 0)
                } else if (o.live && this.stillSince !== null && o.t - this.stillSince >= STOP_S && this.dist >= MIN_STAGE_M) {
                    this.finish(this.stillSince, this.stillSince - this.startT, false)
                }
                break
            }
            case 'finished': {
                const after = o.t - this.finishedAt
                const stopped = this.stillSince !== null && o.t - this.stillSince >= AFTER_STOP_S && after >= POST_ROLL_S
                if (posLost || stopped || after >= AFTER_MAX_S) this.endRun()
                break
            }
        }
        if (still) this.lastStillT = o.t
    }

    disconnected(): void {
        if (this.sink.recording) this.endRun()
    }

    private start(o: StageObs, startT: number): void {
        this.startT = startT
        this.sink.crossing(startT)
        this.phase = 'running'
        this.dist = 0
        this.gfxDist0 = o.gfx && o.gfx.distanceTraveled > 0 ? o.gfx.distanceTraveled : null
        this.laps0 = o.gfx?.completedLaps ?? 0
        this.lastLap0 = o.gfx?.lastLapMs ?? 0
        this.setupJson = o.setupJson ?? null
    }

    private finish(t: number, timeS: number, official: boolean): void {
        this.sink.crossing(t)
        this.sink.event(RAYS_EVENTS.lapTime, t, timeS)
        this.timing = official ? 'official' : 'measured'
        this.finishedAt = t
        this.phase = 'finished'
    }

    private endRun(): void {
        const finished = this.phase === 'finished'
        this.sink.end({
            timing: finished ? this.timing : 'official',
            trackLengthM: finished && this.dist > MIN_STAGE_M ? this.dist : null,
            discard: this.phase === 'waiting' || this.phase === 'armed',
            ...(this.setupJson ? { meta: { CarSetup: this.setupJson } } : {}),
        })
        this.setupJson = null
        this.phase = 'waiting'
        this.timing = 'official'
        this.stillSince = null
    }
}
