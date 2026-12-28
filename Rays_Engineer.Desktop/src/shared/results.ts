/**
 * LMU race results: the result logs LMU writes to UserData\Log\Results (one XML per session),
 * matched to the telemetry sessions of the index. Format: docs/SCHEMA.md › Result logs.
 */

/** Session types of a result log (`<Practice1>`, `<Qualify>`, `<Race>` …), named like LMU's telemetry `SessionType`. */
export type ResultSessionType = 'Practice' | 'Qualify' | 'Race' | 'Warmup'

export interface ResultLap {
    num: number
    /** Overall position at the end of this lap (`p`). */
    position: number | null
    /** Session clock (s) at the lap start — the same clock as `ts` in LMU's telemetry. */
    startEt: number
    /** null = no time (`--.----`: invalid or incomplete). */
    timeMs: number | null
    sectorsMs: (number | null)[]
    topSpeedKmh: number | null
    /** Front compound name (`fcompound`, e.g. "Medium"). */
    compound: string | null
    /** Front compound index (`fcompound` = "<index>,<name>"): the index LMU's telemetry writes in `TyresCompound`. */
    compoundIndex: number | null
    /** `pit="1"`: the car came into the pits on this lap. */
    pit: boolean
    /** Fuel left / used as a fraction of the tank (`fuel`, `fuelUsed`), null if not logged. */
    fuel: number | null
    fuelUsed: number | null
    /** Virtual energy left / used, fraction (`ve`, `veUsed`), null if the car has none. */
    energy: number | null
    energyUsed: number | null
    /** Tyre wear FL, FR, RL, RR at the end of the lap (1 = new; `twfl` …), null if not logged. */
    wear: [number, number, number, number] | null
}

export interface ResultDriver {
    /** Slot id from the event stream (`Name(id)`), null if the driver never appears there. */
    slot: number | null
    name: string
    carType: string | null
    carClass: string | null
    carNumber: string | null
    /** Entry name, equals the telemetry `CarName` (e.g. "Team WRT 2024 #46:LM"). */
    vehName: string | null
    team: string | null
    /** `isPlayer`: online this marks every human, offline only the user. */
    isHuman: boolean
    gridPos: number | null
    position: number
    classGridPos: number | null
    classPosition: number | null
    bestLapMs: number | null
    lapsCompleted: number
    pitstops: number
    finishStatus: string | null
    dnfReason: string | null
    laps: ResultLap[]
}

export type ResultEventType = 'contact' | 'penalty' | 'track-limits' | 'damage'

export interface ResultEvent {
    /** Session clock (s). */
    et: number
    type: ResultEventType
    driver: string
    /** contact: the other car's driver, or the object hit ("Immovable", "Post", "Sign", …). */
    other: string | null
    /** contact: true if `other` is a car. */
    otherIsCar: boolean
    /** contact: LMU's impact value (largest of both reports); unit unknown. */
    impact: number | null
    /** penalty: "Drive Thru", "Stop/Go", …; track-limits: resolution ("Warning", "Invalid Lap Cut Track", …); damage: "suspension" / "engine". */
    kind: string | null
    /** penalty: reason ("Speeding", "Track Limits", …). */
    reason: string | null
}

export interface ParsedResult {
    /** "Multiplayer", "Race Weekend", … */
    setting: string | null
    trackVenue: string | null
    trackCourse: string | null
    trackEvent: string | null
    trackLengthM: number | null
    gameVersion: string | null
    sessionType: ResultSessionType
    /** Element name in the file, e.g. "Practice1". */
    sessionKey: string
    /** ISO 8601 UTC of the session start (`<DateTime>` of the session block). */
    startedAt: string
    /** ISO 8601 UTC: start + the last time seen in the log. */
    endedAt: string
    /** Planned length (minutes), null = lap race / unlimited. */
    minutes: number | null
    drivers: ResultDriver[]
    events: ResultEvent[]
}

/** A result session in the index as the UI and Claude see it. */
export interface SessionResult {
    resultId: number
    fileName: string
    setting: string | null
    trackEvent: string | null
    sessionType: ResultSessionType
    startedAt: string
    endedAt: string
    online: boolean
    /** The user in this result (by name), null if not found. */
    player: ResultDriver | null
    drivers: ResultDriver[]
    /** All events; `involvesPlayer` marks the user's own. */
    events: (ResultEvent & { involvesPlayer: boolean })[]
    /** Field / class best lap (ms). */
    fieldBestMs: number | null
    classBestMs: number | null
    /** Replay file of this session in UserData\Replays, if found. */
    replay: ReplayRef | null
}

export interface ReplayRef {
    /** File name without extension, as LMU lists it ("Autodromo Enzo e Dino Ferrari P1 2"). */
    name: string
    path: string
}

/**
 * An event placed on this session's telemetry: the lap it happened in and the time since that lap's
 * start (the analysis turns the time into a distance). Built from the event time — the same clock as the telemetry.
 */
export interface PlacedEvent {
    /** Index into SessionResult.events. */
    index: number
    lapId: number
    lapNumber: number
    offsetS: number
}

/** The result of one telemetry session with the events placed on its laps. */
export interface SessionResultDetail {
    result: SessionResult
    placed: PlacedEvent[]
    /** Overall position at the end of each telemetry lap (lap id → position), from the log. */
    lapPositions: Record<number, number>
}

/** A lap of the analysis to open zoomed to one moment (incident timeline → Analysis). */
export interface AnalysisFocus {
    lapId: number
    offsetS: number
}

/** One row of the career overview (one result session the user drove in). */
export interface CareerEntry {
    resultId: number
    startedAt: string
    sessionType: ResultSessionType
    online: boolean
    track: string | null
    trackEvent: string | null
    car: string | null
    carClass: string | null
    gridPos: number | null
    position: number
    classGridPos: number | null
    classPosition: number | null
    fieldSize: number
    classSize: number
    bestLapMs: number | null
    lapsCompleted: number
    distanceKm: number
    finishStatus: string | null
    contacts: number
    penalties: number
    trackLimits: number
    /** Penalty reasons of this session ("Speeding", "Track Limits", …). */
    penaltyReasons: string[]
    /** Where the user's incidents happened, km driven in this session (for clean-streak stats). */
    incidentKm: number[]
    /** Complete laps (not in the pits) in the telemetry of this session, and how many of them were invalid; 0 / 0 without telemetry. */
    telemetryLaps: number
    invalidLaps: number
    /** Telemetry sessions of the index recorded during this result session. */
    sessionIds: number[]
}

/** Best laps per track + car from the telemetry index (any game). */
export interface TrackRecord {
    track: string
    car: string
    carClass: string | null
    bestLapMs: number | null
    bestLapId: number | null
    bestSessionId: number | null
    /** Sum of the best sectors of all valid laps; null without sector times. */
    theoreticalMs: number | null
    laps: number
    sessions: number
    lastDriven: string | null
}

export interface ResultsStatus {
    folder: string | null
    folderExists: boolean
    files: number
    sessions: number
    lastError: string | null
}

/**
 * Track-limit resolutions that count as an offence. "No Further Action" is LMU's bookkeeping (most entries);
 * "Drive Through Penalty" / "Stop Go Penalty" / "Disqualify" repeat a `<Penalty>` entry of the same moment.
 */
export const TRACK_LIMIT_OFFENCES = new Set(['Warning', 'Invalid Lap Cut Track'])

export function isOffence(e: Pick<ResultEvent, 'type' | 'kind'>): boolean {
    return e.type !== 'track-limits' || TRACK_LIMIT_OFFENCES.has(e.kind ?? '')
}

/** Settings › LMU connection: the app talks to LMU's local API (localhost:6397) only when enabled. */
export interface LmuConnectionState {
    enabled: boolean
    /** LMU answered (null = not checked because disabled). */
    reachable: boolean | null
    /** LMU's game state, e.g. "MAIN_MENU", when reachable. */
    gameState: string | null
}

/** LMU's shared memory as the app reads it for voice feedback (Settings › LMU live data). */
export interface LmuLiveState {
    connected: boolean
    /** Samples per second. */
    rate: number
    problem: string | null
    capture: { running: boolean; dir: string; samples: number } | null
}

/** One of the user's incidents placed on the track map (Career › Incident map). */
export interface IncidentPoint {
    /** Map coordinates (like LapAnalysis.mapX / mapY). */
    x: number
    y: number
    type: ResultEventType
    kind: string | null
    reason: string | null
    /** contact: the other driver, or the object hit. */
    other: string | null
    otherIsCar: boolean
    impact: number | null
    /** Session clock (s). */
    et: number
    /** Start of the result session (ISO). */
    startedAt: string
    sessionType: ResultSessionType
    sessionId: number
    lapId: number
    lapNumber: number
    offsetS: number
}

export interface IncidentMap {
    track: string
    points: IncidentPoint[]
    /** Incidents of the logs without telemetry to place them. */
    unplaced: number
    /** The fastest recorded lap's line, x, y pairs (empty if none). */
    line: Float32Array
    /** LMU's official centre line and pit lane, if known. */
    outline: { name: string; track: Float32Array; pit: Float32Array } | null
}
