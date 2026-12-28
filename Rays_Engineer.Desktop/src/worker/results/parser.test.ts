import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ResultEvent } from '../../shared/results'
import { involves, mergeContacts, parseResultLog } from './parser'
import { decodeEntities, parseXml } from './xml'

export const RESULTS_DIR = join(__dirname, '..', '..', '..', '..', 'samples', 'results')
const load = (f: string) => parseResultLog(readFileSync(join(RESULTS_DIR, f), 'utf8'))
const ME = 'Test Driver'

describe('result log parser', () => {
    it('reads an online race: result, laps per driver, slots', () => {
        const r = load('2026_05_09_21_15_13-25R1.xml')
        expect(r.setting).toBe('Multiplayer')
        expect(r.sessionType).toBe('Race')
        expect(r.sessionKey).toBe('Race')
        expect(r.trackVenue).toBe('Circuit de Spa-Francorchamps')
        expect(r.trackLengthM).toBeCloseTo(6981.6)
        expect(r.startedAt).toBe(new Date(1778352650 * 1000).toISOString())
        expect(r.minutes).toBe(20)
        expect(r.drivers[0]!.position).toBe(1)
        expect(r.drivers.every(d => d.isHuman)).toBe(true) // online: isPlayer marks every human

        const me = r.drivers.find(d => d.name === ME)!
        expect(me).toMatchObject({ slot: 14, gridPos: 1, position: 5, classPosition: 5, lapsCompleted: 9, pitstops: 0, bestLapMs: 141929, carClass: 'GT3' })
        expect(me.vehName).toBe('Logitech G Challenge #7:LGC')
        expect(me.laps).toHaveLength(9)
        expect(me.laps[0]).toMatchObject({ num: 1, position: 2, startEt: 119.3025, timeMs: 147353, compound: 'Medium', compoundIndex: 0, pit: false })
        expect(me.laps[0]!.sectorsMs).toEqual([42180, 65163, 40010])
        expect(me.laps[0]!.wear).toEqual([0.965, 0.969, 0.961, 0.965])
        expect(me.laps[2]!.timeMs).toBeNull() // --.----
        expect(me.laps[2]!.sectorsMs[2]).toBeNull()
    })

    it('merges both reports of a contact and drops duplicate track-limit entries', () => {
        const r = load('2026_05_09_21_15_13-25R1.xml')
        const first = r.events.find(e => e.type === 'contact' && involves(e, ME))!
        expect(first).toMatchObject({ et: 164.8, driver: ME, other: 'Driver 38', otherIsCar: true, impact: 249.11 })
        expect(r.events.filter(e => e.type === 'contact' && e.et >= 164.8 && e.et <= 164.9)).toHaveLength(1)

        const object = r.events.find(e => e.type === 'contact' && !e.otherIsCar)!
        expect(object).toMatchObject({ driver: 'Driver 38', other: 'Immovable', impact: 635.36 })

        const repeated = r.events.filter(e => e.type === 'track-limits' && e.driver === 'Driver 44' && e.et === 135.9)
        expect(repeated).toHaveLength(1)
        const warnings = r.events.filter(e => e.type === 'track-limits' && e.driver === ME && e.kind === 'Warning')
        expect(warnings.map(e => e.et)).toContain(536.6)

        const penalty = r.events.find(e => e.type === 'penalty')!
        expect(penalty).toMatchObject({ driver: 'Driver 56', kind: 'Drive Thru', reason: 'Speeding', et: 119.3 })
        expect(r.events.some(e => e.type === 'contact' && e.et < 100)).toBe(false) // first contact at 107.9 …
        expect(r.events.find(e => e.type === 'contact')!.et).toBe(107.9)
    })

    it('uses the same clock as the telemetry (Spa qualifying sample)', () => {
        const r = load('2026_09_29_18_13_49-61Q1.xml')
        expect(r.sessionType).toBe('Qualify')
        expect(r.startedAt).toBe('2026-09-29T16:03:49.000Z')
        const me = r.drivers.find(d => d.name === ME)!
        const lap3 = me.laps.find(l => l.num === 3)!
        // samples/Circuit de Spa-Francorchamps_Q_2026-09-29T16_05_27Z.duckdb: crossing at 291.42, "Lap Time" 165.3161 at 456.74
        expect(lap3.startEt).toBeCloseTo(291.42)
        expect(lap3.timeMs).toBe(165316)
        expect(Date.parse(r.endedAt)).toBeGreaterThan(Date.parse('2026-09-29T16:05:27Z'))
    })

    it('reads an offline race weekend: penalty, damage, DNF', () => {
        const r = load('2026_06_19_17_24_16-10R1.xml')
        expect(r.setting).toBe('Race Weekend')
        expect(r.drivers.filter(d => d.isHuman).map(d => d.name)).toEqual([ME])
        const me = r.drivers.find(d => d.name === ME)!
        expect(me).toMatchObject({ slot: 0, position: 19, finishStatus: 'DNF', dnfReason: 'Suspension', pitstops: 1, bestLapMs: 143581 })
        expect(r.events.find(e => e.type === 'penalty' && e.driver === ME)).toMatchObject({ kind: 'Stop/Go', reason: 'Track Limits', et: 752.5 })
        expect(r.events.filter(e => e.type === 'damage' && e.driver === ME).map(e => e.kind)).toEqual(['suspension', 'suspension'])
    })

    it('reads a disqualification', () => {
        const r = load('2026_04_10_20_58_08-04R1.xml')
        const me = r.drivers.find(d => d.name === ME)!
        expect(me.finishStatus).toBe('DQ')
        expect(r.events.find(e => e.type === 'penalty' && e.driver === ME)).toMatchObject({ kind: 'Disqualify', et: 382.9 })
    })

    it('rejects other XML', () => {
        expect(() => parseResultLog('<?xml version="1.0"?><foo></foo>')).toThrow(/result log/)
        expect(() => parseResultLog('<rFactorXML><RaceResults><Setting>x</Setting></RaceResults></rFactorXML>')).toThrow(/no session/)
    })
})

describe('mergeContacts', () => {
    const c = (et: number, driver: string, other: string, impact: number): ResultEvent =>
        ({ et, type: 'contact', driver, other, otherIsCar: true, impact, kind: null, reason: null })

    it('keeps contacts of different pairs and far-apart reports', () => {
        const out = mergeContacts([c(10, 'A', 'B', 5), c(10.2, 'B', 'A', 9), c(10.3, 'C', 'D', 1), c(12, 'B', 'A', 2)])
        expect(out.map(e => [e.et, e.driver, e.impact])).toEqual([[10, 'A', 9], [10.3, 'C', 1], [12, 'B', 2]])
    })
})

describe('xml', () => {
    it('decodes entities and attributes', () => {
        expect(decodeEntities('a &amp; b &lt;c&gt; &#233;&#xE9;')).toBe('a & b <c> éé')
        const n = parseXml('<!DOCTYPE rF [\n<!ENTITY rFEnt "rFactor Entity">\n]><r><x a="1 &amp; 2">t&quot;</x><y/></r>')
        expect(n.children.map(c => c.name)).toEqual(['x', 'y'])
        expect(n.children[0]).toMatchObject({ attrs: { a: '1 & 2' }, text: 't"' })
    })

    it('throws on unbalanced tags', () => {
        expect(() => parseXml('<a><b></a>')).toThrow()
        expect(() => parseXml('<a>')).toThrow()
    })
})
