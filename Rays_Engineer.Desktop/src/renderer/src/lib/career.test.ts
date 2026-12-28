import type { CareerEntry, TrackRecord } from '@shared/results'
import { describe, expect, it } from 'vitest'
import { careerStats, DEFAULT_RECORD_SORT, incidentTracks, nextRecordSort, sortRecords, type RecordSort } from './career'

const entry = (o: Partial<CareerEntry>): CareerEntry => ({
    resultId: 1, startedAt: '2026-01-01T00:00:00Z', sessionType: 'Race', online: true, track: 'Spa', trackEvent: null, car: 'X', carClass: 'GT3',
    gridPos: 5, position: 5, classGridPos: 5, classPosition: 5, fieldSize: 20, classSize: 20, bestLapMs: null, lapsCompleted: 10,
    distanceKm: 70, finishStatus: 'Finished Normally', contacts: 0, penalties: 0, trackLimits: 0, penaltyReasons: [], incidentKm: [], telemetryLaps: 0, invalidLaps: 0, sessionIds: [],
    ...o,
})

describe('careerStats', () => {
    it('counts wins, podiums and positions gained in races only', () => {
        const s = careerStats([
            entry({ gridPos: 8, position: 1 }),
            entry({ gridPos: 2, position: 3 }),
            entry({ gridPos: 10, position: 12, finishStatus: 'DNF' }),
            entry({ sessionType: 'Qualify', position: 1 }),
            // multi-class: the class result counts
            entry({ fieldSize: 40, classSize: 12, gridPos: 30, position: 20, classGridPos: 9, classPosition: 2 }),
        ])
        expect(s).toMatchObject({ races: 4, wins: 1, podiums: 3, gained: 7 - 1 + 7, dnfs: 1 })
        expect(s.bestComeback?.gained).toBe(7)
    })

    it('measures incident rate and clean stretches across sessions', () => {
        const s = careerStats([
            entry({ startedAt: '2026-01-02T00:00:00Z', distanceKm: 50, contacts: 1, incidentKm: [10] }),
            entry({ startedAt: '2026-01-01T00:00:00Z', distanceKm: 50, penalties: 1, incidentKm: [40], penaltyReasons: ['Speeding'] }),
            entry({ startedAt: '2026-01-03T00:00:00Z', distanceKm: 100 }),
        ])
        expect(s.distanceKm).toBe(200)
        expect(s.incidentsPer100Km).toBe(1)
        // 40 km, then 10 + 10 = 20 km, then 40 + 100 = 140 km since the last incident
        expect(s.longestCleanKm).toBe(140)
        expect(s.currentCleanKm).toBe(140)
        expect(s.penaltiesByReason).toEqual([['Speeding', 1]])
    })

    it('counts invalid laps over the telemetry of all sessions', () => {
        expect(careerStats([entry({})]).invalidShare).toBeNull()
        const s = careerStats([entry({ telemetryLaps: 10, invalidLaps: 3 }), entry({ telemetryLaps: 30, invalidLaps: 1 }), entry({})])
        expect(s).toMatchObject({ telemetryLaps: 40, invalidLaps: 4, invalidShare: 0.1 })
    })
})

describe('personal bests sorting', () => {
    const rec = (o: Partial<TrackRecord>): TrackRecord => ({
        track: 'Spa', car: 'GT3', carClass: null, bestLapMs: null, bestLapId: null, bestSessionId: null, theoreticalMs: null,
        laps: 0, sessions: 1, lastDriven: null, ...o,
    })
    const rows = [
        rec({ track: 'spa', car: 'B', bestLapMs: 140_000, theoreticalMs: 139_000, laps: 5, lastDriven: '2026-03-01' }),
        rec({ track: 'Bahrain', car: 'A', bestLapMs: 120_000, theoreticalMs: 119_800, laps: 20, lastDriven: '2026-01-01' }),
        rec({ track: 'Spa', car: 'A', laps: 2 }),
        rec({ track: 'Monza', car: 'C', bestLapMs: 110_000, laps: 9, lastDriven: '2026-02-01' }),
    ]
    const order = (s: RecordSort) => sortRecords(rows, s).map(r => `${r.track}/${r.car}`)

    it('sorts by track by default, then car, ignoring case', () => {
        expect(DEFAULT_RECORD_SORT).toEqual({ key: 'track', dir: 'asc' })
        expect(order(DEFAULT_RECORD_SORT)).toEqual(['Bahrain/A', 'Monza/C', 'Spa/A', 'spa/B'])
        expect(order({ key: 'track', dir: 'desc' })).toEqual(['Spa/A', 'spa/B', 'Monza/C', 'Bahrain/A'])
    })

    it('sorts numbers and dates, empty values last in both directions', () => {
        expect(order({ key: 'best', dir: 'asc' })).toEqual(['Monza/C', 'Bahrain/A', 'spa/B', 'Spa/A'])
        expect(order({ key: 'best', dir: 'desc' })).toEqual(['spa/B', 'Bahrain/A', 'Monza/C', 'Spa/A'])
        expect(order({ key: 'gap', dir: 'asc' })).toEqual(['Bahrain/A', 'spa/B', 'Monza/C', 'Spa/A'])
        expect(order({ key: 'laps', dir: 'desc' })).toEqual(['Bahrain/A', 'Monza/C', 'spa/B', 'Spa/A'])
        expect(order({ key: 'lastDriven', dir: 'desc' })).toEqual(['spa/B', 'Monza/C', 'Bahrain/A', 'Spa/A'])
    })

    it('flips on the same column, starts new columns sensibly', () => {
        expect(nextRecordSort(DEFAULT_RECORD_SORT, 'track')).toEqual({ key: 'track', dir: 'desc' })
        expect(nextRecordSort(DEFAULT_RECORD_SORT, 'best')).toEqual({ key: 'best', dir: 'asc' })
        expect(nextRecordSort(DEFAULT_RECORD_SORT, 'laps')).toEqual({ key: 'laps', dir: 'desc' })
        expect(nextRecordSort(DEFAULT_RECORD_SORT, 'lastDriven')).toEqual({ key: 'lastDriven', dir: 'desc' })
    })
})

describe('incidentTracks', () => {
    it('lists venues with recorded incidents, most first', () => {
        const t = incidentTracks([
            entry({ track: 'Spa', contacts: 2, sessionIds: [1] }),
            entry({ track: 'Monza', contacts: 1, penalties: 2, trackLimits: 1, sessionIds: [2] }),
            entry({ track: 'Spa', trackLimits: 1, sessionIds: [3] }),
            entry({ track: 'Imola', contacts: 5, sessionIds: [] }), // no telemetry: nothing to place
            entry({ track: 'Bahrain', sessionIds: [4] }), // clean
        ])
        expect(t).toEqual([{ track: 'Monza', incidents: 4 }, { track: 'Spa', incidents: 3 }])
    })
})
