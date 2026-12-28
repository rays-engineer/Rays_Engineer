/** Laps of the index as analysis inputs — shared by the worker and the Claude MCP server. */
import { stagePart } from '../shared/analysis'
import { GAMES } from '../shared/games'
import type { SessionRow } from '../shared/types'
import { getLap, getSession, getSessionSetupJson, getTraceCache, listLaps, putTraceCache, type Db } from './db'
import { STEP_M, type LapSource, type TraceCache } from './analysis-service'
import { compoundNames } from './results/compounds'
import { TRACE_CACHE_VERSION } from './trace-cache'

/** Readable location of a session's recording (original, else archived copy). */
export function recordingPath(s: SessionRow): string | null {
    if (!s.fileMissing) return s.filePath
    return s.archivedPath
}

export function lapSource(db: Db, lapId: number): LapSource {
    const lap = getLap(db, lapId)
    if (!lap) throw new Error(`Lap ${lapId} not found`)
    const session = getSession(db, lap.sessionId)!
    const path = recordingPath(session)
    if (!path) throw new Error('Recording file is no longer available')
    const part = lap.kind === 'lap' ? null
        : GAMES[session.game].lapModel === 'stage' ? stagePart(lap, listLaps(db, session.id)) : 'Partial lap'
    return {
        lap, session, path, setupJson: getSessionSetupJson(db, session.id), part: part === 'Stage' ? 'Incomplete stage' : part,
        compoundNames: session.game === 'lmu' ? compoundNames(db, session.car) : undefined,
    }
}

export function dbTraceCache(db: Db): TraceCache {
    return {
        get: lapId => getTraceCache(db, lapId, TRACE_CACHE_VERSION),
        put: (lapId, data) => putTraceCache(db, lapId, TRACE_CACHE_VERSION, STEP_M, data),
    }
}
