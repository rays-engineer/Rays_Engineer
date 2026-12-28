/**
 * A game's data source as the worker service runs it. Exactly one adapter is
 * active: the game chosen in the app. LMU watches its telemetry folder, the
 * other games record live (src/worker/games/live/adapter.ts).
 */
import type { FeedbackEvent } from '../../shared/feedback'
import type { GameId } from '../../shared/games'
import type { IndexStatus, LiveStatus } from '../../shared/types'

export interface GameAdapter {
    readonly game: GameId
    start(): Promise<void>
    stop(): Promise<void>
    /** Watched-folder status (LMU), else null. */
    filesStatus(): IndexStatus | null
    /** Live recorder status, else null. */
    liveStatus(): LiveStatus | null
}

export interface AdapterEvents {
    sessionsChanged(): void
    statusChanged(): void
    /** Live voice feedback for the renderer to speak. */
    feedback(e: FeedbackEvent): void
}
