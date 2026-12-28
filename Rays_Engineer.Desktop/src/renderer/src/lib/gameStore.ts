/**
 * The game the app works with. On start the worker activates the startup game
 * (if one is set in Settings); otherwise the game picker asks. Switching game
 * restarts the worker's data source and clears selections of the old game.
 */
import { GAMES, type GameId, type GameInfo } from '@shared/games'
import { create } from 'zustand'
import { useAnalysisStore } from './analysisStore'
import { callWorker } from './worker'

interface GameStore {
    phase: 'loading' | 'pick' | 'ready'
    active: GameId | null
    startup: GameId | null
    error: string | null
    init(): Promise<void>
    choose(game: GameId, remember?: boolean): Promise<void>
    setStartup(game: GameId | null): Promise<void>
}

export const useGameStore = create<GameStore>((set, get) => ({
    phase: 'loading',
    active: null,
    startup: null,
    error: null,

    async init() {
        try {
            const s = await callWorker('getGameState', undefined)
            set({ active: s.active, startup: s.startup, phase: s.active ? 'ready' : 'pick' })
        } catch (e) {
            set({ phase: 'pick', error: e instanceof Error ? e.message : String(e) })
        }
    },

    async choose(game, remember) {
        const prev = get().active
        try {
            if (remember) set({ startup: (await callWorker('setStartupGame', { game })).startup })
            const s = await callWorker('setActiveGame', { game })
            if (prev !== s.active) useAnalysisStore.getState().reset()
            set({ active: s.active, phase: 'ready', error: null })
        } catch (e) {
            set({ error: e instanceof Error ? e.message : String(e) })
        }
    },

    async setStartup(game) {
        const s = await callWorker('setStartupGame', { game })
        set({ startup: s.startup })
    },
}))

/** Info of the active game; only call below the game picker (a game is chosen). */
export function useActiveGame(): GameInfo {
    const id = useGameStore(s => s.active)
    return GAMES[id ?? 'lmu']
}
