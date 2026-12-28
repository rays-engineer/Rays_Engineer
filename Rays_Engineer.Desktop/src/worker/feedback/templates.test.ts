import { describe, expect, it } from 'vitest'
import type { LapSummary, StageSummary } from '../coaching/summary'
import { FallbackFeedbackGenerator, emptyHistory, remember, type FeedbackGenerator, type FeedbackHistory } from './generator'
import { TemplateFeedbackGenerator, sayDelta, sayKm, sayTime } from './templates'

const lap = (o: Partial<LapSummary> = {}): LapSummary => ({
    kind: 'lap', lapNumber: 4, lapTime: 83.456, deltaToBest: 0.312, deltaToPrevious: 0.1, isPersonalBest: false, sectors: [],
    losses: [
        { corner: 4, label: 'R', atM: 1200, timeLost: 0.21, cause: 'EARLY_BRAKING', finding: 'brake-early', severity: 'high' },
        { corner: 7, label: 'L', atM: 2600, timeLost: 0.08, cause: 'LATE_THROTTLE', finding: 'throttle-late', severity: 'medium' },
    ],
    gain: { corner: 2, label: 'L', atM: 500, timeGained: 0.12 },
    ...o,
})

const stage = (o: Partial<StageSummary> = {}): StageSummary => ({
    kind: 'stage', stageTime: 164.61, lengthM: 4563, deltaToPrevious: -1.84, deltaToBest: 0.93, isPersonalBest: false, splits: [],
    losses: [
        { corner: 12, label: 'R', atM: 3210, timeLost: 0.62, cause: 'LATE_THROTTLE', finding: 'throttle-late', severity: 'high' },
        { corner: null, label: '', atM: 1890, timeLost: 0.45, cause: 'SPIN', finding: null, severity: null },
        { corner: 5, label: 'L', atM: 1100, timeLost: 0.3, cause: 'EARLY_BRAKING', finding: 'brake-early', severity: 'medium' },
        { corner: 8, label: 'R', atM: 2500, timeLost: 0.1, cause: 'WIDE_LINE', finding: null, severity: null },
    ],
    strongest: { index: 1, fromM: 1000, toM: 2000, timeGained: 0.5 },
    ...o,
})

const first = () => 0
const sentences = (t: string) => t.split(/(?<=[.!?])\s+/).filter(Boolean)
const gen = (language: 'de' | 'en', verbosity: 'best-only' | 'normal' | 'detailed', random = first) => new TemplateFeedbackGenerator({ language, verbosity }, random)

describe('spoken numbers', () => {
    it('tenths instead of thousandths', () => {
        expect(sayDelta(0.312, 'de')).toBe('drei Zehntel')
        expect(sayDelta(0.06, 'de')).toBe('ein Zehntel')
        expect(sayDelta(-0.12, 'en')).toBe('a tenth')
        expect(sayDelta(0.25, 'en')).toBe('three tenths')
        expect(sayDelta(1.44, 'de')).toBe('1,4 Sekunden')
        expect(sayDelta(0.98, 'de')).toBe('eine Sekunde')
        expect(sayDelta(2.04, 'en')).toBe('2.0 seconds')
        expect(sayTime(83.456, 'de')).toBe('1 23 Komma 5')
        expect(sayTime(38.984, 'en')).toBe('39 point 0')
        expect(sayKm(3210, 'de')).toBe('Kilometer 3,2')
        expect(sayKm(3210, 'en')).toBe('kilometre 3.2')
    })
})

describe('circuit announcements', () => {
    it('a new best comes first', () => {
        const t = gen('de', 'normal').generate(lap({ isPersonalBest: true, deltaToBest: -0.214, lapTime: 82.93 }), emptyHistory())
        expect(t).toBe('Neue Bestzeit, 1 22 Komma 9, zwei Zehntel schneller.')
    })

    it('then the biggest loss, with its corner and cause, in one sentence', () => {
        expect(gen('de', 'normal').generate(lap(), emptyHistory())).toBe('Plus drei Zehntel, das meiste in Kurve 4: zu früh gebremst.')
        expect(gen('en', 'normal').generate(lap(), emptyHistory())).toBe('Plus three tenths, most of it in turn 4: braked too early.')
    })

    it('a mistake in the same corner as in earlier laps is called a repeat', () => {
        const h: FeedbackHistory = { recent: [], lapLosses: [[4, 9], [4]] }
        expect(gen('de', 'normal').generate(lap(), h)).toBe('Kurve 4 schon wieder: zu früh gebremst, zwei Zehntel.')
    })

    it('detailed adds the next item: a repeated mistake elsewhere, else the improvement — never more than 2 sentences', () => {
        const repeat = gen('en', 'detailed').generate(lap(), { recent: [], lapLosses: [[7], [7, 3]] })
        expect(sentences(repeat)).toHaveLength(2)
        expect(sentences(repeat)[1]).toMatch(/^Turn 7 again/)
        const better = gen('en', 'detailed').generate(lap(), emptyHistory())
        expect(sentences(better)[1]).toBe('Turn 2 is a tenth better than last lap.')
        const best = gen('de', 'detailed').generate(lap({ isPersonalBest: true, deltaToBest: -0.4 }), emptyHistory())
        expect(sentences(best)).toHaveLength(2)
        expect(sentences(best)[1]).toBe('Noch drin: Kurve 4, zu früh gebremst, zwei Zehntel.')
    })

    it('"best only" stays silent unless it is a best; the first timed lap counts', () => {
        expect(gen('de', 'best-only').generate(lap(), emptyHistory())).toBe('')
        expect(gen('de', 'best-only').generate(lap({ isPersonalBest: true, deltaToBest: null }), emptyHistory())).toBe('Erste gezeitete Runde: 1 23 Komma 5.')
    })

    it('a clean lap without notable losses', () => {
        expect(gen('en', 'normal').generate(lap({ losses: [] }), emptyHistory())).toBe('Plus three tenths, no big mistakes.')
    })

    it('varies the wording and avoids what the last announcements said', () => {
        const g = gen('de', 'normal')
        let h = emptyHistory()
        const said: string[] = []
        for (let k = 0; k < 3; k++) {
            const t = g.generate(lap({ losses: [] }), h)
            said.push(t)
            h = remember(h, t, lap({ losses: [] }))
        }
        expect(said[0]).not.toBe(said[1])
        expect(h.recent).toHaveLength(3)
        // with random choice every variant shows up
        const seen = new Set(Array.from({ length: 40 }, () => gen('en', 'normal', Math.random).generate(lap(), emptyHistory())))
        expect(seen.size).toBeGreaterThan(1)
        for (const t of seen) expect(t).not.toMatch(/\d\.\d{2,}/) // never thousandths
    })
})

describe('rally announcements', () => {
    it('result → losses with their place → strength → one tip, 4–6 sentences', () => {
        const t = gen('de', 'detailed').generate(stage(), emptyHistory())
        const s = sentences(t)
        expect(s.length).toBeGreaterThanOrEqual(4)
        expect(s.length).toBeLessThanOrEqual(6)
        expect(s[0]).toBe('Im Ziel: 2 44 Komma 6, 1,8 Sekunden schneller als dein letzter Lauf.')
        expect(t).toContain('Kilometer 3,2')
        expect(t).toContain('Kilometer 1,9')
        expect(t).toMatch(/von Kilometer 1,0 bis 2,0|zwischen Kilometer 1,0 und 2,0/)
        expect(s[s.length - 1]).toMatch(/^Tipp für den nächsten Lauf: bei Kilometer 3,2 früher und entschlossener ans Gas\.$/)
        // about 30–45 s at the voices' pace
        const words = t.split(/\s+/).length
        expect(words / 2.5).toBeGreaterThan(20)
        expect(words / 2.5).toBeLessThan(50)
    })

    it('normal: result, the biggest loss, the tip', () => {
        const s = sentences(gen('en', 'normal').generate(stage(), emptyHistory()))
        expect(s).toEqual([
            'Through the finish in 2 44 point 6, 1.8 seconds quicker than your last run.',
            'Most time went at kilometre 3.2: late on the throttle, about six tenths.',
            'Tip for the next run: at kilometre 3.2 get on the throttle earlier and more decisively.',
        ])
    })

    it('a first run, a best, and "best only"', () => {
        expect(gen('de', 'normal').generate(stage({ deltaToPrevious: null, deltaToBest: null, isPersonalBest: true, losses: [] }), emptyHistory()))
            .toMatch(/^Im Ziel: 2 44 Komma 6, dein erster Lauf auf dieser Prüfung\. Keine großen Fehler/)
        expect(gen('en', 'best-only').generate(stage(), emptyHistory())).toBe('')
        expect(gen('en', 'best-only').generate(stage({ isPersonalBest: true, deltaToBest: -0.7 }), emptyHistory()))
            .toBe('Through the finish in 2 44 point 6, a new best on this stage, seven tenths quicker.')
    })
})

describe('generator fallback (for another local generator)', () => {
    const templates = gen('en', 'normal')
    it('uses the primary when it answers in time', async () => {
        const llm: FeedbackGenerator = { generate: async () => 'Box this lap.' }
        expect(await new FallbackFeedbackGenerator(llm, templates, 1000).generate(lap(), emptyHistory())).toBe('Box this lap.')
    })
    it('falls back on errors, empty answers and timeouts', async () => {
        const expected = templates.generate(lap(), emptyHistory())
        const failing: FeedbackGenerator = { generate: () => { throw new Error('no key') } }
        const empty: FeedbackGenerator = { generate: async () => ' ' }
        const slow: FeedbackGenerator = { generate: () => new Promise(r => setTimeout(() => r('late'), 200)) }
        for (const p of [failing, empty, slow]) expect(await new FallbackFeedbackGenerator(p, templates, 50).generate(lap(), emptyHistory())).toBe(expected)
    })
})
