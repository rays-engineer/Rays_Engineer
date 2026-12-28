/**
 * Takes the game's pauses out of the time axis of what a tracker writes: frames, events and
 * crossings get the time the game ran (the source's clock minus pauses). The game's own lap /
 * stage times exclude pauses, so the traces must too, or a pause shows up as time lost in the
 * delta. Trackers keep the source's clock (they end runs after long breaks).
 */
import type { LiveFrame, RunInfo } from './frame'
import type { RunEnd, RunSink } from './sink'

export class PauseClock implements RunSink {
    /** Pauses that have ended, oldest first. */
    private readonly pauses: { from: number; to: number }[] = []
    private openFrom: number | null = null

    constructor(private readonly sink: RunSink) {}

    get recording(): boolean {
        return this.sink.recording
    }

    /** The game stands still since `t`: frames are dropped until resume(). */
    pauseFrom(t: number): void {
        this.openFrom ??= t
    }

    /** The game runs again at `t`. */
    resume(t: number): void {
        if (this.openFrom === null) return
        if (t > this.openFrom) this.pauses.push({ from: this.openFrom, to: t })
        this.openFrom = null
    }

    /** Source time → time the game ran; a time inside a pause maps to the pause's start. */
    map(t: number): number {
        let off = 0
        for (const p of this.pauses) {
            if (t >= p.to) off += p.to - p.from
            else if (t > p.from) return p.from - off
            else break
        }
        if (this.openFrom !== null && t > this.openFrom) return this.openFrom - off
        return t - off
    }

    frame(f: LiveFrame): void {
        if (this.openFrom !== null) return
        this.sink.frame({ ...f, t: this.map(f.t) })
    }

    begin(info: RunInfo): void {
        this.sink.begin(info)
    }

    event(name: string, t: number, value: number, onChange?: boolean): void {
        this.sink.event(name, this.map(t), value, onChange)
    }

    crossing(t: number): void {
        this.sink.crossing(this.map(t))
    }

    end(opts: RunEnd): void {
        this.sink.end(opts)
    }
}
