/** Wording and colour of a live recorder's state (sidebar and Recording page). */
import type { LiveStatus } from '@shared/types'

export function liveDot(live: LiveStatus): string {
    return live.connection === 'recording' ? 'bg-accent animate-pulse'
        : live.connection === 'connected' ? 'bg-ok'
        : live.connection === 'waiting' ? 'bg-fg-faint'
        : 'bg-loss'
}

export function liveHeadline(live: LiveStatus, gameName: string): string {
    switch (live.connection) {
        case 'recording': return `Recording ${elapsed(live.run?.startedAt)}`
        case 'connected': return live.settings.paused ? 'Connected · paused' : 'Connected · ready'
        case 'waiting': return `Waiting for ${gameName}`
        default: return 'Live recording unavailable'
    }
}

function elapsed(iso: string | undefined): string {
    if (!iso) return ''
    const s = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000))
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
