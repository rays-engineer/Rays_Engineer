import type { ResultEvent } from '@shared/results'

/** Session clock (s) → "12:05". */
export function sessionClock(et: number): string {
    const s = Math.max(0, Math.floor(et))
    const h = Math.floor(s / 3600)
    const m = Math.floor((s % 3600) / 60)
    const sec = String(s % 60).padStart(2, '0')
    return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}

export function eventText(e: ResultEvent, playerName: string | null): string {
    const who = e.driver === playerName ? '' : `${e.driver}: `
    switch (e.type) {
        case 'contact': {
            const other = e.otherIsCar && e.other === playerName ? e.driver : e.other
            const what = e.otherIsCar ? `Contact with ${other}` : `Hit ${(e.other ?? 'an object').toLowerCase()}`
            const prefix = e.otherIsCar && (e.driver === playerName || e.other === playerName) ? '' : who
            return `${prefix}${what}${e.impact !== null ? ` · impact ${Math.round(e.impact)}` : ''}`
        }
        case 'penalty': return `${who}${e.kind ?? 'Penalty'}${e.reason ? ` — ${e.reason}` : ''}`
        case 'track-limits': return `${who}Track limits: ${e.kind ?? '—'}`
        case 'damage': return `${who}${e.kind ? `${e.kind[0]!.toUpperCase()}${e.kind.slice(1)}` : 'New'} damage`
    }
}
