/**
 * A result read from an imported .rses (someone else's file): rebuilt field by field with the
 * expected types and size limits, so a crafted manifest cannot crash the UI or the MCP output.
 */
import type { ResultDriver, ResultEvent, ResultEventType, ResultLap, ResultSessionType, SessionResult } from '../../shared/results'

const MAX_DRIVERS = 120
const MAX_LAPS = 1000
const MAX_EVENTS = 20_000
const MAX_TEXT = 200

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : null)
const arr = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : [])
const text = (v: unknown): string | null => (typeof v === 'string' ? v.slice(0, MAX_TEXT) : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const int = (v: unknown): number | null => { const n = num(v); return n === null ? null : Math.round(n) }
const bool = (v: unknown): boolean => v === true

const SESSION_TYPES: ResultSessionType[] = ['Practice', 'Qualify', 'Race', 'Warmup']
const EVENT_TYPES: ResultEventType[] = ['contact', 'penalty', 'track-limits', 'damage']

function lap(v: unknown): ResultLap | null {
    const o = obj(v)
    if (!o) return null
    const wear = arr(o['wear'], 4).map(num)
    return {
        num: int(o['num']) ?? 0,
        position: int(o['position']),
        startEt: num(o['startEt']) ?? 0,
        timeMs: int(o['timeMs']),
        sectorsMs: arr(o['sectorsMs'], 3).map(int),
        topSpeedKmh: num(o['topSpeedKmh']),
        compound: text(o['compound']),
        compoundIndex: int(o['compoundIndex']),
        pit: bool(o['pit']),
        fuel: num(o['fuel']),
        fuelUsed: num(o['fuelUsed']),
        energy: num(o['energy']),
        energyUsed: num(o['energyUsed']),
        wear: wear.length === 4 && wear.every(w => w !== null) ? wear as [number, number, number, number] : null,
    }
}

function driver(v: unknown): ResultDriver | null {
    const o = obj(v)
    const name = o ? text(o['name']) : null
    if (!o || name === null) return null
    return {
        slot: int(o['slot']),
        name,
        carType: text(o['carType']),
        carClass: text(o['carClass']),
        carNumber: text(o['carNumber']),
        vehName: text(o['vehName']),
        team: text(o['team']),
        isHuman: bool(o['isHuman']),
        gridPos: int(o['gridPos']),
        position: int(o['position']) ?? 0,
        classGridPos: int(o['classGridPos']),
        classPosition: int(o['classPosition']),
        bestLapMs: int(o['bestLapMs']),
        lapsCompleted: int(o['lapsCompleted']) ?? 0,
        pitstops: int(o['pitstops']) ?? 0,
        finishStatus: text(o['finishStatus']),
        dnfReason: text(o['dnfReason']),
        laps: arr(o['laps'], MAX_LAPS).map(lap).filter((l): l is ResultLap => l !== null),
    }
}

function event(v: unknown): (ResultEvent & { involvesPlayer: boolean }) | null {
    const o = obj(v)
    if (!o) return null
    const type = EVENT_TYPES.find(t => t === o['type'])
    const et = num(o['et'])
    const driverName = text(o['driver'])
    if (!type || et === null || driverName === null) return null
    return {
        et, type, driver: driverName,
        other: text(o['other']),
        otherIsCar: bool(o['otherIsCar']),
        impact: num(o['impact']),
        kind: text(o['kind']),
        reason: text(o['reason']),
        involvesPlayer: bool(o['involvesPlayer']),
    }
}

/** The packaged result, or null if it is not one. */
export function sanitizeResult(v: unknown): SessionResult | null {
    const o = obj(v)
    if (!o) return null
    const sessionType = SESSION_TYPES.find(t => t === o['sessionType'])
    const startedAt = text(o['startedAt'])
    if (!sessionType || startedAt === null || Number.isNaN(Date.parse(startedAt))) return null
    const drivers = arr(o['drivers'], MAX_DRIVERS).map(driver).filter((d): d is ResultDriver => d !== null)
    const playerName = text(obj(o['player'])?.['name'])
    return {
        resultId: int(o['resultId']) ?? 0,
        fileName: text(o['fileName']) ?? '',
        setting: text(o['setting']),
        trackEvent: text(o['trackEvent']),
        sessionType,
        startedAt,
        endedAt: text(o['endedAt']) ?? startedAt,
        online: bool(o['online']),
        // The player is one of the drivers (same object), never a separate unchecked one.
        player: playerName !== null ? drivers.find(d => d.name === playerName) ?? null : null,
        drivers,
        events: arr(o['events'], MAX_EVENTS).map(event).filter((e): e is NonNullable<typeof e> => e !== null),
        fieldBestMs: int(o['fieldBestMs']),
        classBestMs: int(o['classBestMs']),
        replay: null,
    }
}
