/**
 * Keeps LMU's result logs (UserData\Log\Results\*.xml) in the index: a periodic scan plus fs.watch,
 * files parsed once they have not changed for a few seconds, re-parsed when size, mtime or the
 * parser version change. Results stay in the index when LMU deletes old logs.
 */
import { watch, type FSWatcher } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { Db } from '../db'
import { parseResultLog, RESULT_PARSER_VERSION } from './parser'
import { countResults, listResultFiles, saveResultFile } from './store'

const PERIODIC_SCAN_MS = 30_000
const WATCH_DEBOUNCE_MS = 1_500
/** LMU writes the log at the end of the session in one go; younger files wait for the next scan. */
const SETTLE_MS = 3_000

/** <LMU>\UserData\Telemetry → <LMU>\UserData\Log\Results; null if the folder is not LMU's. */
export function resultsFolderFor(telemetryFolder: string | null): string | null {
    if (!telemetryFolder || basename(telemetryFolder).toLowerCase() !== 'telemetry') return null
    const userData = dirname(telemetryFolder)
    return basename(userData).toLowerCase() === 'userdata' ? join(userData, 'Log', 'Results') : null
}

/** <LMU>\UserData\Telemetry → <LMU>\UserData\Replays. */
export function replaysFolderFor(telemetryFolder: string | null): string | null {
    const results = resultsFolderFor(telemetryFolder)
    return results ? join(dirname(dirname(results)), 'Replays') : null
}

export class ResultsIndexer {
    private folder: string | null = null
    private watcher: FSWatcher | null = null
    private periodic: NodeJS.Timeout | null = null
    private debounce: NodeJS.Timeout | null = null
    private scanning: Promise<void> | null = null
    private again = false

    folderExists = false
    lastError: string | null = null

    constructor(private readonly db: Db, private readonly changed: () => void) {}

    get activeFolder(): string | null {
        return this.folder
    }

    status() {
        return { folder: this.folder, folderExists: this.folderExists, ...countResults(this.db), lastError: this.lastError }
    }

    setFolder(folder: string | null): void {
        if (folder === this.folder) return
        this.stop()
        this.folder = folder
        if (!folder) return
        this.periodic = setInterval(() => void this.scan(), PERIODIC_SCAN_MS)
        this.periodic.unref?.()
        void this.scan()
    }

    stop(): void {
        if (this.periodic) clearInterval(this.periodic)
        if (this.debounce) clearTimeout(this.debounce)
        this.watcher?.close()
        this.periodic = this.debounce = null
        this.watcher = null
        this.folder = null
    }

    scan(): Promise<void> {
        if (this.scanning) {
            this.again = true
            return this.scanning
        }
        this.scanning = (async () => {
            try {
                do {
                    this.again = false
                    await this.scanOnce()
                } while (this.again)
            } finally {
                this.scanning = null
            }
        })()
        return this.scanning
    }

    private ensureWatcher(folder: string): void {
        if (this.watcher) return
        try {
            this.watcher = watch(folder, () => {
                if (this.debounce) clearTimeout(this.debounce)
                this.debounce = setTimeout(() => void this.scan(), WATCH_DEBOUNCE_MS)
            })
            this.watcher.on('error', () => { this.watcher?.close(); this.watcher = null })
        } catch {
            this.watcher = null
        }
    }

    private async scanOnce(): Promise<void> {
        const folder = this.folder
        if (!folder) return
        let names: string[]
        try {
            names = (await readdir(folder)).filter(n => n.toLowerCase().endsWith('.xml'))
            this.folderExists = true
        } catch {
            this.folderExists = false
            return
        }
        this.ensureWatcher(folder)

        const known = new Map(listResultFiles(this.db).map(f => [f.file_path, f]))
        let changed = false
        let error: string | null = null
        for (const name of names) {
            const path = join(folder, name)
            try {
                const st = await stat(path)
                if (Date.now() - st.mtimeMs < SETTLE_MS) { this.again = true; continue }
                const mtimeMs = Math.round(st.mtimeMs)
                const k = known.get(path)
                if (k && k.file_size === st.size && k.file_mtime_ms === mtimeMs && k.parser_version === RESULT_PARSER_VERSION) continue
                const f = { path, size: st.size, mtimeMs, parserVersion: RESULT_PARSER_VERSION }
                try {
                    saveResultFile(this.db, f, parseResultLog(await readFile(path, 'utf8')), null)
                } catch (err) {
                    saveResultFile(this.db, f, null, err instanceof Error ? err.message : String(err))
                }
                changed = true
            } catch (err) {
                error = `${name}: ${err instanceof Error ? err.message : String(err)}`
            }
        }
        this.lastError = error
        if (changed) this.changed()
        // Files settling: look again shortly instead of waiting for the periodic scan.
        if (this.again) await new Promise(r => setTimeout(r, SETTLE_MS))
    }
}
