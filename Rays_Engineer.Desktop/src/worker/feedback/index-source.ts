/** Comparison laps for the live feedback from the app's index (the session being driven is not in it yet). */
import type { GameId } from '../../shared/games'
import { loadAnalysisEntry, type AnalysisEntry, type TraceCache } from '../analysis-service'
import { coachingChannels } from '../coaching/coach'
import type { Db } from '../db'
import type { RunInfo } from '../games/live/frame'
import { lapSource } from '../lap-source'
import type { ComparisonSource } from './engine'

const SAME_RUNS = `FROM laps l JOIN sessions s ON s.id = l.session_id
    WHERE s.game = ? AND COALESCE(s.track_layout, s.track) = ? AND s.car = ? AND l.kind = 'lap' AND l.is_valid = 1 AND l.lap_time_ms IS NOT NULL`

export class IndexComparisonSource implements ComparisonSource {
    constructor(private readonly db: Db, private readonly cache: TraceCache | null) {}

    async bestEntry(game: GameId, info: RunInfo): Promise<AnalysisEntry | null> {
        const row = this.db.prepare(`SELECT l.id ${SAME_RUNS} ORDER BY l.lap_time_ms, l.id LIMIT 1`)
            .get(game, info.trackLayout ?? info.track, info.car) as { id: number } | undefined
        if (!row) return null
        try {
            return await loadAnalysisEntry(lapSource(this.db, row.id), this.cache, coachingChannels(game))
        } catch {
            return null // recording gone: compare with nothing rather than fail
        }
    }

    previousTime(game: GameId, info: RunInfo): number | null {
        const row = this.db.prepare(`SELECT l.lap_time_ms AS ms ${SAME_RUNS} ORDER BY COALESCE(s.recorded_at, '') DESC, s.id DESC, l.lap_number DESC LIMIT 1`)
            .get(game, info.trackLayout ?? info.track, info.car) as { ms: number } | undefined
        return row ? row.ms / 1000 : null
    }
}
