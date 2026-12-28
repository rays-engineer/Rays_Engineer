import { describe, expect, it } from 'vitest'
import { claudeRequest } from './claude'

const lap = (lapId: number, lapNumber: number, lapTimeMs: number | null, part: string | null = null) =>
    ({ lapId, lapNumber, lapTimeMs, part, track: 'Bahrain International Circuit', car: 'BMW M4 GT3' })

describe('claudeRequest', () => {
    it('names a single lap by id', () => {
        expect(claudeRequest([lap(12, 3, 124265)], 'lap')).toBe(
            'Analyse my lap 3, 2:04.265 (lap_id 12) at Bahrain International Circuit, BMW M4 GT3. Where do I lose time, and what should I do differently? Use the Rays Engineer tools.')
    })

    it('compares the first lap after the reference against it and lists the rest', () => {
        const text = claudeRequest([lap(6, 1, 122453), lap(12, 3, 124265), lap(14, 4, 123568)], 'stage')
        expect(text).toContain('stage 3, 2:04.265 (lap_id 12) at Bahrain International Circuit, BMW M4 GT3 against stage 1, 2:02.453 (lap_id 6).')
        expect(text).toContain('Also look at stage 4, 2:03.568 (lap_id 14).')
    })

    it('uses the part name for untimed segments', () => {
        expect(claudeRequest([lap(7, 0, 30000, 'Warmup')], 'stage')).toContain('Warmup, 0:30.000 (lap_id 7)')
    })
})
