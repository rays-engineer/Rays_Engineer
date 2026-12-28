import { GAMES, type GameId } from '@shared/games'
import type { ImportResult } from '@shared/package'
import { callWorker } from './worker'

export type ImportOutcome = ImportResult & { sessionIds: number[]; games: GameId[] }

export async function importPaths(paths: string[]): Promise<ImportOutcome | null> {
    if (paths.length === 0) return null
    return callWorker('importFiles', { paths })
}

/** `active` = the game currently shown; imports of other games land in their own session list. */
export function describeImport(r: ImportOutcome, active: GameId | null): string {
    const parts: string[] = []
    if (r.imported) parts.push(`${r.imported} imported`)
    if (r.duplicates) parts.push(`${r.duplicates} already in your library`)
    if (r.errors.length) parts.push(`${r.errors.length} failed: ${r.errors.map(e => e.error).join('; ')}`)
    const elsewhere = [...new Set(r.games.filter(g => g !== active))]
    if (elsewhere.length) parts.push(`find ${r.games.length === elsewhere.length ? 'them' : 'some'} under ${elsewhere.map(g => GAMES[g].name).join(', ')}`)
    return parts.join(' · ') || 'Nothing imported'
}
