import type { SessionResult } from '@shared/results'
import clsx from 'clsx'
import { Loader2, MonitorPlay } from 'lucide-react'
import { useState } from 'react'
import { useWatchInLmu } from '../../lib/useWatchInLmu'

/** Opens the session's replay in LMU (shown only when LMU saved one). */
export default function WatchInLmu({ result }: { result: SessionResult }) {
    const { available, reason, watch } = useWatchInLmu(result)
    const [busy, setBusy] = useState(false)
    const [message, setMessage] = useState<string | null>(null)
    if (!result.replay) return null

    async function run() {
        setBusy(true)
        setMessage(null)
        try { setMessage(await watch(null)) } catch (e) { setMessage(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
    }

    return (
        <span className="flex items-center gap-2">
            {message && <span className="max-w-[320px] truncate text-xs text-fg-muted" title={message}>{message}</span>}
            <button className={clsx('btn-ghost h-8 px-3 text-xs', !available && 'opacity-60')} disabled={!available || busy} onClick={run}
                title={reason ?? `Open the replay "${result.replay.name}" in LMU`}>
                {busy ? <Loader2 size={14} className="animate-spin" /> : <MonitorPlay size={14} />} Watch in LMU
            </button>
        </span>
    )
}
