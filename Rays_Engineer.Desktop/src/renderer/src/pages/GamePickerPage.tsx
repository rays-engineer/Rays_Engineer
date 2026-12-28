import { GAMES, RELEASED_GAME_IDS, type GameId } from '@shared/games'
import clsx from 'clsx'
import { useState } from 'react'
import { GameBadge, Logo } from '../components/Brand'
import { useGameStore } from '../lib/gameStore'

/** First screen on every start, unless a startup game is set in Settings. */
export default function GamePickerPage() {
    const choose = useGameStore(s => s.choose)
    const error = useGameStore(s => s.error)
    const [remember, setRemember] = useState(false)
    const [busy, setBusy] = useState<GameId | null>(null)

    async function pick(game: GameId) {
        setBusy(game)
        try { await choose(game, remember) } finally { setBusy(null) }
    }

    return (
        <div className="flex h-full items-center justify-center overflow-auto bg-canvas px-10 py-12">
            <div className="flex w-full max-w-4xl flex-col gap-8">
                <div className="flex items-center gap-3">
                    <Logo />
                    <div className="text-[17px] font-bold leading-none tracking-tight text-fg-strong">
                        Rays <span className="font-medium text-fg-subtle">Engineer</span>
                    </div>
                </div>
                <header className="flex flex-col gap-2">
                    <h1 className="page-title">Choose your game</h1>
                    <p className="text-[13px] text-fg-muted">Sessions, references and settings are kept per game. You can switch at any time at the top of the sidebar.</p>
                </header>

                <div role="list" aria-label="Games" className="grid grid-cols-2 gap-3 lg:grid-cols-3">
                    {RELEASED_GAME_IDS.map(id => {
                        const g = GAMES[id]
                        return (
                            <button key={id} role="listitem" onClick={() => void pick(id)} disabled={busy !== null}
                                className={clsx('flex flex-col items-start gap-3 rounded-xl border-[1.5px] p-4 text-left transition-colors',
                                    busy === id ? 'border-accent bg-accent-tint' : 'border-edge bg-well hover:border-edge-strong hover:bg-hover')}>
                                <span className="flex w-full items-center gap-3">
                                    <GameBadge game={id} />
                                    <span className="text-[15px] font-semibold text-fg">{g.name}</span>
                                </span>
                                <span className="text-xs leading-snug text-fg-muted">{g.blurb}</span>
                                <span className="mt-auto flex gap-1.5">
                                    <span className="chip bg-active font-normal text-fg-2">{g.source === 'files' ? 'Game recordings' : 'Live recording'}</span>
                                    <span className="chip bg-active font-normal text-fg-2">{g.lapModel === 'stage' ? 'Rally stages' : 'Circuit laps'}</span>
                                </span>
                            </button>
                        )
                    })}
                </div>

                <label className="flex items-center gap-2.5 text-[13px] text-fg-soft">
                    <input type="checkbox" className="h-4 w-4 accent-accent" checked={remember} onChange={e => setRemember(e.target.checked)} />
                    Always start with this game (change it later in Settings)
                </label>
                {error && <p className="text-sm text-danger-fg">{error}</p>}
            </div>
        </div>
    )
}
