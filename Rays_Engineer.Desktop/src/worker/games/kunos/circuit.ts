/**
 * Run tracking for circuit games: Assetto Corsa and ACC (Kunos shared memory) and LMU.
 * One recording per session; laps are written as LMU-style events so the
 * shared lap segmentation (telemetry/segments.ts) applies unchanged:
 * - finish-line crossing = completedLaps going up, or the lap position wrapping
 *   (> 0.9 → < 0.1) with the lap clock (iCurrentTime) reset. Verified with an AC
 *   capture (2026-10-08): the first crossing of a hotlap is not counted, and
 *   iLastTime / iCurrentTime can change one sample before completedLaps. Both
 *   signals within CROSSING_MERGE_S are one crossing,
 * - "Lap Time" = iLastTime (0 = invalid: ACC's isValidLap went 0, or in AC more
 *   than two tyres were off the track at some point, verified),
 * - sectors: every currentSectorIndex step writes the cumulative "Split Time", for any
 *   number of sectors: AC's lastSectorTime is the sector just completed (added up),
 *   ACC's the time since the lap start (taken as is),
 * - "Lap Dist" = lapPos × trackSplineLength. ACC leaves trackSplineLength at 0:
 *   then Lap Dist is written as lapPos (0…1) and scaled at the end of the run
 *   with the lap length measured from speed over the lap position covered,
 * - flashbacks (a game that rewinds time and maybe the lap counter; the source
 *   calls flashback() instead of update()): events stay append-only. The flashback
 *   is a crossing with Lap Time 0, so the interrupted lap ends there invalid, and
 *   the stretch up to the next real crossing is an invalid lap started mid track.
 *   A lap completed before the flashback keeps its time; a flashback less than 0.5 s
 *   after a real crossing adds no crossing (it only re-syncs and invalidates the new lap).
 *   Such a game may also count laps down after a flashback: with endRunOnLapDrop false that re-syncs
 *   instead of ending the run; a drop without a flashback also invalidates the lap in progress.
 */
import { RAYS_EVENTS } from '../../../shared/channels'
import type { LiveFrame, RunInfo } from '../live/frame'
import type { RunSink } from '../live/sink'

export interface CircuitObs {
    t: number
    /** Game status LIVE (driving, not paused / replay / menu). */
    live: boolean
    /** Paused (status PAUSE or the physics page stopped): the session goes on afterwards. */
    paused: boolean
    frame: LiveFrame
    /** Changes when track, car or session change → new recording. */
    sessionKey: string
    info: RunInfo
    completedLaps: number
    lastLapMs: number
    /** Running time of the current lap (iCurrentTime). */
    currentLapMs: number
    /** normalizedCarPosition 0…1; null if unknown. */
    lapPos: number | null
    /** trackSplineLength in metres; null = the game does not tell (ACC). */
    splineLengthM: number | null
    /** false = the current lap is invalid (ACC isValidLap, AC tyres off track); null = unknown. */
    lapValid: boolean | null
    sectorIndex: number
    lastSectorMs: number
    /** lastSectorMs is the time since the lap start at the last boundary (ACC), not the sector's own time (AC). */
    lastSectorCumulative?: boolean
    inPits: boolean
}

/** A run ends after this long without LIVE status (menus, replay)… */
const NOT_LIVE_END_S = 30
/** …or this long paused. */
const PAUSE_END_S = 600
/** iLastTime can update a few frames after completedLaps; wait this long for it. */
const LAP_TIME_WAIT_S = 2
/** Crossing signals (and an iLastTime change) this close together belong to one crossing. */
const CROSSING_MERGE_S = 1
/** Lap position a run must cover before its measured lap length counts. */
const MIN_MEASURED_LAPS = 0.25
/** Larger steps of the lap position between two samples are jumps (back to the pits), not driving. */
const MAX_POS_STEP = 0.01
/**
 * A flashback this soon (source time) after a real crossing adds no crossing of its own: its
 * Lap Time 0 would land where the segmentation reads the completed lap's time (AT_TOLERANCE_S).
 */
const FLASHBACK_NEAR_CROSSING_S = 0.5

export class CircuitTracker {
    private sessionKey: string | null = null
    private laps = 0
    private lastLapMs = 0
    private lastLapChangedT: number | null = null
    private prevPos: number | null = null
    private prevCurrentMs = 0
    private crossedAt: number | null = null
    /** Source time of the last real crossing (flashback() does not clear it). */
    private realCrossedAt: number | null = null
    private sector = -1
    /** Cumulative split times (s) of the current lap. */
    private splits: number[] = []
    /**
     * A flashback since the last real crossing: the lap was not driven from the line (no
     * splits), and a further flashback adds no crossing.
     */
    private sinceFlashback = false
    private lapInvalid = false
    private notLiveSince: number | null = null
    private pendingLap: { t: number; invalid: boolean } | null = null
    /** Measuring the lap length (no spline length): metres driven over lap position covered. */
    private measure: { dist: number; pos: number; prevT: number | null; prevPos: number | null } | null = null

    private readonly endRunOnLapDrop: boolean

    /** endRunOnLapDrop (default true, AC/ACC): completedLaps going down ends the run (session restart). */
    constructor(
        private readonly sink: RunSink,
        opts: { endRunOnLapDrop?: boolean } = {}
    ) {
        this.endRunOnLapDrop = opts.endRunOnLapDrop ?? true
    }

    update(o: CircuitObs): void {
        const fraction = this.writeFrame(o)
        const lapDrop = this.endRunOnLapDrop && o.completedLaps < this.laps
        if (this.sink.recording && (o.sessionKey !== this.sessionKey || lapDrop)) this.endRun()
        if (!this.sink.recording) {
            if (o.live) this.beginRun(o)
            return
        }

        if (!o.live) {
            this.notLiveSince ??= o.t
            if (o.t - this.notLiveSince > (o.paused ? PAUSE_END_S : NOT_LIVE_END_S)) this.endRun()
            return
        }
        this.notLiveSince = null
        if (fraction) this.measureLength(o)

        this.sink.event(RAYS_EVENTS.inPits, o.t, o.inPits ? 1 : 0, true)
        if (o.completedLaps < this.laps) {
            // Games that rewind (endRunOnLapDrop false): the counter went down without a flashback; the lap in
            // progress was not driven as counted.
            this.laps = o.completedLaps
            this.lapInvalid = true
        }
        if (o.lastLapMs !== this.lastLapMs) this.lastLapChangedT = o.t

        const counted = o.completedLaps > this.laps
        const wrapped = this.prevPos !== null && o.lapPos !== null && this.prevPos > 0.9 && o.lapPos < 0.1 && o.currentLapMs < this.prevCurrentMs
        const merged = this.crossedAt !== null && o.t - this.crossedAt < CROSSING_MERGE_S
        if ((counted || wrapped) && !merged) {
            this.flushPendingLap(null)
            this.sink.crossing(o.t)
            this.crossedAt = o.t
            this.realCrossedAt = o.t
            this.pendingLap = { t: o.t, invalid: this.lapInvalid }
            this.lapInvalid = false
            this.splits = []
            this.sinceFlashback = false
            this.sector = 0
        } else if (o.sectorIndex !== this.sector) {
            // Only boundaries counted from the line: a run joined mid lap gets no splits for it.
            if (!this.sinceFlashback && o.sectorIndex === this.splits.length + 1 && o.lastSectorMs > 0) {
                const at = o.lastSectorCumulative ? o.lastSectorMs / 1000 : (this.splits[this.splits.length - 1] ?? 0) + o.lastSectorMs / 1000
                this.splits.push(at)
                this.sink.event(RAYS_EVENTS.splitTime, o.t, at)
            }
            this.sector = o.sectorIndex
        }
        if (counted) this.laps = o.completedLaps

        // After the crossing: in the crossing sample the flag already describes the new lap.
        if (o.lapValid === false) this.lapInvalid = true

        if (this.pendingLap) {
            if (this.lastLapChangedT !== null && this.lastLapChangedT >= this.pendingLap.t - CROSSING_MERGE_S) this.flushPendingLap(o.lastLapMs)
            else if (o.t - this.pendingLap.t > LAP_TIME_WAIT_S) this.flushPendingLap(null)
        }
        this.lastLapMs = o.lastLapMs
        this.prevPos = o.lapPos
        this.prevCurrentMs = o.currentLapMs
    }

    /**
     * The game rewound time (flashback): o is the first sample after it. Ends the
     * interrupted lap as invalid and re-syncs to the game's lap state; the partial lap
     * up to the next real crossing is invalid. Frame times must stay monotonic.
     */
    flashback(o: CircuitObs): void {
        if (!this.sink.recording || o.sessionKey !== this.sessionKey) {
            this.update(o)
            return
        }
        this.writeFrame(o)
        // update() writes a pending lap as soon as its lastLapMs arrives, so one still pending
        // here has no lap time yet: invalid (append-only, nothing is held back for it).
        this.flushPendingLap(null)
        // Chained flashbacks before the next real crossing extend the one invalid stretch; so does
        // a flashback right after a crossing (the completed lap keeps its time, the new lap is invalid).
        const nearCrossing = this.realCrossedAt !== null && o.t - this.realCrossedAt < FLASHBACK_NEAR_CROSSING_S
        if (!this.sinceFlashback && !nearCrossing) {
            this.sink.crossing(o.t)
            this.sink.event(RAYS_EVENTS.lapTime, o.t, 0)
        }
        this.sink.event(RAYS_EVENTS.inPits, o.t, o.inPits ? 1 : 0, true)
        this.laps = o.completedLaps
        this.sector = o.sectorIndex
        this.splits = []
        this.sinceFlashback = true
        this.prevPos = o.lapPos
        this.prevCurrentMs = o.currentLapMs
        // The game's lastLapMs after the flashback (maybe reverted) is no fresh lap time.
        this.lastLapMs = o.lastLapMs
        this.lastLapChangedT = null
        // A real crossing right after the flashback is not merged into it.
        this.crossedAt = null
        this.lapInvalid = true
        this.notLiveSince = null
        if (this.measure) {
            this.measure.prevT = o.t
            this.measure.prevPos = o.lapPos
        }
    }

    /** Source gone (game closed). */
    disconnected(): void {
        if (this.sink.recording) this.endRun()
    }

    /** Writes the frame; returns whether Lap Dist is written as the lap fraction. */
    private writeFrame(o: CircuitObs): boolean {
        // A run that started measuring stays in fractions, even if the static page fills later.
        const fraction = o.lapPos !== null && (o.splineLengthM === null || this.measure !== null)
        if (fraction) o.frame.scalars.lapDist = o.lapPos!
        this.sink.frame(o.frame)
        return fraction
    }

    private beginRun(o: CircuitObs): void {
        this.sessionKey = o.sessionKey
        this.laps = o.completedLaps
        this.lastLapMs = o.lastLapMs
        this.lastLapChangedT = null
        this.prevPos = o.lapPos
        this.prevCurrentMs = o.currentLapMs
        this.crossedAt = null
        this.realCrossedAt = null
        this.sector = o.sectorIndex
        this.splits = []
        this.sinceFlashback = false
        this.lapInvalid = false
        this.pendingLap = null
        this.notLiveSince = null
        this.measure = o.splineLengthM === null && o.lapPos !== null ? { dist: 0, pos: 0, prevT: null, prevPos: null } : null
        this.sink.begin(o.info)
        this.sink.event(RAYS_EVENTS.currentSector, o.t, 0)
        this.sink.event(RAYS_EVENTS.inPits, o.t, o.inPits ? 1 : 0, true)
    }

    /** Writes the lap time of the last crossing; without a fresh iLastTime (null) the lap counts as invalid. */
    private flushPendingLap(lapMs: number | null): void {
        const p = this.pendingLap
        if (!p) return
        this.pendingLap = null
        const official = lapMs !== null && lapMs > 0 && !p.invalid ? lapMs / 1000 : 0
        this.sink.event(RAYS_EVENTS.lapTime, p.t, official)
    }

    /** Adds the step since the last live sample while the car drives forward. */
    private measureLength(o: CircuitObs): void {
        const m = this.measure
        if (!m) return
        if (m.prevT !== null && m.prevPos !== null) {
            let step = o.lapPos! - m.prevPos
            if (step < -0.5) step += 1 // over the line
            const dt = o.t - m.prevT
            if (step > 0 && step < MAX_POS_STEP && dt > 0 && dt < 0.5) {
                m.dist += ((o.frame.scalars.speed ?? 0) / 3.6) * dt
                m.pos += step
            }
        }
        m.prevT = o.t
        m.prevPos = o.lapPos
    }

    private endRun(): void {
        this.flushPendingLap(null)
        const m = this.measure
        if (m) {
            // Lap Dist was written as a fraction of the lap: scale it, or drop it if the length stayed unknown.
            const length = m.pos >= MIN_MEASURED_LAPS ? m.dist / m.pos : null
            this.sink.end({ timing: 'official', trackLengthM: length, lapDistScale: length })
        } else this.sink.end({ timing: 'official' })
        this.measure = null
        this.sessionKey = null
    }
}
