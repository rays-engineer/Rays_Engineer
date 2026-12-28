import type { GameInfo } from '@shared/games'
import type { LiveSettings, LiveStatus } from '@shared/types'
import clsx from 'clsx'
import { useEffect, useState } from 'react'
import { Switch } from '../components/ui'
import { formatDateTime } from '../lib/format'
import { useActiveGame } from '../lib/gameStore'
import { liveDot, liveHeadline } from '../lib/liveStatus'
import { useWorkerQuery } from '../lib/useWorker'
import { callWorker } from '../lib/worker'

const HOW: Record<string, string> = {
    ac: 'Reads Assetto Corsa’s shared memory — nothing to set up in the game. One recording per session; laps and sectors come from the game’s own timing.',
    acc: 'Reads ACC’s shared memory — nothing to set up in the game. One recording per session; laps, sectors and lap validity come from the game’s own timing.',
    acr: 'Reads AC Rally’s shared memory — nothing to set up in the game. One recording per stage run: it starts when the car moves off the start line. When the game reports no stage time, start and finish are taken from the car moving off and coming to a stop, shown as ≈ measured.',
}

/** Recording page of the games the app records itself (all but LMU). */
export default function LiveRecordingPage() {
    const game = useActiveGame()
    const { data, refresh, setData } = useWorkerQuery('getGameStatus', ['status-changed'])
    useEffect(() => {
        const t = setInterval(refresh, 1000)
        return () => clearInterval(t)
    }, [refresh])
    const live = data?.game === game.id ? data.live : null

    async function update(next: Partial<LiveSettings>) {
        setData(await callWorker('setLiveSettings', next))
    }

    return (
        <div className="px-10 pt-8 pb-12 max-w-5xl flex flex-col gap-6">
            <header className="flex flex-col gap-2">
                <h1 className="page-title">Recording</h1>
                <p className="max-w-3xl text-[13px] leading-relaxed text-fg-muted">{HOW[game.id]}</p>
            </header>
            {live && <StatusCard live={live} game={game} />}
            {live && <SettingsCard live={live} game={game} onChange={update} />}
        </div>
    )
}

function StatusCard({ live, game }: { live: LiveStatus; game: GameInfo }) {
    return (
        <section aria-label="Recorder status" className="card flex flex-col gap-4 py-[22px]">
            <div className="flex items-center gap-3">
                <span className={clsx('h-2.5 w-2.5 shrink-0 rounded-full', liveDot(live))} />
                <h2 className="text-base font-semibold text-fg">{liveHeadline(live, game.shortName)}</h2>
                {live.connection !== 'waiting' && live.connection !== 'unavailable' && (
                    <span className="num ml-auto text-xs text-fg-subtle">{live.rate} samples/s from the game</span>
                )}
            </div>
            {live.problem && <p className="text-[13px] text-warn-fg">{live.problem}</p>}
            <dl className="grid grid-cols-[150px_minmax(0,1fr)] gap-x-3 gap-y-2.5 text-[13px]">
                {live.run && <Row label="Current run" value={`${live.run.track} · ${live.run.car}`} />}
                <Row label="Recordings" value={`${live.sessionCount} in ${live.recordingsDir}`} />
                {live.lastSavedAt && <Row label="Last saved" value={formatDateTime(live.lastSavedAt)} />}
                {live.lastError && <Row label="Last error" value={live.lastError} danger />}
            </dl>
        </section>
    )
}

function SettingsCard({ live, game, onChange }: { live: LiveStatus; game: GameInfo; onChange: (s: Partial<LiveSettings>) => Promise<void> }) {
    const [busy, setBusy] = useState(false)

    async function apply(s: Partial<LiveSettings>) {
        setBusy(true)
        try { await onChange(s) } finally { setBusy(false) }
    }

    return (
        <section aria-label="Recording settings" className="card flex flex-col gap-5 py-[22px]">
            <div className="flex items-start justify-between gap-4">
                <div className="flex flex-col gap-1">
                    <h2 className="text-base font-semibold text-fg">Record automatically</h2>
                    <p className="text-[13px] text-fg-muted">Records every {game.lapModel === 'stage' ? 'stage run' : 'session'} while {game.name} is selected here. Runs under 20 s are not kept.</p>
                </div>
                <Switch checked={!live.settings.paused} disabled={busy} onChange={on => void apply({ paused: !on })} label="Record automatically" />
            </div>
            <div className="flex items-center justify-between gap-4 border-t border-line pt-5">
                <div className="flex flex-col gap-1">
                    <h2 className="text-base font-semibold text-fg">Sample rate</h2>
                    <p className="text-[13px] text-fg-muted">Rows per second in new recordings. 50 Hz is plenty for comparing laps; 100 Hz doubles the file size.</p>
                </div>
                <div role="radiogroup" aria-label="Sample rate" className="segmented shrink-0">
                    {([25, 50, 100] as const).map(hz => (
                        <button key={hz} role="radio" aria-checked={live.settings.sampleHz === hz} disabled={busy}
                            className={clsx('segment', live.settings.sampleHz === hz && 'segment-on')} onClick={() => void apply({ sampleHz: hz })}>
                            {hz} Hz
                        </button>
                    ))}
                </div>
            </div>
        </section>
    )
}

function Row({ label, value, danger }: { label: string; value: string; danger?: boolean }) {
    return (
        <>
            <dt className="text-fg-subtle">{label}</dt>
            <dd className={clsx('num break-all text-xs leading-5 select-text', danger ? 'text-danger-fg' : 'text-fg')}>{value}</dd>
        </>
    )
}
