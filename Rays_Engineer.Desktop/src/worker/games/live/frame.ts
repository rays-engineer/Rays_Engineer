/**
 * One normalised telemetry sample of a live game, in the units of
 * src/shared/channels.ts. Every game decoder produces these; the writer
 * stores them in the LMU table layout.
 */
import { RAYS } from '../../../shared/channels'

export type Wheels4 = [number, number, number, number] // FL, FR, RL, RR

export const SCALAR_CHANNELS = {
    speed: { name: RAYS.speed, unit: 'km/h' },
    throttle: { name: RAYS.throttle, unit: '%' },
    brake: { name: RAYS.brake, unit: '%' },
    clutch: { name: RAYS.clutch, unit: '%' },
    steer: { name: RAYS.steer, unit: '%' },
    rpm: { name: RAYS.rpm, unit: 'RPM' },
    gLat: { name: RAYS.gLat, unit: 'G' },
    gLon: { name: RAYS.gLon, unit: 'G' },
    gVert: { name: RAYS.gVert, unit: 'G' },
    lapDist: { name: RAYS.lapDist, unit: 'm' },
    posX: { name: RAYS.posX, unit: 'm' },
    posY: { name: RAYS.posY, unit: 'm' },
    airTemp: { name: RAYS.airTemp, unit: 'C' },
    trackTemp: { name: RAYS.trackTemp, unit: 'C' },
} as const

export const WHEEL_CHANNELS = {
    wheelSpeed: { name: RAYS.wheelSpeed, unit: 'm/s' },
    suspTravel: { name: RAYS.suspTravel, unit: 'mm' },
    tyrePressure: { name: RAYS.tyrePressure, unit: 'kPa' },
    tyreTemp: { name: RAYS.tyreTemp, unit: 'C' },
    brakeTemp: { name: RAYS.brakeTemp, unit: 'C' },
    slipAngle: { name: RAYS.slipAngle, unit: 'deg' },
    slipRatio: { name: RAYS.slipRatio, unit: '' },
    wheelLoad: { name: RAYS.wheelLoad, unit: 'N' },
} as const

export type ScalarKey = keyof typeof SCALAR_CHANNELS
export type WheelKey = keyof typeof WHEEL_CHANNELS

/** A game's own channel beyond the normalised ones (raw game values), declared per run in RunInfo.channels. */
export interface ExtraChannel {
    name: string
    unit: string
    /** value1–4 = FL, FR, RL, RR */
    wheels: boolean
}

export interface LiveFrame {
    /** Seconds on the source's monotonic clock (wall clock for shared memory). */
    t: number
    scalars: Partial<Record<ScalarKey, number>>
    wheels: Partial<Record<WheelKey, Wheels4>>
    /** -1 = reverse, 0 = neutral. */
    gear?: number
    /** Tyre compound as the game names it; empty or missing = not known. */
    compound?: string
    /** Values of the run's extra channels (RunInfo.channels), by channel name. */
    extra?: Record<string, number | Wheels4>
}

/** What the recorder knows about the car and place of a run (→ recording metadata). */
export interface RunInfo {
    track: string
    trackLayout: string | null
    car: string
    driver: string | null
    sessionType: string | null
    /** Lap / stage length in metres, if the game tells. */
    trackLengthM: number | null
    /** Extra metadata rows (game versions etc.). */
    extra?: Record<string, string>
    /** Extra channels the frames may carry (LiveFrame.extra); ones that stay 0 for the whole run are left out. */
    channels?: ExtraChannel[]
}

export const KELVIN = 273.15
export const PSI_TO_KPA = 6.894757
export const RAD_TO_DEG = 180 / Math.PI

export function finite(v: unknown): number | undefined {
    return typeof v === 'number' && Number.isFinite(v) ? v : undefined
}

export function wheels(v: unknown, f: (x: number) => number = x => x): Wheels4 | undefined {
    if (!Array.isArray(v) || v.length < 4 || !v.slice(0, 4).every(x => Number.isFinite(x))) return undefined
    return [f(v[0]), f(v[1]), f(v[2]), f(v[3])]
}
