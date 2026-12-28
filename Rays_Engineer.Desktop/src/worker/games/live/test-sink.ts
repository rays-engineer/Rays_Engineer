/**
 * RunSink for tracker tests: records runs with their events and checks them
 * with the shared lap segmentation, exactly as the reader would.
 */
import { RAYS_EVENTS } from '../../../shared/channels'
import { segmentLaps, type Event, type LapSegment } from '../../telemetry/segments'
import type { LiveFrame, RunInfo } from './frame'
import type { RunEnd, RunSink } from './sink'

export interface TestRun {
    info: RunInfo
    t0: number
    tEnd: number
    events: Map<string, Event[]>
    frames: LiveFrame[]
    end: RunEnd | null
}

export class TestSink implements RunSink {
    readonly runs: TestRun[] = []
    private current: TestRun | null = null
    private lastFrame: LiveFrame | null = null

    get recording(): boolean {
        return this.current !== null
    }

    frame(f: LiveFrame): void {
        // Like the writer: a frame earlier than the last one is dropped (clocks never run backwards).
        if (this.lastFrame && f.t < this.lastFrame.t) return
        this.lastFrame = f
        if (this.current) {
            this.current.frames.push(f)
            this.current.tEnd = f.t
        }
    }

    begin(info: RunInfo): void {
        const t = this.lastFrame?.t ?? 0
        this.current = { info, t0: t, tEnd: t, events: new Map(), frames: [], end: null }
        this.runs.push(this.current)
    }

    event(name: string, t: number, value: number): void {
        const list = this.current?.events.get(name) ?? []
        list.push({ ts: Math.max(t, this.current?.t0 ?? t), value })
        this.current?.events.set(name, list)
    }

    crossing(t: number): void {
        const run = this.current
        if (!run) return
        t = Math.max(t, run.t0 + 0.002)
        const cs = run.events.get(RAYS_EVENTS.currentSector) ?? []
        if ((cs[cs.length - 1]?.value ?? 1) === 1) this.event(RAYS_EVENTS.currentSector, t - 0.001, 0)
        this.event(RAYS_EVENTS.currentSector, t, 1)
    }

    end(opts: RunEnd): void {
        if (this.current) this.current.end = opts
        this.current = null
    }
}

export function lapsOf(run: TestRun): LapSegment[] {
    const ev = (n: string) => run.events.get(n) ?? []
    return segmentLaps({
        t0: run.t0,
        tEnd: run.tEnd,
        currentSector: ev(RAYS_EVENTS.currentSector),
        lapTime: ev(RAYS_EVENTS.lapTime),
        lastSector1: ev(RAYS_EVENTS.lastSector1),
        lastSector2: ev(RAYS_EVENTS.lastSector2),
        splitTime: ev(RAYS_EVENTS.splitTime),
        inPits: ev(RAYS_EVENTS.inPits),
    })
}
