import { describe, expect, it } from 'vitest'
import type { SessionResult } from '../../shared/results'
import { cornerAt, incidentFindings, logLapAt, positionsAround } from './findings'

const me = {
    name: 'Me', gridPos: 3,
    laps: [{ num: 1, startEt: 100, position: 3 }, { num: 2, startEt: 200, position: 5 }, { num: 3, startEt: 300, position: 6 }],
}

describe('incident findings', () => {
    it('finds the log lap and the positions around it', () => {
        expect(logLapAt(me as never, 99)).toBeNull()
        expect(logLapAt(me as never, 250)).toBe(2)
        expect(positionsAround(me as never, 1)).toEqual({ before: 3, after: 5 })
        expect(positionsAround(me as never, 2)).toEqual({ before: 3, after: 6 })
        expect(positionsAround(me as never, 3)).toEqual({ before: 5, after: 6 })
    })

    it('places the incident in a corner', () => {
        const corners = [{ number: 1, entryM: 100, apexM: 150, exitM: 200 }, { number: 2, entryM: 260, apexM: 300, exitM: 340 }]
        expect(cornerAt(corners, 120)).toBe(1)
        expect(cornerAt(corners, 215)).toBe(1) // inside both margins: the nearer apex wins
        expect(cornerAt(corners, 245)).toBe(2)
        expect(cornerAt(corners, 600)).toBeNull()
    })

    it('reports the user\'s offences with places lost and corner', () => {
        const r = {
            sessionType: 'Race', player: me,
            events: [
                { et: 250, type: 'contact', driver: 'Other', other: 'Me', otherIsCar: true, impact: 300, kind: null, reason: null, involvesPlayer: true },
                { et: 260, type: 'track-limits', driver: 'Me', other: null, otherIsCar: false, impact: null, kind: 'No Further Action', reason: null, involvesPlayer: true },
                { et: 270, type: 'contact', driver: 'A', other: 'B', otherIsCar: true, impact: 1, kind: null, reason: null, involvesPlayer: false },
            ],
        } as unknown as SessionResult
        const shape = { timeMs: [0, 100_000], distM: [0, 5000], corners: [{ number: 4, entryM: 2400, apexM: 2500, exitM: 2600 }] as never }
        const f = incidentFindings(r, [{ index: 0, lapId: 7, lapNumber: 2, offsetS: 50 }], id => (id === 7 ? shape : null))
        expect(f).toHaveLength(1)
        expect(f[0]).toMatchObject({ type: 'contact', other: 'Other', logLap: 2, lapId: 7, distanceM: 2500, corner: 4, positionBefore: 3, positionAfter: 6, placesLost: 3 })
    })
})
