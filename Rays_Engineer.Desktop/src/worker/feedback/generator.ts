/**
 * Turning a lap / stage summary into what the voice says: rule-based and local
 * (TemplateFeedbackGenerator, templates.ts). Another local generator can implement the same
 * interface and be wrapped in FallbackFeedbackGenerator, so an error or a slow answer falls back
 * to the templates. The app stays offline: no generator may call a network service.
 */
import type { FeedbackLanguage, FeedbackVerbosity } from '../../shared/feedback'
import type { LapSummary, StageSummary } from '../coaching/summary'

export type FeedbackSummary = LapSummary | StageSummary

export interface FeedbackHistory {
    /** The last announcements of this session, newest last (at most HISTORY_SIZE). */
    recent: string[]
    /** Corner numbers of the losses of each earlier lap of this session, newest last. */
    lapLosses: number[][]
}

export const HISTORY_SIZE = 3

export function emptyHistory(): FeedbackHistory {
    return { recent: [], lapLosses: [] }
}

/** Remembers an announcement and the lap's losses (for "the same corner again"). */
export function remember(h: FeedbackHistory, text: string, summary: FeedbackSummary): FeedbackHistory {
    return {
        recent: text ? [...h.recent, text].slice(-HISTORY_SIZE) : h.recent,
        lapLosses: summary.kind === 'lap' ? [...h.lapLosses, summary.losses.map(l => l.corner!).filter(c => c !== null)].slice(-5) : h.lapLosses,
    }
}

export interface FeedbackOptions {
    language: FeedbackLanguage
    verbosity: FeedbackVerbosity
}

export interface FeedbackGenerator {
    /** What to say; '' = nothing (e.g. "best laps only" and no best lap). */
    generate(summary: FeedbackSummary, history: FeedbackHistory): string | Promise<string>
}

/** Uses `primary`, and `fallback` when it fails, answers nothing or takes longer than `timeoutMs`. */
export class FallbackFeedbackGenerator implements FeedbackGenerator {
    constructor(private readonly primary: FeedbackGenerator, private readonly fallback: FeedbackGenerator, private readonly timeoutMs: number) {}

    async generate(summary: FeedbackSummary, history: FeedbackHistory): Promise<string> {
        let timer: NodeJS.Timeout | undefined
        try {
            const text = await Promise.race([
                Promise.resolve().then(() => this.primary.generate(summary, history)),
                new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), this.timeoutMs) }),
            ])
            if (typeof text === 'string' && text.trim()) return text
        } catch { /* fall back */ } finally {
            clearTimeout(timer)
        }
        return this.fallback.generate(summary, history)
    }
}
