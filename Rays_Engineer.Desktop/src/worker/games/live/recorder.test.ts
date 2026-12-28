import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { LapRow, SessionRow } from '../../../shared/types'
import { analyseLaps } from '../../analysis-service'
import { writeLapRecording } from '../../packages'
import { readLapTrace, readRecordingSession } from '../../telemetry/reader'
import { CircuitTracker, type CircuitObs } from '../kunos/circuit'
import { IN_PROGRESS_DIR, LiveRecorder } from './recorder'

const dirs: string[] = []
afterAll(async () => { for (const d of dirs) await rm(d, { recursive: true, force: true }) })

const L = 1500
const SPEED_KMH = 120
const LAP_S = L / (SPEED_KMH / 3.6) // 45 s

/**
 * ACC on a 1500 m circle at a steady 120 km/h: the car starts 10 % before the line, then
 * drives `laps` laps. ACC leaves trackSplineLength at 0, so the tracker measures the length.
 */
function* accSession(laps: number, t0 = 1000): Generator<CircuitObs> {
    const r = L / (2 * Math.PI)
    const info = { track: 'Circle', trackLayout: null, car: 'Test Car', driver: null, sessionType: 'Practice', trackLengthM: null }
    for (let k = 0; k <= ((0.1 + laps) * LAP_S + 3) * 60; k++) {
        const t = k / 60
        const d = 0.9 * L + t * (SPEED_KMH / 3.6) // distance along the lap since the lap start of the out lap
        const completed = Math.floor(d / L)
        const lapPos = (d % L) / L
        const a = lapPos * 2 * Math.PI
        yield {
            t: t0 + t,
            live: true,
            paused: false,
            frame: { t: t0 + t, scalars: { speed: SPEED_KMH, throttle: 100, posX: r * Math.sin(a), posY: r * Math.cos(a) }, wheels: {}, gear: 4 },
            sessionKey: 'circle',
            info,
            completedLaps: completed,
            lastLapMs: completed >= 2 ? Math.round(LAP_S * 1000) : 0,
            currentLapMs: lapPos * LAP_S * 1000,
            lapPos,
            splineLengthM: null,
            lapValid: true,
            sectorIndex: 0,
            lastSectorMs: 0,
            inPits: false,
        }
    }
}

async function recorderIn(): Promise<{ dir: string; rec: LiveRecorder; saved: string[] }> {
    const dir = await mkdtemp(join(tmpdir(), 'rays-rec-'))
    dirs.push(dir)
    const saved: string[] = []
    const rec = new LiveRecorder('acc', dir, 50, { statusChanged: () => {}, runSaved: p => saved.push(p) })
    await rec.start()
    return { dir, rec, saved }
}

describe('LiveRecorder', () => {
    it('turns an ACC session into a recording the reader understands, with the measured lap length', async () => {
        const { dir, rec, saved } = await recorderIn()
        const tracker = new CircuitTracker(rec)
        for (const o of accSession(2)) tracker.update(o)
        tracker.disconnected()
        await rec.stop()
        expect(saved).toHaveLength(1)
        expect(await readdir(join(dir, IN_PROGRESS_DIR))).toEqual([])

        const session = await readRecordingSession(saved[0]!)
        expect(session.game).toBe('acc')
        expect(session.track).toBe('Circle')
        expect(Math.abs(session.trackLengthM! - L)).toBeLessThan(5)
        expect(session.timing).toBe('official')
        const laps = session.laps.filter(l => l.kind === 'lap')
        expect(laps).toHaveLength(2)
        expect(laps[0]!.lapTimeMs).toBe(45_000)
        expect(laps[0]!.isValid).toBe(true)

        const trace = await readLapTrace(saved[0]!, session, laps[0]!, 10)
        expect(trace.throttle[100]).toBeCloseTo(1, 5)
        expect(trace.speed[100]).toBeCloseTo(120, 3) // 33.3 m/s
        // Lap Dist in metres (written as the lap fraction, scaled at the end of the run).
        expect(trace.distM![200]).toBeCloseTo(200 / 10 * (SPEED_KMH / 3.6), -1)
        expect(trace.distM![trace.count - 1]).toBeGreaterThan(1450)
        expect(trace.posX![200]).toBeGreaterThan(0)

        // The analysis runs on it: distance grid, map from Pos X/Y, delta against itself.
        const lap = { id: 1, sessionId: 1, lapNumber: 1, kind: 'lap', lapTimeMs: laps[0]!.lapTimeMs, isValid: true, startTs: laps[0]!.startTs, endTs: laps[0]!.endTs } as LapRow
        const row = { id: 1, game: 'acc', track: session.track, trackLayout: session.trackLayout, fileHash: 'x', sessionType: 'Practice', packageFormat: null } as SessionRow
        const result = await analyseLaps([{ lap, session: row, path: saved[0]! }], 1)
        expect(Math.abs(result.trackLengthM! - L)).toBeLessThan(5)
        expect(result.laps[0]!.mapX.some(v => v !== 0)).toBe(true)
        expect(result.laps[0]!.distM.length).toBeGreaterThan(700)

        // A single-lap export cuts the window; the recording start moves with it.
        const rlap = join(dir, 'lap.duckdb')
        await writeLapRecording(saved[0]!, laps[0]!, rlap)
        const cut = await readRecordingSession(rlap)
        expect(cut.t0).toBeGreaterThan(0)
        const cutLaps = cut.laps.filter(l => l.kind === 'lap')
        expect(cutLaps.map(l => l.lapTimeMs)).toEqual([laps[0]!.lapTimeMs])
        expect(cutLaps[0]!.startTs).toBeCloseTo(laps[0]!.startTs, 3)
    })

    it('does not keep runs shorter than 20 s', async () => {
        const { dir, rec, saved } = await recorderIn()
        const tracker = new CircuitTracker(rec)
        for (const o of [...accSession(1)].slice(0, 10 * 60)) tracker.update(o)
        tracker.disconnected()
        await rec.stop()
        expect(saved).toHaveLength(0)
        expect((await readdir(dir)).filter(f => f.endsWith('.duckdb'))).toEqual([])
    })
})
