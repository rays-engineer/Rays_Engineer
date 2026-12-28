import type { CareerEntry, IncidentMap, IncidentPoint, ResultEventType } from '@shared/results'
import { incidentTracks } from '../../lib/career'
import clsx from 'clsx'
import { Loader2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAnalysisStore } from '../../lib/analysisStore'
import { formatDateTime } from '../../lib/format'
import { eventText, sessionClock } from '../../lib/results'
import { callWorker } from '../../lib/worker'

const W = 760
const H = 420
const PAD = 24

const TYPES: { type: ResultEventType; label: string; color: string }[] = [
    { type: 'contact', label: 'Contacts', color: 'rgb(var(--c-loss))' },
    { type: 'penalty', label: 'Penalties', color: 'rgb(var(--c-danger-fg))' },
    { type: 'track-limits', label: 'Track limits', color: 'rgb(var(--c-gain))' },
    { type: 'damage', label: 'Damage', color: 'rgb(var(--c-warn-fg))' },
]
const COLOR = Object.fromEntries(TYPES.map(t => [t.type, t.color])) as Record<ResultEventType, string>

/** Career › Incident map: the user's incidents on one track, from all its result logs. */
export default function IncidentMapCard({ entries }: { entries: CareerEntry[] }) {
    const tracks = useMemo(() => incidentTracks(entries), [entries])
    const [track, setTrack] = useState<string | null>(null)
    const shown = track && tracks.some(t => t.track === track) ? track : tracks[0]?.track ?? null
    const [map, setMap] = useState<IncidentMap | null>(null)
    const [loading, setLoading] = useState(false)
    const [hidden, setHidden] = useState<Set<ResultEventType>>(new Set())
    const navigate = useNavigate()

    useEffect(() => {
        if (!shown) return
        let cancelled = false
        setLoading(true)
        callWorker('getIncidentMap', { track: shown })
            .then(m => { if (!cancelled) setMap(m) })
            .catch(() => { if (!cancelled) setMap(null) })
            .finally(() => { if (!cancelled) setLoading(false) })
        return () => { cancelled = true }
    }, [shown, entries])

    if (!tracks.length) return null

    function open(p: IncidentPoint) {
        useAnalysisStore.getState().openAt({ lapId: p.lapId, offsetS: p.offsetS })
        navigate('/analysis')
    }

    return (
        <section aria-label="Incident map" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-3">
                <h2 className="section-title">Incident map</h2>
                <span className="text-xs text-fg-subtle">Where your incidents happened · click one to see it in the traces</span>
                <select className="field ml-auto h-9 w-72" aria-label="Track" value={shown ?? ''} onChange={e => setTrack(e.target.value)}>
                    {tracks.map(t => <option key={t.track} value={t.track}>{t.track} ({t.incidents})</option>)}
                </select>
            </div>
            <div className="relative sect p-4">
                {loading && <Loader2 size={18} className="absolute right-4 top-4 animate-spin text-fg-subtle" />}
                {map && map.track === shown ? <MapView map={map} hidden={hidden} onOpen={open} /> : <div style={{ aspectRatio: `${W} / ${H}` }} />}
                {map && map.track === shown && (
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                        {TYPES.map(t => {
                            const n = map.points.filter(p => p.type === t.type).length
                            const off = hidden.has(t.type)
                            return (
                                <button key={t.type} disabled={!n} onClick={() => setHidden(h => { const x = new Set(h); if (off) x.delete(t.type); else x.add(t.type); return x })}
                                    aria-pressed={!off} title={off ? `Show ${t.label.toLowerCase()}` : `Hide ${t.label.toLowerCase()}`}
                                    className={clsx('chip gap-1.5 bg-active font-normal', off || !n ? 'text-fg-faint' : 'text-fg-2')}>
                                    <span className="h-2 w-2 rounded-full" style={{ background: off || !n ? 'rgb(var(--c-edge-strong))' : t.color }} />
                                    {t.label} <span className="num">{n}</span>
                                </button>
                            )
                        })}
                        {map.unplaced > 0 && <span className="ml-auto text-xs text-fg-subtle">{map.unplaced} without a recording are not on the map</span>}
                    </div>
                )}
            </div>
        </section>
    )
}

function MapView({ map, hidden, onOpen }: { map: IncidentMap; hidden: Set<ResultEventType>; onOpen: (p: IncidentPoint) => void }) {
    const geo = useMemo(() => {
        const lines: Float32Array[] = map.outline ? [map.outline.track, map.outline.pit] : [map.line]
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
        const add = (x: number, y: number) => { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y) }
        for (const l of lines) for (let k = 0; k + 1 < l.length; k += 2) add(l[k]!, l[k + 1]!)
        for (const p of map.points) add(p.x, p.y)
        if (!Number.isFinite(minX)) return null
        const scale = Math.min((W - 2 * PAD) / (maxX - minX || 1), (H - 2 * PAD) / (maxY - minY || 1))
        const ox = (W - (maxX - minX) * scale) / 2
        const oy = (H - (maxY - minY) * scale) / 2
        const pt = (x: number, y: number): [number, number] => [ox + (x - minX) * scale, H - (oy + (y - minY) * scale)]
        const path = (l: Float32Array, closed: boolean) => {
            let d = ''
            for (let k = 0; k + 1 < l.length; k += 2) { const [x, y] = pt(l[k]!, l[k + 1]!); d += `${k ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}` }
            return d && closed ? `${d}Z` : d
        }
        return {
            track: path(map.outline ? map.outline.track : map.line, !!map.outline),
            pit: map.outline ? path(map.outline.pit, false) : '',
            pt,
        }
    }, [map])

    if (!geo) return <p className="text-sm text-fg-subtle">No recording of this track to draw it.</p>
    return (
        <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label={`Incident map of ${map.track}: ${map.points.length} incidents`}>
            {geo.pit && <path d={geo.pit} fill="none" stroke="rgb(var(--c-track))" strokeWidth={3} strokeLinejoin="round" strokeLinecap="round" opacity={0.6} />}
            <path d={geo.track} fill="none" stroke="rgb(var(--c-track))" strokeWidth={7} strokeLinejoin="round" strokeLinecap="round" />
            {map.points.filter(p => !hidden.has(p.type)).map((p, i) => {
                const [x, y] = geo.pt(p.x, p.y)
                return (
                    <circle key={i} cx={x} cy={y} r={4.5} fill={COLOR[p.type]} fillOpacity={0.4} stroke={COLOR[p.type]} strokeOpacity={0.7} strokeWidth={1}
                        className="cursor-pointer hover:fill-opacity-100" onClick={() => onOpen(p)}>
                        <title>{`${eventText({ ...p, driver: 'You' }, 'You')}\n${formatDateTime(p.startedAt)} · ${p.sessionType} · lap ${p.lapNumber} · ${sessionClock(p.et)}`}</title>
                    </circle>
                )
            })}
        </svg>
    )
}
