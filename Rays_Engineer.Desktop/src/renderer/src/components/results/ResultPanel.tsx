import { formatDelta, formatLapTime } from '@shared/format'
import { isOffence, type PlacedEvent, type ResultEvent, type SessionResult } from '@shared/results'
import clsx from 'clsx'
import { ArrowDownRight, ArrowUpRight, Car, Flag, Minus, MonitorPlay, OctagonAlert, Wrench } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { eventText, sessionClock } from '../../lib/results'

const ICONS = { contact: Car, penalty: Flag, 'track-limits': OctagonAlert, damage: Wrench } as const

interface Props {
    result: SessionResult
    /** Events placed on this session's laps (clickable); omitted outside a session. */
    placed?: PlacedEvent[]
    onOpenEvent?: (p: PlacedEvent) => void
    /** Opens the replay in LMU at an event (only when LMU saved a replay and the LMU connection is on). */
    onWatchEvent?: (e: ResultEvent) => void
    /** Extra controls in the header (e.g. Watch in LMU). */
    actions?: ReactNode
}

/** Result of an LMU session from its result log: finishing position, positions per lap, incidents. */
export default function ResultPanel({ result: r, placed = [], onOpenEvent, onWatchEvent, actions }: Props) {
    const me = r.player
    const mine = r.events.filter(e => e.involvesPlayer && isOffence(e))
    const count = (t: ResultEvent['type']) => mine.filter(e => e.type === t).length
    const classSize = me ? r.drivers.filter(d => d.carClass === me.carClass).length : 0
    const multiClass = me !== null && classSize < r.drivers.length
    const race = r.sessionType === 'Race'
    const gained = me && me.gridPos !== null && race ? me.gridPos - me.position : null
    const title = `${r.online ? 'Online' : 'Offline'} ${r.sessionType === 'Qualify' ? 'qualifying' : r.sessionType.toLowerCase()}`

    return (
        <section aria-label="Result" className="flex flex-col gap-3">
            <div className="flex items-baseline gap-3">
                <h2 className="section-title">Result</h2>
                <span className="text-xs text-fg-subtle">
                    {[title, r.trackEvent, `${r.drivers.length} drivers`].filter(Boolean).join(' · ')}
                </span>
                <div className="ml-auto flex items-center gap-2">{actions}</div>
            </div>

            {!me ? (
                <p className="card text-sm text-fg-muted">
                    Result log found ({r.fileName}), but your driver is not in it — the name in the log differs from your LMU driver name.
                </p>
            ) : <>
                <div className={clsx('grid gap-3', multiClass ? 'grid-cols-4' : 'grid-cols-3')}>
                    <Tile label={race ? 'Finish' : 'Position'} value={me.finishStatus === 'DQ' ? 'DQ' : `P${me.position}`}
                        sub={race && me.gridPos !== null ? <Gain from={me.gridPos} gained={gained} status={me.finishStatus} reason={me.dnfReason} /> : `of ${r.drivers.length}`} accent />
                    {multiClass && <Tile label={`Class · ${me.carClass ?? '—'}`} value={me.classPosition !== null ? `P${me.classPosition}` : '—'}
                        sub={race && me.classGridPos !== null ? `from P${me.classGridPos} · ${classSize} cars` : `of ${classSize}`} />}
                    <Tile label="Best lap" value={formatLapTime(me.bestLapMs)} sub={bestSub(me.bestLapMs, r.fieldBestMs, multiClass ? r.classBestMs : null)} />
                    <Tile label="Incidents" value={String(count('contact') + count('penalty') + count('track-limits'))}
                        sub={`${count('contact')} contacts · ${count('penalty')} penalties · ${count('track-limits')} track limits`} />
                </div>
                {race && me.laps.filter(l => l.position !== null).length >= 2 && <PositionChart result={r} />}
                {me.laps.some(l => l.wear || l.fuel !== null || l.energy !== null) && <StintTable result={r} />}
            </>}

            <Timeline result={r} placed={placed} onOpenEvent={onOpenEvent} onWatchEvent={onWatchEvent} />
        </section>
    )
}

function bestSub(mine: number | null, field: number | null, cls: number | null): string {
    if (mine === null || field === null) return '—'
    if (mine === field) return 'Fastest lap of the session'
    const parts = [`${formatDelta(mine - field)} to the fastest`]
    if (cls !== null && cls !== field) parts.push(mine === cls ? 'fastest in class' : `${formatDelta(mine - cls)} in class`)
    return parts.join(' · ')
}

function Gain({ from, gained, status, reason }: { from: number; gained: number | null; status: string | null; reason: string | null }) {
    if (status === 'DNF') return <span className="text-danger-fg">DNF{reason && reason !== 'DNF' ? ` · ${reason}` : ''} · started P{from}</span>
    if (gained === null) return <>from P{from}</>
    const Icon = gained > 0 ? ArrowUpRight : gained < 0 ? ArrowDownRight : Minus
    return (
        <span className={clsx('inline-flex items-center gap-1', gained > 0 ? 'text-ok-fg' : gained < 0 ? 'text-loss-fg' : '')}>
            <Icon size={13} /> from P{from}{gained !== 0 && ` · ${gained > 0 ? '+' : '−'}${Math.abs(gained)}`}
        </span>
    )
}

function Tile({ label, value, sub, accent }: { label: string; value: string; sub: ReactNode; accent?: boolean }) {
    return (
        <div className="sect py-4 flex flex-col gap-1.5">
            <span className="label">{label}</span>
            <span className={clsx('num text-[28px] font-semibold leading-tight', accent ? 'text-accent' : 'text-fg-strong')}>{value}</span>
            <span className="text-xs text-fg-subtle">{sub}</span>
        </div>
    )
}

/** Overall position at the end of every lap (P1 at the top). */
function PositionChart({ result: r }: { result: SessionResult }) {
    const laps = r.player!.laps.filter(l => l.position !== null)
    const field = r.drivers.length
    const W = 640
    const H = 140
    const pad = { l: 34, r: 12, t: 10, b: 22 }
    const maxLap = Math.max(...laps.map(l => l.num))
    const minLap = Math.min(...laps.map(l => l.num))
    const x = (n: number) => pad.l + (maxLap > minLap ? (n - minLap) / (maxLap - minLap) : 0.5) * (W - pad.l - pad.r)
    const y = (p: number) => pad.t + (field > 1 ? (p - 1) / (field - 1) : 0) * (H - pad.t - pad.b)
    const ticks = [...new Set([1, Math.ceil(field / 2), field])]
    const pitLaps = laps.filter(l => l.pit)
    return (
        <div className="sect pt-4 pb-3 flex flex-col gap-2">
            <div className="flex items-baseline gap-3">
                <h3 className="label">Position per lap</h3>
                {pitLaps.length > 0 && <span className="text-xs text-fg-subtle">◇ pit stop</span>}
            </div>
            <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`Position per lap: ${laps.map(l => `lap ${l.num} P${l.position}`).join(', ')}`}>
                {ticks.map(p => (
                    <g key={p}>
                        <line x1={pad.l} x2={W - pad.r} y1={y(p)} y2={y(p)} stroke="rgb(var(--c-line))" strokeWidth={1} />
                        <text x={pad.l - 8} y={y(p) + 3.5} textAnchor="end" fontSize={10} fill="rgb(var(--c-fg-faint))" className="num">P{p}</text>
                    </g>
                ))}
                {laps.map(l => (
                    <text key={l.num} x={x(l.num)} y={H - 6} textAnchor="middle" fontSize={10} fill="rgb(var(--c-fg-faint))" className="num">{l.num}</text>
                ))}
                <polyline fill="none" stroke="rgb(var(--c-accent))" strokeWidth={2} strokeLinejoin="round"
                    points={laps.map(l => `${x(l.num)},${y(l.position!)}`).join(' ')} />
                {laps.map(l => (
                    <g key={l.num}>
                        {l.pit
                            ? <rect x={x(l.num) - 4} y={y(l.position!) - 4} width={8} height={8} transform={`rotate(45 ${x(l.num)} ${y(l.position!)})`} fill="rgb(var(--c-well))" stroke="rgb(var(--c-accent))" strokeWidth={1.5} />
                            : <circle cx={x(l.num)} cy={y(l.position!)} r={2.5} fill="rgb(var(--c-accent))" />}
                        <title>{`Lap ${l.num}: P${l.position}${l.timeMs !== null ? ` · ${formatLapTime(l.timeMs)}` : ''}${l.pit ? ' · pit' : ''}`}</title>
                    </g>
                ))}
            </svg>
        </div>
    )
}

const pct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${Math.round(v * 100)}`)

/** Per lap from LMU's log: compound, tyre wear (worn %), fuel and virtual energy left (% of tank / allowance). */
function StintTable({ result: r }: { result: SessionResult }) {
    const laps = r.player!.laps
    const energy = laps.some(l => l.energy !== null)
    const cols = clsx('grid gap-3 items-center', energy
        ? 'grid-cols-[44px_44px_96px_minmax(0,1fr)_repeat(4,52px)_64px_64px]'
        : 'grid-cols-[44px_44px_96px_minmax(0,1fr)_repeat(4,52px)_64px]')
    return (
        <details className="group sect">
            <summary className="flex h-11 cursor-pointer list-none items-center gap-3 bleed hover:bg-hover">
                <h3 className="label">Tyres & fuel per lap</h3>
                <span className="text-xs text-fg-subtle">Wear = % worn at the end of the lap · fuel{energy ? ' and energy' : ''} left</span>
                <span className="ml-auto text-xs text-fg-subtle group-open:hidden">Show</span>
                <span className="ml-auto hidden text-xs text-fg-subtle group-open:inline">Hide</span>
            </summary>
            <div className={clsx(cols, 'h-9 border-t border-edge')}>
                <span className="label">Lap</span><span className="label">Pos</span><span className="label text-right">Time</span><span className="label">Compound</span>
                {['FL', 'FR', 'RL', 'RR'].map(w => <span key={w} className="label text-right">{w}</span>)}
                <span className="label text-right">Fuel</span>{energy && <span className="label text-right">Energy</span>}
            </div>
            {laps.map(l => (
                <div key={l.num} className={clsx(cols, 'h-9 border-t border-row')}>
                    <span className="num text-xs text-fg-subtle">{l.num}</span>
                    <span className="num text-xs text-fg-2">{l.position !== null ? `P${l.position}` : ''}</span>
                    <span className="num text-right text-xs text-fg-strong">{formatLapTime(l.timeMs)}</span>
                    <span className="truncate text-xs text-fg-2">{l.compound ?? '—'}{l.pit && <span className="text-fg-faint"> · pit</span>}</span>
                    {[0, 1, 2, 3].map(i => <span key={i} className="num text-right text-xs text-fg-2">{l.wear ? pct(1 - l.wear[i]!) : '—'}</span>)}
                    <span className="num text-right text-xs text-fg-2">{pct(l.fuel)}</span>
                    {energy && <span className="num text-right text-xs text-fg-2">{pct(l.energy)}</span>}
                </div>
            ))}
        </details>
    )
}

function Timeline({ result: r, placed, onOpenEvent, onWatchEvent }: { result: SessionResult; placed: PlacedEvent[]; onOpenEvent?: (p: PlacedEvent) => void; onWatchEvent?: (e: ResultEvent) => void }) {
    const [all, setAll] = useState(false)
    const byIndex = useMemo(() => new Map(placed.map(p => [p.index, p])), [placed])
    const name = r.player?.name ?? null
    const rows = r.events
        .map((e, index) => ({ e, index }))
        .filter(({ e }) => isOffence(e) && (all || e.involvesPlayer))
    const shown = rows.slice(0, 300)

    return (
        <div className="sect">
            <div className="flex h-11 items-center gap-3 border-b border-edge">
                <h3 className="label">Incidents</h3>
                <span className="text-xs text-fg-subtle">From LMU's result log{placed.length > 0 && onOpenEvent ? ' · click to see it in the traces' : ''}</span>
                <div role="tablist" aria-label="Whose incidents" className="segmented ml-auto">
                    <button role="tab" aria-selected={!all} className={clsx('segment', !all && 'segment-on')} onClick={() => setAll(false)}>Mine</button>
                    <button role="tab" aria-selected={all} className={clsx('segment', all && 'segment-on')} onClick={() => setAll(true)}>All drivers</button>
                </div>
            </div>
            {shown.length === 0 && <p className="py-3 text-sm text-fg-subtle">{all ? 'No incidents in this session.' : 'Clean session — no incidents of yours.'}</p>}
            {shown.map(({ e, index }) => {
                const p = byIndex.get(index)
                const Icon = ICONS[e.type]
                const tone = e.type === 'penalty' ? 'text-danger-fg' : e.type === 'contact' ? 'text-loss-fg' : e.type === 'damage' ? 'text-warn-fg' : 'text-fg-muted'
                const body = (
                    <>
                        <span className="num w-14 shrink-0 text-xs text-fg-subtle">{sessionClock(e.et)}</span>
                        <span className="num w-14 shrink-0 text-xs text-fg-faint">{p ? `Lap ${p.lapNumber}` : ''}</span>
                        <Icon size={14} className={clsx('shrink-0', tone)} />
                        <span className={clsx('truncate text-[13px]', e.involvesPlayer ? 'text-fg' : 'text-fg-muted')}>{eventText(e, name)}</span>
                    </>
                )
                return (
                    <div key={index} className="group flex h-10 items-center border-t border-row first:border-t-0 bleed hover:bg-hover">
                        {p && onOpenEvent ? (
                            <button onClick={() => onOpenEvent(p)} title="Show in the traces" className="flex h-full min-w-0 flex-1 items-center gap-3 text-left">{body}</button>
                        ) : <div className="flex h-full min-w-0 flex-1 items-center gap-3">{body}</div>}
                        {onWatchEvent && (
                            <button onClick={() => onWatchEvent(e)} title="Watch in LMU (replay)" aria-label="Watch this incident in LMU"
                                className="btn-icon mr-2 opacity-0 group-hover:opacity-100 focus:opacity-100"><MonitorPlay size={14} /></button>
                        )}
                    </div>
                )
            })}
            {rows.length > shown.length && <p className="border-t border-row py-2 text-xs text-fg-subtle">{rows.length - shown.length} more not shown</p>}
        </div>
    )
}
