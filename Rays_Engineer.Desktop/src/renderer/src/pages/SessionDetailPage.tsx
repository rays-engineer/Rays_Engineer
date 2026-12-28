import { stagePart } from '@shared/analysis'
import { formatDelta, formatLapTime, formatSectorTime } from '@shared/format'
import { GAMES, lapNoun } from '@shared/games'
import type { LapRow } from '@shared/types'
import clsx from 'clsx'
import { ArrowLeft, Share, Trash2 } from 'lucide-react'
import NotesTags from '../components/NotesTags'
import ResultPanel from '../components/results/ResultPanel'
import WatchInLmu from '../components/results/WatchInLmu'
import { useWatchInLmu } from '../lib/useWatchInLmu'
import type { PlacedEvent, ResultEvent, SessionResultDetail } from '@shared/results'
import { CarClassChip, SessionTypeChip } from '../components/ui'
import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { MAX_COMPARE, useAnalysisStore } from '../lib/analysisStore'
import { sessionTypeLabel, type CompareLap } from '../lib/compare'
import { formatDateTime } from '../lib/format'
import { callWorker, onWorkerEvent } from '../lib/worker'

type Detail = Awaited<ReturnType<typeof callWorker<'getSession'>>>
const ROW = 'grid gap-3 items-center '

/**
 * Lap table columns with `sectors` sector columns (3 on LMU circuits, otherwise the game's own count);
 * stages name their parts (Warmup / Stage / Cooldown) where circuits number their laps.
 */
function columns(sectors: number, stage: boolean): string {
    const s = sectors ? ` repeat(${sectors}, ${sectors > 4 ? 64 : 72}px)` : ''
    return `32px ${stage ? 80 : 40}px 100px 112px${s} minmax(84px, 140px) minmax(0, 1fr) 40px`
}

export default function SessionDetailPage() {
    const id = Number(useParams().id)
    const [detail, setDetail] = useState<Detail | null>(null)
    const [error, setError] = useState<string | null>(null)
    const basket = useAnalysisStore(s => s.basket)
    const [message, setMessage] = useState<string | null>(null)
    const [result, setResult] = useState<SessionResultDetail | null>(null)
    const navigate = useNavigate()
    const lmuWatch = useWatchInLmu(result?.result ?? null)

    const load = useCallback(() => {
        callWorker('getSession', { id }).then(d => {
            setDetail(d)
            // LMU writes a result log per session (UserData\Log\Results); other games have none.
            if (d.session.game === 'lmu') callWorker('getSessionResult', { sessionId: id }).then(setResult).catch(() => setResult(null))
            else setResult(null)
        }).catch(e => setError(e instanceof Error ? e.message : String(e)))
    }, [id])
    useEffect(() => {
        load()
        return onWorkerEvent('sessions-changed', load)
    }, [load])

    if (error) return <p className="p-6 text-sm text-danger-fg">{error}</p>
    if (!detail) return null
    const { session: s, laps, reference, note: sessionNote, allTags } = detail
    const typeLabel = sessionTypeLabel(s)
    const baseName = [s.trackLayout ?? s.track, typeLabel, s.recordedAt?.slice(0, 10)].filter(Boolean).join(' ')

    async function exportSession() {
        const target = await window.api.dialog.savePackage(baseName, 'rses')
        if (!target) return
        setMessage('Exporting…')
        try { await callWorker('exportSession', { sessionId: s.id, targetPath: target }); setMessage(`Saved ${target}`) }
        catch (e) { setMessage(e instanceof Error ? e.message : String(e)) }
    }

    async function remove() {
        try {
            if (await window.api.sessions.delete(s.id)) navigate('/sessions')
        } catch (e) {
            setMessage(e instanceof Error ? e.message : String(e))
        }
    }

    async function exportLap(lap: LapRow) {
        const target = await window.api.dialog.savePackage(`${baseName} ${lapNoun(s.game).toLowerCase()} ${lap.lapNumber} ${formatLapTime(lap.lapTimeMs).replace(/[:.]/g, '-')}`, 'rlap')
        if (!target) return
        setMessage('Exporting…')
        try { await callWorker('exportLap', { lapId: lap.id, targetPath: target }); setMessage(`Saved ${target}`) }
        catch (e) { setMessage(e instanceof Error ? e.message : String(e)) }
    }

    const complete = laps.filter(l => l.kind === 'lap')
    const valid = complete.filter(l => l.isValid && l.lapTimeMs !== null)
    const best = valid.length ? Math.min(...valid.map(l => l.lapTimeMs!)) : null
    const bestLap = valid.find(l => l.lapTimeMs === best) ?? null
    const sectorCount = Math.max(0, ...complete.map(l => l.sectorMs.length))
    const bests = Array.from({ length: sectorCount }, (_, k) => {
        const v = complete.map(l => l.sectorMs[k] ?? null).filter((x): x is number => x !== null)
        return v.length ? Math.min(...v) : null
    })
    const sectorSum = bests.length && bests.every(b => b !== null) ? bests.reduce((a, b) => a + b!, 0) : null
    const hasSectors = bests.some(b => b !== null)
    const stage = GAMES[s.game].lapModel === 'stage'
    const noun = lapNoun(s.game).toLowerCase()
    const Noun = lapNoun(s.game)
    const measured = s.timing === 'measured'
    const cols = { gridTemplateColumns: columns(hasSectors ? sectorCount : 0, stage) }
    const time = (ms: number | null) => `${measured && ms !== null ? '≈' : ''}${formatLapTime(ms)}`

    async function watchEvent(e: ResultEvent) {
        setMessage('Opening the replay in LMU…')
        try { setMessage(await lmuWatch.watch(e.et)) } catch (err) { setMessage(err instanceof Error ? err.message : String(err)) }
    }

    /** Opens the lap of an incident in Analysis, zoomed to the moment it happened. */
    function openEvent(p: PlacedEvent) {
        useAnalysisStore.getState().openAt({ lapId: p.lapId, offsetS: p.offsetS })
        navigate('/analysis')
    }

    /** Opens a single lap / segment on its own in Analysis; comparisons go through the ticked laps. */
    function view(l: LapRow) {
        useAnalysisStore.getState().select([l.id], l.id)
        navigate('/analysis')
    }

    const picked = new Set(basket.map(l => l.lapId))
    const basketFull = basket.length >= MAX_COMPARE + 1
    function togglePick(l: LapRow) {
        const lap: CompareLap = {
            lapId: l.id, sessionId: s.id, track: s.track, trackLayout: s.trackLayout, car: s.car, lapNumber: l.lapNumber,
            lapTimeMs: l.lapTimeMs, isValid: l.isValid, sessionType: typeLabel, recordedAt: s.recordedAt,
        }
        useAnalysisStore.getState().toggleBasket(lap)
    }

    return (
        <div className="px-10 pt-7 pb-12 flex flex-col gap-6">
            <Link to="/sessions" className="inline-flex items-center gap-1.5 self-start text-[13px] text-fg-muted hover:text-fg">
                <ArrowLeft size={14} /> Sessions
            </Link>

            <header className="-mt-2 flex items-end gap-6">
                {s.game === 'lmu' && s.car && <CarPicture car={s.car} />}
                <div className="flex min-w-0 flex-col gap-2.5">
                    <h1 className="page-title text-[40px]">{s.trackLayout ?? s.track}</h1>
                    <div className="flex flex-wrap items-center gap-2 text-[13px] text-fg-2">
                        <SessionTypeChip type={typeLabel} />
                        <CarClassChip carClass={s.carClass} />
                        {measured && <span className="chip bg-active font-normal text-fg-2" title="The game reports no official stage time: start and finish come from the car moving off and stopping">≈ Measured times</span>}
                        {[s.car, s.weather, s.recordedAt && formatDateTime(s.recordedAt)].filter(Boolean).map((t, i) => (
                            <span key={i} className="flex items-center gap-2">{i > 0 && <span className="text-fg-ghost">·</span>}{t}</span>
                        ))}
                    </div>
                </div>
                <div className="ml-auto flex gap-2">
                    <button className="btn-ghost w-10 px-0 hover:text-danger-fg" onClick={remove} aria-label="Delete session" title="Delete session">
                        <Trash2 size={16} />
                    </button>
                    <button className="btn-ghost" onClick={exportSession} title="Export the whole session as .rses">
                        <Share size={16} /> Export .rses
                    </button>
                </div>
            </header>
            {message && <p className="-mt-3 text-xs text-fg-muted break-all">{message}</p>}

            <section aria-label="Summary" className={clsx('grid gap-3', hasSectors ? 'grid-cols-4' : 'grid-cols-3')}>
                <Stat label={`Best ${noun}`} value={time(best)} accent sub={bestLap ? `${Noun} ${bestLap.lapNumber}` : `No valid ${noun}`} />
                {hasSectors && <Stat label="Best sectors combined" value={time(sectorSum)} best
                    sub={sectorSum !== null && best !== null ? `${formatDelta(sectorSum - best)} vs best ${noun}` : '—'} />}
                <Stat label={lapNoun(s.game, true)} value={String(complete.length)} sub={`${valid.length} valid`} />
                <Stat label="Reference" value={reference ? time(reference.lapTimeMs) : '—'} sub={`Best valid ${noun} for ${stage ? 'stage' : 'track'} + car`} />
            </section>

            {result && <ResultPanel result={result.result} placed={result.placed} onOpenEvent={openEvent}
                onWatchEvent={lmuWatch.available ? watchEvent : undefined} actions={<WatchInLmu result={result.result} />} />}

            {best !== null && !stage && <LapTimeStrip laps={laps} best={best} picked={picked} />}

            <div className={clsx('grid gap-4', hasSectors && 'grid-cols-[minmax(0,1fr)_300px]')}>
                <section aria-label="Session notes and tags" className="card flex flex-col gap-3">
                    <NotesTags sessionId={s.id} note={sessionNote} tags={s.tags} allTags={allTags} />
                </section>
                {hasSectors && <section aria-label="Sector bests" className="card flex flex-col gap-2.5">
                    <h2 className="section-title">Sector bests</h2>
                    {bests.map((b, k) => {
                        const lap = complete.find(l => b !== null && l.sectorMs[k] === b)
                        return (
                            <div key={k} className="flex items-baseline gap-3">
                                <span className="label w-7">S{k + 1}</span>
                                <span className="num text-base font-semibold text-best">{formatSectorTime(b)}</span>
                                {lap && <span className="ml-auto text-xs text-fg-subtle">{noun} {lap.lapNumber}</span>}
                            </div>
                        )
                    })}
                </section>}
            </div>

            <p className="text-xs text-fg-subtle">Click a {noun} time to view it on its own, or tick {noun}s — also from other sessions of the same {stage ? 'stage' : 'track'} — and compare them in the panel on the right.</p>

            <section aria-label={lapNoun(s.game, true)} className="-mt-2 sect">
                <div className={clsx(ROW, 'h-11 border-b border-edge')} style={cols}>
                    <span /><span className="label">{stage ? '' : Noun}</span><span className="label text-right">Time</span><span className="label">Δ Best</span>
                    {hasSectors && bests.map((_, k) => <span key={k} className="label text-right">S{k + 1}</span>)}
                    <span className="label pl-3">Info</span><span className="label">Notes</span><span />
                </div>
                {laps.map(l => {
                    const isBest = l.kind === 'lap' && l.isValid && l.lapTimeMs === best
                    const delta = l.isValid && best !== null && l.lapTimeMs !== null && !isBest ? l.lapTimeMs - best : null
                    return (
                        <div key={l.id} className={clsx(ROW, 'group h-11 border-t border-row bleed hover:bg-hover', l.kind === 'partial' && 'text-fg-faint')} style={cols}>
                            <span className="flex">
                                {l.kind === 'lap' && (
                                    <input type="checkbox" className="h-4 w-4 accent-accent" aria-label={`Add ${noun} ${l.lapNumber} to comparison`}
                                        title={basketFull && !picked.has(l.id) ? `At most ${MAX_COMPARE + 1} laps` : 'Add to comparison'}
                                        checked={picked.has(l.id)} disabled={basketFull && !picked.has(l.id)} onChange={() => togglePick(l)} />
                                )}
                            </span>
                            {stage
                                ? <span className="text-xs text-fg-subtle">{stagePart(l, laps)}</span>
                                : <span className="num text-fg-subtle">{l.lapNumber}</span>}
                            <span className={clsx('num text-right', isBest ? 'font-semibold text-accent' : l.isValid ? 'text-fg-strong' : 'text-fg-faint', l.kind === 'lap' && !l.isValid && 'line-through')}>
                                {l.kind === 'lap' ? (
                                    <button className="hover:underline underline-offset-4" title={`View this ${noun}`} onClick={() => view(l)}>
                                        {time(l.lapTimeMs)}
                                    </button>
                                ) : (
                                    // Duration of the segment; opens it on its own (not part of comparisons).
                                    <button className="hover:underline underline-offset-4" title="View on its own (not compared)" onClick={() => view(l)}>
                                        {formatLapTime(Math.round((l.endTs - l.startTs) * 1000))}
                                    </button>
                                )}
                            </span>
                            <span className="flex items-center gap-2">
                                {delta !== null && <>
                                    <span className="h-1.5 rounded-full bg-track" style={{ width: Math.max(3, Math.min(56, Math.round(delta / 1500 * 56))) }} />
                                    <span className="num text-xs text-fg-muted">{formatDelta(delta)}</span>
                                </>}
                            </span>
                            {hasSectors && bests.map((b, k) => {
                                const v = l.sectorMs[k] ?? null
                                return (
                                    <span key={k} className={clsx('num text-right', v !== null && v === b ? 'font-semibold text-best' : 'text-fg-2')}>
                                        {l.kind === 'lap' ? formatSectorTime(v) : ''}
                                    </span>
                                )
                            })}
                            <span className="truncate pl-3 text-xs text-fg-subtle">{info(l, stage, laps, result?.lapPositions[l.id])}</span>
                            <LapNote lap={l} />
                            <span className="flex justify-end">
                                {l.kind === 'lap' && (
                                    <button aria-label={`Export ${noun} ${l.lapNumber} as .rlap`} title={`Export ${noun} as .rlap`} onClick={() => exportLap(l)} className="btn-icon">
                                        <Share size={14} />
                                    </button>
                                )}
                            </span>
                        </div>
                    )
                })}
            </section>
        </div>
    )
}

/** One bar per lap, taller = slower; the best lap in the accent colour, invalid laps hatched. */
function LapTimeStrip({ laps, best, picked }: { laps: LapRow[]; best: number; picked: Set<number> }) {
    const timed = laps.filter(l => l.kind === 'lap' && l.lapTimeMs !== null)
    const slowest = Math.max(...timed.filter(l => l.isValid).map(l => l.lapTimeMs!))
    const lo = best - 300
    const hi = Math.max(best + 1000, Math.min(slowest, best + 3000))
    return (
        <section aria-label="Lap times" className="sect pt-5 pb-3.5 flex flex-col gap-3">
            <div className="flex items-baseline gap-3">
                <h2 className="section-title">Lap times</h2>
                <span className="text-xs text-fg-subtle">Shorter is faster · hatched = invalid</span>
            </div>
            <div className="flex h-[132px] items-end gap-1.5 border-b border-edge">
                {laps.map(l => {
                    if (l.kind !== 'lap' || l.lapTimeMs === null) {
                        return <div key={l.id} className="flex h-full flex-1 items-end justify-center"><div className="h-1 w-full max-w-10 rounded-sm bg-edge" title={`Lap ${l.lapNumber} — incomplete`} /></div>
                    }
                    const isBest = l.isValid && l.lapTimeMs === best
                    const h = Math.round(20 + Math.max(0, Math.min(1, (l.lapTimeMs - lo) / (hi - lo))) * 90)
                    return (
                        <div key={l.id} className="flex h-full flex-1 flex-col items-center justify-end gap-1" title={`Lap ${l.lapNumber} · ${formatLapTime(l.lapTimeMs)}`}>
                            <span className={clsx('num text-[11px]', isBest ? 'text-accent' : 'text-fg-subtle')}>
                                {!l.isValid ? 'inv' : isBest ? formatLapTime(l.lapTimeMs).slice(2) : `+${((l.lapTimeMs - best) / 1000).toFixed(1)}`}
                            </span>
                            <div className={clsx('w-full max-w-10 rounded-t', isBest ? 'bg-accent' : l.isValid ? (picked.has(l.id) ? 'bg-fg-ghost' : 'bg-track') : '')}
                                style={{ height: h, ...(l.isValid ? {} : { background: 'repeating-linear-gradient(135deg, rgb(var(--c-edge-strong)) 0 4px, rgb(var(--c-hover)) 4px 8px)' }) }} />
                        </div>
                    )
                })}
            </div>
            <div className="flex gap-1.5">
                {laps.map(l => <span key={l.id} className="num flex-1 text-center text-xs text-fg-faint">{l.lapNumber}</span>)}
            </div>
        </section>
    )
}

/** Generated facts about a lap (validity, pit, partial) — not editable, unlike the user's notes. */
function info(l: LapRow, stage: boolean, laps: LapRow[], position?: number): string {
    const pos = position !== undefined ? `P${position}` : null
    if (l.kind === 'partial') {
        if (!stage) return [pos, l.inPits ? 'Out / in lap' : 'Incomplete'].filter(Boolean).join(' · ')
        return stagePart(l, laps) === 'Stage' ? 'Not a complete run' : ''
    }
    const parts: string[] = pos ? [pos] : []
    if (!l.isValid) parts.push('Invalid')
    if (l.inPits) parts.push('Pit')
    return parts.join(' · ')
}

/** The user's own note on a lap: inline, saved on blur or Enter, Escape reverts. */
function LapNote({ lap }: { lap: LapRow }) {
    const [saved, setSaved] = useState(lap.note)
    const [text, setText] = useState(lap.note)
    useEffect(() => { setSaved(lap.note); setText(lap.note) }, [lap.id, lap.note])

    async function save() {
        const body = text.trim()
        if (body === saved) return
        try {
            await callWorker('setLapNote', { lapId: lap.id, body })
            setSaved(body)
        } catch {
            setText(saved)
        }
    }

    return (
        <input value={text} onChange={e => setText(e.target.value)} onBlur={() => void save()} maxLength={2000}
            onKeyDown={e => {
                if (e.key === 'Enter') e.currentTarget.blur()
                if (e.key === 'Escape') { setText(saved); setTimeout(() => (e.target as HTMLInputElement).blur()) }
            }}
            aria-label={`Note for lap ${lap.lapNumber}`} placeholder="+ note" title={text || 'Add a note to this lap'}
            className="h-[30px] w-full truncate rounded-md border border-transparent bg-transparent px-2 text-xs text-fg-soft placeholder:text-fg-faint placeholder:opacity-0 group-hover:placeholder:opacity-100 focus:placeholder:opacity-100 focus:border-edge-strong focus:bg-field focus:outline-none" />
    )
}

function Stat({ label, value, sub, accent, best }: { label: string; value: string; sub: string; accent?: boolean; best?: boolean }) {
    return (
        <div className="sect py-4 flex flex-col gap-1.5">
            <span className="label">{label}</span>
            <span className={clsx('num text-[28px] font-semibold leading-tight', accent ? 'text-accent' : best ? 'text-best' : 'text-fg-strong')}>{value}</span>
            <span className="text-xs text-fg-subtle">{sub}</span>
        </div>
    )
}

/** LMU's own picture of the car (only once fetched through the LMU connection). */
function CarPicture({ car }: { car: string }) {
    const [url, setUrl] = useState<string | null>(null)
    useEffect(() => {
        let u: string | null = null
        let cancelled = false
        callWorker('getCarImage', { car }).then(img => {
            if (cancelled || !img) return
            u = URL.createObjectURL(new Blob([img.data as BlobPart], { type: img.mime }))
            setUrl(u)
        }).catch(() => {})
        return () => { cancelled = true; if (u) URL.revokeObjectURL(u) }
    }, [car])
    if (!url) return null
    return <img src={url} alt="" className="h-[84px] w-auto shrink-0 rounded-lg border border-edge bg-card object-contain" />
}
