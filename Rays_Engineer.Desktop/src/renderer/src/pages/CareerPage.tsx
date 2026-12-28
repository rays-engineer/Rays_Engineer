import { formatDelta, formatLapTime } from '@shared/format'
import type { CareerEntry, TrackRecord } from '@shared/results'
import clsx from 'clsx'
import { ChevronDown, ChevronUp, Trophy } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import EmptyState from '../components/EmptyState'
import IncidentMapCard from '../components/results/IncidentMapCard'
import { CarClassChip, SessionTypeChip } from '../components/ui'
import { careerStats, DEFAULT_RECORD_SORT, nextRecordSort, sortRecords, type RecordSort, type RecordSortKey } from '../lib/career'
import { formatDateTime } from '../lib/format'
import { useActiveGame } from '../lib/gameStore'
import { useWorkerQuery } from '../lib/useWorker'

type TypeFilter = 'all' | 'Race' | 'Qualify' | 'Practice'
const TYPE_LABEL: Record<TypeFilter, string> = { all: 'All', Race: 'Races', Qualify: 'Qualifying', Practice: 'Practice' }

type CareerTab = 'incidents' | 'results' | 'bests'
const TAB_LABEL: Record<CareerTab, string> = { incidents: 'Incident map', results: 'Results', bests: 'Personal bests' }
const TAB_KEY = 'rays.career.tab'

/** The open tab, remembered per viewer (storage may be unavailable). */
function loadTab(): CareerTab {
    try {
        const v = localStorage.getItem(TAB_KEY)
        return v && v in TAB_LABEL ? v as CareerTab : 'incidents'
    } catch {
        return 'incidents'
    }
}

/** Career: results and discipline from LMU's result logs, personal bests from the telemetry of any game. */
export default function CareerPage() {
    const game = useActiveGame()
    const lmu = game.id === 'lmu'
    const { data: records } = useWorkerQuery('getTrackRecords', ['sessions-changed'])

    return (
        <div className="px-10 pt-7 pb-12 flex flex-col gap-7">
            <h1 className="page-title text-[40px]">Career</h1>
            {lmu ? <LmuCareer records={records} /> : <Tracks records={records} />}
        </div>
    )
}

/** LMU: summary tiles, then the incident map, results and personal bests as tabs. */
function LmuCareer({ records }: { records: TrackRecord[] | null }) {
    const { data: entries } = useWorkerQuery('getCareer', ['sessions-changed'])
    const [tab, setTabState] = useState<CareerTab>(loadTab)
    const stats = useMemo(() => careerStats(entries ?? []), [entries])
    if (!entries) return null
    if (entries.length === 0) {
        return <>
            <EmptyState icon={<Trophy size={28} />} title="No results yet">
                <p>LMU writes a result log after every session (UserData\Log\Results). Drive a session — or check Settings › Race results if you already have some.</p>
            </EmptyState>
            <Tracks records={records} />
        </>
    }
    const setTab = (t: CareerTab) => {
        setTabState(t)
        try { localStorage.setItem(TAB_KEY, t) } catch { /* storage unavailable */ }
    }
    const top = stats.penaltiesByReason.slice(0, 3).map(([r, n]) => `${n}× ${r}`).join(' · ')

    return <>
        <section aria-label="Results summary" className="grid grid-cols-5 gap-3">
            <Tile label="Races" value={String(stats.races)} sub={`${stats.wins} wins · ${stats.podiums} podiums${stats.dnfs ? ` · ${stats.dnfs} DNF` : ''}`} accent />
            <Tile label="Positions gained" value={`${stats.gained > 0 ? '+' : ''}${stats.gained}`}
                sub={stats.bestComeback ? `Best: +${stats.bestComeback.gained} at ${stats.bestComeback.entry.track ?? '—'}` : 'Finish vs grid, finished races'} />
            <Tile label="Incidents / 100 km" value={stats.incidentsPer100Km !== null ? stats.incidentsPer100Km.toFixed(1) : '—'}
                sub={`${stats.incidents} in ${Math.round(stats.distanceKm).toLocaleString('en')} km · contacts, penalties, track limits`} />
            <Tile label="Clean driving" value={`${Math.round(stats.currentCleanKm)} km`}
                sub={`since the last incident · longest ${Math.round(stats.longestCleanKm)} km`} />
            <Tile label="Invalid laps" value={stats.invalidShare !== null ? `${Math.round(stats.invalidShare * 100)} %` : '—'}
                sub={stats.telemetryLaps ? `${stats.invalidLaps} of ${stats.telemetryLaps} laps in your recordings` : 'No recorded laps for these sessions'} />
        </section>
        {top && <p className="-mt-4 text-xs text-fg-subtle">Penalties: {top}</p>}

        <div role="tablist" aria-label="Career views" className="segmented self-start">
            {(Object.keys(TAB_LABEL) as CareerTab[]).map(t => (
                <button key={t} role="tab" aria-selected={tab === t} className={clsx('segment capitalize', tab === t && 'segment-on')} onClick={() => setTab(t)}>{TAB_LABEL[t]}</button>
            ))}
        </div>

        {tab === 'incidents' && <IncidentMapCard entries={entries} />}
        {tab === 'results' && <Results entries={entries} />}
        {tab === 'bests' && (records && records.length > 0
            ? <Tracks records={records} />
            : <p className="text-sm text-fg-subtle">No personal bests yet — they come from your recorded laps.</p>)}
    </>
}

function Results({ entries }: { entries: CareerEntry[] }) {
    const [type, setType] = useState<TypeFilter>('all')
    const navigate = useNavigate()
    const shown = entries.filter(e => type === 'all' || e.sessionType === type)

    return (
        <section aria-label="Results" className="flex flex-col gap-3">
            <div className="flex items-center gap-3">
                <h2 className="section-title">Results</h2>
                <div role="tablist" aria-label="Session type" className="segmented ml-auto">
                    {(Object.keys(TYPE_LABEL) as TypeFilter[]).map(t => (
                        <button key={t} role="tab" aria-selected={type === t} className={clsx('segment', type === t && 'segment-on')} onClick={() => setType(t)}>{TYPE_LABEL[t]}</button>
                    ))}
                </div>
            </div>
            <div className="sect">
                <div className={clsx(ROW, 'h-11 border-b border-edge')}>
                    <span className="label">Date</span><span className="label">Track</span><span className="label">Type</span><span className="label">Car</span>
                    <span className="label text-right">Result</span><span className="label text-right">Best lap</span><span className="label">Incidents</span>
                </div>
                {shown.map(e => (
                    <button key={e.resultId} onClick={() => navigate(e.sessionIds[0] ? `/sessions/${e.sessionIds[0]}` : `/career/results/${e.resultId}`)}
                        className={clsx(ROW, 'h-11 w-full border-t border-row text-left first:border-t-0 bleed hover:bg-hover')}
                        title={e.sessionIds.length ? 'Open the session' : 'Open the result (no telemetry recorded)'}>
                        <span className="num truncate whitespace-nowrap text-xs text-fg-subtle">{formatDateTime(e.startedAt)}</span>
                        <span className="truncate text-[13px] text-fg">{e.track ?? '—'}{!e.online && <span className="text-fg-faint"> · offline</span>}</span>
                        <span><SessionTypeChip type={e.sessionType === 'Qualify' ? 'Qualifying' : e.sessionType} /></span>
                        <span className="flex min-w-0 items-center gap-2"><CarClassChip carClass={e.carClass} /><span className="truncate text-xs text-fg-2">{e.car}</span></span>
                        <span className="num text-right text-[13px]"><Placing e={e} /></span>
                        <span className="num text-right text-[13px] text-fg-2">{formatLapTime(e.bestLapMs)}</span>
                        <span className="truncate text-xs text-fg-subtle">{incidentsText(e)}</span>
                    </button>
                ))}
            </div>
        </section>
    )
}

const ROW = 'grid grid-cols-[160px_minmax(0,1.4fr)_100px_minmax(0,1.4fr)_110px_90px_minmax(0,1fr)] gap-4 items-center '

function Placing({ e }: { e: CareerEntry }) {
    if (e.finishStatus === 'DQ') return <span className="text-danger-fg">DQ</span>
    const multi = e.classSize < e.fieldSize && e.classPosition !== null
    const p = multi ? e.classPosition! : e.position
    const grid = multi ? e.classGridPos : e.gridPos
    const g = e.sessionType === 'Race' && grid !== null ? grid - p : null
    return (
        <span className={clsx(p === 1 ? 'text-accent font-semibold' : 'text-fg-strong')}>
            {e.finishStatus === 'DNF' ? <span className="text-danger-fg">DNF</span> : `P${p}`}
            {multi && <span className="text-fg-faint"> cl.</span>}
            {g !== null && g !== 0 && e.finishStatus !== 'DNF' && <span className={clsx('ml-1.5 text-xs', g > 0 ? 'text-ok-fg' : 'text-loss-fg')}>{g > 0 ? `+${g}` : `−${-g}`}</span>}
        </span>
    )
}

function incidentsText(e: CareerEntry): string {
    const parts = [
        e.contacts && `${e.contacts} contact${e.contacts > 1 ? 's' : ''}`,
        e.penalties && `${e.penalties} penalt${e.penalties > 1 ? 'ies' : 'y'}`,
        e.trackLimits && `${e.trackLimits} track limits`,
    ].filter(Boolean)
    return parts.length ? parts.join(' · ') : 'Clean'
}

const RECORD_SORT_KEY = 'rays.career.recordSort'
const RECORD_SORT_KEYS: RecordSortKey[] = ['track', 'car', 'best', 'theoretical', 'gap', 'laps', 'lastDriven']

/** The table's sort, remembered per viewer (storage may be unavailable). */
function loadRecordSort(): RecordSort {
    try {
        const v = JSON.parse(localStorage.getItem(RECORD_SORT_KEY) ?? 'null') as RecordSort | null
        return v && RECORD_SORT_KEYS.includes(v.key) && (v.dir === 'asc' || v.dir === 'desc') ? v : DEFAULT_RECORD_SORT
    } catch {
        return DEFAULT_RECORD_SORT
    }
}

function SortHeader({ k, sort, onSort, right, children }: { k: RecordSortKey; sort: RecordSort; onSort: (k: RecordSortKey) => void; right?: boolean; children: ReactNode }) {
    const active = sort.key === k
    const Icon = sort.dir === 'asc' ? ChevronUp : ChevronDown
    return (
        <span role="columnheader" className={clsx(right && 'justify-self-end')} aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
            <button onClick={() => onSort(k)} className={clsx('label inline-flex items-center gap-1 hover:text-fg', active && 'text-fg-soft')}>
                {children}
                <Icon size={12} className={active ? '' : 'invisible'} />
            </button>
        </span>
    )
}

function Tracks({ records }: { records: TrackRecord[] | null }) {
    const [sort, setSortState] = useState<RecordSort>(loadRecordSort)
    const sorted = useMemo(() => sortRecords(records ?? [], sort), [records, sort])
    if (!records || records.length === 0) return null
    const setSort = (k: RecordSortKey) => setSortState(cur => {
        const next = nextRecordSort(cur, k)
        try { localStorage.setItem(RECORD_SORT_KEY, JSON.stringify(next)) } catch { /* storage unavailable */ }
        return next
    })
    const cols = 'grid grid-cols-[minmax(0,1.4fr)_minmax(0,1.4fr)_100px_100px_90px_64px_160px] gap-4 items-center '
    return (
        <section aria-label="Personal bests" className="flex flex-col gap-3">
            <div className="flex items-baseline gap-3">
                <h2 className="section-title">Personal bests</h2>
                <span className="text-xs text-fg-subtle">Best valid lap per track and car · theoretical = best sectors combined</span>
            </div>
            <div className="sect">
                <div role="row" className={clsx(cols, 'h-11 border-b border-edge')}>
                    <SortHeader k="track" sort={sort} onSort={setSort}>Track</SortHeader>
                    <SortHeader k="car" sort={sort} onSort={setSort}>Car</SortHeader>
                    <SortHeader k="best" sort={sort} onSort={setSort} right>Best</SortHeader>
                    <SortHeader k="theoretical" sort={sort} onSort={setSort} right>Theoretical</SortHeader>
                    <SortHeader k="gap" sort={sort} onSort={setSort}>Gap</SortHeader>
                    <SortHeader k="laps" sort={sort} onSort={setSort} right>Laps</SortHeader>
                    <SortHeader k="lastDriven" sort={sort} onSort={setSort}>Last driven</SortHeader>
                </div>
                {sorted.map(r => (
                    <div key={`${r.track}|${r.car}`} className={clsx(cols, 'h-11 border-t border-row first:border-t-0')}>
                        <span className="truncate text-[13px] text-fg">{r.track}</span>
                        <span className="flex min-w-0 items-center gap-2"><CarClassChip carClass={r.carClass} /><span className="truncate text-xs text-fg-2">{r.car}</span></span>
                        <span className="num text-right text-[13px]">
                            {r.bestSessionId !== null
                                ? <Link to={`/sessions/${r.bestSessionId}`} className="font-semibold text-accent hover:underline underline-offset-4">{formatLapTime(r.bestLapMs)}</Link>
                                : <span className="text-fg-faint">—</span>}
                        </span>
                        <span className="num text-right text-[13px] text-best">{formatLapTime(r.theoreticalMs)}</span>
                        <span className="num text-xs text-fg-muted">{r.theoreticalMs !== null && r.bestLapMs !== null ? formatDelta(r.bestLapMs - r.theoreticalMs) : ''}</span>
                        <span className="num text-right text-xs text-fg-subtle">{r.laps}</span>
                        <span className="num truncate whitespace-nowrap text-xs text-fg-subtle">{r.lastDriven ? formatDateTime(r.lastDriven) : '—'}</span>
                    </div>
                ))}
            </div>
        </section>
    )
}

function Tile({ label, value, sub, accent }: { label: string; value: string; sub: string; accent?: boolean }) {
    return (
        <div className="sect py-4 flex flex-col gap-1.5">
            <span className="label">{label}</span>
            <span className={clsx('num text-[28px] font-semibold leading-tight', accent ? 'text-accent' : 'text-fg-strong')}>{value}</span>
            <span className="text-xs text-fg-subtle">{sub}</span>
        </div>
    )
}
