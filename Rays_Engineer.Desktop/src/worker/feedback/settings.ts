/** Voice feedback settings in the index's settings table (one set for all games). */
import { DEFAULT_FEEDBACK_SETTINGS, type FeedbackSettings, type FeedbackVerbosity } from '../../shared/feedback'
import { getSetting, setSetting, type Db } from '../db'

const KEY = 'feedback'
const VERBOSITY: FeedbackVerbosity[] = ['best-only', 'normal', 'detailed']

/** Keeps only valid values; anything else falls back to the default. */
export function cleanFeedbackSettings(raw: Partial<FeedbackSettings>, base: FeedbackSettings = DEFAULT_FEEDBACK_SETTINGS): FeedbackSettings {
    const v = (x: unknown, d: FeedbackVerbosity) => (VERBOSITY.includes(x as FeedbackVerbosity) ? (x as FeedbackVerbosity) : d)
    return {
        enabled: typeof raw.enabled === 'boolean' ? raw.enabled : base.enabled,
        language: raw.language === 'de' || raw.language === 'en' ? raw.language : base.language,
        volume: typeof raw.volume === 'number' && Number.isFinite(raw.volume) ? Math.min(1, Math.max(0, raw.volume)) : base.volume,
        voice: typeof raw.voice === 'string' && raw.voice.length <= 300 ? raw.voice : base.voice,
        circuitVerbosity: v(raw.circuitVerbosity, base.circuitVerbosity),
        rallyVerbosity: v(raw.rallyVerbosity, base.rallyVerbosity),
        piperDir: raw.piperDir === null || (typeof raw.piperDir === 'string' && raw.piperDir.length <= 1000) ? raw.piperDir : base.piperDir,
    }
}

export function readFeedbackSettings(db: Db): FeedbackSettings {
    return cleanFeedbackSettings(getSetting<Partial<FeedbackSettings>>(db, KEY, {}))
}

export function writeFeedbackSettings(db: Db, next: Partial<FeedbackSettings>): FeedbackSettings {
    const s = cleanFeedbackSettings(next, readFeedbackSettings(db))
    setSetting(db, KEY, s)
    return s
}
