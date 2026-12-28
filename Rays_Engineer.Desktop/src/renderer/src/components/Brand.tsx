import type { GameId } from '@shared/games'
import clsx from 'clsx'

/** App mark: three rising strokes. */
export function Logo() {
    return (
        <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true" className="shrink-0">
            <path d="M6 19 L13 7 M11 19 L18 7 M16 19 L21 10.5" className="stroke-brand" strokeWidth="2.4" strokeLinecap="round" fill="none" />
        </svg>
    )
}

/** Short game monogram, e.g. "ACC", in a rounded square. */
export function GameBadge({ game, small }: { game: GameId; small?: boolean }) {
    const label = { lmu: 'LMU', acr: 'ACR', ac: 'AC', acc: 'ACC' }[game]
    return (
        <span className={clsx('num flex shrink-0 items-center justify-center rounded-md bg-active font-semibold text-fg',
            small ? 'h-7 w-9 text-[11px]' : 'h-9 w-11 text-xs')} aria-hidden="true">
            {label}
        </span>
    )
}
