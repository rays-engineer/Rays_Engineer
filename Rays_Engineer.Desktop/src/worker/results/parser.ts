/**
 * Parses one LMU result log (UserData\Log\Results\*.xml) into a ParsedResult.
 * Format verified against real logs in samples/results — docs/SCHEMA.md › Result logs.
 *
 * - One session block per file: `<Practice1>`, `<Qualify>`, `<Race>` (warm-up assumed `<Warmup>`).
 * - `et` attributes are the session clock, the same clock as `ts` in LMU's telemetry.
 * - Contacts are reported once by each car: both reports become one event.
 * - Track-limit entries come in identical pairs: duplicates are dropped.
 * - Chat messages are ignored.
 */
import type { ParsedResult, ResultDriver, ResultEvent, ResultLap, ResultSessionType } from '../../shared/results'
import { child, childText, parseXml, type XmlNode } from './xml'

/** Bump when parsing changes: stored results below this version are parsed again. */
export const RESULT_PARSER_VERSION = 2 // 2: compound index

const SESSION_TYPES: [RegExp, ResultSessionType][] = [
    [/^Practice\d*$/, 'Practice'],
    [/^Qualify\d*$/, 'Qualify'],
    [/^Warmup\d*$/, 'Warmup'],
    [/^Race\d*$/, 'Race'],
]

function sessionTypeOf(name: string): ResultSessionType | null {
    for (const [re, t] of SESSION_TYPES) if (re.test(name)) return t
    return null
}

const num = (s: string | null | undefined): number | null => {
    if (s === null || s === undefined || s === '') return null
    const v = Number(s)
    return Number.isFinite(v) ? v : null
}
const int = (s: string | null | undefined): number | null => {
    const v = num(s)
    return v === null ? null : Math.round(v)
}
const ms = (s: string | null | undefined): number | null => {
    const v = num(s)
    return v !== null && v > 0 ? Math.round(v * 1000) : null
}

/** "0,Medium" → "Medium". */
function compoundName(s: string | undefined): string | null {
    if (!s) return null
    const i = s.indexOf(',')
    const name = (i >= 0 ? s.slice(i + 1) : s).trim()
    return name || null
}

/** "0,Medium" → 0. */
function compoundIndex(s: string | undefined): number | null {
    const m = /^\s*(\d+)\s*,/.exec(s ?? '')
    return m ? Number(m[1]) : null
}

function parseLap(n: XmlNode): ResultLap {
    const a = n.attrs
    const wear = [a['twfl'], a['twfr'], a['twrl'], a['twrr']].map(num)
    return {
        num: int(a['num']) ?? 0,
        position: int(a['p']),
        startEt: num(a['et']) ?? 0,
        timeMs: ms(n.text),
        sectorsMs: [ms(a['s1']), ms(a['s2']), ms(a['s3'])],
        topSpeedKmh: num(a['topspeed']),
        compound: compoundName(a['fcompound']),
        compoundIndex: compoundIndex(a['fcompound']),
        pit: a['pit'] === '1',
        fuel: num(a['fuel']),
        fuelUsed: num(a['fuelUsed']),
        energy: num(a['ve']),
        energyUsed: num(a['veUsed']),
        wear: wear.every(w => w !== null) ? wear as [number, number, number, number] : null,
    }
}

function parseDriver(n: XmlNode): ResultDriver {
    const t = (k: string) => childText(n, k)
    return {
        slot: null,
        name: t('Name') ?? '',
        carType: t('CarType'),
        carClass: t('CarClass'),
        carNumber: t('CarNumber'),
        vehName: t('VehName'),
        team: t('TeamName'),
        isHuman: t('isPlayer') === '1',
        gridPos: int(t('GridPos')),
        position: int(t('Position')) ?? 0,
        classGridPos: int(t('ClassGridPos')),
        classPosition: int(t('ClassPosition')),
        bestLapMs: ms(t('BestLapTime')),
        lapsCompleted: int(t('Laps')) ?? 0,
        pitstops: int(t('Pitstops')) ?? 0,
        finishStatus: t('FinishStatus'),
        dnfReason: t('DNFReason'),
        laps: n.children.filter(c => c.name === 'Lap').map(parseLap).sort((x, y) => x.num - y.num),
    }
}

/** "Name(12)" at the start of a stream text. */
const ACTOR = /^(.*?)\((\d+)\)\s/
const CONTACT = /^(.*?)\((\d+)\) reported contact \(([\d.]+)\) with (another vehicle (.*?)\((\d+)\)|(.+?))\s*$/
const DAMAGE = /^(.*?)\((\d+)\) reports new (\w+) damage/

interface StreamResult {
    events: ResultEvent[]
    slots: Map<string, number>
}

function parseStream(stream: XmlNode | undefined): StreamResult {
    const events: ResultEvent[] = []
    const slots = new Map<string, number>()
    if (!stream) return { events, slots }
    const seen = new Set<string>()
    const slot = (name: string, id: string | undefined) => {
        const v = int(id)
        if (name && v !== null && !slots.has(name)) slots.set(name, v)
    }

    for (const n of stream.children) {
        const et = num(n.attrs['et'])
        if (et === null) continue
        switch (n.name) {
            case 'Incident': {
                const m = CONTACT.exec(n.text)
                if (!m) break
                slot(m[1]!, m[2])
                if (m[5] !== undefined) slot(m[5], m[6])
                events.push({
                    et, type: 'contact', driver: m[1]!, other: m[5] ?? m[7] ?? null, otherIsCar: m[5] !== undefined,
                    impact: num(m[3]), kind: null, reason: null,
                })
                break
            }
            case 'Penalty': {
                const driver = n.attrs['Driver'] ?? ACTOR.exec(n.text)?.[1] ?? ''
                slot(driver, n.attrs['ID'])
                events.push({ et, type: 'penalty', driver, other: null, otherIsCar: false, impact: null, kind: n.attrs['Penalty'] ?? null, reason: n.attrs['Reason'] ?? null })
                break
            }
            case 'TrackLimits': {
                const driver = n.attrs['Driver'] ?? ''
                slot(driver, n.attrs['ID'])
                const key = `${driver}|${et}|${n.text}`
                if (seen.has(key)) break
                seen.add(key)
                events.push({ et, type: 'track-limits', driver, other: null, otherIsCar: false, impact: null, kind: n.text || null, reason: null })
                break
            }
            case 'Sector': {
                const m = DAMAGE.exec(n.text)
                if (!m) break
                slot(m[1]!, m[2])
                events.push({ et, type: 'damage', driver: m[1]!, other: null, otherIsCar: false, impact: null, kind: m[3]!, reason: null })
                break
            }
        }
    }
    return { events: mergeContacts(events), slots }
}

/** Both cars report a car-to-car contact; reports of the same pair within 1 s become one event (larger impact). */
export function mergeContacts(events: ResultEvent[]): ResultEvent[] {
    const out: ResultEvent[] = []
    for (const e of events) {
        if (e.type === 'contact' && e.otherIsCar) {
            const twin = findTwin(out, e)
            if (twin) {
                if ((e.impact ?? 0) > (twin.impact ?? 0)) twin.impact = e.impact
                continue
            }
        }
        out.push({ ...e })
    }
    return out
}

function findTwin(out: ResultEvent[], e: ResultEvent): ResultEvent | undefined {
    for (let i = out.length - 1; i >= 0; i--) {
        const o = out[i]!
        if (e.et - o.et > 1) return undefined
        if (o.type === 'contact' && o.otherIsCar && o.driver === e.other && o.other === e.driver) return o
    }
    return undefined
}

/** Parses the XML text of one result log. Throws if it is not a result log. */
export function parseResultLog(xml: string): ParsedResult {
    const root = parseXml(xml)
    const results = root.name === 'RaceResults' ? root : child(root, 'RaceResults')
    if (!results) throw new Error('Not an LMU result log (no <RaceResults>)')

    const block = results.children.find(c => sessionTypeOf(c.name) !== null)
    if (!block) throw new Error('Result log contains no session')
    const sessionType = sessionTypeOf(block.name)!

    const start = num(childText(block, 'DateTime')) ?? num(childText(results, 'DateTime'))
    if (start === null) throw new Error('Result log has no session time')

    const { events, slots } = parseStream(child(block, 'Stream'))
    let lastEt = 0
    const drivers = block.children.filter(c => c.name === 'Driver').map(n => {
        const d = parseDriver(n)
        d.slot = slots.get(d.name) ?? null
        for (const l of d.laps) lastEt = Math.max(lastEt, l.startEt + (l.timeMs ?? 0) / 1000)
        lastEt = Math.max(lastEt, num(childText(n, 'FinishTime')) ?? 0)
        return d
    })
    drivers.sort((a, b) => (a.position || 999) - (b.position || 999))
    for (const e of events) lastEt = Math.max(lastEt, e.et)

    const minutes = int(childText(block, 'Minutes'))
    return {
        setting: childText(results, 'Setting'),
        trackVenue: childText(results, 'TrackVenue'),
        trackCourse: childText(results, 'TrackCourse'),
        trackEvent: childText(results, 'TrackEvent'),
        trackLengthM: num(childText(results, 'TrackLength')),
        gameVersion: childText(results, 'GameVersion'),
        sessionType,
        sessionKey: block.name,
        startedAt: new Date(start * 1000).toISOString(),
        endedAt: new Date((start + lastEt) * 1000).toISOString(),
        minutes: minutes !== null && minutes > 0 ? minutes : null,
        drivers,
        events: events.sort((a, b) => a.et - b.et),
    }
}

/** Events that involve `name` (as driver or as the other car). */
export function involves(e: Pick<ResultEvent, 'driver' | 'other' | 'otherIsCar'>, name: string): boolean {
    return e.driver === name || (e.otherIsCar && e.other === name)
}
