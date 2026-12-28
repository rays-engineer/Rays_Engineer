import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { readChannelTraces, readLapConditions, readLapTrace, readRecordingSession } from '../../telemetry/reader'
import { RecordingWriter } from './writer'

const dirs: string[] = []
afterAll(async () => { for (const d of dirs) await rm(d, { recursive: true, force: true }) })

async function tmpFile(name: string): Promise<string> {
    const d = await mkdtemp(join(tmpdir(), 'rays-writer-'))
    dirs.push(d)
    return join(d, name)
}

/** A 400 m circle at a steady 72 km/h (20 m/s), driven three times, starting 5 s after the recording start. */
async function writeCircleRecording(path: string): Promise<void> {
    const w = await RecordingWriter.create(path, 50)
    const L = 400
    const r = L / (2 * Math.PI)
    const t0 = 1000 // source clock
    const lapS = L / 20
    const start = 5
    w.frame({ t: t0, scalars: { speed: 0 }, wheels: {}, gear: 0 })
    w.event('Current Sector', t0, 0)
    for (let k = 1; k <= Math.round((start + 3 * lapS + 3) * 120); k++) {
        const t = k / 120
        const moving = t >= start
        const d = moving ? (t - start) * 20 : 0
        const a = (d / r) % (2 * Math.PI)
        w.frame({
            t: t0 + t,
            scalars: { speed: moving ? 72 : 0, throttle: 80, brake: 0, steer: 10, gLat: 1, lapDist: d % L, posX: r * Math.sin(a), posY: r * Math.cos(a) },
            wheels: { wheelSpeed: [20, 20, 20, 20] },
            gear: moving ? 3 : 0,
        })
    }
    for (let lap = 0; lap <= 3; lap++) {
        const t = t0 + start + lap * lapS
        w.crossing(t)
        if (lap > 0) w.event('Lap Time', t, lap === 2 ? 0 : lapS)
    }
    await w.finish({ Game: 'acc', TrackName: 'Circle', TrackLayout: 'Circle', CarName: 'Test Car', SessionType: 'Practice', TrackLength: String(L) })
}

describe('RecordingWriter', () => {
    it('writes a recording the reader segments into laps', async () => {
        const path = await tmpFile('circle.duckdb')
        await writeCircleRecording(path)
        const rec = await readRecordingSession(path)
        expect(rec.game).toBe('acc')
        expect(rec.track).toBe('Circle')
        expect(rec.t0).toBe(0)
        expect(rec.trackLengthM).toBe(400)
        expect(rec.channels.map(c => c.name)).toEqual(expect.arrayContaining(['Speed', 'Throttle', 'Pos X', 'Wheel Speed']))
        expect(rec.channels.map(c => c.name)).not.toContain('Tyre Temp') // never delivered → dropped
        const laps = rec.laps.filter(l => l.kind === 'lap')
        expect(laps).toHaveLength(3)
        expect(laps.map(l => l.lapTimeMs)).toEqual([20_000, 20_000, 20_000])
        expect(laps.map(l => l.isValid)).toEqual([true, false, true])
        expect(laps[0]!.startTs).toBeCloseTo(5, 5)

        const trace = await readLapTrace(path, rec, laps[0]!, 10)
        expect(trace.speed[50]).toBeCloseTo(72, 3)
        expect(trace.throttle[50]).toBeCloseTo(0.8, 3)
        expect(trace.gear?.[50]).toBe(3)
        expect(trace.distM![100]).toBeCloseTo(200, 0)
        // Positions lie on the circle.
        const rr = Math.hypot(trace.posX![70]!, trace.posY![70]!)
        expect(rr).toBeCloseTo(400 / (2 * Math.PI), 0)
    })

    it('scales a Lap Dist written as a fraction of the lap, or drops it', async () => {
        const write = async (path: string, scale: number | null) => {
            const w = await RecordingWriter.create(path, 50)
            for (let k = 0; k <= 50 * 30; k++) w.frame({ t: k / 50, scalars: { speed: 100, lapDist: (k / 50 / 30) % 1 }, wheels: {} })
            await w.finish({ Game: 'acc', TrackName: 'X', TrackLayout: 'X', CarName: 'Y' }, scale)
        }
        const scaled = await tmpFile('scaled.duckdb')
        await write(scaled, 4000)
        const rec = await readRecordingSession(scaled)
        expect(rec.channels.map(c => c.name)).toContain('Lap Dist')
        expect(rec.trackLengthM).toBeGreaterThan(3900) // from the largest Lap Dist without TrackLength
        const dropped = await tmpFile('dropped.duckdb')
        await write(dropped, null)
        expect((await readRecordingSession(dropped)).channels.map(c => c.name)).not.toContain('Lap Dist')
    })

    it('records extra channels and drops the ones that stay 0', async () => {
        const path = await tmpFile('extra.duckdb')
        const extra = [
            { name: 'ERS Power Level', unit: '', wheels: false },
            { name: 'KERS Charge', unit: '', wheels: false },
            { name: 'Tyre Wear', unit: '', wheels: true },
            { name: 'Speed', unit: 'x', wheels: false }, // a normalised channel's name: ignored
        ]
        const w = await RecordingWriter.create(path, 50, {}, extra)
        for (let k = 0; k <= 50 * 10; k++) {
            w.frame({
                t: k / 50,
                scalars: { speed: 100 },
                wheels: {},
                extra: { 'ERS Power Level': k < 250 ? 1 : 3, 'KERS Charge': 0, 'Tyre Wear': [1, 2, 3, 4], Speed: 5 },
            })
        }
        await w.finish({ Game: 'ac', TrackName: 'X', TrackLayout: 'X', CarName: 'Y' })
        const rec = await readRecordingSession(path)
        const names = rec.channels.map(c => c.name)
        expect(names).toEqual(expect.arrayContaining(['ERS Power Level', 'Tyre Wear']))
        expect(names).not.toContain('KERS Charge')
        expect(rec.channels.find(c => c.name === 'Tyre Wear')!.wheels).toBe(true)
        const traces = await readChannelTraces(path, rec, { startTs: 0, endTs: 10 }, 10, ['ERS Power Level', 'Tyre Wear', 'Speed'])
        expect(traces.get('ERS Power Level')![0]![20]).toBe(1)
        expect(traces.get('ERS Power Level')![0]![80]).toBe(3)
        expect(traces.get('Tyre Wear')!.map(a => a[50])).toEqual([1, 2, 3, 4])
        expect(traces.get('Speed')![0]![50]).toBeCloseTo(100, 3)
    })

    it('records the tyre compound per lap and the tyre condition', async () => {
        const path = await tmpFile('tyres.duckdb')
        const w = await RecordingWriter.create(path, 50, {}, [{ name: 'Tyre Wear', unit: '', wheels: true }, { name: 'Current Tyre Set', unit: '', wheels: false }])
        for (let k = 0; k <= 50 * 40; k++) {
            const t = k / 50
            w.frame({
                t, scalars: { speed: 100 }, wheels: {},
                compound: t < 20 ? 'Dry' : 'Wet',
                extra: { 'Tyre Wear': t < 20 ? [99.5, 99.5, 99.7, 99.7] : [100, 100, 100, 100], 'Current Tyre Set': t < 20 ? 2 : 5 },
            })
        }
        await w.finish({ Game: 'acc', TrackName: 'X', TrackLayout: 'X', CarName: 'Y' })
        const rec = await readRecordingSession(path)
        expect(JSON.parse(rec.meta['TyreCompounds']!)).toEqual(['Dry', 'Wet'])
        const first = await readLapConditions(path, rec, { startTs: 1, endTs: 19 })
        expect(first.tyreCompound).toBe('Dry · set 2')
        expect(first.tyreWearPct).toBeCloseTo(99.6, 2)
        const second = await readLapConditions(path, rec, { startTs: 21, endTs: 39 })
        expect(second.tyreCompound).toBe('Wet · set 5')
        expect(second.tyreWearPct).toBeCloseTo(100, 2)
    })
})
