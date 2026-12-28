/**
 * RPC protocol spoken over MessagePorts between the utility process (worker)
 * and its clients (main process, renderer). Payloads are structured-cloned,
 * so typed arrays travel as binary — never as JSON.
 */
import type { AnalysisResult } from './analysis'
import type { FeedbackLanguage, FeedbackSettings, SpeechStatus } from './feedback'
import type { GameId } from './games'
import type { ImportResult } from './package'
import type { CareerEntry, IncidentMap, LmuConnectionState, LmuLiveState, ResultsStatus, SessionResult, SessionResultDetail, TrackRecord } from './results'
import type { LmuTelemetryConfig } from './telemetry-config'
import type {
    AutoRecordState, CaptureResult, GameState, GameStatus, IndexStatus, InspectReport, LapRow, LiveSettings,
    RecordingConfigState, ReferenceLap, SessionRow, TelemetryFolderSetting,
} from './types'

export interface WorkerMethods {
    ping: { params: void; result: { pid: number; uptimeMs: number } }
    /** Diagnostics: returns a synthetic trace to verify the binary transfer path. */
    transferTest: { params: { samples: number }; result: { distance: Float32Array; value: Float32Array } }

    /** Game chosen for this run of the app and the startup game. */
    getGameState: { params: void; result: GameState }
    setActiveGame: { params: { game: GameId }; result: GameState }
    /** null = ask on every start. */
    setStartupGame: { params: { game: GameId | null }; result: GameState }
    /** Source status of the active game (LMU folder or live recorder). */
    getGameStatus: { params: void; result: GameStatus }
    /** Live games: pause, sample rate. */
    setLiveSettings: { params: Partial<LiveSettings>; result: GameStatus }
    /** Live games: raw samples into Documents\Rays Engineer\Captures for verifying the formats, from start until stop. */
    startCapture: { params: void; result: GameStatus }
    stopCapture: { params: void; result: CaptureResult | null }

    /** LMU's watched telemetry folder. */
    getIndexStatus: { params: void; result: IndexStatus }
    setTelemetryFolder: { params: TelemetryFolderSetting; result: IndexStatus }
    setArchiveSessions: { params: { enabled: boolean }; result: IndexStatus }
    rescan: { params: void; result: IndexStatus }
    /** Sessions of the active game. */
    listSessions: { params: void; result: SessionRow[] }
    getSession: { params: { id: number }; result: { session: SessionRow; laps: LapRow[]; reference: ReferenceLap | null; note: string; allTags: string[] } }
    setSessionNote: { params: { sessionId: number; body: string }; result: void }
    setLapNote: { params: { lapId: number; body: string }; result: void }
    setSessionTags: { params: { sessionId: number; tags: string[] }; result: void }
    /** Called by the main process only (delete flow). lmuFiles = originals to move to the Recycle Bin (LMU recordings and the app's live recordings). */
    sessionFiles: { params: { sessionId: number }; result: { lmuFiles: string[]; appFiles: string[] } }
    removeSession: { params: { sessionId: number }; result: void }
    /** targetPath comes from the native save dialog (.rses / .rlap). */
    exportSession: { params: { sessionId: number; targetPath: string }; result: void }
    exportLap: { params: { lapId: number; targetPath: string }; result: void }
    importFiles: { params: { paths: string[] }; result: ImportResult & { sessionIds: number[]; games: GameId[] } }
    /** Up to 5 laps on a shared distance grid; the reference lap comes first. */
    analyseLaps: { params: { lapIds: number[]; referenceLapId: number | null; extraChannels?: string[] }; result: AnalysisResult }

    /** LMU result logs (UserData\Log\Results): the result of a telemetry session, null if none matches. */
    getSessionResult: { params: { sessionId: number }; result: SessionResultDetail | null }
    getResult: { params: { resultId: number }; result: SessionResult | null }
    /** Where on `track` (LMU venue) the user's incidents happened, over all result logs. */
    getIncidentMap: { params: { track: string }; result: IncidentMap }
    /** One entry per result session the user drove in, newest first. */
    getCareer: { params: void; result: CareerEntry[] }
    getResultsStatus: { params: void; result: ResultsStatus & { matchWindowMin: number } }
    /** Personal bests per track + car of the active game (telemetry index). */
    getTrackRecords: { params: void; result: TrackRecord[] }
    /** Tolerance (minutes) around a result session's time window when matching telemetry sessions. */
    setResultMatchWindow: { params: { minutes: number }; result: ResultsStatus & { matchWindowMin: number } }

    /** LMU's shared memory (voice feedback while driving) and its raw capture for checking the layout. */
    getLmuLive: { params: void; result: LmuLiveState }
    startLmuCapture: { params: void; result: LmuLiveState }
    stopLmuCapture: { params: void; result: LmuLiveState }
    /** LMU's local REST API (localhost:6397): opt-in, off by default. */
    getLmuConnection: { params: void; result: LmuConnectionState }
    setLmuConnection: { params: { enabled: boolean }; result: LmuConnectionState }
    /** LMU's official map of the session's layout (cached; fetched when the LMU connection is on): centre line and pit lane as map x, y pairs. `driven` = sample points (x, y pairs) of a lap to pick the layout. */
    getTrackOutline: { params: { sessionId: number; driven: Float32Array }; result: { name: string; track: Float32Array; pit: Float32Array } | null }
    /** LMU car picture (cached; fetched from LMU when the LMU connection is on), null if none. */
    getCarImage: { params: { car: string }; result: { mime: string; data: Uint8Array } | null }
    /** Opens the result's replay in LMU; `et` = session time to jump to, null = start. */
    watchInLmu: { params: { resultId: number; et: number | null }; result: { message: string } }
    /** Diagnostics: saves LMU API answers to Documents\Rays Engineer\Captures. */
    captureLmuApi: { params: void; result: { folder: string; files: number } }

    /** LMU's recording config (config.json) in the active telemetry folder. */
    getRecordingConfig: { params: void; result: RecordingConfigState }
    writeRecordingConfig: { params: { config: LmuTelemetryConfig }; result: RecordingConfigState }

    /** LMU's "Automatically Record Telemetry" option (UserData\player\Settings.JSON). */
    getAutoRecord: { params: void; result: AutoRecordState }
    setAutoRecord: { params: { enabled: boolean }; result: AutoRecordState }

    /** Generic structural dump of any .duckdb file (schema analysis, diagnostics). */
    inspectDuckDb: { params: { path: string }; result: InspectReport }

    /** Live voice feedback (src/worker/feedback). */
    getFeedbackSettings: { params: void; result: FeedbackSettings }
    setFeedbackSettings: { params: Partial<FeedbackSettings>; result: FeedbackSettings }
    getSpeechStatus: { params: void; result: SpeechStatus }
    /** Piper: WAV bytes of `text`; voiceId null = the first voice of the language. */
    synthesizeSpeech: { params: { text: string; voiceId: string | null; language: FeedbackLanguage }; result: { wav: Uint8Array } }
    /** A sample announcement in the current settings (Settings › Voice feedback › Test). */
    previewFeedback: { params: { kind: 'lap' | 'stage' }; result: { text: string; language: FeedbackLanguage } }
}

export type WorkerMethod = keyof WorkerMethods

export interface WorkerRequest<M extends WorkerMethod = WorkerMethod> {
    id: number
    method: M
    params: WorkerMethods[M]['params']
}

export type WorkerResponse<M extends WorkerMethod = WorkerMethod> =
    | { id: number; ok: true; result: WorkerMethods[M]['result'] }
    | { id: number; ok: false; error: string }

/** Unsolicited notifications worker → all connected clients. */
/** 'feedback' carries a FeedbackEvent (src/shared/feedback.ts) as `data`. */
export type WorkerEventName = 'sessions-changed' | 'status-changed' | 'feedback'

export interface WorkerEventMessage {
    type: 'event'
    event: WorkerEventName
    data?: unknown
}

export function isWorkerRequest(data: unknown): data is WorkerRequest {
    return typeof data === 'object' && data !== null
        && typeof (data as WorkerRequest).id === 'number'
        && typeof (data as WorkerRequest).method === 'string'
}

export function isWorkerEvent(data: unknown): data is WorkerEventMessage {
    return typeof data === 'object' && data !== null && (data as WorkerEventMessage).type === 'event'
}
