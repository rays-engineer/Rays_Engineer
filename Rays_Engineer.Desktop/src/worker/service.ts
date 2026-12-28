/**
 * Worker-side application state: index database and the active game's
 * adapter (LMU's watched folder or a live recorder). Exposes the operations
 * behind the worker RPC methods.
 */
import { mkdirSync } from 'node:fs'
import { rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { isGameId, isReleasedGame, type GameId } from '../shared/games'
import type { ImportResult } from '../shared/package'
import type { CaptureResult, GameState, GameStatus, IndexStatus, LapRow, LiveSettings, ReferenceLap, SessionRow, TelemetryFolderSetting } from '../shared/types'
import type { WorkerEventName } from '../shared/worker-protocol'
import {
    deleteSession,
    findSessionByHash,
    getLap,
    getReferenceForSession,
    getSession,
    getSessionManifest,
    getSessionNote,
    insertSession,
    listAllTags,
    refreshAutoReference,
    setSessionManifest,
    setLapNote,
    setSessionNote,
    setSessionTags,
    getSetting,
    listLaps,
    listSessions,
    listSessionsToParse,
    openDb,
    saveParseError,
    saveParsedSession,
    setSetting,
    type Db,
} from './db'
import { LiveGameAdapter } from './games/live/adapter'
import { LmuAdapter } from './games/lmu'
import { analyseLaps } from './analysis-service'
import { coachingChannels } from './coaching/coach'
import { lapInsights } from './coaching/insights'
import { dbTraceCache, lapSource, recordingPath } from './lap-source'
import { hashRecording, statRecording, walPath } from './indexer/recording-file'
import { exportLap, exportSession, renumberFromManifest, unpackImport } from './packages'
import { EmptyRecordingError, READER_VERSION, readRecordingSession } from './telemetry/reader'
import type { FeedbackLanguage, FeedbackSettings, SpeechStatus } from '../shared/feedback'
import { findPiper, pickVoice, speechStatus, synthesize } from './feedback/piper'
import { previewText } from './feedback/preview'
import { readFeedbackSettings, writeFeedbackSettings } from './feedback/settings'
import type { AdapterEvents, GameAdapter } from './games/types'
import type { CareerEntry, IncidentMap, LmuConnectionState, LmuLiveState, ResultsStatus, SessionResult, SessionResultDetail, TrackRecord } from '../shared/results'
import { captureApi, navigationState } from './games/lmu-rest'
import { watchInLmu } from './results/watch'
import { incidentMap } from './results/incident-map'
import { CarImages, type CarImage } from './lmu-images'
import { TrackMaps } from './lmu-tracks'
import { trackRecords } from './track-records'
import { readPlayerName } from './lmu-settings'
import { career, resultById, sessionResultDetail, type ResultContext } from './results/service'
import { DEFAULT_MATCH_WINDOW_MIN, findPlayer, getResult, KEY_MATCH_WINDOW, knownPlayerNames } from './results/store'

const KEY_STARTUP_GAME = 'startupGame'
const KEY_LMU_REST = 'lmuRestEnabled'

export class WorkerService {
    private readonly db: Db
    private readonly lmu: LmuAdapter
    private readonly events: AdapterEvents
    private readonly recordingsDir: string
    private active: GameAdapter | null = null
    private switching: Promise<void> = Promise.resolve()
    private parsing: Promise<void> | null = null
    private parseAgain = false
    private externalWatch: NodeJS.Timeout | null = null

    private readonly importDir: string

    constructor(private readonly userDataDir: string, private readonly documentsDir: string | null, private readonly emit: (e: WorkerEventName, data?: unknown) => void, private readonly appVersion = '0.0.0') {
        mkdirSync(userDataDir, { recursive: true })
        this.importDir = join(userDataDir, 'imports')
        this.recordingsDir = join(userDataDir, 'recordings')
        this.db = openDb(join(userDataDir, 'index.sqlite'))
        this.events = {
            sessionsChanged: () => { emit('sessions-changed'); this.parsePending() },
            statusChanged: () => emit('status-changed'),
            feedback: e => emit('feedback', e),
        }
        this.lmu = new LmuAdapter(this.db, join(userDataDir, 'archive'), documentsDir, this.events)
    }

    /** Starts the startup game if one is set; otherwise waits for the UI to choose. */
    async start(): Promise<void> {
        this.watchExternalChanges()
        this.parsePending()
        const startup = this.gameState().startup
        if (startup) await this.setActiveGame(startup)
    }

    async stop(): Promise<void> {
        if (this.externalWatch) clearInterval(this.externalWatch)
        await this.active?.stop()
        this.db.close()
    }

    /**
     * Another process can write the index: the Claude MCP server saves lap and session notes
     * (src/mcp). SQLite's data_version changes only on other connections' commits.
     */
    private watchExternalChanges(): void {
        let version = this.db.pragma('data_version', { simple: true })
        this.externalWatch = setInterval(() => {
            const now = this.db.pragma('data_version', { simple: true })
            if (now !== version) {
                version = now
                this.emit('sessions-changed')
            }
        }, 2000)
        this.externalWatch.unref()
    }

    // ── Voice feedback ───────────────────────────────────────────────────────

    feedbackSettings(): FeedbackSettings {
        return readFeedbackSettings(this.db)
    }

    setFeedbackSettings(next: Partial<FeedbackSettings>): FeedbackSettings {
        const s = writeFeedbackSettings(this.db, next)
        if (this.active instanceof LiveGameAdapter || this.active instanceof LmuAdapter) this.active.updateFeedbackSettings(s)
        return s
    }

    /** Piper's folder: the one chosen in Settings, else <userData>\piper. */
    private piperDir(): string {
        return this.feedbackSettings().piperDir ?? join(this.userDataDir, 'piper')
    }

    speechStatus(): SpeechStatus {
        return speechStatus(this.piperDir(), this.feedbackSettings().piperDir !== null)
    }

    async synthesizeSpeech(text: string, voiceId: string | null, language: FeedbackLanguage): Promise<Uint8Array> {
        const install = findPiper(this.piperDir())
        if (!install) throw new Error('Piper not found')
        const voice = pickVoice(install, voiceId, language)
        if (!voice) throw new Error(`No Piper voice for "${language}"`)
        return synthesize(install.executable, voice.model, text.slice(0, 2000))
    }

    async previewFeedback(kind: 'lap' | 'stage'): Promise<{ text: string; language: FeedbackLanguage }> {
        const s = this.feedbackSettings()
        return { text: await previewText(kind, s), language: s.language }
    }

    // ── Games ────────────────────────────────────────────────────────────────

    gameState(): GameState {
        const startup = getSetting<unknown>(this.db, KEY_STARTUP_GAME, null)
        return { active: this.active?.game ?? null, startup: isReleasedGame(startup) ? startup : null }
    }

    setStartupGame(game: GameId | null): GameState {
        setSetting(this.db, KEY_STARTUP_GAME, game && isReleasedGame(game) ? game : null)
        return this.gameState()
    }

    /** Stops the current game's source and starts the chosen one; calls serialise. */
    setActiveGame(game: GameId): Promise<GameState> {
        if (!isReleasedGame(game)) throw new Error(`Unknown game: ${String(game)}`)
        this.switching = this.switching.then(async () => {
            if (this.active?.game === game) return
            await this.active?.stop()
            this.active = game === 'lmu' ? this.lmu : new LiveGameAdapter(game, this.db, this.recordingsDir, this.events)
            try {
                await this.active.start()
            } catch (err) {
                console.error(`[worker] ${game} failed to start`, err)
            }
            this.emit('sessions-changed')
            this.emit('status-changed')
        })
        return this.switching.then(() => this.gameState())
    }

    get activeGame(): GameId | null {
        return this.active?.game ?? null
    }

    gameStatus(): GameStatus {
        return { game: this.activeGame, files: this.active?.filesStatus() ?? null, live: this.active?.liveStatus() ?? null }
    }

    private liveAdapter(): LiveGameAdapter {
        if (!(this.active instanceof LiveGameAdapter)) throw new Error('The active game does not record live')
        return this.active
    }

    async setLiveSettings(settings: Partial<LiveSettings>): Promise<GameStatus> {
        await this.liveAdapter().updateSettings(settings)
        return this.gameStatus()
    }

    async startCapture(): Promise<GameStatus> {
        await this.liveAdapter().startCapture(this.documentsDir)
        return this.gameStatus()
    }

    async stopCapture(): Promise<CaptureResult | null> {
        return this.liveAdapter().stopCapture()
    }

    // ── LMU telemetry folder ────────────────────────────────────────────────

    get lmuFolder(): string | null {
        return this.lmu.activeFolder
    }

    async setFolderSetting(setting: TelemetryFolderSetting): Promise<IndexStatus> {
        await this.lmu.setFolderSetting(setting)
        return this.status()
    }

    async setArchive(enabled: boolean): Promise<IndexStatus> {
        await this.lmu.setArchive(enabled)
        return this.status()
    }

    async rescan(): Promise<IndexStatus> {
        await this.lmu.rescan()
        return this.status()
    }

    /** Sessions of the active game. */
    listSessions() {
        const game = this.activeGame
        return game ? listSessions(this.db, game) : []
    }

    getSessionDetail(id: number): { session: SessionRow; laps: LapRow[]; reference: ReferenceLap | null; note: string; allTags: string[] } {
        const session = getSession(this.db, id)
        if (!session) throw new Error('Session not found')
        return {
            session,
            laps: listLaps(this.db, id),
            reference: getReferenceForSession(this.db, id),
            note: getSessionNote(this.db, id),
            allTags: listAllTags(this.db),
        }
    }

    // ── LMU result logs ──────────────────────────────────────────────────────

    private async resultContext(): Promise<ResultContext> {
        return { playerName: await readPlayerName(this.lmu.activeFolder), replaysFolder: this.lmu.replaysFolder }
    }

    async sessionResult(sessionId: number): Promise<SessionResultDetail | null> {
        const session = getSession(this.db, sessionId)
        if (!session) throw new Error('Session not found')
        return sessionResultDetail(this.db, session, listLaps(this.db, sessionId), await this.resultContext(), getSessionManifest(this.db, sessionId))
    }

    async result(resultId: number): Promise<SessionResult | null> {
        return resultById(this.db, resultId, await this.resultContext())
    }

    async incidentMap(track: string): Promise<IncidentMap> {
        if (!track || track.length > 200) throw new Error('Unknown track')
        this.trackMapsCache ??= new TrackMaps(join(this.userDataDir, 'lmu-tracks'))
        const known = knownPlayerNames(this.db, (await this.resultContext()).playerName)
        return incidentMap(this.db, track, known, this.trackMapsCache, this.lmuRestEnabled)
    }

    async career(): Promise<CareerEntry[]> {
        return career(this.db, await this.resultContext())
    }

    private trackMapsCache: TrackMaps | null = null

    async trackOutline(sessionId: number, driven: Float32Array): Promise<{ name: string; track: Float32Array; pit: Float32Array } | null> {
        const s = getSession(this.db, sessionId)
        if (!s || s.game !== 'lmu' || !s.track || driven.length < 20) return null
        this.trackMapsCache ??= new TrackMaps(join(this.userDataDir, 'lmu-tracks'))
        const o = await this.trackMapsCache.outline(s.track, driven, this.lmuRestEnabled)
        return o ? { name: o.name, track: o.track, pit: o.pit } : null
    }

    private carImagesCache: CarImages | null = null

    async carImage(car: string): Promise<CarImage | null> {
        if (!car || car.length > 200) return null
        this.carImagesCache ??= new CarImages(join(this.userDataDir, 'lmu-cars'))
        return this.carImagesCache.get(car, this.lmuRestEnabled)
    }

    // ── LMU shared memory ────────────────────────────────────────────────────

    private lastLmuCapture: { dir: string; samples: number } | null = null

    lmuLive(): LmuLiveState {
        const src = this.lmu.live.source
        const c = src.capturing
        return {
            connected: src.connected,
            rate: src.rate,
            problem: src.problem,
            capture: c ? { running: true, dir: c.dir, samples: c.samples } : this.lastLmuCapture ? { running: false, ...this.lastLmuCapture } : null,
        }
    }

    async startLmuCapture(): Promise<LmuLiveState> {
        if (this.activeGame !== 'lmu') throw new Error('Choose Le Mans Ultimate first')
        const base = this.documentsDir ? join(this.documentsDir, 'Rays Engineer', 'Captures') : join(this.userDataDir, 'captures')
        await this.lmu.live.source.startCapture(join(base, `lmu-shm-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}`))
        return this.lmuLive()
    }

    async stopLmuCapture(): Promise<LmuLiveState> {
        const r = await this.lmu.live.source.stopCapture()
        if (r) this.lastLmuCapture = r
        return this.lmuLive()
    }

    // ── LMU REST API (opt-in) ────────────────────────────────────────────────

    private get lmuRestEnabled(): boolean {
        return getSetting<boolean>(this.db, KEY_LMU_REST, false) === true
    }

    async lmuConnection(): Promise<LmuConnectionState> {
        if (!this.lmuRestEnabled) return { enabled: false, reachable: null, gameState: null }
        try {
            const s = await navigationState()
            return { enabled: true, reachable: true, gameState: s.gameState }
        } catch {
            return { enabled: true, reachable: false, gameState: null }
        }
    }

    async setLmuConnection(enabled: boolean): Promise<LmuConnectionState> {
        setSetting(this.db, KEY_LMU_REST, enabled === true)
        return this.lmuConnection()
    }

    private requireRest(): void {
        if (!this.lmuRestEnabled) throw new Error('Turn on Settings › LMU connection to control LMU from the app')
    }

    async watchInLmu(resultId: number, et: number | null): Promise<{ message: string }> {
        this.requireRest()
        const r = await this.result(resultId)
        if (!r) throw new Error('Result not found')
        if (!r.replay) throw new Error("No replay of this session in LMU's replays folder")
        const stored = getResult(this.db, resultId)!
        const me = findPlayer(stored.drivers, null, knownPlayerNames(this.db, (await this.resultContext()).playerName))
        return { message: await watchInLmu(r.replay, { et: et !== null && Number.isFinite(et) ? et : null, slot: me?.slot ?? null }) }
    }

    async captureLmuApi(): Promise<{ folder: string; files: number }> {
        this.requireRest()
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
        const base = this.documentsDir ? join(this.documentsDir, 'Rays Engineer', 'Captures') : join(this.userDataDir, 'captures')
        return captureApi(join(base, `lmu-api-${stamp}`))
    }

    trackRecords(): TrackRecord[] {
        const game = this.activeGame
        return game ? trackRecords(this.db, game) : []
    }

    resultsStatus(): ResultsStatus & { matchWindowMin: number } {
        return { ...this.lmu.results.status(), matchWindowMin: getSetting(this.db, KEY_MATCH_WINDOW, DEFAULT_MATCH_WINDOW_MIN) }
    }

    setResultMatchWindow(minutes: number): ResultsStatus & { matchWindowMin: number } {
        if (!Number.isFinite(minutes) || minutes < 0 || minutes > 120) throw new Error('Match window must be 0–120 minutes')
        setSetting(this.db, KEY_MATCH_WINDOW, Math.round(minutes))
        this.emit('sessions-changed')
        return this.resultsStatus()
    }

    setNote(sessionId: number, body: string): void {
        if (!getSession(this.db, sessionId)) throw new Error('Session not found')
        setSessionNote(this.db, sessionId, String(body).slice(0, 20_000))
    }

    setLapNote(lapId: number, body: string): void {
        if (!setLapNote(this.db, lapId, String(body).slice(0, 2_000))) throw new Error('Lap not found')
    }

    setTags(sessionId: number, tags: string[]): void {
        if (!getSession(this.db, sessionId)) throw new Error('Session not found')
        setSessionTags(this.db, sessionId, tags.map(String))
        this.emit('sessions-changed')
    }

    private requireRecording(sessionId: number): { session: SessionRow; path: string } {
        const session = getSession(this.db, sessionId)
        if (!session) throw new Error('Session not found')
        const path = this.recordingPath(session)
        if (!path) throw new Error('Recording file is no longer available')
        return { session, path }
    }

    async exportSession(sessionId: number, target: string): Promise<void> {
        const { session, path } = this.requireRecording(sessionId)
        const result = session.game === 'lmu' ? (await this.sessionResult(sessionId))?.result ?? null : null
        await exportSession(path, session, listLaps(this.db, sessionId), this.appVersion, target, result)
    }

    async exportLap(lapId: number, target: string): Promise<void> {
        const lap = getLap(this.db, lapId)
        if (!lap) throw new Error('Lap not found')
        const { session, path } = this.requireRecording(lap.sessionId)
        await exportLap(path, session, lap, this.appVersion, target)
    }

    /**
     * Files belonging to a session. `lmuFiles` are original recordings — LMU's own or the
     * app's live recordings — moved to the Recycle Bin by the main process; `appFiles` are
     * copies owned by the app (imports, archive), deleted.
     */
    async sessionFiles(sessionId: number): Promise<{ lmuFiles: string[]; appFiles: string[] }> {
        const s = getSession(this.db, sessionId)
        if (!s) throw new Error('Session not found')
        const present = async (p: string) => {
            const snap = await statRecording(p)
            return snap ? (snap.hasWal ? [p, walPath(p)] : [p]) : []
        }
        // Originals (LMU's files and the app's own live recordings, the only copy) go to the Recycle Bin.
        const lmuFiles = (s.origin === 'lmu' || s.origin === 'recorded') && !s.fileMissing ? await present(s.filePath) : []
        const appFiles = [
            ...(s.origin === 'import' ? await present(s.filePath) : []),
            ...(s.archivedPath ? await present(s.archivedPath) : []),
        ]
        return { lmuFiles, appFiles }
    }

    /** Removes a session from the index and deletes the app's own copies. LMU's files are handled by the caller. */
    async removeSession(sessionId: number): Promise<void> {
        const s = getSession(this.db, sessionId)
        if (!s) return
        const { appFiles } = await this.sessionFiles(sessionId)
        for (const f of appFiles) await rm(f, { force: true })
        deleteSession(this.db, sessionId)
        const track = s.trackLayout ?? s.track
        if (track && s.car) refreshAutoReference(this.db, s.game, track, s.car)
        this.emit('sessions-changed')
        this.emit('status-changed')
    }

    /** Imports .rses / .rlap / .duckdb files into the app's data folder and indexes them. */
    async importFiles(files: string[]): Promise<ImportResult & { sessionIds: number[]; games: GameId[] }> {
        const result: ImportResult & { sessionIds: number[]; games: GameId[] } = { imported: 0, duplicates: 0, errors: [], sessionIds: [], games: [] }
        for (const file of files) {
            let unpacked: string | null = null
            try {
                const pkg = await unpackImport(file, this.importDir)
                unpacked = pkg.path
                const snap = await statRecording(unpacked)
                if (!snap) throw new Error('Package contains no readable recording')
                const hash = await hashRecording(unpacked, snap.hasWal)
                const existing = findSessionByHash(this.db, hash)
                if (existing && !(existing.fileMissing && !existing.archivedPath)) {
                    result.duplicates++
                    result.sessionIds.push(existing.id)
                    result.games.push(existing.game)
                    await rm(unpacked, { force: true })
                    await rm(walPath(unpacked), { force: true })
                    continue
                }
                // The recording names its game (metadata "Game"); the parser confirms it later.
                const game = await readRecordingSession(unpacked).then(r => r.game, () => (isGameId(pkg.manifest?.game) ? pkg.manifest.game : 'lmu'))
                if (!isReleasedGame(game)) throw new Error('Recordings of this game are not supported in this version')
                if (existing) deleteSession(this.db, existing.id) // original gone and not archived: replace by the import
                const final = join(this.importDir, `${hash}.duckdb`)
                await rename(unpacked, final)
                if (snap.hasWal) await rename(walPath(unpacked), walPath(final))
                unpacked = null
                const id = insertSession(this.db, { filePath: final, fileHash: hash, fileSize: snap.size, fileMtimeMs: snap.mtimeMs, origin: 'import', game })
                result.games.push(game)
                if (pkg.manifest) setSessionManifest(this.db, id, JSON.stringify(pkg.manifest))
                result.imported++
                result.sessionIds.push(id)
            } catch (err) {
                result.errors.push({ file, error: err instanceof Error ? err.message : String(err) })
                if (unpacked) {
                    await rm(unpacked, { force: true })
                    await rm(walPath(unpacked), { force: true })
                }
            }
        }
        if (result.imported) {
            this.emit('sessions-changed')
            this.parsePending()
        }
        return result
    }

    async analyse(lapIds: number[], referenceLapId: number | null, extraChannels: string[] = []) {
        const ids = [...new Set(lapIds.map(Number))].slice(0, 5)
        const sources = ids.map(id => lapSource(this.db, id))
        const requested = new Set(extraChannels.map(String))
        // The causes of lost time also need the traction and engine speed channels (as for Claude and the voice feedback).
        const coaching = sources[0] ? coachingChannels(sources[0].session.game) : []
        const result = await analyseLaps(sources, referenceLapId ?? ids[0]!, [...new Set([...requested, ...coaching])], dbTraceCache(this.db))
        result.insights = lapInsights(result.laps, sources[0]!.session.game)
        for (const lap of result.laps) lap.extra = Object.fromEntries(Object.entries(lap.extra).filter(([name]) => requested.has(name)))
        return result
    }

    recordingPath(s: SessionRow): string | null {
        return recordingPath(s)
    }

    /** Runs the telemetry reader over every session that needs it; calls coalesce. */
    parsePending(): void {
        if (this.parsing) { this.parseAgain = true; return }
        this.parsing = (async () => {
            do {
                this.parseAgain = false
                for (const s of listSessionsToParse(this.db, READER_VERSION)) {
                    const path = this.recordingPath(s)
                    if (!path) continue
                    try {
                        const r = await readRecordingSession(path)
                        saveParsedSession(this.db, s.id, { ...r, laps: renumberFromManifest(r.laps, getSessionManifest(this.db, s.id)) }, READER_VERSION)
                    } catch (err) {
                        const msg = err instanceof EmptyRecordingError ? err.message : `Could not read recording: ${err instanceof Error ? err.message : String(err)}`
                        saveParseError(this.db, s.id, msg, READER_VERSION)
                    }
                    this.emit('sessions-changed')
                }
            } while (this.parseAgain)
        })().finally(() => { this.parsing = null })
    }

    /** LMU's watched-folder status (the Settings page shows it for LMU). */
    status(): IndexStatus {
        return this.lmu.filesStatus()
    }
}
