/**
 * Rule-based announcements in race-engineer radio style, German and English.
 * Circuit: at most 2 sentences — new best > biggest loss > repeated mistake > improvement.
 * Rally: 4–6 sentences — result → biggest losses with their place → strength → one tip.
 * Times are said in tenths, never thousandths; several variants per sentence, and a variant
 * the last announcements already used is avoided.
 */
import type { FeedbackLanguage } from '../../shared/feedback'
import type { Loss, LapSummary, StageLossCause, StageSummary } from '../coaching/summary'
import type { FeedbackGenerator, FeedbackHistory, FeedbackOptions, FeedbackSummary } from './generator'

type Lang = FeedbackLanguage

// ── spoken numbers ───────────────────────────────────────────────────────────

/** A time difference: "drei Zehntel" / "three tenths", from a second on "1,4 Sekunden" / "1.4 seconds". */
export function sayDelta(s: number, lang: Lang): string {
    const a = Math.abs(s)
    const tenths = Math.max(1, Math.round(a * 10))
    if (tenths < 10) {
        const de = ['', 'ein', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun']
        const en = ['', 'a', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']
        return lang === 'de' ? `${de[tenths]} Zehntel` : `${en[tenths]} ${tenths === 1 ? 'tenth' : 'tenths'}`
    }
    const v = Math.round(a * 10) / 10
    if (v === 1) return lang === 'de' ? 'eine Sekunde' : 'one second'
    return lang === 'de' ? `${v.toFixed(1).replace('.', ',')} Sekunden` : `${v.toFixed(1)} seconds`
}

/** Lap / stage time to tenths, as an engineer says it: "1 23 Komma 4" / "1 23 point 4". */
export function sayTime(s: number, lang: Lang): string {
    const tenths = Math.round(s * 10)
    const m = Math.floor(tenths / 600)
    const sec = Math.floor((tenths % 600) / 10)
    const t = tenths % 10
    const point = lang === 'de' ? 'Komma' : 'point'
    return m > 0 ? `${m} ${String(sec).padStart(2, '0')} ${point} ${t}` : `${sec} ${point} ${t}`
}

export function sayKm(m: number, lang: Lang): string {
    const km = (Math.round(m / 100) / 10).toFixed(1)
    return lang === 'de' ? `Kilometer ${km.replace('.', ',')}` : `kilometre ${km}`
}

function sayCorner(l: Pick<Loss, 'corner'>, lang: Lang): string {
    return lang === 'de' ? `Kurve ${l.corner}` : `turn ${l.corner}`
}

// ── causes ───────────────────────────────────────────────────────────────────

const CAUSE: Record<Lang, Record<StageLossCause, string[]>> = {
    de: {
        EARLY_BRAKING: ['zu früh gebremst', 'Bremspunkt zu früh'],
        LATE_BRAKING: ['zu spät gebremst', 'Bremspunkt zu spät, das kostet am Ausgang'],
        LOW_MIN_SPEED: ['zu viel Speed abgebaut', 'zu langsam im Scheitel'],
        LATE_THROTTLE: ['zu spät am Gas', 'Gas zu zögerlich'],
        WIDE_LINE: ['Linie zu weit', 'zu weit von der Ideallinie'],
        UNKNOWN: ['', ''],
        OFF_TRACK: ['neben der Strecke', 'Abflug'],
        SPIN: ['ein Dreher', 'Auto quergestellt'],
        HEAVY_IMPACT: ['harter Einschlag', 'ein heftiger Treffer'],
    },
    en: {
        EARLY_BRAKING: ['braked too early', 'brake point too early'],
        LATE_BRAKING: ['braked too late', 'brake point too late, it costs you on exit'],
        LOW_MIN_SPEED: ['scrubbed off too much speed', 'too slow at the apex'],
        LATE_THROTTLE: ['late on the throttle', 'throttle too hesitant'],
        WIDE_LINE: ['line too wide', 'off the ideal line'],
        UNKNOWN: ['', ''],
        OFF_TRACK: ['off the road', 'went off'],
        SPIN: ['a spin', 'the car got sideways'],
        HEAVY_IMPACT: ['a heavy impact', 'a big hit'],
    },
}

/** Finding-specific wording where the cause list has no word for it. */
const FINDING: Record<Lang, Partial<Record<string, string>>> = {
    de: { wheelspin: 'zu viel Gas, die Räder drehen durch', 'oversteer-on-throttle': 'das Heck kommt am Gas', 'brake-past-apex': 'noch über den Scheitel gebremst', coasting: 'zu lange ohne Gas und Bremse gerollt', 'lock-up': 'die Räder blockieren beim Bremsen', 'gear-too-high': 'ein Gang zu hoch, der Motor dreht zu niedrig', 'gear-too-low': 'ein Gang zu niedrig, du schaltest gleich wieder hoch' },
    en: { wheelspin: 'too much throttle, wheelspin', 'oversteer-on-throttle': 'the rear steps out on power', 'brake-past-apex': 'still braking past the apex', coasting: 'coasting too long without throttle or brake', 'lock-up': 'locking the wheels under braking', 'gear-too-high': 'one gear too high, the engine is off its power', 'gear-too-low': 'one gear too low, you shift straight back up' },
}

function causeText(l: Loss<StageLossCause>, lang: Lang, variant: number): string {
    if (l.finding && FINDING[lang][l.finding]) return FINDING[lang][l.finding]!
    const v = CAUSE[lang][l.cause]
    return v[variant % v.length]!
}

const TIP: Record<Lang, Record<StageLossCause, string[]>> = {
    de: {
        EARLY_BRAKING: ['Tipp für den nächsten Lauf: bei {at} später und dafür härter bremsen.', 'Nächstes Mal bei {at} den Bremspunkt ein Stück nach hinten schieben.'],
        LATE_BRAKING: ['Tipp für den nächsten Lauf: bei {at} etwas früher bremsen und sauber rausbeschleunigen.', 'Bei {at} lieber einen Tick früher bremsen, der Ausgang ist wichtiger.'],
        LOW_MIN_SPEED: ['Tipp für den nächsten Lauf: bei {at} mehr Schwung mitnehmen und die Bremse früher lösen.', 'Bei {at} weniger Tempo abbauen, das Auto trägt mehr.'],
        LATE_THROTTLE: ['Tipp für den nächsten Lauf: bei {at} früher und entschlossener ans Gas.', 'Bei {at} das Gas früher aufmachen, sobald das Auto gerade wird.'],
        WIDE_LINE: ['Tipp für den nächsten Lauf: bei {at} enger am Scheitel bleiben.', 'Bei {at} die Linie enger halten.'],
        UNKNOWN: ['Tipp für den nächsten Lauf: bei {at} sauberer fahren, dort liegt die meiste Zeit.', 'Konzentrier dich nächstes Mal auf {at}.'],
        OFF_TRACK: ['Tipp für den nächsten Lauf: bei {at} mit etwas Reserve fahren, ein Abflug kostet mehr als jede Kurve.', 'Bei {at} lieber ein bisschen Luft lassen.'],
        SPIN: ['Tipp für den nächsten Lauf: bei {at} sanfter mit Gas und Lenkung, damit das Heck ruhig bleibt.', 'Bei {at} das Auto ruhiger halten.'],
        HEAVY_IMPACT: ['Tipp für den nächsten Lauf: bei {at} mehr Abstand halten, ein Treffer kostet Zeit und Material.', 'Bei {at} vorsichtiger, der Einschlag war teuer.'],
    },
    en: {
        EARLY_BRAKING: ['Tip for the next run: at {at} brake later and harder.', 'Next time move the brake point at {at} a bit deeper.'],
        LATE_BRAKING: ['Tip for the next run: at {at} brake a touch earlier and drive out cleanly.', 'At {at} brake a little earlier, the exit matters more.'],
        LOW_MIN_SPEED: ['Tip for the next run: at {at} carry more speed and release the brake earlier.', 'At {at} scrub off less speed, the car will take it.'],
        LATE_THROTTLE: ['Tip for the next run: at {at} get on the throttle earlier and more decisively.', 'At {at} open the throttle as soon as the car straightens.'],
        WIDE_LINE: ['Tip for the next run: at {at} stay tighter to the apex.', 'At {at} keep the line tighter.'],
        UNKNOWN: ['Tip for the next run: at {at} drive cleaner, that is where most time is.', 'Focus on {at} next time.'],
        OFF_TRACK: ['Tip for the next run: at {at} keep a little margin, going off costs more than any corner.', 'At {at} leave yourself some room.'],
        SPIN: ['Tip for the next run: at {at} be smoother with throttle and steering to keep the rear calm.', 'At {at} keep the car calmer.'],
        HEAVY_IMPACT: ['Tip for the next run: at {at} keep more distance, a hit costs time and parts.', 'At {at} be more careful, that hit was expensive.'],
    },
}

// ── variant choice ───────────────────────────────────────────────────────────

/** Opening words of a sentence, to tell variants apart in earlier announcements. */
function opening(s: string): string {
    return s.trim().split(/\s+/).slice(0, 3).join(' ').toLowerCase()
}

/**
 * One of the variants, filled in: not word for word what the recent announcements said, and if
 * possible not starting like any of their sentences either; at random among those.
 */
function choose(variants: string[], values: Record<string, string>, history: FeedbackHistory, random: () => number): string {
    const heard = history.recent.flatMap(t => t.split(/(?<=[.!?])\s+/))
    const rendered = variants.map(v => fill(v, values))
    const fresh = rendered.filter(r => !heard.includes(r))
    const distinct = fresh.filter(r => !heard.some(h => opening(h) === opening(r)))
    const pool = distinct.length ? distinct : fresh.length ? fresh : rendered
    return pool[Math.floor(random() * pool.length) % pool.length]!
}

function fill(t: string, values: Record<string, string>): string {
    return t.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? '')
}

function capitalize(s: string): string {
    return s ? s[0]!.toUpperCase() + s.slice(1) : s
}

// ── circuit ──────────────────────────────────────────────────────────────────

const LAP: Record<Lang, Record<string, string[]>> = {
    de: {
        firstLap: ['Erste gezeitete Runde: {time}.', 'Runde steht, {time}.'],
        best: ['Neue Bestzeit, {time}, {delta} schneller.', 'Bestzeit! {time}, {delta} besser als bisher.', 'Persönliche Bestzeit: {time}, {delta} gefunden.'],
        loss: ['Plus {delta}, das meiste in {corner}: {cause}.', 'Plus {delta}. {Corner} kostet {loss}: {cause}.', '{delta} hinter der Bestzeit, vor allem {corner}, {cause}.'],
        lossPlain: ['Plus {delta}, das meiste in {corner}, {loss}.', 'Plus {delta}. {Corner} kostet {loss}.'],
        repeat: ['{Corner} schon wieder: {cause}, {loss}.', 'Wieder {corner}, {cause}, das sind {loss}.'],
        repeatPlain: ['{Corner} schon wieder, {loss} verloren.', 'Wieder {corner}, {loss}.'],
        still: ['Noch drin: {corner}, {cause}, {loss}.', 'Luft gibt es noch in {corner}: {cause}.'],
        stillPlain: ['Noch drin: {corner}, {loss}.', 'Luft gibt es noch in {corner}.'],
        clean: ['Plus {delta}, keine großen Fehler.', 'Plus {delta}, sauber, nur Kleinigkeiten.'],
        gain: ['{Corner} ist {gain} besser als letzte Runde.', 'Gut, {corner} {gain} schneller als zuletzt.'],
    },
    en: {
        firstLap: ['First timed lap: {time}.', 'Lap is in, {time}.'],
        best: ['New best, {time}, {delta} quicker.', 'Personal best! {time}, {delta} better.', 'That is a new best: {time}, {delta} found.'],
        loss: ['Plus {delta}, most of it in {corner}: {cause}.', 'Plus {delta}. {Corner} costs {loss}: {cause}.', '{delta} off the best, mainly {corner}, {cause}.'],
        lossPlain: ['Plus {delta}, most of it in {corner}, {loss}.', 'Plus {delta}. {Corner} costs {loss}.'],
        repeat: ['{Corner} again: {cause}, {loss}.', 'Again {corner}, {cause}, that is {loss}.'],
        repeatPlain: ['{Corner} again, {loss} lost.', 'Again {corner}, {loss}.'],
        still: ['Still time in {corner}: {cause}, {loss}.', 'There is more in {corner}: {cause}.'],
        stillPlain: ['Still time in {corner}, {loss}.', 'There is more in {corner}.'],
        clean: ['Plus {delta}, no big mistakes.', 'Plus {delta}, clean, only small things.'],
        gain: ['{Corner} is {gain} better than last lap.', 'Good, {corner} {gain} quicker than last time.'],
    },
}

/** A loss's corner was among the losses of at least 2 of the last 3 laps. */
function repeated(l: Loss, h: FeedbackHistory): boolean {
    return l.corner !== null && h.lapLosses.slice(-3).filter(c => c.includes(l.corner!)).length >= 2
}

function lapMessage(s: LapSummary, history: FeedbackHistory, o: FeedbackOptions, random: () => number): string {
    const lang = o.language
    const T = LAP[lang]
    const sentences: string[] = []
    // variants heard recently or already used in this message are avoided
    const h = { ...history, get recent() { return [...history.recent, ...sentences] } }
    const say = (key: string, l: Loss | null, extra: Record<string, string> = {}) => {
        const corner = l ? sayCorner(l, lang) : ''
        const cause = l ? causeText(l, lang, Math.floor(random() * 2)) : ''
        const plain = l !== null && !cause
        const variants = T[plain ? `${key}Plain` : key] ?? T[key]!
        return choose(variants, {
            time: sayTime(s.lapTime, lang),
            delta: s.deltaToBest === null ? '' : sayDelta(s.deltaToBest, lang),
            corner,
            Corner: capitalize(corner),
            cause,
            loss: l?.timeLost != null ? sayDelta(l.timeLost, lang) : '',
            ...extra,
        }, h, random)
    }

    const top = s.losses[0] ?? null
    if (s.isPersonalBest) {
        sentences.push(s.deltaToBest === null ? say('firstLap', null) : say('best', null))
        if (o.verbosity === 'detailed' && top) sentences.push(say(repeated(top, h) ? 'repeat' : 'still', top))
    } else {
        if (o.verbosity === 'best-only') return ''
        sentences.push(top ? say(repeated(top, h) ? 'repeat' : 'loss', top) : say('clean', null))
        if (o.verbosity === 'detailed') {
            const again = s.losses.slice(1).find(l => repeated(l, h))
            if (again) sentences.push(say('repeat', again))
            else if (s.gain) sentences.push(say('gain', null, { corner: sayCorner(s.gain, lang), Corner: capitalize(sayCorner(s.gain, lang)), gain: sayDelta(s.gain.timeGained, lang) }))
        }
    }
    return sentences.slice(0, 2).map(capitalize).join(' ')
}

// ── rally ────────────────────────────────────────────────────────────────────

const STAGE: Record<Lang, Record<string, string[]>> = {
    de: {
        best: ['Im Ziel: {time}, neue Bestzeit auf dieser Prüfung, {delta} schneller.', 'Im Ziel mit {time}. Das ist deine beste Zeit hier, {delta} gefunden.'],
        firstRun: ['Im Ziel: {time}, dein erster Lauf auf dieser Prüfung.', 'Im Ziel mit {time}, erste Zeit auf dieser Prüfung.'],
        faster: ['Im Ziel: {time}, {prev} schneller als dein letzter Lauf.', 'Im Ziel mit {time}, {prev} besser als beim letzten Mal.'],
        slower: ['Im Ziel: {time}, {prev} langsamer als dein letzter Lauf.', 'Im Ziel mit {time}, {prev} hinter deinem letzten Lauf.'],
        offBest: ['Auf deine Bestzeit fehlen {delta}.', 'Zur Bestzeit sind es {delta}.'],
        loss: ['Die meiste Zeit ging bei {at} verloren: {cause}, rund {loss}.', 'Bei {at} hast du rund {loss} liegen lassen: {cause}.'],
        lossPlain: ['Die meiste Zeit ging bei {at} verloren, rund {loss}.', 'Bei {at} hast du rund {loss} liegen lassen.'],
        lossNoTime: ['Bei {at}: {cause}.', 'Auffällig bei {at}: {cause}.'],
        next: ['Außerdem bei {at}: {cause}, {loss}.', 'Dazu kommen {loss} bei {at}: {cause}.'],
        nextPlain: ['Außerdem bei {at}, {loss}.', 'Dazu kommen {loss} bei {at}.'],
        strong: ['Stark war der Abschnitt von {from} bis {to}, dort warst du {gain} schneller.', 'Richtig gut zwischen {from} und {to}: {gain} gewonnen.'],
        strongNoTime: ['Am schnellsten warst du zwischen {from} und {to}.', 'Stark war der Abschnitt von {from} bis {to}.'],
        clean: ['Keine großen Fehler, ein sauberer Lauf.', 'Sauber gefahren, ohne große Verluste.'],
    },
    en: {
        best: ['Through the finish in {time}, a new best on this stage, {delta} quicker.', 'In at {time}. That is your best time here, {delta} found.'],
        firstRun: ['Through the finish in {time}, your first run on this stage.', 'In at {time}, first time on this stage.'],
        faster: ['Through the finish in {time}, {prev} quicker than your last run.', 'In at {time}, {prev} better than last time.'],
        slower: ['Through the finish in {time}, {prev} slower than your last run.', 'In at {time}, {prev} down on your last run.'],
        offBest: ['You are {delta} off your best.', 'The gap to your best is {delta}.'],
        loss: ['Most time went at {at}: {cause}, about {loss}.', 'At {at} you left about {loss}: {cause}.'],
        lossPlain: ['Most time went at {at}, about {loss}.', 'At {at} you left about {loss}.'],
        lossNoTime: ['At {at}: {cause}.', 'Note {at}: {cause}.'],
        next: ['Also at {at}: {cause}, {loss}.', 'Another {loss} at {at}: {cause}.'],
        nextPlain: ['Also at {at}, {loss}.', 'Another {loss} at {at}.'],
        strong: ['Strong section from {from} to {to}, {gain} quicker there.', 'Really good between {from} and {to}: {gain} gained.'],
        strongNoTime: ['Your fastest section was from {from} to {to}.', 'Strong between {from} and {to}.'],
        clean: ['No big mistakes, a clean run.', 'Clean run, nothing big lost.'],
    },
}

function stageMessage(s: StageSummary, history: FeedbackHistory, o: FeedbackOptions, random: () => number): string {
    const lang = o.language
    const T = STAGE[lang]
    const sentences: string[] = []
    const h = { ...history, get recent() { return [...history.recent, ...sentences] } }
    const pickT = (key: string, values: Record<string, string>) => choose(T[key]!, values, h, random)
    const time = sayTime(s.stageTime, lang)
    const delta = s.deltaToBest === null ? '' : sayDelta(s.deltaToBest, lang)

    // 1. result
    if (s.isPersonalBest && s.deltaToBest !== null) sentences.push(pickT('best', { time, delta }))
    else if (s.deltaToPrevious === null && s.deltaToBest === null) sentences.push(pickT('firstRun', { time }))
    else if (s.deltaToPrevious !== null) sentences.push(pickT(s.deltaToPrevious <= 0 ? 'faster' : 'slower', { time, prev: sayDelta(s.deltaToPrevious, lang) }))
    else sentences.push(pickT('firstRun', { time }))
    if (o.verbosity === 'best-only') return s.isPersonalBest ? sentences[0]! : ''
    if (!s.isPersonalBest && s.deltaToBest !== null && s.deltaToPrevious !== null && Math.abs(s.deltaToBest - s.deltaToPrevious) > 0.05 && o.verbosity === 'detailed')
        sentences.push(pickT('offBest', { delta }))

    // 2. losses with their place
    // detailed: at most 6 sentences in all — result (+ gap to the best), losses, strength, tip
    const maxLosses = o.verbosity === 'detailed' ? 5 - sentences.length - (s.strongest ? 1 : 0) : 1
    s.losses.slice(0, maxLosses).forEach((l, k) => {
        const cause = causeText(l, lang, Math.floor(random() * 2))
        const values = { at: sayKm(l.atM, lang), cause, loss: l.timeLost != null ? sayDelta(l.timeLost, lang) : '' }
        if (l.timeLost == null) sentences.push(pickT('lossNoTime', values))
        else sentences.push(pickT(k === 0 ? (cause ? 'loss' : 'lossPlain') : (cause ? 'next' : 'nextPlain'), values))
    })
    if (!s.losses.length) sentences.push(pickT('clean', {}))

    // 3. strength
    if (o.verbosity === 'detailed' && s.strongest) {
        const from = sayKm(s.strongest.fromM, lang)
        const to = sayKm(s.strongest.toM, lang).replace(/^(Kilometer|kilometre) /, '')
        sentences.push(s.strongest.timeGained !== null
            ? pickT('strong', { from, to, gain: sayDelta(s.strongest.timeGained, lang) })
            : pickT('strongNoTime', { from, to }))
    }

    // 4. one tip for the next run, from the biggest loss
    const top = s.losses[0]
    if (top) sentences.push(choose(TIP[lang][top.cause], { at: sayKm(top.atM, lang) }, h, random))
    return sentences.map(capitalize).join(' ')
}

export class TemplateFeedbackGenerator implements FeedbackGenerator {
    constructor(private readonly options: FeedbackOptions, private readonly random: () => number = Math.random) {}

    generate(summary: FeedbackSummary, history: FeedbackHistory): string {
        return summary.kind === 'lap'
            ? lapMessage(summary, history, this.options, this.random)
            : stageMessage(summary, history, this.options, this.random)
    }
}
