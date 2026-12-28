/**
 * When to speak on a circuit: not straight after the line if a braking zone follows, but on the
 * next straight long enough for the announcement. Straights come from the lap just driven (no
 * brake, full throttle); the car's position from its live lap distance.
 */
import type { LapAnalysis } from '../../shared/analysis'

/** Words per second of the voices (≈ 150 words a minute) plus a little margin. */
const WORDS_PER_S = 2.5
const MARGIN_S = 0.5
const MIN_WINDOW_S = 2
/**
 * Straight time needed to start: the first sentence carries the news, so a straight that takes the
 * first few seconds is enough — waiting for one that fits a whole debrief would mean a lap of silence.
 */
const START_NEED_S = 4

export interface QuietWindow {
    fromM: number
    toM: number
    /** Seconds the window takes at the lap's speed. */
    durationS: number
}

export function speakingTimeS(text: string): number {
    return text.trim().split(/\s+/).filter(Boolean).length / WORDS_PER_S + MARGIN_S
}

/** Stretches of a lap without brake and with (almost) full throttle, at least MIN_WINDOW_S long. */
export function quietWindows(lap: Pick<LapAnalysis, 'stepM' | 'timeMs' | 'brake' | 'throttle'>): QuietWindow[] {
    const out: QuietWindow[] = []
    let from = -1
    const n = lap.timeMs.length
    for (let i = 0; i <= n; i++) {
        const quiet = i < n && lap.brake[i]! < 0.05 && lap.throttle[i]! > 0.9
        if (quiet && from < 0) from = i
        if (!quiet && from >= 0) {
            const durationS = (lap.timeMs[i - 1]! - lap.timeMs[from]!) / 1000
            if (durationS >= MIN_WINDOW_S) out.push({ fromM: from * lap.stepM, toM: (i - 1) * lap.stepM, durationS })
            from = -1
        }
    }
    return out
}

interface Pending<M> {
    message: M
    needS: number
    windows: QuietWindow[]
    /** Seconds per metre in each window (to estimate the time left from a position). */
    pace: number[]
    lapLengthM: number
    /** Distance driven since it was offered; it is dropped after a full lap. */
    travelledM: number
    lastM: number | null
}

export class SpeechGate<M> {
    private pending: Pending<M> | null = null

    /** Queues `message`; a message still waiting is replaced (it is a lap old by now). */
    offer(message: M, text: string, windows: QuietWindow[], lapLengthM: number): void {
        this.pending = {
            message,
            needS: Math.min(START_NEED_S, speakingTimeS(text)),
            windows,
            pace: windows.map(w => w.durationS / Math.max(1, w.toM - w.fromM)),
            lapLengthM,
            travelledM: 0,
            lastM: null,
        }
    }

    clear(): void {
        this.pending = null
    }

    get waiting(): boolean {
        return this.pending !== null
    }

    /**
     * The car is at lap distance `m` (null = unknown): returns the message when it may be spoken now.
     * Spoken where the rest of a straight is long enough; if no straight of the lap is, at the start of
     * the longest one; without a position or straights at once. Dropped after a full lap of waiting.
     */
    position(m: number | null): M | null {
        const p = this.pending
        if (!p) return null
        if (m === null || !p.windows.length) return this.release()
        if (p.lastM !== null) {
            const step = m - p.lastM
            // across the line the distance restarts
            p.travelledM += step < -p.lapLengthM / 2 ? step + p.lapLengthM : Math.max(0, step)
        }
        p.lastM = m
        if (p.travelledM > p.lapLengthM) { this.pending = null; return null }

        const fits = p.windows.some(w => w.durationS >= p.needS)
        for (let k = 0; k < p.windows.length; k++) {
            const w = p.windows[k]!
            if (m < w.fromM || m > w.toM) continue
            const leftS = (w.toM - m) * p.pace[k]!
            if (leftS >= p.needS) return this.release()
            if (!fits && w === longest(p.windows) && m - w.fromM < 50) return this.release()
        }
        return null
    }

    private release(): M {
        const m = this.pending!.message
        this.pending = null
        return m
    }
}

function longest(ws: QuietWindow[]): QuietWindow {
    return ws.reduce((a, b) => (b.durationS > a.durationS ? b : a))
}
