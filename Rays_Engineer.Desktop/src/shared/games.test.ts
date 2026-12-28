import { describe, expect, it } from 'vitest'
import { parseGame } from '../mcp/coach-data'
import { GAME_IDS, isGameId, isReleasedGame, RELEASED_GAME_IDS } from './games'

describe('released games', () => {
    it('are known games', () => {
        expect(RELEASED_GAME_IDS).toEqual(['lmu', 'acr', 'ac', 'acc'])
        expect(RELEASED_GAME_IDS.every(g => GAME_IDS.includes(g) && isGameId(g) && isReleasedGame(g))).toBe(true)
        expect(isReleasedGame('other')).toBe(false)
    })

    it("Claude's tools accept only released games", () => {
        expect(parseGame('acc')).toBe('acc')
        expect(parseGame('Assetto Corsa Rally')).toBe('acr')
        expect(() => parseGame('other')).toThrow(/Unknown game/)
    })
})
