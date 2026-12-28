import { describe, expect, it } from 'vitest'
import { DEFAULT_FEEDBACK_SETTINGS, type FeedbackEvent, type FeedbackSettings } from '../../shared/feedback'
import { CircuitTracker, type CircuitObs } from '../games/kunos/circuit'
import { AcrStageTracker } from '../games/kunos/acr'
import type { LiveFrame, RunInfo } from '../games/live/frame'
import { TestSink, lapsOf } from '../games/live/test-sink'
import { FeedbackEngine, type ComparisonSource } from './engine'
import { acHotlap, acrStage } from './fixtures'
import { LiveFeedback } from './live-feedback'
import { FeedbackTap, type CompletedRun, type TapListener } from './tap'
import { TemplateFeedbackGenerator } from './templates'

const NO_INDEX: ComparisonSource = { bestEntry: async () => null, previousTime: () => null }
const ON: FeedbackSettings = { ...DEFAULT_FEEDBACK_SETTINGS, enabled: true }

class Recorder implements TapListener {
    laps: CompletedRun[] = []
    stages: CompletedRun[] = []
    starts = 0
    frame(): void {}
    runStarted(): void {}
    lapCompleted(l: CompletedRun): void { this.laps.push(l) }
    stageStarted(): void { this.starts++ }
    stageCompleted(s: CompletedRun): void { this.stages.push(s) }
}

/** Replays observations; lets queued analyses finish now and then, as the real event loop would. */
async function replay<T>(items: T[], update: (x: T) => void, fb: LiveFeedback | null, clock?: (x: T) => void): Promise<void> {
    for (let i = 0; i < items.length; i++) {
        clock?.(items[i]!)
        update(items[i]!)
        if (fb && i % 20 === 0) await fb.idle()
    }
    await fb?.idle()
}

describe('lap end on a circuit (AC capture, samples/ac)', () => {
    const obs = acHotlap()

    it('passes everything on to the recorder unchanged', () => {
        const plain = new TestSink()
        const tapped = new TestSink()
        const a = new CircuitTracker(plain)
        const b = new CircuitTracker(new FeedbackTap(tapped, 'circuit', new Recorder(), () => true))
        for (const o of obs) { a.update(o); b.update(o) }
        expect(lapsOf(tapped.runs[0]!)).toEqual(lapsOf(plain.runs[0]!))
        expect(tapped.runs[0]!.frames.length).toBe(plain.runs[0]!.frames.length)
    })

    it('triggers for valid laps only: not the out-lap, not the 4 laps AC rejected', () => {
        const r = new Recorder()
        const tr = new CircuitTracker(new FeedbackTap(new TestSink(), 'circuit', r, () => true))
        for (const o of obs) tr.update(o)
        expect(r.laps.map(l => l.timeS)).toEqual([40.138, 38.984, 38.821])
        expect(r.laps.map(l => l.number)).toEqual([1, 2, 7])
        expect(r.laps[0]!.splits).toHaveLength(1) // 2 sectors
        for (const l of r.laps) expect(l.endT - l.startT).toBeCloseTo(l.timeS, 0)
    })

    it('does nothing while switched off', () => {
        const r = new Recorder()
        const tr = new CircuitTracker(new FeedbackTap(new TestSink(), 'circuit', r, () => false))
        for (const o of obs) tr.update(o)
        expect(r.laps).toEqual([])
    })

    it('analyses a lap well within 2 s and announces it on the next straight', async () => {
        const r = new Recorder()
        const tr = new CircuitTracker(new FeedbackTap(new TestSink(), 'circuit', r, () => true))
        for (const o of obs) tr.update(o)
        const engine = new FeedbackEngine('ac', NO_INDEX)
        const gen = new TemplateFeedbackGenerator({ language: 'de', verbosity: 'normal' }, () => 0)
        const t0 = performance.now()
        const first = await engine.lap(r.laps[0]!, gen)
        const second = await engine.lap(r.laps[1]!, gen)
        expect((performance.now() - t0) / 2).toBeLessThan(2000)
        expect(engine.lastSkipped).toBeNull()
        expect(first!.summary.isPersonalBest).toBe(true)
        expect(first!.summary.deltaToBest).toBeNull()
        expect(first!.text).toBe('Erste gezeitete Runde: 40 Komma 1.')
        expect(second!.summary.isPersonalBest).toBe(true)
        expect(second!.summary.deltaToBest).toBeCloseTo(38.984 - 40.138, 3)
        expect(second!.summary.lapTime).toBeCloseTo(38.984, 3)
        expect(second!.summary.sectors).toHaveLength(2)
        expect(second!.text).toMatch(/^Neue Bestzeit, 38 Komma 9|^Neue Bestzeit, 39 Komma 0/)

        // live: messages are released on track, shortly after the line where a straight allows
        let now = 0
        const said: { t: number; e: FeedbackEvent }[] = []
        const fb = new LiveFeedback('ac', NO_INDEX, ON, e => said.push({ t: now, e }))
        const live = new CircuitTracker(fb.wrap(new TestSink()))
        await replay(obs, o => live.update(o), fb, o => { now = o.t })
        const msgs = said.filter(s => s.e.type === 'say')
        expect(msgs.length).toBeGreaterThanOrEqual(2)
        expect(msgs[0]!.t).toBeGreaterThan(87.7)       // lap 1 ends at 87.7 s
        expect(msgs[0]!.t).toBeLessThan(87.7 + 15)     // …announced on the next straight
        expect(msgs.every(m => m.e.type === 'say' && m.e.message.kind === 'lap')).toBe(true)
    })
})

/**
 * A synthetic session at 20 Hz on a 1 km lap: lap k takes 30 s. `pitLap` drives into the pits at its end
 * (in-lap) and out again at the start of the next (out-lap); `gapLap` loses 3 s of telemetry.
 */
function* circuit(opts: { laps: number; pitLap?: number; gapLap?: number; noLength?: boolean }): Generator<CircuitObs> {
    const lapS = 30
    const info: RunInfo = { track: 'test', trackLayout: null, car: 'car', driver: null, sessionType: 'Practice', trackLengthM: opts.noLength ? null : 1000 }
    let lastLapMs = 0
    for (let k = 0; k <= (opts.laps + 0.5) * lapS * 20; k++) {
        const t = k / 20 + 5 // the run joins 5 s into the out-lap
        const lapPos = ((t / lapS) % 1)
        const completed = Math.floor(t / lapS)
        const lap = completed // lap index currently driven (0 = out-lap)
        if (completed >= 1) lastLapMs = lapS * 1000 + completed
        if (opts.gapLap === lap && lapPos > 0.4 && lapPos < 0.5) continue // telemetry gap of 3 s
        const speed = 120 - 60 * Math.exp(-(((lapPos - 0.5) * 10) ** 2))
        const frame: LiveFrame = {
            t,
            scalars: {
                speed, throttle: lapPos > 0.42 && lapPos < 0.5 ? 0 : 100, brake: lapPos > 0.4 && lapPos < 0.47 ? 80 : 0,
                steer: lapPos > 0.45 && lapPos < 0.55 ? 30 : 0, lapDist: lapPos * 1000, posX: Math.cos(lapPos * 2 * Math.PI) * 160, posY: Math.sin(lapPos * 2 * Math.PI) * 160,
                gLat: lapPos > 0.45 && lapPos < 0.55 ? 1.2 : 0,
            },
            wheels: {},
            gear: 3,
        }
        yield {
            t, live: true, paused: false, frame, sessionKey: 'k', info, completedLaps: completed, lastLapMs, currentLapMs: lapPos * lapS * 1000,
            lapPos, splineLengthM: opts.noLength ? null : 1000, lapValid: true, sectorIndex: lapPos < 0.5 ? 0 : 1, lastSectorMs: (lapS / 2) * 1000,
            inPits: (opts.pitLap === lap && lapPos > 0.85) || (opts.pitLap !== undefined && lap === opts.pitLap + 1 && lapPos < 0.1),
        }
    }
}

describe('lap end on a circuit (synthetic)', () => {
    it('skips the out-lap, the in-lap and the out-lap from the pits', () => {
        const r = new Recorder()
        const tr = new CircuitTracker(new FeedbackTap(new TestSink(), 'circuit', r, () => true))
        for (const o of circuit({ laps: 5, pitLap: 2 })) tr.update(o)
        expect(r.laps.map(l => l.number)).toEqual([1, 4])
    })

    it('does not analyse a lap with a gap in the telemetry', async () => {
        const r = new Recorder()
        const tr = new CircuitTracker(new FeedbackTap(new TestSink(), 'circuit', r, () => true))
        for (const o of circuit({ laps: 3, gapLap: 2 })) tr.update(o)
        const engine = new FeedbackEngine('ac', NO_INDEX)
        const gen = new TemplateFeedbackGenerator({ language: 'en', verbosity: 'normal' })
        expect(await engine.lap(r.laps.find(l => l.number === 1)!, gen)).not.toBeNull()
        expect(await engine.lap(r.laps.find(l => l.number === 2)!, gen)).toBeNull()
        expect(engine.lastSkipped).toBe('gap in the samples')
    })

    it('analyses laps without a track length (ACC: Lap Dist as the lap fraction)', async () => {
        const r = new Recorder()
        const tr = new CircuitTracker(new FeedbackTap(new TestSink(), 'circuit', r, () => true))
        for (const o of circuit({ laps: 3, noLength: true })) tr.update(o)
        expect(Math.max(...r.laps[0]!.frames.map(f => f.scalars.lapDist ?? 0))).toBeLessThanOrEqual(1)
        const engine = new FeedbackEngine('acc', NO_INDEX)
        const gen = new TemplateFeedbackGenerator({ language: 'en', verbosity: 'normal' })
        const res = await engine.lap(r.laps[0]!, gen)
        expect(engine.lastSkipped).toBeNull()
        expect(res?.text).toBeTruthy()
        // metres driven over the lap (the speed dips in the corner, so a bit under the nominal 1 km)
        expect(engine.lapDistScale).toBeGreaterThan(850)
        expect(engine.lapDistScale).toBeLessThan(1050)
        expect(res!.lap.distM[res!.lap.distM.length - 1]).toBeGreaterThan(800)
    })
})

describe('stage end in rally (AC Rally capture, samples/acr)', () => {
    const stage = acrStage()
    const finish = stage.findIndex(o => o.t > 228)

    it('triggers once at the finish with the official time', () => {
        const r = new Recorder()
        const tr = new AcrStageTracker(new FeedbackTap(new TestSink(), 'stage', r, () => true))
        for (const o of stage) tr.update(o)
        tr.disconnected()
        expect(r.starts).toBe(1)
        expect(r.stages).toHaveLength(1)
        expect(r.stages[0]!.timeS).toBeCloseTo(166.562, 2)
    })

    it('does not trigger for a run abandoned mid-stage', () => {
        const r = new Recorder()
        const tr = new AcrStageTracker(new FeedbackTap(new TestSink(), 'stage', r, () => true))
        for (const o of stage.slice(0, stage.findIndex(o => o.t > 150))) tr.update(o)
        tr.disconnected()
        expect(r.stages).toEqual([])
    })

    // A clean stage's debrief is covered by templates.test.ts; this capture has a 1.8 s hole in
    // the samples at the reset (213.9 s), so the stage is recognised but not analysed.
    it('stays silent on a stage with a gap in the samples; the next stage start still cancels', async () => {
        const said: FeedbackEvent[] = []
        const fb = new LiveFeedback('acr', { bestEntry: async () => null, previousTime: () => 170.2 }, ON, e => said.push(e))
        const tr = new AcrStageTracker(fb.wrap(new TestSink()))
        await replay(stage, o => tr.update(o), fb)
        tr.disconnected()
        await fb.idle()
        expect(said.map(e => e.type)).toEqual(['cancel'])
        expect(fb.lastSkipped).toBe('gap in the samples')

        // the same stage again: its start cancels whatever is still being said
        await replay(stage.slice(0, finish), o => tr.update(o), fb)
        expect(said.map(e => e.type)).toEqual(['cancel', 'cancel'])
    })
})
