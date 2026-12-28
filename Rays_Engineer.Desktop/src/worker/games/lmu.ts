/**
 * Le Mans Ultimate: LMU writes its own recordings; the adapter finds the
 * telemetry folder (Steam libraries, Documents, or the user's choice) and
 * keeps the index in sync with it.
 */
import type { FolderCandidate, IndexStatus, TelemetryFolderSetting } from '../../shared/types'
import { countSessions, getSetting, setSetting, type Db } from '../db'
import { Indexer } from '../indexer/indexer'
import { ResultsIndexer, resultsFolderFor, replaysFolderFor } from '../results/indexer'
import { describeFolder, findTelemetryFolders, gameDetectionDisabled, getSteamRoots, pickBestCandidate } from '../locate/telemetry-folder'
import type { AdapterEvents, GameAdapter } from './types'
import type { FeedbackSettings } from '../../shared/feedback'
import { LmuLive } from './lmu/live'

const KEY_FOLDER = 'telemetryFolder'
const KEY_ARCHIVE = 'archiveSessions'
const DEFAULT_FOLDER: TelemetryFolderSetting = { mode: 'auto', path: null }
const DETECT_INTERVAL_MS = 60_000

export class LmuAdapter implements GameAdapter {
    readonly game = 'lmu' as const
    private readonly indexer: Indexer
    /** LMU's result logs next to the telemetry folder (UserData\Log\Results). */
    readonly results: ResultsIndexer
    /** Voice feedback while driving, from LMU's shared memory (nothing is recorded: LMU does that). */
    readonly live: LmuLive
    private candidates: FolderCandidate[] = []
    private detectTimer: NodeJS.Timeout | null = null

    constructor(private readonly db: Db, archiveDir: string, private readonly documentsDir: string | null, events: AdapterEvents) {
        this.indexer = new Indexer(db, archiveDir, events, { origin: 'lmu', game: 'lmu' })
        this.indexer.archiveEnabled = getSetting(db, KEY_ARCHIVE, false)
        this.results = new ResultsIndexer(db, () => events.sessionsChanged())
        this.live = new LmuLive(db, e => events.feedback(e))
    }

    updateFeedbackSettings(s: FeedbackSettings): void {
        this.live.updateFeedbackSettings(s)
    }

    async start(): Promise<void> {
        await this.live.start()
        await this.applyFolderSetting()
        // In auto mode keep looking, e.g. LMU gets installed or records for the first time.
        this.detectTimer = setInterval(() => {
            if (this.folderSetting.mode === 'auto') void this.applyFolderSetting()
        }, DETECT_INTERVAL_MS)
    }

    async stop(): Promise<void> {
        if (this.detectTimer) clearInterval(this.detectTimer)
        this.detectTimer = null
        this.indexer.stop()
        this.results.stop()
        await this.live.stop()
    }

    get folderSetting(): TelemetryFolderSetting {
        return getSetting(this.db, KEY_FOLDER, DEFAULT_FOLDER)
    }

    get activeFolder(): string | null {
        return this.indexer.activeFolder
    }

    get replaysFolder(): string | null {
        return replaysFolderFor(this.indexer.activeFolder)
    }

    async setFolderSetting(setting: TelemetryFolderSetting): Promise<void> {
        const clean: TelemetryFolderSetting = setting.mode === 'manual' && setting.path
            ? { mode: 'manual', path: setting.path }
            : DEFAULT_FOLDER
        setSetting(this.db, KEY_FOLDER, clean)
        await this.applyFolderSetting()
    }

    async setArchive(enabled: boolean): Promise<void> {
        setSetting(this.db, KEY_ARCHIVE, enabled)
        await this.indexer.setArchiveEnabled(enabled)
    }

    async rescan(): Promise<void> {
        await this.applyFolderSetting()
        await this.indexer.scan()
        await this.results.scan()
    }

    filesStatus(): IndexStatus {
        return {
            folderSetting: this.folderSetting,
            activeFolder: this.indexer.activeFolder,
            activeFolderExists: this.indexer.activeFolder !== null && this.indexer.folderExists,
            candidates: this.candidates,
            pendingFiles: this.indexer.pendingFiles,
            sessionCount: countSessions(this.db, 'lmu'),
            archiveSessions: this.indexer.archiveEnabled,
            lastScanAt: this.indexer.lastScanAt,
            lastError: this.indexer.lastError,
        }
    }

    liveStatus(): null {
        return null
    }

    private async applyFolderSetting(): Promise<void> {
        this.candidates = await findTelemetryFolders({ steamRoots: await getSteamRoots(), documentsDir: gameDetectionDisabled() ? null : this.documentsDir })
        const setting = this.folderSetting
        if (setting.mode === 'manual' && setting.path) {
            const manual = await describeFolder(setting.path, 'manual')
            if (!this.candidates.some(c => c.path === manual.path)) this.candidates = [manual, ...this.candidates]
            this.indexer.setFolder(setting.path)
        } else {
            this.indexer.setFolder(pickBestCandidate(this.candidates)?.path ?? null)
        }
        this.results.setFolder(resultsFolderFor(this.indexer.activeFolder))
    }
}
