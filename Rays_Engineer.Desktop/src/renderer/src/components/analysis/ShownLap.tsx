import type { AnalysisResult, LapAnalysis } from '@shared/analysis'
import clsx from 'clsx'
import { useAnalysisStore } from '../../lib/analysisStore'

/** Picks the compared lap whose losses a model shows; nothing to pick with one compared lap. */
export default function ShownLap({ result, colors, shown }: { result: AnalysisResult; colors: string[]; shown: LapAnalysis }) {
    const setShownLap = useAnalysisStore(s => s.setShownLap)
    if (result.laps.length < 3) return null
    return (
        <div role="radiogroup" aria-label="Lap shown on the model" className="flex flex-wrap gap-1">
            {result.laps.slice(1).map((l, i) => (
                <button key={l.lapId} type="button" role="radio" aria-checked={l === shown} onClick={() => setShownLap(l.lapId)}
                    className={clsx('flex h-7 items-center gap-2 rounded-md px-2.5 text-xs transition-colors', l === shown ? 'bg-selected text-fg-strong' : 'text-fg-muted hover:bg-hover hover:text-fg')}>
                    <span className="h-[3px] w-3.5 rounded-full" style={{ background: colors[i + 1] }} />Lap {l.lapNumber}
                </button>
            ))}
        </div>
    )
}
