import { GAMES, RELEASED_GAME_IDS, type GameId } from '@shared/games'
import clsx from 'clsx'
import { Check, ChevronsUpDown, CircleDot, FolderOpen, LineChart, PanelLeftClose, PanelLeftOpen, SlidersHorizontal, Trophy, Upload } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { startVoiceFeedback } from '../lib/feedbackStore'
import { useGameStore } from '../lib/gameStore'
import { liveDot, liveHeadline } from '../lib/liveStatus'
import { describeImport, importPaths } from '../lib/importFiles'
import { useWorkerQuery } from '../lib/useWorker'
import { GameBadge, Logo } from './Brand'
import ComparePanel from './ComparePanel'

const NAV = [
    { to: '/sessions', label: 'Sessions', icon: FolderOpen },
    { to: '/analysis', label: 'Analysis', icon: LineChart },
    { to: '/career', label: 'Career', icon: Trophy },
    { to: '/recording', label: 'Recording', icon: CircleDot },
    { to: '/settings', label: 'Settings', icon: SlidersHorizontal },
] as const

const IMPORTABLE = /\.(rses|rlap|duckdb)$/i
const COLLAPSED_KEY = 'rays.sidebar.collapsed'

function loadCollapsed(): boolean {
    try { return localStorage.getItem(COLLAPSED_KEY) === '1' } catch { return false }
}

export default function AppLayout() {
    const navigate = useNavigate()
    const onSessions = useLocation().pathname.startsWith('/sessions')
    const [dragging, setDragging] = useState(false)
    const [toast, setToast] = useState<string | null>(null)
    const [collapsed, setCollapsed] = useState(loadCollapsed)

    function toggleCollapsed() {
        setCollapsed(c => {
            try { localStorage.setItem(COLLAPSED_KEY, c ? '0' : '1') } catch { /* storage unavailable */ }
            return !c
        })
    }

    // Live voice feedback (Settings › Voice feedback) is spoken whatever page is open.
    useEffect(() => startVoiceFeedback(), [])

    // Drop .rses / .rlap / .duckdb anywhere on the window to import it.
    useEffect(() => {
        let depth = 0
        const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files') ?? false
        const onEnter = (e: DragEvent) => { if (hasFiles(e)) { depth++; setDragging(true) } }
        const onLeave = (e: DragEvent) => { if (hasFiles(e) && --depth <= 0) { depth = 0; setDragging(false) } }
        const onOver = (e: DragEvent) => { if (hasFiles(e)) e.preventDefault() }
        const onDrop = async (e: DragEvent) => {
            e.preventDefault()
            depth = 0
            setDragging(false)
            const paths = [...(e.dataTransfer?.files ?? [])].map(f => window.api.files.pathFor(f)).filter(p => IMPORTABLE.test(p))
            if (paths.length === 0) { setToast('Drop .rses, .rlap or .duckdb files to import them'); return }
            setToast('Importing…')
            try {
                const r = await importPaths(paths)
                if (!r) return
                setToast(describeImport(r, useGameStore.getState().active))
                if (r.sessionIds.length === 1 && r.errors.length === 0) navigate(`/sessions/${r.sessionIds[0]}`)
            } catch (err) {
                setToast(err instanceof Error ? err.message : String(err))
            }
        }
        window.addEventListener('dragenter', onEnter)
        window.addEventListener('dragleave', onLeave)
        window.addEventListener('dragover', onOver)
        window.addEventListener('drop', onDrop)
        return () => {
            window.removeEventListener('dragenter', onEnter)
            window.removeEventListener('dragleave', onLeave)
            window.removeEventListener('dragover', onOver)
            window.removeEventListener('drop', onDrop)
        }
    }, [navigate])

    useEffect(() => {
        if (!toast || toast === 'Importing…') return
        const t = setTimeout(() => setToast(null), 6000)
        return () => clearTimeout(t)
    }, [toast])

    return (
        <div className="flex h-full">
            <nav className={clsx('shrink-0 bg-panel border-r border-edge flex flex-col pt-5 pb-4', collapsed ? 'w-[68px] px-2' : 'w-[232px] px-3')}>
                <div className={clsx('flex items-center gap-2.5 pb-5', collapsed ? 'justify-center' : 'px-2.5')}>
                    <Logo />
                    {!collapsed && (
                        <div className="text-[17px] font-bold leading-none tracking-tight text-fg-strong">
                            Rays <span className="font-medium text-fg-subtle">Engineer</span>
                        </div>
                    )}
                </div>
                <GameSwitcher collapsed={collapsed} />
                <div className="flex flex-col gap-0.5">
                    {NAV.map(({ to, label, icon: Icon }) => (
                        <NavLink
                            key={to}
                            to={to}
                            aria-label={collapsed ? label : undefined}
                            title={collapsed ? label : undefined}
                            className={({ isActive }) => clsx(
                                'group flex h-11 items-center gap-3 rounded-lg text-sm font-medium transition-colors',
                                collapsed ? 'justify-center' : 'px-3',
                                isActive ? 'bg-active text-fg-strong' : 'text-fg-muted hover:bg-hover hover:text-fg',
                            )}
                        >
                            {({ isActive }) => <><Icon size={18} className={clsx('shrink-0', isActive && 'text-accent')} />{!collapsed && label}</>}
                        </NavLink>
                    ))}
                </div>
                <div className="flex-1" />
                <StatusBlock collapsed={collapsed} />
                <button type="button" onClick={toggleCollapsed}
                    aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                    className={clsx('mt-3 flex h-9 items-center gap-3 rounded-lg text-xs font-medium text-fg-subtle transition-colors hover:bg-hover hover:text-fg',
                        collapsed ? 'justify-center' : 'px-3')}>
                    {collapsed ? <PanelLeftOpen size={16} /> : <><PanelLeftClose size={16} />Collapse</>}
                </button>
            </nav>
            <main className="flex-1 min-w-0 overflow-auto relative">
                <Outlet />
                {toast && (
                    <div className={clsx('fixed bottom-4 max-w-md rounded-lg border border-edge bg-raised px-4 py-3 text-xs text-fg-soft shadow-lg', collapsed ? 'left-[84px]' : 'left-[248px]')}>{toast}</div>
                )}
            </main>
            {onSessions && <ComparePanel />}
            {dragging && (
                <div className="fixed inset-0 z-50 bg-canvas/80 border-2 border-dashed border-accent flex items-center justify-center pointer-events-none">
                    <div className="flex items-center gap-3 text-fg"><Upload size={20} /> Drop to import sessions or laps</div>
                </div>
            )}
        </div>
    )
}


/** The active game; switching restarts the data source and shows that game's sessions. */
function GameSwitcher({ collapsed }: { collapsed: boolean }) {
    const active = useGameStore(s => s.active) ?? 'lmu'
    const choose = useGameStore(s => s.choose)
    const navigate = useNavigate()
    const [open, setOpen] = useState(false)
    const ref = useRef<HTMLDivElement>(null)

    useEffect(() => {
        if (!open) return
        const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
        window.addEventListener('mousedown', onDown)
        window.addEventListener('keydown', onKey)
        return () => { window.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey) }
    }, [open])

    async function pick(game: GameId) {
        setOpen(false)
        if (game === active) return
        await choose(game)
        navigate('/sessions')
    }

    return (
        <div ref={ref} className="relative pb-5">
            <button aria-haspopup="menu" aria-expanded={open} aria-label={`Game: ${GAMES[active].name}. Switch game`} onClick={() => setOpen(o => !o)}
                title={collapsed ? `${GAMES[active].name} · switch game` : undefined}
                className={clsx('flex w-full items-center gap-2.5 rounded-lg border bg-well py-2 text-left transition-colors',
                    collapsed ? 'justify-center px-1' : 'px-2.5',
                    open ? 'border-edge-strong' : 'border-edge hover:border-edge-strong')}>
                <GameBadge game={active} small />
                {!collapsed && (
                    <>
                        <span className="flex min-w-0 flex-col">
                            <span className="text-[11px] text-fg-subtle">Game</span>
                            <span className="truncate text-[13px] font-semibold text-fg">{GAMES[active].name}</span>
                        </span>
                        <ChevronsUpDown size={14} className="ml-auto shrink-0 text-fg-subtle" />
                    </>
                )}
            </button>
            {open && (
                <div role="menu" aria-label="Switch game" className={clsx('absolute top-[calc(100%-14px)] z-40 flex flex-col gap-0.5 rounded-xl border border-edge bg-raised p-1 shadow-lg',
                    collapsed ? 'left-0 w-56' : 'inset-x-0')}>
                    {RELEASED_GAME_IDS.map(id => (
                        <button key={id} role="menuitemradio" aria-checked={id === active} onClick={() => void pick(id)}
                            className={clsx('flex h-10 items-center gap-2.5 rounded-lg px-2 text-left text-[13px] transition-colors',
                                id === active ? 'bg-active text-fg-strong' : 'text-fg-soft hover:bg-hover hover:text-fg')}>
                            <GameBadge game={id} small />
                            <span className="truncate">{GAMES[id].name}</span>
                            {id === active && <Check size={14} className="ml-auto shrink-0 text-accent" />}
                        </button>
                    ))}
                </div>
            )}
        </div>
    )
}

function StatusBlock({ collapsed }: { collapsed: boolean }) {
    const game = useGameStore(s => s.active)
    return game === 'lmu' ? <LmuStatusBlock collapsed={collapsed} /> : <LiveStatusBlock collapsed={collapsed} />
}

/** The status block of a collapsed sidebar: just the dot, the details in its tooltip. */
function StatusDot({ dot, title }: { dot: string; title: string }) {
    return (
        <div role="status" aria-label={title} title={title} className="flex h-9 items-center justify-center rounded-lg border border-edge">
            <span className={clsx('h-2 w-2 rounded-full', dot)} />
        </div>
    )
}

/** Live recorder state of AC / ACC / AC Rally. */
function LiveStatusBlock({ collapsed }: { collapsed: boolean }) {
    const { data, refresh } = useWorkerQuery('getGameStatus', ['status-changed'])
    useEffect(() => {
        const t = setInterval(refresh, 1000) // elapsed time and sample rate
        return () => clearInterval(t)
    }, [refresh])
    const live = data?.live
    if (!live || !data.game) return null
    const name = GAMES[data.game].shortName
    if (collapsed) return <StatusDot dot={liveDot(live)} title={[liveHeadline(live, name), live.run && `${live.run.track} · ${live.run.car}`, `Auto-record ${live.settings.paused ? 'paused' : 'on'}`].filter(Boolean).join(' · ')} />
    return (
        <div className="border-t border-edge mx-3 pt-3.5 flex flex-col gap-3 text-xs">
            <div className="flex flex-col gap-1">
                <div className="flex items-center gap-2 font-medium text-fg-soft">
                    <span className={clsx('h-2 w-2 shrink-0 rounded-full', liveDot(live))} />
                    {liveHeadline(live, name)}
                </div>
                {live.run && <div className="truncate text-fg-subtle" title={`${live.run.track} · ${live.run.car}`}>{live.run.track} · {live.run.car}</div>}
                {live.connection === 'unavailable' && live.problem && <div className="text-fg-subtle">{live.problem}</div>}
                {live.lastError && <div className="text-danger-fg">{live.lastError}</div>}
                {live.capture?.running && <div className="flex items-center gap-2 text-fg-soft"><span className="h-1.5 w-1.5 rounded-full bg-accent animate-pulse" />Raw capture running</div>}
            </div>
            <div className="flex justify-between text-fg-muted">
                <span>Auto-record</span>
                <span className={clsx('font-medium', live.settings.paused ? 'text-warn-fg' : 'text-fg')}>{live.settings.paused ? 'Paused' : 'On'}</span>
            </div>
        </div>
    )
}


/** Telemetry folder and LMU auto-record state, always visible at the bottom of the sidebar. */
function LmuStatusBlock({ collapsed }: { collapsed: boolean }) {
    const { data: status } = useWorkerQuery('getIndexStatus', ['status-changed'])
    const { data: auto } = useWorkerQuery('getAutoRecord', ['status-changed'])
    if (!status) return null
    const watching = !!status.activeFolder && status.activeFolderExists
    if (collapsed) {
        const lines = [watching ? 'Watching telemetry' : 'Telemetry folder not found', status.activeFolder, auto && auto.enabled !== null ? `Auto-record ${auto.enabled ? 'on' : 'off'}` : null]
        return <StatusDot dot={watching ? 'bg-ok' : 'bg-loss'} title={lines.filter(Boolean).join(' · ')} />
    }
    return (
        <div className="border-t border-edge mx-3 pt-3.5 flex flex-col gap-3 text-xs">
            <div className="flex flex-col gap-1">
                <div className="flex items-center gap-2 font-medium text-fg-soft">
                    <span className={clsx('h-2 w-2 rounded-full', watching ? 'bg-ok' : 'bg-loss')} />
                    {watching ? 'Watching telemetry' : 'Telemetry folder not found'}
                </div>
                {status.activeFolder && (
                    <div className="num text-xs text-fg-subtle break-all" title={status.activeFolder}>{shortPath(status.activeFolder)}</div>
                )}
                {status.pendingFiles > 0 && (
                    <div className="text-fg-subtle">Waiting for {status.pendingFiles} file{status.pendingFiles > 1 ? 's' : ''} to finish</div>
                )}
            </div>
            {auto && auto.enabled !== null && (
                <div className="flex justify-between text-fg-muted">
                    <span>Auto-record</span>
                    <span className={clsx('font-medium', auto.enabled ? 'text-fg' : 'text-warn-fg')}>{auto.enabled ? 'On' : 'Off'}</span>
                </div>
            )}
        </div>
    )
}

/** "…\Le Mans Ultimate\UserData\Telemetry" — the last three folders are what identifies it. */
function shortPath(p: string): string {
    const parts = p.split(/[\\/]/).filter(Boolean)
    return parts.length > 3 ? `…\\${parts.slice(-3).join('\\')}` : p
}
