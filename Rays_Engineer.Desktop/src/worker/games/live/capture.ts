/**
 * Raw capture of a live source, for verifying the data formats against the
 * layouts: raw bytes and the same samples decoded, appended to files in a
 * folder while the capture runs (started and stopped by the user).
 */
import { appendFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const FLUSH_MS = 1000

export class CaptureWriter {
    private queued = new Map<string, (Uint8Array | string)[]>()
    private timer: NodeJS.Timeout | null = null
    private writing: Promise<void> = Promise.resolve()
    private failed: string | null = null
    samples = 0
    readonly startedAt = new Date()

    private constructor(readonly dir: string) {}

    static async open(dir: string): Promise<CaptureWriter> {
        await mkdir(dir, { recursive: true })
        const w = new CaptureWriter(dir)
        w.timer = setInterval(() => w.flush(), FLUSH_MS)
        return w
    }

    get error(): string | null {
        return this.failed
    }

    /** Queues data for a file (bytes as is, text as one line). */
    add(file: string, data: Uint8Array | string): void {
        const list = this.queued.get(file) ?? []
        list.push(typeof data === 'string' ? `${data}\n` : data)
        this.queued.set(file, list)
    }

    async writeOnce(file: string, data: Uint8Array | string): Promise<void> {
        await writeFile(join(this.dir, file), data)
    }

    private flush(): Promise<void> {
        const batch = this.queued
        this.queued = new Map()
        this.writing = this.writing.then(async () => {
            for (const [file, parts] of batch) {
                const bytes = parts.map(p => (typeof p === 'string' ? Buffer.from(p, 'utf8') : p))
                try { await appendFile(join(this.dir, file), Buffer.concat(bytes)) } catch (err) { this.failed = String(err) }
            }
        })
        return this.writing
    }

    /** Writes what is queued plus the README and stops. */
    async close(readme: string[]): Promise<{ dir: string; samples: number }> {
        if (this.timer) clearInterval(this.timer)
        this.timer = null
        await this.flush()
        const seconds = Math.round((Date.now() - this.startedAt.getTime()) / 1000)
        await writeFile(join(this.dir, 'README.txt'), [...readme, `duration: ${seconds} s, samples: ${this.samples}`, ''].join('\n'))
        return { dir: this.dir, samples: this.samples }
    }
}
