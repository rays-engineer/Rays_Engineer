/** Domain types shared by worker and renderer. */
import type { GameId } from './games'

/** lmu = LMU's own recording in its telemetry folder, recorded = made by the app's live recorder, import = .rses/.rlap/.duckdb import. */
export type SessionOrigin = 'lmu' | 'import' | 'recorded'

/** unparsed = indexed by file only (telemetry reader not run yet), parsed = metadata + laps known. */
export type SessionStatus = 'unparsed' | 'parsed' | 'error'

export interface SessionRow {
    id: number
    filePath: string
    fileName: string
    fileHash: string
    fileSize: number
    fileMtimeMs: number
    origin: SessionOrigin
    game: GameId
    /** official = lap/stage times from the game; measured = derived by the recorder (no official timing available). */
    timing: 'official' | 'measured'
    /** Format of the imported package (from its manifest); null for LMU recordings and plain .duckdb imports. */
    packageFormat: 'rses' | 'rlap' | null
    archivedPath: string | null
    /** Original file no longer exists at filePath. */
    fileMissing: boolean
    status: SessionStatus
    error: string | null
    track: string | null
    trackLayout: string | null
    car: string | null
    carClass: string | null
    driver: string | null
    sessionType: string | null
    weather: string | null
    recordedAt: string | null
    trackLengthM: number | null
    lapCount: number | null
    bestLapMs: number | null
    indexedAt: string
    tags: string[]
    /** User's session note ('' if none). */
    note: string
    /** Number of laps with a user note. */
    lapNoteCount: number
}

export type FolderSource = 'steam' | 'documents' | 'manual'

export interface FolderCandidate {
    path: string
    source: FolderSource
    exists: boolean
    /** Number of .duckdb files directly inside the folder (0 if it does not exist). */
    duckdbCount: number
}

export interface TelemetryFolderSetting {
    mode: 'auto' | 'manual'
    /** Only used in manual mode. */
    path: string | null
}

export interface IndexStatus {
    folderSetting: TelemetryFolderSetting
    /** Folder currently watched, null if none found / configured path missing. */
    activeFolder: string | null
    activeFolderExists: boolean
    candidates: FolderCandidate[]
    /** Files seen in the folder that are still being written (waiting to become stable). */
    pendingFiles: number
    sessionCount: number
    archiveSessions: boolean
    lastScanAt: string | null
    lastError: string | null
}

export interface InspectColumn {
    name: string
    type: string
    min?: unknown
    max?: unknown
    nonNull?: number
}

export interface InspectTable {
    name: string
    rowCount: number
    columns: InspectColumn[]
    /** All rows for small tables, otherwise null. */
    rows: Record<string, unknown>[] | null
    head: Record<string, unknown>[]
    tail: Record<string, unknown>[]
}

export interface InspectReport {
    file: string
    fileSize: number
    duckdbLibraryVersion: string
    generatedAt: string
    tables: InspectTable[]
}

export interface RecordingConfigState {
    /** Telemetry folder the config belongs to (null if none is active). */
    folder: string | null
    path: string | null
    exists: boolean
    /** Parsed config, null if missing or invalid. */
    config: import('./telemetry-config').LmuTelemetryConfig | null
    error: string | null
}

export interface AutoRecordState {
    /** Path of LMU's Settings.JSON derived from the telemetry folder (null if not derivable). */
    settingsPath: string | null
    exists: boolean
    /** "Automatically Record Telemetry"; null if unknown. */
    enabled: boolean | null
    error: string | null
}

export interface LapRow {
    id: number
    sessionId: number
    lapNumber: number
    kind: 'lap' | 'partial'
    lapTimeMs: number | null
    /** One entry per sector (3 on LMU circuits; the app's recordings: as many as the game has); null = no valid time. */
    sectorMs: (number | null)[]
    isValid: boolean
    inPits: boolean
    startTs: number
    endTs: number
    /** This lap is the reference for its track + car. */
    isReference: boolean
    /** User's note on this lap ('' if none). */
    note: string
}

export interface ReferenceLap {
    track: string
    car: string
    lapId: number
    lapTimeMs: number | null
    sessionId: number
}

// ── Games ────────────────────────────────────────────────────────────────────

/** Game chosen for this app run, and the one to start with (null = ask on every start). */
export interface GameState {
    active: GameId | null
    startup: GameId | null
}

export interface LiveSettings {
    /** Live recording switched off by the user. */
    paused: boolean
    /** Rows per second of the continuous channels in recordings. */
    sampleHz: 25 | 50 | 100
}

/** State of a live game's recorder (games without recording files of their own). */
export interface LiveStatus {
    /** unavailable = cannot work here (see problem), waiting = no data from the game, connected = data but no run, recording = writing a run. */
    connection: 'unavailable' | 'waiting' | 'connected' | 'recording'
    problem: string | null
    /** Samples per second arriving from the game. */
    rate: number
    run: { track: string; car: string; startedAt: string } | null
    settings: LiveSettings
    recordingsDir: string
    lastSavedAt: string | null
    lastError: string | null
    sessionCount: number
    /** Raw capture: running, or the last one of this app run; null if none. */
    capture: { running: boolean; dir: string; samples: number; startedAt: string | null } | null
}

/** Status of the active game: LMU has a watched folder (files), the others a live recorder. */
export interface GameStatus {
    game: GameId | null
    files: IndexStatus | null
    live: LiveStatus | null
}

export interface CaptureResult {
    dir: string
    samples: number
}
