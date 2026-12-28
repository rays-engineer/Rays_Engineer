import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { getSession, insertSession, setSetting, type Db } from '../db'
import { openTestDb } from '../db/test-db'
import { parseResultLog } from './parser'
import { RESULTS_DIR } from './parser.test'
import { compoundNames, rememberCompound } from './compounds'
import { findReplay, sessionCode } from './replays'
import { careerEntries, findPlayer, kmAt, knownPlayerNames, resultForSession, saveResultFile, sessionIdsForResult } from './store'
import { lapPositions, packagedResult, placeOnLaps } from './service'

const ME = 'Test Driver'

const db = openTestDb

function addResult(d: Db, file: string, mtimeMs = 0): void {
    const path = join(RESULTS_DIR, file)
    saveResultFile(d, { path, size: 1, mtimeMs, parserVersion: 1 }, parseResultLog(readFileSync(path, 'utf8')), null)
}

/** An LMU telemetry session as the reader stores it (samples/ file names). */
function addSession(d: Db, type: string, recordedAt: string, track = 'Circuit de Spa-Francorchamps'): number {
    const id = insertSession(d, { filePath: `${track}_${type[0]}_${recordedAt}.duckdb`, fileHash: `${type}${recordedAt}`, fileSize: 1, fileMtimeMs: 0, origin: 'lmu', game: 'lmu' })
    d.prepare(`UPDATE sessions SET status = 'parsed', track = ?, track_layout = ?, session_type = ?, recorded_at = ?, driver = ? WHERE id = ?`)
        .run(track, track, type, recordedAt, ME, id)
    return id
}

describe('result ↔ telemetry session matching', () => {
    it('matches the Spa samples by track, type and time', () => {
        const d = db()
        addResult(d, '2026_09_29_18_03_37-94P1.xml')
        addResult(d, '2026_09_29_18_13_49-61Q1.xml')
        addResult(d, '2026_05_09_21_15_13-25R1.xml')
        const p = addSession(d, 'Practice', '2026-09-29T16:02:46Z')
        const q = ['2026-09-29T16:04:01Z', '2026-09-29T16:04:20Z', '2026-09-29T16:04:37Z', '2026-09-29T16:05:27Z'].map(t => addSession(d, 'Qualify', t))
        const race = addSession(d, 'Race', '2026-09-29T16:14:46Z') // no race log in the samples
        const other = addSession(d, 'Qualify', '2026-09-29T16:05:00Z', 'Bahrain International Circuit')

        expect(resultForSession(d, getSession(d, p)!)?.sessionType).toBe('Practice')
        const rq = resultForSession(d, getSession(d, q[3]!)!)!
        expect(rq.sessionKey).toBe('Qualify')
        expect(sessionIdsForResult(d, rq)).toEqual(q)
        expect(resultForSession(d, getSession(d, race)!)).toBeNull()
        expect(resultForSession(d, getSession(d, other)!)).toBeNull()
        d.close()
    })

    it('honours the match window', () => {
        const d = db()
        addResult(d, '2026_09_29_18_13_49-61Q1.xml') // 16:03:49 – about 16:13:49
        const late = addSession(d, 'Qualify', '2026-09-29T16:17:00Z')
        expect(resultForSession(d, getSession(d, late)!)).not.toBeNull() // default ± 5 min
        setSetting(d, 'resultMatchWindowMin', 0)
        expect(resultForSession(d, getSession(d, late)!)).toBeNull()
        d.close()
    })
})

describe('the user in a result', () => {
    const r = parseResultLog(readFileSync(join(RESULTS_DIR, '2026_05_09_21_15_13-25R1.xml'), 'utf8'))

    it('finds the user online by name, never by isPlayer alone', () => {
        expect(findPlayer(r.drivers, ME, new Set())?.name).toBe(ME)
        expect(findPlayer(r.drivers, null, new Set([ME, 'Nobody']))?.name).toBe(ME)
        expect(findPlayer(r.drivers, null, new Set())).toBeNull()
    })

    it('takes the only human offline', () => {
        const off = parseResultLog(readFileSync(join(RESULTS_DIR, '2026_06_19_17_24_16-10R1.xml'), 'utf8'))
        expect(findPlayer(off.drivers, null, new Set())?.name).toBe(ME)
    })

    it('collects names from telemetry and settings', () => {
        const d = db()
        addSession(d, 'Race', '2026-01-01T00:00:00Z')
        expect([...knownPlayerNames(d, 'Settings Name')].sort()).toEqual(['Settings Name', ME])
        d.close()
    })
})

describe('career', () => {
    it('summarises each session of the user', () => {
        const d = db()
        addResult(d, '2026_05_09_21_15_13-25R1.xml')
        addResult(d, '2026_06_19_17_24_16-10R1.xml')
        const rows = careerEntries(d, new Set([ME]))
        expect(rows).toHaveLength(2)
        const race = rows.find(x => x.online)!
        expect(race).toMatchObject({ sessionType: 'Race', gridPos: 1, position: 5, fieldSize: 21, lapsCompleted: 9, penalties: 1 })
        expect(race.distanceKm).toBeCloseTo(9 * 6.9816, 1)
        expect(race.trackLimits).toBeGreaterThan(0)
        const off = rows.find(x => !x.online)!
        expect(off).toMatchObject({ finishStatus: 'DNF', penalties: 1 })
        d.close()
    })
})

describe('placing events on telemetry laps', () => {
    const laps = [{ id: 1, lapNumber: 1, startTs: 104.35, endTs: 291.42 }, { id: 2, lapNumber: 2, startTs: 291.42, endTs: 456.74 }]

    it('finds the lap and the time into it', () => {
        expect(placeOnLaps(300, laps)).toEqual({ lapId: 2, lapNumber: 2, offsetS: 300 - 291.42 })
        expect(placeOnLaps(291.42, laps)?.lapId).toBe(2)
        expect(placeOnLaps(50, laps)).toBeNull()
    })

    it('maps log positions onto telemetry laps by start time', () => {
        const result = { player: { laps: [{ startEt: 291.42, position: 7 }, { startEt: 99.7, position: 4 }] } }
        expect(lapPositions(result as never, laps)).toEqual({ 2: 7 })
    })
})

describe('replays', () => {
    it('names sessions like LMU does', () => {
        expect(sessionCode('Practice1')).toBe('P1')
        expect(sessionCode('Qualify')).toBe('Q1')
        expect(sessionCode('Race')).toBe('R1')
    })

    it('finds the replay written with the log', () => {
        const t = Date.parse('2026-11-07T13:25:08Z')
        const files = [
            { name: 'Autodromo Enzo e Dino Ferrari P1 1', path: 'a', mtimeMs: t + 1000 },
            { name: 'Autodromo Enzo e Dino Ferrari P1 2', path: 'b', mtimeMs: t + 31 * 60_000 },
            { name: 'Autodromo Enzo e Dino Ferrari R1 1', path: 'c', mtimeMs: t },
        ]
        expect(findReplay(files, t, 'Practice1')?.path).toBe('a')
        expect(findReplay(files, t, 'Qualify')).toBeNull()
        expect(findReplay(files, t + 10 * 60_000, 'Practice1')).toBeNull()
    })
})

describe('kmAt', () => {
    const laps = [
        { num: 1, startEt: 100, timeMs: 100_000 },
        { num: 2, startEt: 200, timeMs: null },
        { num: 3, startEt: 300, timeMs: 100_000 },
    ] as never
    it('counts completed laps and the share of the current one', () => {
        expect(kmAt({ laps }, 50, 5000)).toBe(0)
        expect(kmAt({ laps }, 150, 5000)).toBeCloseTo(2.5)
        expect(kmAt({ laps }, 250, 5000)).toBeCloseTo(7.5) // lap 2 has no time: its length comes from lap 3's start
        expect(kmAt({ laps }, 350, 5000)).toBeCloseTo(12.5)
    })
})

describe('result in an imported .rses', () => {
    it('reads it back from the manifest, without a replay', () => {
        const result = {
            resultId: 1, sessionType: 'Race', startedAt: '2026-01-01T00:00:00Z', replay: { name: 'x', path: 'y' },
            player: { name: 'Me', laps: 'not an array' },
            drivers: [{ name: 'Me', position: 3, laps: [{ num: 1, position: 'x', timeMs: 90_000, wear: [1, 1, 1] }] }, { name: 42 }],
            events: [{ et: 10, type: 'contact', driver: 'Me', kind: { evil: true } }, { et: 11, type: 'explode', driver: 'Me' }],
        }
        const r = packagedResult(JSON.stringify({ format: 'rses', result }))!
        expect(r).toMatchObject({ resultId: 1, replay: null, sessionType: 'Race' })
        expect(r.drivers).toHaveLength(1)
        expect(r.player).toBe(r.drivers[0]) // the checked driver, not the manifest's object
        expect(r.drivers[0]!.laps[0]).toMatchObject({ position: null, timeMs: 90_000, wear: null })
        expect(r.events).toEqual([expect.objectContaining({ type: 'contact', kind: null })])
        expect(packagedResult(JSON.stringify({ result: { ...result, sessionType: 'Party' } }))).toBeNull()
        expect(packagedResult(JSON.stringify({ format: 'rses' }))).toBeNull()
        expect(packagedResult('not json')).toBeNull()
        expect(packagedResult(null)).toBeNull()
    })
})

describe('LMU compound names', () => {
    it('come from the result logs per car, live names win', () => {
        const d = db()
        addResult(d, '2026_05_09_21_15_13-25R1.xml')
        expect(compoundNames(d, 'Logitech G Challenge #7:LGC')).toEqual({ 0: 'Medium' })
        rememberCompound(d, 'Logitech G Challenge #7:LGC', 2, 'Wet')
        rememberCompound(d, 'Logitech G Challenge #7:LGC', 2, 'Wet') // no second write
        expect(compoundNames(d, 'Logitech G Challenge #7:LGC')).toEqual({ 0: 'Medium', 2: 'Wet' })
        expect(compoundNames(d, 'Unknown car')).toEqual({})
        expect(compoundNames(d, null)).toEqual({})
        d.close()
    })
})
