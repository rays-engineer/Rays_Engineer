/**
 * Every numeric value of the Kunos physics and graphics pages that the normalised
 * channels (observe.ts kunosFrame) leave out, as extra recording channels (raw game
 * values). Meanings and units follow the community sources of layout.ts and are
 * unverified (docs/GAMES.md); only temperatures are converted (AC Rally: Kelvin → °C)
 * and angles (rad → deg). Left out: packetId, the text fields, other cars (ACC
 * carCoordinates / carID) and what the normalised channels already hold.
 * Channels a game leaves at 0 are dropped by the writer at the end of the run.
 */
import { KELVIN, RAD_TO_DEG, finite, type ExtraChannel, type Wheels4 } from '../live/frame'
import { GRAPHICS_AC, GRAPHICS_ACC, PHYSICS, type Layout } from './layout'
import type { KunosGame, Page } from './observe'

type Shape =
    | 'scalar'
    | 'wheels'
    /** A short array split into one channel per element: `<name> <part>`. */
    | { parts: string[] }
    /** 12 floats, x/y/z per wheel: one wheel channel per axis, `<name> <axis>`. */
    | { axes: string[] }

interface RawField {
    page: 'physics' | 'graphics'
    field: string
    name: string
    unit?: string
    shape?: Shape
    /** Temperature: Kelvin in AC Rally, °C in AC / ACC. */
    temp?: boolean
    scale?: number
}

const XYZ = { parts: ['X', 'Y', 'Z'] }
const deg = { unit: 'deg', scale: RAD_TO_DEG }

const p = (field: string, name: string, more: Partial<RawField> = {}): RawField => ({ page: 'physics', field, name, ...more })
const g = (field: string, name: string, more: Partial<RawField> = {}): RawField => ({ page: 'graphics', field, name, ...more })

const FIELDS: RawField[] = [
    // Physics
    p('fuel', 'Fuel', { unit: 'L' }),
    p('velocity', 'Velocity', { unit: 'm/s', shape: XYZ }),
    p('wheelSlip', 'Wheel Slip', { shape: 'wheels' }),
    p('wheelAngularSpeed', 'Wheel Angular Speed', { unit: 'rad/s', shape: 'wheels' }),
    p('tyreWear', 'Tyre Wear', { shape: 'wheels' }),
    p('tyreDirtyLevel', 'Tyre Dirt', { shape: 'wheels' }),
    p('camberRAD', 'Camber', { ...deg, shape: 'wheels' }),
    p('drs', 'DRS'),
    p('tc', 'TC'),
    p('heading', 'Heading', deg),
    p('pitch', 'Pitch', deg),
    p('roll', 'Roll', deg),
    p('cgHeight', 'CG Height', { unit: 'm' }),
    p('carDamage', 'Damage', { shape: { parts: ['Front', 'Rear', 'Left', 'Right', 'Centre'] } }),
    p('numberOfTyresOut', 'Tyres Out'),
    p('pitLimiterOn', 'Pit Limiter'),
    p('abs', 'ABS'),
    p('kersCharge', 'KERS Charge'),
    p('kersInput', 'KERS Input'),
    p('autoShifterOn', 'Auto Shifter'),
    p('rideHeight', 'Ride Height', { unit: 'm', shape: { parts: ['Front', 'Rear'] } }),
    p('turboBoost', 'Turbo Boost'),
    p('ballast', 'Ballast', { unit: 'kg' }),
    p('airDensity', 'Air Density', { unit: 'kg/m³' }),
    p('localAngularVel', 'Angular Velocity', { unit: 'rad/s', shape: XYZ }),
    p('finalFF', 'FFB'),
    p('performanceMeter', 'Performance Meter', { unit: 's' }),
    p('engineBrake', 'Engine Brake'),
    p('ersRecoveryLevel', 'ERS Recovery Level'),
    p('ersPowerLevel', 'ERS Power Level'),
    p('ersHeatCharging', 'ERS Heat Charging'),
    p('ersIsCharging', 'ERS Charging'),
    p('kersCurrentKJ', 'KERS Energy', { unit: 'kJ' }),
    p('drsAvailable', 'DRS Available'),
    p('drsEnabled', 'DRS Enabled'),
    p('tyreTempI', 'Tyre Temp Inner', { unit: 'C', shape: 'wheels', temp: true }),
    p('tyreTempM', 'Tyre Temp Middle', { unit: 'C', shape: 'wheels', temp: true }),
    p('tyreTempO', 'Tyre Temp Outer', { unit: 'C', shape: 'wheels', temp: true }),
    p('isAIControlled', 'AI Controlled'),
    p('tyreContactPoint', 'Tyre Contact Point', { unit: 'm', shape: { axes: ['X', 'Y', 'Z'] } }),
    p('tyreContactNormal', 'Tyre Contact Normal', { shape: { axes: ['X', 'Y', 'Z'] } }),
    p('tyreContactHeading', 'Tyre Contact Heading', { shape: { axes: ['X', 'Y', 'Z'] } }),
    p('brakeBias', 'Brake Bias'),
    p('localVelocity', 'Local Velocity', { unit: 'm/s', shape: XYZ }),
    p('p2pActivation', 'P2P Activations'),
    p('p2pStatus', 'P2P Status'),
    p('currentMaxRpm', 'Max RPM', { unit: 'RPM' }),
    p('mz', 'Tyre Mz', { shape: 'wheels' }),
    p('fx', 'Tyre Fx', { shape: 'wheels' }),
    p('fy', 'Tyre Fy', { shape: 'wheels' }),
    p('tcInAction', 'TC Active'),
    p('absInAction', 'ABS Active'),
    p('suspensionDamage', 'Suspension Damage', { shape: 'wheels' }),
    p('tyreTemp', 'Tyre Temp (tyreTemp)', { unit: 'C', shape: 'wheels', temp: true }),
    p('waterTemp', 'Water Temp', { unit: 'C', temp: true }),
    p('brakePressure', 'Brake Pressure', { shape: 'wheels' }),
    p('frontBrakeCompound', 'Brake Compound Front'),
    p('rearBrakeCompound', 'Brake Compound Rear'),
    p('padLife', 'Pad Life', { shape: 'wheels' }),
    p('discLife', 'Disc Life', { shape: 'wheels' }),
    p('ignitionOn', 'Ignition'),
    p('starterEngineOn', 'Starter'),
    p('isEngineRunning', 'Engine Running'),
    p('kerbVibration', 'Kerb Vibration'),
    p('slipVibrations', 'Slip Vibration'),
    p('gVibrations', 'G Vibration'),
    p('absVibrations', 'ABS Vibration'),
    // Graphics (AC and ACC)
    g('status', 'Game Status'),
    g('session', 'Session Type'),
    g('completedLaps', 'Completed Laps'),
    g('position', 'Race Position'),
    g('iCurrentTime', 'Current Lap Time', { unit: 'ms' }),
    g('iLastTime', 'Last Lap Time', { unit: 'ms' }),
    g('iBestTime', 'Best Lap Time', { unit: 'ms' }),
    g('sessionTimeLeft', 'Session Time Left', { unit: 'ms' }),
    g('distanceTraveled', 'Distance Traveled', { unit: 'm' }),
    g('isInPit', 'In Pit Box'),
    g('currentSectorIndex', 'Sector Index'),
    g('lastSectorTime', 'Last Sector Time', { unit: 'ms' }),
    g('numberOfLaps', 'Number Of Laps'),
    g('replayTimeMultiplier', 'Replay Speed'),
    g('normalizedCarPosition', 'Lap Position'),
    g('penaltyTime', 'Penalty Time', { unit: 's' }),
    g('flag', 'Flag'),
    g('idealLineOn', 'Ideal Line'),
    g('isInPitLane', 'In Pit Lane'),
    g('surfaceGrip', 'Surface Grip'),
    g('mandatoryPitDone', 'Mandatory Pit Done'),
    // Not LMU's `Wind Speed` / `Wind Heading` (m/s, used for the conditions): unit unverified.
    g('windSpeed', 'Game Wind Speed'),
    g('windDirection', 'Game Wind Direction'),
    // Graphics (ACC only)
    g('activeCars', 'Active Cars'),
    g('penalty', 'Penalty'),
    g('isSetupMenuVisible', 'Setup Menu'),
    g('mainDisplayIndex', 'MFD Page'),
    g('secondaryDisplayIndex', 'MFD Page 2'),
    g('tc', 'TC Level'),
    g('tcCut', 'TC Cut'),
    g('engineMap', 'Engine Map'),
    g('abs', 'ABS Level'),
    g('fuelXLap', 'Fuel Per Lap', { unit: 'L' }),
    g('rainLights', 'Rain Lights'),
    g('flashingLights', 'Flashing Lights'),
    g('lightsStage', 'Lights Stage'),
    g('exhaustTemperature', 'Exhaust Temp', { unit: 'C', temp: true }),
    g('wiperLV', 'Wiper Level'),
    g('driverStintTotalTimeLeft', 'Stint Total Time Left', { unit: 'ms' }),
    g('driverStintTimeLeft', 'Stint Time Left', { unit: 'ms' }),
    g('rainTyres', 'Rain Tyres'),
    g('sessionIndex', 'Session Index'),
    g('usedFuel', 'Used Fuel', { unit: 'L' }),
    g('iDeltaLapTime', 'Delta Lap Time', { unit: 'ms' }),
    g('iEstimatedLapTime', 'Estimated Lap Time', { unit: 'ms' }),
    g('isDeltaPositive', 'Delta Positive'),
    g('iSplit', 'Split', { unit: 'ms' }),
    g('isValidLap', 'Lap Valid'),
    g('fuelEstimatedLaps', 'Fuel Estimated Laps'),
    g('missingMandatoryPits', 'Missing Mandatory Pits'),
    g('clock', 'Clock', { unit: 's' }),
    g('directionLightsLeft', 'Indicator Left'),
    g('directionLightsRight', 'Indicator Right'),
    g('globalYellow', 'Global Yellow'),
    g('globalYellow1', 'Global Yellow S1'),
    g('globalYellow2', 'Global Yellow S2'),
    g('globalYellow3', 'Global Yellow S3'),
    g('globalWhite', 'Global White'),
    g('globalGreen', 'Global Green'),
    g('globalChequered', 'Global Chequered'),
    g('globalRed', 'Global Red'),
    g('mfdTyreSet', 'MFD Tyre Set'),
    g('mfdFuelToAdd', 'MFD Fuel To Add', { unit: 'L' }),
    g('mfdTyrePressure', 'MFD Tyre Pressure', { unit: 'psi', shape: 'wheels' }),
    g('trackGripStatus', 'Track Grip Status'),
    g('rainIntensity', 'Rain Intensity'),
    g('rainIntensityIn10min', 'Rain Intensity In 10 min'),
    g('rainIntensityIn30min', 'Rain Intensity In 30 min'),
    g('currentTyreSet', 'Current Tyre Set'),
    g('strategyTyreSet', 'Strategy Tyre Set'),
    g('gapAhead', 'Gap Ahead', { unit: 'ms' }),
    g('gapBehind', 'Gap Behind', { unit: 'ms' }),
]

interface Plan {
    channels: ExtraChannel[]
    fields: RawField[]
}

const plans = new Map<KunosGame, Plan>()

function plan(game: KunosGame): Plan {
    let pl = plans.get(game)
    if (pl) return pl
    const graphics: Layout = game === 'ac' ? GRAPHICS_AC : GRAPHICS_ACC
    const fields = FIELDS.filter(f => (f.page === 'physics' ? PHYSICS : graphics).fields.has(f.field))
    const channels: ExtraChannel[] = []
    for (const f of fields) {
        const unit = f.unit ?? ''
        const shape = f.shape ?? 'scalar'
        if (shape === 'scalar' || shape === 'wheels') channels.push({ name: f.name, unit, wheels: shape === 'wheels' })
        else if ('parts' in shape) for (const part of shape.parts) channels.push({ name: `${f.name} ${part}`, unit, wheels: false })
        else for (const axis of shape.axes) channels.push({ name: `${f.name} ${axis}`, unit, wheels: true })
    }
    pl = { channels, fields }
    plans.set(game, pl)
    return pl
}

/** The extra channels a run of `game` can carry (RunInfo.channels). */
export function kunosChannels(game: KunosGame): ExtraChannel[] {
    return plan(game).channels
}

/** The extra channel values of one sample (LiveFrame.extra). */
export function kunosExtras(game: KunosGame, physics: Page, graphics: Page | null): Record<string, number | Wheels4> {
    const out: Record<string, number | Wheels4> = {}
    for (const f of plan(game).fields) {
        const raw = f.page === 'physics' ? physics[f.field] : graphics?.[f.field]
        if (raw === undefined) continue
        // A temperature of 0 is an empty field, not −273 °C.
        const conv = (v: number) => (f.temp && game === 'acr' ? (v === 0 ? 0 : v - KELVIN) : v * (f.scale ?? 1))
        const shape = f.shape ?? 'scalar'
        if (shape === 'scalar') {
            const v = finite(raw)
            if (v !== undefined) out[f.name] = conv(v)
            continue
        }
        if (!Array.isArray(raw)) continue
        if (shape === 'wheels') {
            if (raw.length >= 4) out[f.name] = [conv(raw[0]!), conv(raw[1]!), conv(raw[2]!), conv(raw[3]!)]
        } else if ('parts' in shape) {
            shape.parts.forEach((part, i) => { if (raw[i] !== undefined) out[`${f.name} ${part}`] = conv(raw[i]!) })
        } else if (raw.length >= 12) {
            shape.axes.forEach((axis, a) => { out[`${f.name} ${axis}`] = [0, 1, 2, 3].map(w => conv(raw[w * 3 + a]!)) as Wheels4 })
        }
    }
    return out
}
