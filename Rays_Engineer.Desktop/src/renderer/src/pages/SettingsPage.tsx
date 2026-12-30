import { UNRELEASED, parseChangelog, type ChangelogRelease } from '@shared/changelog'
import { GAMES, RELEASED_GAME_IDS, type GameId } from '@shared/games'
import type { FeedbackSettings, FeedbackVerbosity } from '@shared/feedback'
import type { AppInfo, ClaudeDesktopConfig, ClaudeStatus, WorkerStatus } from '@shared/ipc'
import type { FolderCandidate, IndexStatus } from '@shared/types'
import clsx from 'clsx'
import { Bug, Check, Copy, FolderOpen, MessageCircle, RefreshCw, Volume2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { GameBadge } from '../components/Brand'
import RawCapture from '../components/RawCapture'
import { Switch } from '../components/ui'
import { speechQueue, useFeedbackStore } from '../lib/feedbackStore'
import { formatDateTime } from '../lib/format'
import { useActiveGame, useGameStore } from '../lib/gameStore'
import { THEMES, useThemeStore, type ThemeInfo } from '../lib/theme'
import { useWorkerQuery } from '../lib/useWorker'
import { callWorker } from '../lib/worker'
// Bundled at build time: the changelog of the repository (also the release notes).
import changelogText from '../../../../../CHANGELOG.md?raw'
// Also bundled: license summary, trademarks and privacy (shown by the installer too) and the shipped packages' licenses (scripts/third-party-licenses.cjs).
import noticeText from '../../../../build/NOTICE.txt?raw'
import thirdPartyText from '../../../../build/THIRD_PARTY_LICENSES.txt?raw'

export default function SettingsPage() {
    const game = useActiveGame()
    return (
        <div className="px-10 pt-8 pb-12 max-w-5xl flex flex-col gap-6">
            <h1 className="page-title">Settings</h1>
            <StartupGameSection />
            <AppearanceSection />
            <ClaudeSection />
            <VoiceFeedbackSection />
            {game.id === 'lmu' && <TelemetryFolderSection />}
            {game.id === 'lmu' && <StorageSection />}
            {game.id === 'lmu' && <ResultsSection />}
            {game.id === 'lmu' && <LmuLiveSection />}
            {game.id === 'lmu' && <LmuConnectionSection />}
            <AboutSection />
            <LicensesSection />
            <ChangelogSection />
            <DiagnosticsSection />
        </div>
    )
}

function Section({ title, description, action, children }: { title: string; description?: string; action?: React.ReactNode; children?: React.ReactNode }) {
    return (
        <section aria-label={title} className="card flex flex-col gap-4 py-[22px]">
            <div className="flex items-start justify-between gap-4">
                <div className="flex flex-col gap-1">
                    <h2 className="text-base font-semibold text-fg">{title}</h2>
                    {description && <p className="text-[13px] leading-relaxed text-fg-muted">{description}</p>}
                </div>
                {action}
            </div>
            {children}
        </section>
    )
}

// ── Startup game ─────────────────────────────────────────────────────────────

function StartupGameSection() {
    const startup = useGameStore(s => s.startup)
    const setStartup = useGameStore(s => s.setStartup)
    const [error, setError] = useState<string | null>(null)
    const options: (GameId | null)[] = [null, ...RELEASED_GAME_IDS]

    async function pick(game: GameId | null) {
        setError(null)
        try { await setStartup(game) } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    }

    return (
        <Section title="Startup game" description="The game Rays Engineer opens with. “Ask every time” shows the game picker on every start; you can always switch at the top of the sidebar.">
            <div role="radiogroup" aria-label="Startup game" className="grid grid-cols-3 gap-2.5">
                {options.map(g => {
                    const on = startup === g
                    return (
                        <button key={g ?? 'ask'} role="radio" aria-checked={on} onClick={() => void pick(g)}
                            className={clsx('flex h-14 items-center gap-3 rounded-xl border-[1.5px] px-3 text-left transition-colors',
                                on ? 'border-accent bg-accent-tint' : 'border-edge bg-well hover:border-edge-strong')}>
                            {g ? <GameBadge game={g} small /> : <span className="flex h-7 w-9 shrink-0 items-center justify-center rounded-md bg-active text-sm text-fg-subtle">?</span>}
                            <span className="truncate text-[13px] font-semibold text-fg">{g ? GAMES[g].name : 'Ask every time'}</span>
                            {on && <Check size={14} className="ml-auto shrink-0 text-accent" />}
                        </button>
                    )
                })}
            </div>
            {error && <p className="text-sm text-danger-fg">{error}</p>}
        </Section>
    )
}

// ── Appearance ───────────────────────────────────────────────────────────────

function AppearanceSection() {
    const theme = useThemeStore(s => s.theme)
    const setTheme = useThemeStore(s => s.setTheme)
    return (
        <Section title="Appearance" description="Colour theme for the whole app, including charts and the track map.">
            <div role="radiogroup" aria-label="Theme" className="grid grid-cols-3 gap-3">
                {THEMES.map(t => <ThemeOption key={t.id} theme={t} selected={theme === t.id} onSelect={() => setTheme(t.id)} />)}
            </div>
        </Section>
    )
}

/** A miniature of the theme — sidebar, a card and the accent — drawn in its own colours. */
function ThemeOption({ theme, selected, onSelect }: { theme: ThemeInfo; selected: boolean; onSelect: () => void }) {
    const [ground, panel, text, accent] = theme.swatches
    return (
        <button role="radio" aria-checked={selected} onClick={onSelect}
            className={clsx('flex flex-col gap-3 rounded-xl border-[1.5px] p-3 text-left transition-colors',
                selected ? 'border-accent bg-accent-tint' : 'border-edge bg-well hover:border-edge-strong')}>
            <div className="flex h-20 overflow-hidden rounded-lg border border-black/10" style={{ background: ground }} aria-hidden="true">
                <div className="w-10 flex flex-col gap-1.5 p-2" style={{ background: panel }}>
                    <span className="h-1.5 w-full rounded-full" style={{ background: accent }} />
                    <span className="h-1.5 w-4/5 rounded-full opacity-40" style={{ background: text }} />
                    <span className="h-1.5 w-4/5 rounded-full opacity-40" style={{ background: text }} />
                </div>
                <div className="flex flex-1 flex-col gap-1.5 p-2.5">
                    <span className="h-2 w-2/3 rounded-full" style={{ background: text }} />
                    <span className="h-1.5 w-1/2 rounded-full opacity-50" style={{ background: text }} />
                    <span className="mt-auto h-4 w-14 rounded" style={{ background: accent }} />
                </div>
            </div>
            <span className="flex items-center gap-2">
                <span className="text-sm font-semibold text-fg">{theme.name}</span>
                {selected && <Check size={14} className="ml-auto text-accent" />}
            </span>
            <span className="-mt-2 text-xs text-fg-muted">{theme.description}</span>
        </button>
    )
}

// ── Telemetry folder ─────────────────────────────────────────────────────────

function TelemetryFolderSection() {
    const { data: status, setData } = useWorkerQuery('getIndexStatus', ['status-changed', 'sessions-changed'])
    const [busy, setBusy] = useState(false)

    async function run(fn: () => Promise<IndexStatus>) {
        setBusy(true)
        try { setData(await fn()) } finally { setBusy(false) }
    }

    async function chooseFolder() {
        const path = await window.api.dialog.pickFolder(status?.activeFolder ?? undefined)
        if (path) await run(() => callWorker('setTelemetryFolder', { mode: 'manual', path }))
    }

    if (!status) return null
    const auto = status.folderSetting.mode === 'auto'

    return (
        <Section
            title="Telemetry folder"
            action={
                <div className="flex shrink-0 gap-2">
                    <button className="btn-ghost" disabled={busy} onClick={() => run(() => callWorker('rescan', undefined))}>
                        <RefreshCw size={15} className={clsx(busy && 'animate-spin')} /> Rescan
                    </button>
                    <button className="btn-ghost" disabled={busy} onClick={chooseFolder}>
                        <FolderOpen size={15} /> Choose folder…
                    </button>
                </div>
            }
        >
            <div className="-mt-2 flex flex-col gap-1.5">
                <div className="num text-sm text-fg-strong break-all select-text">{status.activeFolder ?? 'No folder found'}</div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-fg-muted">
                    {status.activeFolder && status.activeFolderExists
                        ? <span className="chip bg-ok-bg font-normal text-ok-fg"><span className="h-1.5 w-1.5 rounded-full bg-ok" />{auto ? 'Detected automatically' : 'Chosen manually'}</span>
                        : <span className="chip bg-danger-bg font-normal text-danger-fg">{status.activeFolder ? 'Folder does not exist' : 'Not found'}</span>}
                    {status.lastScanAt && <span>Last scan {formatDateTime(status.lastScanAt)}</span>}
                    {!auto && (
                        <button className="text-accent hover:text-accent-hover" disabled={busy}
                            onClick={() => run(() => callWorker('setTelemetryFolder', { mode: 'auto', path: null }))}>
                            Use automatic detection
                        </button>
                    )}
                </div>
                {status.lastError && <div className="text-xs text-danger-fg">{status.lastError}</div>}
            </div>

            {status.candidates.length > 0 && (
                <div className="sect">
                    <div className="border-b border-line py-2.5"><span className="label">Locations checked</span></div>
                    <ul>
                        {status.candidates.map(c => (
                            <CandidateRow key={c.path} c={c} active={c.path === status.activeFolder} />
                        ))}
                    </ul>
                </div>
            )}
        </Section>
    )
}

function CandidateRow({ c, active }: { c: FolderCandidate; active: boolean }) {
    return (
        <li className="grid min-h-11 grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-3 border-t border-row py-2 first:border-t-0">
            <span>{active && <Check size={14} className="text-accent" />}</span>
            <span className={clsx('num break-all text-xs select-text', c.exists ? 'text-fg-soft' : 'text-fg-faint')}>{c.path}</span>
            <span className="whitespace-nowrap text-xs text-fg-subtle">
                {c.exists ? `${c.duckdbCount} file${c.duckdbCount === 1 ? '' : 's'}` : 'not found'} · {c.source}
            </span>
        </li>
    )
}

// ── Storage ──────────────────────────────────────────────────────────────────

function StorageSection() {
    const { data: status, setData } = useWorkerQuery('getIndexStatus', ['status-changed'])
    const [busy, setBusy] = useState(false)
    if (!status) return null

    async function toggle() {
        setBusy(true)
        try { setData(await callWorker('setArchiveSessions', { enabled: !status!.archiveSessions })) } finally { setBusy(false) }
    }

    return (
        <Section
            title="Archive sessions in app data"
            description="Keeps a copy of every LMU recording so it stays available if LMU's files are deleted. Turning this off keeps existing copies. Recordings the app makes itself (AC, ACC, AC Rally) are always stored in the app data."
            action={<Switch checked={status.archiveSessions} disabled={busy} onChange={() => void toggle()} label="Archive sessions in app data" />}
        />
    )
}

// ── LMU result logs ──────────────────────────────────────────────────────────

function ResultsSection() {
    const { data: status, setData } = useWorkerQuery('getResultsStatus', ['sessions-changed', 'status-changed'])
    const [minutes, setMinutes] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)
    if (!status) return null

    async function saveWindow() {
        if (minutes === null) return
        setError(null)
        try { setData(await callWorker('setResultMatchWindow', { minutes: Number(minutes) })); setMinutes(null) }
        catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    }

    return (
        <Section title="Race results"
            description="LMU writes a result log after every session (positions, laps, contacts, penalties). Rays Engineer reads them from LMU's folder next to the telemetry and shows them with the matching sessions and under Career.">
            <dl className="grid grid-cols-[110px_minmax(0,1fr)] gap-x-3 gap-y-2.5 text-[13px]">
                <Row label="Folder" value={status.folder ? `${status.folder}${status.folderExists ? '' : ' (not found yet)'}` : 'No LMU telemetry folder'} />
                <Row label="Result logs" value={`${status.files} files · ${status.sessions} sessions`} />
                {status.lastError && <Row label="Last error" value={status.lastError} />}
            </dl>
            <SettingRow title="Match window"
                description="A recording belongs to a result if it was made during that session, give or take this many minutes.">
                <span className="flex items-center gap-2">
                    <input type="number" min={0} max={120} className="field h-9 w-20 text-right num" aria-label="Match window in minutes"
                        value={minutes ?? String(status.matchWindowMin)} onChange={e => setMinutes(e.target.value)} onBlur={() => void saveWindow()}
                        onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} />
                    <span className="text-[13px] text-fg-muted">min</span>
                </span>
            </SettingRow>
            {error && <p className="text-sm text-danger-fg">{error}</p>}
        </Section>
    )
}

// ── LMU live data (shared memory) ────────────────────────────────────────────

function LmuLiveSection() {
    const { data: state, refresh } = useWorkerQuery('getLmuLive', [])
    useEffect(() => {
        const t = setInterval(refresh, 3000)
        return () => clearInterval(t)
    }, [refresh])
    if (!state) return null
    const status = state.problem ?? (state.connected ? `Receiving · ${state.rate}/s` : 'Waiting for LMU')
    return (
        <Section title="LMU live data"
            description="While you drive, Rays Engineer reads LMU's shared memory on this PC for the voice feedback. Nothing is recorded from it — LMU's own recordings stay the sessions.">
            <dl className="grid grid-cols-[110px_minmax(0,1fr)] gap-x-3 gap-y-2.5 text-[13px]">
                <Row label="Status" value={status} />
            </dl>
        </Section>
    )
}

// ── LMU connection (local REST API) ──────────────────────────────────────────

function LmuConnectionSection() {
    const { data: state, setData, refresh } = useWorkerQuery('getLmuConnection', [])
    const [busy, setBusy] = useState(false)
    if (!state) return null

    async function toggle() {
        setBusy(true)
        try { setData(await callWorker('setLmuConnection', { enabled: !state!.enabled })) } finally { setBusy(false) }
    }

    const status = !state.enabled ? 'Off' : state.reachable ? `Connected${state.gameState ? ` · ${state.gameState}` : ''}` : 'LMU is not running'
    return (
        <Section title="LMU connection"
            description="Lets Rays Engineer talk to LMU's own local API (localhost:6397) on this PC — to open a session's replay in LMU at an incident, show the official track maps and car pictures. Nothing leaves your PC; the app still never connects to the internet. Off by default."
            action={<Switch checked={state.enabled} disabled={busy} onChange={() => void toggle()} label="LMU connection" />}>
            {state.enabled && <>
                <dl className="grid grid-cols-[110px_minmax(0,1fr)] gap-x-3 gap-y-2.5 text-[13px]">
                    <Row label="Status" value={status} />
                </dl>
                <div className="flex flex-wrap gap-2">
                    <button className="btn-ghost" onClick={refresh}><RefreshCw size={14} /> Check</button>
                </div>
            </>}
        </Section>
    )
}

// ── Claude ───────────────────────────────────────────────────────────────────

const DESKTOP_STATE: Record<ClaudeDesktopConfig['state'], string> = {
    'connected': 'Connected',
    'not-connected': 'Not connected',
    'outdated': 'Set up for another copy of Rays Engineer — update it',
    'unreadable': 'Config file is not valid JSON',
}

function ClaudeSection() {
    const [status, setStatus] = useState<ClaudeStatus | null>(null)
    const [busy, setBusy] = useState(false)
    const [message, setMessage] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [manual, setManual] = useState(false)
    useEffect(() => { window.api.claude.status().then(setStatus, e => setError(String(e))) }, [])
    if (!status) return null

    const configs = status.desktopConfigs
    const connected = configs.length > 0 && configs.every(c => c.state === 'connected')

    async function setDesktop(connect: boolean) {
        setBusy(true)
        setError(null)
        try {
            setStatus(await window.api.claude.setDesktop(connect))
            setMessage(connect ? 'Done. Quit Claude Desktop completely (also from the tray) and start it again to load Rays Engineer.' : 'Removed. Restart Claude Desktop to apply.')
        } catch (e) {
            setError(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e))
        } finally {
            setBusy(false)
        }
    }

    async function copy(text: string, what: string) {
        await window.api.clipboard.writeText(text)
        setMessage(`${what} copied.`)
    }

    return (
        <Section
            title="Claude"
            description="Let Claude analyse your laps and stages and tell you where you lose time. Claude Desktop or Claude Code on this PC starts a small server that comes with Rays Engineer: it reads your sessions and can save notes on laps and sessions. Rays Engineer itself stays offline — what Claude reads is sent to Anthropic by the Claude app. No API key needed."
            action={configs.length > 0 && (
                connected
                    ? <button className="btn-ghost whitespace-nowrap" disabled={busy} onClick={() => void setDesktop(false)}>Disconnect</button>
                    : <button className="btn-primary whitespace-nowrap" disabled={busy} onClick={() => void setDesktop(true)}>Connect Claude Desktop</button>
            )}
        >
            <dl className="grid grid-cols-[110px_minmax(0,1fr)] gap-x-3 gap-y-2.5 text-[13px]">
                <dt className="text-fg-subtle">Claude Desktop</dt>
                <dd className="flex flex-col gap-1">
                    {configs.length === 0
                        ? <span className="text-fg-muted">Not found — install Claude Desktop and start it once, or set it up by hand below.</span>
                        : configs.map(c => (
                            <span key={c.path} className={clsx('flex items-center gap-1.5', c.state === 'connected' ? 'text-fg' : 'text-fg-muted')} title={c.path}>
                                {c.state === 'connected' && <Check size={14} className="text-gain-fg" />}
                                {DESKTOP_STATE[c.state]}
                            </span>
                        ))}
                </dd>
                <dt className="text-fg-subtle">Claude Code</dt>
                <dd className="flex items-start gap-2">
                    <code className="num min-w-0 flex-1 break-all rounded bg-field px-2 py-1 text-xs leading-5 text-fg select-text">{status.codeCommand}</code>
                    <button className="btn-icon shrink-0" aria-label="Copy the Claude Code command" title="Copy" onClick={() => void copy(status.codeCommand, 'Command')}><Copy size={14} /></button>
                </dd>
            </dl>
            <p className="text-[13px] leading-relaxed text-fg-muted">
                Then ask Claude, e.g. “Analyse my last session in Rays Engineer” — or use “Ask Claude” in Analysis, which copies a request for the laps you are looking at.
                One lap is enough for tips; a reference lap (your best, or an imported faster one) makes them much more precise.
            </p>
            {message && <p className="text-[13px] text-fg">{message}</p>}
            {error && <p className="text-sm text-danger-fg">{error}</p>}
            <div>
                <button className="text-[13px] text-accent hover:text-accent-hover" aria-expanded={manual} onClick={() => setManual(m => !m)}>
                    {manual ? 'Hide manual set-up' : 'Set up by hand'}
                </button>
                {manual && (
                    <div className="mt-2 flex items-start gap-2">
                        <pre className="num min-w-0 flex-1 overflow-x-auto rounded bg-field px-3 py-2 text-xs leading-5 text-fg select-text">{status.manualJson}</pre>
                        <button className="btn-icon shrink-0" aria-label="Copy the configuration" title="Copy" onClick={() => void copy(status.manualJson, 'Configuration')}><Copy size={14} /></button>
                    </div>
                )}
            </div>
        </Section>
    )
}

// ── Voice feedback ───────────────────────────────────────────────────────────

const VERBOSITY: { id: FeedbackVerbosity; label: string }[] = [
    { id: 'best-only', label: 'Best only' },
    { id: 'normal', label: 'Normal' },
    { id: 'detailed', label: 'Detailed' },
]

function Segmented<T extends string>({ label, value, options, onChange, disabled }: { label: string; value: T; options: { id: T; label: string }[]; onChange: (v: T) => void; disabled?: boolean }) {
    return (
        <div role="radiogroup" aria-label={label} className="segmented shrink-0">
            {options.map(o => (
                <button key={o.id} role="radio" aria-checked={value === o.id} disabled={disabled}
                    className={clsx('segment', value === o.id && 'segment-on')} onClick={() => onChange(o.id)}>
                    {o.label}
                </button>
            ))}
        </div>
    )
}

function SettingRow({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
    return (
        <div className="flex items-center justify-between gap-4 border-t border-line pt-4">
            <div className="flex flex-col gap-0.5">
                <h3 className="text-sm font-medium text-fg">{title}</h3>
                {description && <p className="text-[13px] text-fg-muted">{description}</p>}
            </div>
            {children}
        </div>
    )
}

function VoiceFeedbackSection() {
    const { settings, status, load, update } = useFeedbackStore()
    const [systemVoices, setSystemVoices] = useState<SpeechSynthesisVoice[]>([])
    const [error, setError] = useState<string | null>(null)
    useEffect(() => { void load().catch(e => setError(String(e))) }, [load])
    useEffect(() => {
        if (typeof speechSynthesis === 'undefined') return
        const read = () => setSystemVoices(speechSynthesis.getVoices().filter(v => /^(de|en)/i.test(v.lang)))
        read()
        speechSynthesis.addEventListener('voiceschanged', read)
        return () => speechSynthesis.removeEventListener('voiceschanged', read)
    }, [])
    if (!settings) return null
    const s = settings

    const set = (next: Partial<FeedbackSettings>) => { setError(null); void update(next).catch(e => setError(e instanceof Error ? e.message : String(e))) }
    async function choosePiper() {
        const dir = await window.api.dialog.pickFolder(s.piperDir ?? undefined)
        if (dir) set({ piperDir: dir })
    }
    async function test(kind: 'lap' | 'stage') {
        setError(null)
        try {
            const { text, language } = await callWorker('previewFeedback', { kind })
            speechQueue.cancel('lap')
            speechQueue.cancel('stage')
            speechQueue.enqueue({ id: -Date.now(), kind, text, language, createdAt: Date.now(), maxAgeMs: 60_000 })
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e))
        }
    }

    const piper = status?.piper
    const piperVoices = piper?.voices ?? []
    return (
        <Section
            title="Voice feedback"
            description="Your race engineer on the radio: after every valid lap a sentence or two on where the time went (Le Mans Ultimate, Assetto Corsa, ACC), after a rally stage a longer debrief during the cool-down (AC Rally) — cut off when you start the next stage. Rule-based, works offline. LMU's laps are compared with your best LMU recording of the same track and car."
            action={<Switch checked={s.enabled} onChange={on => set({ enabled: on })} label="Voice feedback" />}
        >
            <SettingRow title="Language">
                <Segmented label="Language" value={s.language} options={[{ id: 'de', label: 'Deutsch' }, { id: 'en', label: 'English' }]} onChange={language => set({ language })} />
            </SettingRow>
            <SettingRow title="Voice" description={piper?.found ? `Piper: ${piperVoices.length} voice${piperVoices.length === 1 ? '' : 's'} found.` : 'Without Piper the system voices speak.'}>
                <select className="field h-9 w-64" aria-label="Voice" value={s.voice} onChange={e => set({ voice: e.target.value })}>
                    <option value="auto">Automatic</option>
                    {piperVoices.length > 0 && (
                        <optgroup label="Piper">
                            {piperVoices.map(v => <option key={v.id} value={`piper:${v.id}`}>{v.name} ({v.language})</option>)}
                        </optgroup>
                    )}
                    {systemVoices.length > 0 && (
                        <optgroup label="System">
                            {systemVoices.map(v => <option key={v.name} value={`system:${v.name}`}>{v.name}</option>)}
                        </optgroup>
                    )}
                </select>
            </SettingRow>
            <SettingRow title="Volume">
                <input type="range" min={0} max={1} step={0.05} value={s.volume} aria-label="Volume" className="w-64"
                    onChange={e => set({ volume: Number(e.target.value) })} />
            </SettingRow>
            <SettingRow title="Circuit" description="After each valid lap; out-laps, pit laps and invalid laps stay silent.">
                <Segmented label="Circuit verbosity" value={s.circuitVerbosity} options={VERBOSITY} onChange={circuitVerbosity => set({ circuitVerbosity })} />
            </SettingRow>
            <SettingRow title="Rally" description="After the finish of a stage, during the cool-down.">
                <Segmented label="Rally verbosity" value={s.rallyVerbosity} options={VERBOSITY} onChange={rallyVerbosity => set({ rallyVerbosity })} />
            </SettingRow>
            <SettingRow title="Piper voices (optional)" description={piper?.problem ?? 'Natural local voices: unpack Piper and one or more voices (.onnx + .onnx.json) into a folder and choose it. Nothing is downloaded by the app.'}>
                <div className="flex items-center gap-2">
                    {piper?.chosen && <span className="num max-w-[260px] truncate text-xs text-fg-muted" title={piper.dir ?? ''}>{piper.dir}</span>}
                    <button className="btn-ghost whitespace-nowrap" onClick={() => void choosePiper()}><FolderOpen size={15} /> Choose…</button>
                </div>
            </SettingRow>
            {error && <p className="text-sm text-danger-fg">{error}</p>}
            <div className="flex gap-2 border-t border-line pt-4">
                <button className="btn-ghost" onClick={() => void test('lap')}><Volume2 size={15} /> Test lap</button>
                <button className="btn-ghost" onClick={() => void test('stage')}><Volume2 size={15} /> Test stage</button>
            </div>
        </Section>
    )
}

// ── About / diagnostics ──────────────────────────────────────────────────────

function AboutSection() {
    const [info, setInfo] = useState<AppInfo | null>(null)
    useEffect(() => { window.api.app.getInfo().then(setInfo) }, [])
    return (
        <Section title="About">
            {info ? (
                <dl className="grid grid-cols-[110px_minmax(0,1fr)] gap-x-3 gap-y-2.5 text-[13px]">
                    <Row label="Version" value={info.version} />
                    <Row label="Electron" value={`${info.electron} (Chromium ${info.chrome}, Node ${info.node})`} />
                    <Row label="Platform" value={`${info.platform} ${info.arch}`} />
                    <Row label="Data folder" value={info.userDataPath} />
                </dl>
            ) : <p className="text-sm text-fg-subtle">Loading…</p>}
            <div className="flex flex-wrap items-center gap-2">
                <button className="btn-ghost" onClick={() => void window.api.shell.openLink('issues')}><Bug size={15} /> Report a bug (GitHub)</button>
                <button className="btn-ghost" onClick={() => void window.api.shell.openLink('discord')}><MessageCircle size={15} /> Community (Discord)</button>
                <span className="text-xs text-fg-subtle">Open in your browser</span>
            </div>
        </Section>
    )
}

function LicensesSection() {
    return (
        <Section title="Licenses"
            description="Rays Engineer is free software under the GNU General Public License v3 and is not affiliated with or endorsed by the makers of the supported games. Game names are trademarks of their owners and only say which games the app works with.">
            <LicenseText title="License and notices" text={noticeText} />
            <LicenseText title="Third-party software" text={thirdPartyText} />
        </Section>
    )
}

function LicenseText({ title, text }: { title: string; text: string }) {
    return (
        <details className="border-t border-line pt-4">
            <summary className="cursor-pointer text-sm text-fg-muted hover:text-fg">{title}</summary>
            <pre className="num mt-3 max-h-80 overflow-auto whitespace-pre-wrap rounded-md bg-active p-4 text-xs leading-relaxed text-fg-muted">{text}</pre>
        </details>
    )
}

const CHANGELOG = parseChangelog(changelogText)

function ChangelogSection() {
    const [version, setVersion] = useState<string | null>(null)
    useEffect(() => { window.api.app.getInfo().then(i => setVersion(i.version)) }, [])
    if (CHANGELOG.length === 0) return null
    const [latest, ...older] = CHANGELOG
    return (
        <Section title="Changelog" description={version ? `You are running version ${version}.` : undefined}>
            <ChangelogEntry release={latest} current={version} />
            {older.length > 0 && (
                <details className="border-t border-line pt-4">
                    <summary className="cursor-pointer text-sm text-fg-muted hover:text-fg">Earlier versions</summary>
                    <div className="mt-4 flex flex-col gap-5">
                        {older.map(r => <ChangelogEntry key={r.version} release={r} current={version} />)}
                    </div>
                </details>
            )}
        </Section>
    )
}

function ChangelogEntry({ release, current }: { release: ChangelogRelease; current: string | null }) {
    const unreleased = release.version === UNRELEASED
    return (
        <article className="flex flex-col gap-2.5">
            <div className="flex items-center gap-2.5">
                <h3 className="num text-sm font-semibold text-fg">{unreleased ? 'Unreleased' : release.version}</h3>
                {release.date && <span className="text-xs text-fg-subtle">{new Date(`${release.date}T12:00:00`).toLocaleDateString(undefined, { dateStyle: 'medium' })}</span>}
                {release.version === current && <span className="chip bg-ok-bg font-normal text-ok-fg">Installed</span>}
            </div>
            {release.groups.filter(g => g.items.length > 0).map(g => (
                <div key={g.title} className="flex flex-col gap-1">
                    <h4 className="text-xs font-semibold text-fg-subtle">{g.title}</h4>
                    <ul className="list-disc pl-5 text-[13px] leading-relaxed text-fg-muted marker:text-fg-subtle">
                        {g.items.map((item, i) => <li key={i}><Inline text={item} /></li>)}
                    </ul>
                </div>
            ))}
        </article>
    )
}

/** `code` and **bold** — the only markdown the changelog uses. */
function Inline({ text }: { text: string }) {
    return (
        <>
            {text.split(/(`[^`]+`|\*\*[^*]+\*\*)/).map((part, i) =>
                part.startsWith('`') && part.endsWith('`') && part.length > 1 ? <code key={i} className="num text-xs text-fg">{part.slice(1, -1)}</code>
                : part.startsWith('**') && part.endsWith('**') && part.length > 3 ? <strong key={i} className="font-semibold text-fg">{part.slice(2, -2)}</strong>
                : part)}
        </>
    )
}

/** One tool in Diagnostics: what it does on the left, its controls on the right, results below. */
function DiagRow({ title, description, actions, children }: { title: string; description: string; actions?: React.ReactNode; children?: React.ReactNode }) {
    return (
        <div className="flex flex-col gap-3 border-t border-line pt-4">
            <div className="flex items-start justify-between gap-4">
                <div className="flex flex-col gap-0.5">
                    <h3 className="text-sm font-medium text-fg">{title}</h3>
                    <p className="text-[13px] leading-relaxed text-fg-muted">{description}</p>
                </div>
                {actions && <div className="flex shrink-0 flex-wrap justify-end gap-2 whitespace-nowrap">{actions}</div>}
            </div>
            {children}
        </div>
    )
}

/**
 * Tools for troubleshooting and bug reports — not needed for normal use: raw captures of the live data,
 * LMU's API answers, a structural report of a recording, the worker check.
 */
function DiagnosticsSection() {
    const game = useActiveGame()
    const { data: gameStatus, refresh: refreshGame, setData: setGameStatus } = useWorkerQuery('getGameStatus', ['status-changed'])
    useEffect(() => {
        if (!gameStatus?.live?.capture?.running) return
        const t = setInterval(refreshGame, 1000) // elapsed time and sample count
        return () => clearInterval(t)
    }, [gameStatus?.live?.capture?.running, refreshGame])
    const live = gameStatus?.game === game.id ? gameStatus.live : null
    const lmu = game.id === 'lmu'
    const [status, setStatus] = useState<WorkerStatus | null>(null)
    const [transfer, setTransfer] = useState<string | null>(null)
    const [inspect, setInspect] = useState<string | null>(null)
    const [apiCapture, setApiCapture] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)

    async function guard(fn: () => Promise<void>) {
        setError(null)
        try { await fn() } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    }

    const checkWorker = () => guard(async () => {
        setStatus(await window.api.worker.status())
        const t0 = performance.now()
        const res = await callWorker('transferTest', { samples: 100_000 })
        const binary = res.value instanceof Float32Array && res.distance instanceof Float32Array
        setTransfer(`${res.value.length.toLocaleString()} samples in ${(performance.now() - t0).toFixed(1)} ms${binary ? '' : ' (not binary!)'}`)
    })

    const inspectFile = () => guard(async () => {
        const path = await window.api.dialog.pickDuckDb()
        if (!path) return
        setInspect('Analysing…')
        const report = await callWorker('inspectDuckDb', { path })
        const name = path.split(/[\\/]/).pop()!.replace(/\.duckdb$/i, '')
        const saved = await window.api.dialog.saveText(`${name}.inspect.json`, JSON.stringify(report, null, 2))
        setInspect(saved ? `${report.tables.length} tables · saved to ${saved}` : null)
    })

    const captureApi = () => guard(async () => {
        setApiCapture('Saving…')
        try {
            const r = await callWorker('captureLmuApi', undefined)
            setApiCapture(`${r.files} answers saved to ${r.folder}`)
        } catch (e) {
            setApiCapture(null)
            throw e
        }
    })

    return (
        <Section title="Diagnostics"
            description="For troubleshooting and bug reports only — you don't need any of this for normal use. If you report a bug, you may be asked to run one of these tools and send what it saves (captures go to Documents\Rays Engineer\Captures).">
            <details className="group">
                <summary className="cursor-pointer list-none text-sm text-fg-muted hover:text-fg">
                    <span className="group-open:hidden">Show tools</span><span className="hidden group-open:inline">Hide tools</span>
                </summary>
                <div className="mt-4 flex flex-col gap-4">
                    {error && <p className="text-sm text-danger-fg">{error}</p>}
                    {live && (
                        <DiagRow title="Raw capture"
                            description={`Saves ${game.shortName}'s raw telemetry, to check the data formats. Start it before the ${game.lapModel === 'stage' ? 'stage' : 'session'}, stop it when you are done — it runs alongside the normal recording and stops by itself after an hour.`}>
                            <RawCapture live={live} onStatus={setGameStatus} />
                        </DiagRow>
                    )}
                    {lmu && <LmuSharedMemoryCapture />}
                    {lmu && (
                        <DiagRow title="LMU API answers"
                            description="Saves LMU's answers to a fixed set of read-only calls of its local API (no profile data). Needs the LMU connection; run it once in a replay and once on track."
                            actions={<button className="btn-ghost" onClick={() => void captureApi()}>Capture API answers</button>}>
                            {apiCapture && <dl className="grid grid-cols-[110px_minmax(0,1fr)] gap-x-3 text-[13px]"><Row label="Saved" value={apiCapture} /></dl>}
                        </DiagRow>
                    )}
                    <DiagRow title="Inspect a recording"
                        description="Writes a structural report of a .duckdb recording — tables, columns, value ranges, metadata incl. driver name and setup — to a JSON file."
                        actions={<button className="btn-ghost" onClick={() => void inspectFile()}>Inspect .duckdb…</button>}>
                        {inspect && <dl className="grid grid-cols-[110px_minmax(0,1fr)] gap-x-3 text-[13px]"><Row label="File report" value={inspect} /></dl>}
                    </DiagRow>
                    <DiagRow title="Worker check"
                        description="Checks the background process that indexes and analyses the recordings: answer time and the transfer of trace data."
                        actions={<button className="btn-ghost" onClick={() => void checkWorker()}>Check worker</button>}>
                        {status && (
                            <dl className="grid grid-cols-[110px_minmax(0,1fr)] gap-x-3 gap-y-2.5 text-[13px]">
                                <Row label="Worker PID" value={String(status.pid)} />
                                <Row label="Round trip" value={`${status.roundTripMs.toFixed(1)} ms`} />
                                {transfer && <Row label="Trace transfer" value={transfer} />}
                            </dl>
                        )}
                    </DiagRow>
                </div>
            </details>
        </Section>
    )
}

/** Raw capture of what the app reads from LMU's shared memory (the player's car only). */
function LmuSharedMemoryCapture() {
    const { data: state, setData, refresh } = useWorkerQuery('getLmuLive', [])
    const [error, setError] = useState<string | null>(null)
    useEffect(() => {
        if (!state?.capture?.running) return
        const t = setInterval(refresh, 1000)
        return () => clearInterval(t)
    }, [refresh, state?.capture?.running])
    if (!state) return null

    async function run(method: 'startLmuCapture' | 'stopLmuCapture') {
        setError(null)
        try { setData(await callWorker(method, undefined)) } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    }

    const capture = state.capture
    return (
        <DiagRow title="LMU shared memory capture"
            description="Saves what the app reads from LMU's shared memory while you drive (your car only), to check the data format. Drive two or three laps, then stop it."
            actions={capture?.running
                ? <button className="btn-ghost" onClick={() => void run('stopLmuCapture')}>Stop capture</button>
                : <button className="btn-ghost" onClick={() => void run('startLmuCapture')} disabled={!!state.problem}>Start capture</button>}>
            {(capture || error) && (
                <dl className="grid grid-cols-[110px_minmax(0,1fr)] gap-x-3 text-[13px]">
                    {capture && <Row label={capture.running ? 'Running' : 'Saved'} value={`${capture.samples} samples · ${capture.dir}`} />}
                    {error && <Row label="Error" value={error} />}
                </dl>
            )}
        </DiagRow>
    )
}

function Row({ label, value }: { label: string; value: string }) {
    return (
        <>
            <dt className="text-fg-subtle">{label}</dt>
            <dd className="num break-all text-xs leading-5 text-fg select-text">{value}</dd>
        </>
    )
}
