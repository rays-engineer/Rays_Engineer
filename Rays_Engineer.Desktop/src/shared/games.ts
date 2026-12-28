/**
 * Supported games. LMU writes its own .duckdb recordings (source "files");
 * the others only expose live data, which the app records itself (source
 * "live", see src/worker/games/). Circuit games have laps, rally games one
 * timed run per stage.
 */
export const GAME_IDS = ['lmu', 'acr', 'ac', 'acc'] as const
export type GameId = (typeof GAME_IDS)[number]

export interface GameInfo {
    id: GameId
    name: string
    shortName: string
    source: 'files' | 'live'
    lapModel: 'circuit' | 'stage'
    /** One line for the game picker. */
    blurb: string
}

export const GAMES: Record<GameId, GameInfo> = {
    lmu: { id: 'lmu', name: 'Le Mans Ultimate', shortName: 'LMU', source: 'files', lapModel: 'circuit', blurb: "Reads LMU's own telemetry recordings." },
    acr: { id: 'acr', name: 'Assetto Corsa Rally', shortName: 'AC Rally', source: 'live', lapModel: 'stage', blurb: 'Records every stage run live while you drive.' },
    ac: { id: 'ac', name: 'Assetto Corsa', shortName: 'AC', source: 'live', lapModel: 'circuit', blurb: 'Records live from shared memory while you drive.' },
    acc: { id: 'acc', name: 'Assetto Corsa Competizione', shortName: 'ACC', source: 'live', lapModel: 'circuit', blurb: 'Records live from shared memory while you drive.' },
}

export function isGameId(v: unknown): v is GameId {
    return typeof v === 'string' && (GAME_IDS as readonly string[]).includes(v)
}

/**
 * Games this build offers: in the game picker, the sidebar, Settings, imports and Claude's tools.
 * A game still in development stays out of this list; `GAME_IDS` / `isGameId` cover every game the
 * code knows, e.g. to read a file's metadata.
 */
export const RELEASED_GAME_IDS: readonly GameId[] = GAME_IDS

export function isReleasedGame(v: unknown): v is GameId {
    return isGameId(v) && RELEASED_GAME_IDS.includes(v)
}

/** Lap vocabulary of a game: circuits have laps, rally games stages. */
export function lapNoun(game: GameId, plural = false): string {
    const stage = GAMES[game].lapModel === 'stage'
    return stage ? (plural ? 'Stages' : 'Stage') : (plural ? 'Laps' : 'Lap')
}
