import type { GameStatus, LiveStatus } from '@shared/types'
import clsx from 'clsx'
import { useState } from 'react'
import { callWorker } from '../lib/worker'

/**
 * Start / stop of a raw capture (raw + decoded telemetry for checking the formats).
 * Started before a stage or session, it runs until stopped (at most an hour).
 */
export default function RawCapture({ live, onStatus }: { live: LiveStatus; onStatus?: (s: GameStatus) => void }) {
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const c = live.capture
    const running = !!c?.running

    async function toggle() {
        setBusy(true)
        setError(null)
        try {
            if (running) await callWorker('stopCapture', undefined)
            else {
                const s = await callWorker('startCapture', undefined)
                onStatus?.(s)
            }
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e))
        } finally {
            setBusy(false)
        }
    }

    return (
        <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-3">
                <button className={clsx(running ? 'btn-primary' : 'btn-ghost', 'whitespace-nowrap')} disabled={busy || live.connection === 'unavailable'} onClick={() => void toggle()}>
                    {running ? 'Stop raw capture' : 'Start raw capture'}
                </button>
                {running && c && (
                    <span className="flex items-center gap-2 text-xs text-fg-soft">
                        <span className="h-2 w-2 rounded-full bg-accent animate-pulse" />
                        <span className="num">{elapsed(c.startedAt)} · {c.samples.toLocaleString()} samples</span>
                    </span>
                )}
            </div>
            {c && (
                <p className="num break-all text-xs text-fg-subtle select-text">
                    {running ? 'Writing to ' : `Last capture: ${c.samples.toLocaleString()} samples in `}{c.dir}
                </p>
            )}
            {error && <p className="text-xs text-danger-fg">{error}</p>}
        </div>
    )
}

function elapsed(iso: string | null): string {
    if (!iso) return ''
    const s = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000))
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
