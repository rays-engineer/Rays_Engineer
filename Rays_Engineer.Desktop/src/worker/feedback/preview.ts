/** A sample announcement for Settings › Voice feedback › Test, made like a real one. */
import type { FeedbackSettings } from '../../shared/feedback'
import type { LapSummary, StageSummary } from '../coaching/summary'
import { emptyHistory } from './generator'
import { createGenerator } from './live-feedback'

export const SAMPLE_LAP: LapSummary = {
    kind: 'lap', lapNumber: 5, lapTime: 83.42, deltaToBest: 0.31, deltaToPrevious: -0.12, isPersonalBest: false,
    sectors: [],
    losses: [{ corner: 4, label: 'R', atM: 1250, timeLost: 0.22, cause: 'EARLY_BRAKING', finding: 'brake-early', severity: 'medium' }],
    gain: { corner: 7, label: 'L', atM: 2900, timeGained: 0.15 },
}

export const SAMPLE_STAGE: StageSummary = {
    kind: 'stage', stageTime: 164.6, lengthM: 4563, deltaToPrevious: -1.8, deltaToBest: 0.9, isPersonalBest: false,
    splits: [],
    losses: [
        { corner: 12, label: 'R', atM: 3200, timeLost: 0.6, cause: 'LATE_THROTTLE', finding: 'throttle-late', severity: 'high' },
        { corner: 5, label: 'L', atM: 1100, timeLost: 0.4, cause: 'EARLY_BRAKING', finding: 'brake-early', severity: 'medium' },
    ],
    strongest: { index: 1, fromM: 1000, toM: 2000, timeGained: 0.5 },
}

export async function previewText(kind: 'lap' | 'stage', s: FeedbackSettings): Promise<string> {
    const verbosity = kind === 'lap' ? s.circuitVerbosity : s.rallyVerbosity
    // "best laps only" would say nothing for the sample: preview it as normal.
    const g = createGenerator({ language: s.language, verbosity: verbosity === 'best-only' ? 'normal' : verbosity })
    return g.generate(kind === 'lap' ? SAMPLE_LAP : SAMPLE_STAGE, emptyHistory())
}
