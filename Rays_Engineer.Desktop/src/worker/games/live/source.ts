/** A live telemetry source (shared memory poller) as the live game adapter drives it. */
export interface LiveSource {
    start(): Promise<void>
    stop(): Promise<void>
    /** Data is arriving from the game. */
    readonly connected: boolean
    /** Samples per second over the last second. */
    readonly rate: number
    /** Human-readable reason why no data can arrive (missing setup, unsupported OS), or null. */
    readonly problem: string | null
    /** Raw capture into `dir` (raw + decoded samples, for verifying the formats) until stopCapture(). */
    startCapture(dir: string): Promise<void>
    stopCapture(): Promise<{ dir: string; samples: number } | null>
    readonly capturing: { dir: string; samples: number; startedAt: Date; error: string | null } | null
}

/** Counts samples per second. */
export class RateMeter {
    private stamps: number[] = []
    /** `clock` in ms (injectable for tests). */
    constructor(private readonly clock: () => number = () => Date.now()) {}
    tick(now = this.clock()): void {
        this.stamps.push(now)
        while (this.stamps.length && now - this.stamps[0]! > 1000) this.stamps.shift()
    }
    get rate(): number {
        const now = this.clock()
        while (this.stamps.length && now - this.stamps[0]! > 1000) this.stamps.shift()
        return this.stamps.length
    }
}
