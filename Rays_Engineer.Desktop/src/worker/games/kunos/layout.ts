/**
 * Kunos shared memory pages (Local\acpmf_physics, _graphics, _static) as
 * declarative field lists. Offsets follow the C structs: #pragma pack(4),
 * 4-byte numbers, wchar_t (UTF-16) strings aligned to 2 bytes.
 *
 * Sources (not yet verified against captures, see docs/GAMES.md):
 * - physics/static: identical for ACC and AC Rally (LuizZak/AssettoCorsaRallyTelemetryReader,
 *   decnet100/acr_telemetry); AC uses the same order, older versions end earlier.
 * - graphics: AC and ACC agree up to normalizedCarPosition; ACC then inserts
 *   activeCars, carCoordinates[60][3], carID[60] and playerCarID; its tail (track grip, rain
 *   intensity) follows ACC 1.8+ (decnet100/acr_telemetry vendor/acc_shared_memory_rs).
 */

export type FieldType =
    | 'i32'
    | 'f32'
    | { i32: number }
    | { f32: number }
    | { wchar: number }

export type Field = readonly [name: string, type: FieldType]

export interface FieldInfo {
    offset: number
    type: FieldType
}

export interface Layout {
    fields: Map<string, FieldInfo>
    size: number
}

function sizeOf(t: FieldType): { size: number; align: number } {
    if (t === 'i32' || t === 'f32') return { size: 4, align: 4 }
    if ('wchar' in t) return { size: t.wchar * 2, align: 2 }
    const n = 'i32' in t ? t.i32 : t.f32
    return { size: n * 4, align: 4 }
}

export function layout(fields: readonly Field[]): Layout {
    const map = new Map<string, FieldInfo>()
    let offset = 0
    for (const [name, type] of fields) {
        const { size, align } = sizeOf(type)
        offset = Math.ceil(offset / align) * align
        if (map.has(name)) throw new Error(`Duplicate field ${name}`)
        map.set(name, { offset, type })
        offset += size
    }
    return { fields: map, size: Math.ceil(offset / 4) * 4 }
}

export type Value = number | number[] | string

/** Decodes every field that fits into `view`; fields beyond its end are left out (shorter pages of older game versions). */
export function decode(l: Layout, view: DataView): Record<string, Value> {
    const out: Record<string, Value> = {}
    for (const [name, { offset, type }] of l.fields) {
        const { size } = sizeOf(type)
        if (offset + size > view.byteLength) continue
        if (type === 'i32') out[name] = view.getInt32(offset, true)
        else if (type === 'f32') out[name] = view.getFloat32(offset, true)
        else if ('wchar' in type) {
            let s = ''
            for (let i = 0; i < type.wchar; i++) {
                const c = view.getUint16(offset + i * 2, true)
                if (c === 0) break
                s += String.fromCharCode(c)
            }
            out[name] = s
        } else {
            const n = 'i32' in type ? type.i32 : type.f32
            const arr: number[] = []
            for (let i = 0; i < n; i++) arr.push('i32' in type ? view.getInt32(offset + i * 4, true) : view.getFloat32(offset + i * 4, true))
            out[name] = arr
        }
    }
    return out
}

const vec4 = { f32: 4 } as const
const vec3 = { f32: 3 } as const

export const PHYSICS = layout([
    ['packetId', 'i32'], ['gas', 'f32'], ['brake', 'f32'], ['fuel', 'f32'], ['gear', 'i32'], ['rpms', 'i32'],
    ['steerAngle', 'f32'], ['speedKmh', 'f32'], ['velocity', vec3], ['accG', vec3],
    ['wheelSlip', vec4], ['wheelLoad', vec4], ['wheelsPressure', vec4], ['wheelAngularSpeed', vec4],
    ['tyreWear', vec4], ['tyreDirtyLevel', vec4], ['tyreCoreTemperature', vec4], ['camberRAD', vec4],
    ['suspensionTravel', vec4], ['drs', 'f32'], ['tc', 'f32'], ['heading', 'f32'], ['pitch', 'f32'], ['roll', 'f32'],
    ['cgHeight', 'f32'], ['carDamage', { f32: 5 }], ['numberOfTyresOut', 'i32'], ['pitLimiterOn', 'i32'], ['abs', 'f32'],
    ['kersCharge', 'f32'], ['kersInput', 'f32'], ['autoShifterOn', 'i32'], ['rideHeight', { f32: 2 }], ['turboBoost', 'f32'],
    ['ballast', 'f32'], ['airDensity', 'f32'], ['airTemp', 'f32'], ['roadTemp', 'f32'], ['localAngularVel', vec3],
    ['finalFF', 'f32'], ['performanceMeter', 'f32'], ['engineBrake', 'i32'], ['ersRecoveryLevel', 'i32'],
    ['ersPowerLevel', 'i32'], ['ersHeatCharging', 'i32'], ['ersIsCharging', 'i32'], ['kersCurrentKJ', 'f32'],
    ['drsAvailable', 'i32'], ['drsEnabled', 'i32'], ['brakeTemp', vec4], ['clutch', 'f32'],
    ['tyreTempI', vec4], ['tyreTempM', vec4], ['tyreTempO', vec4], ['isAIControlled', 'i32'],
    ['tyreContactPoint', { f32: 12 }], ['tyreContactNormal', { f32: 12 }], ['tyreContactHeading', { f32: 12 }],
    ['brakeBias', 'f32'], ['localVelocity', vec3], ['p2pActivation', 'i32'], ['p2pStatus', 'i32'], ['currentMaxRpm', 'f32'],
    ['mz', vec4], ['fx', vec4], ['fy', vec4], ['slipRatio', vec4], ['slipAngle', vec4],
    ['tcInAction', 'i32'], ['absInAction', 'i32'], ['suspensionDamage', vec4], ['tyreTemp', vec4],
    ['waterTemp', 'f32'], ['brakePressure', vec4], ['frontBrakeCompound', 'i32'], ['rearBrakeCompound', 'i32'],
    ['padLife', vec4], ['discLife', vec4], ['ignitionOn', 'i32'], ['starterEngineOn', 'i32'], ['isEngineRunning', 'i32'],
    ['kerbVibration', 'f32'], ['slipVibrations', 'f32'], ['gVibrations', 'f32'], ['absVibrations', 'f32'],
])

const GRAPHICS_COMMON: Field[] = [
    ['packetId', 'i32'], ['status', 'i32'], ['session', 'i32'],
    ['currentTime', { wchar: 15 }], ['lastTime', { wchar: 15 }], ['bestTime', { wchar: 15 }], ['split', { wchar: 15 }],
    ['completedLaps', 'i32'], ['position', 'i32'], ['iCurrentTime', 'i32'], ['iLastTime', 'i32'], ['iBestTime', 'i32'],
    ['sessionTimeLeft', 'f32'], ['distanceTraveled', 'f32'], ['isInPit', 'i32'], ['currentSectorIndex', 'i32'],
    ['lastSectorTime', 'i32'], ['numberOfLaps', 'i32'], ['tyreCompound', { wchar: 33 }],
    ['replayTimeMultiplier', 'f32'], ['normalizedCarPosition', 'f32'],
]

export const GRAPHICS_AC = layout([
    ...GRAPHICS_COMMON,
    ['carCoordinates', vec3], ['penaltyTime', 'f32'], ['flag', 'i32'], ['idealLineOn', 'i32'], ['isInPitLane', 'i32'],
    ['surfaceGrip', 'f32'], ['mandatoryPitDone', 'i32'], ['windSpeed', 'f32'], ['windDirection', 'f32'],
])

export const GRAPHICS_ACC = layout([
    ...GRAPHICS_COMMON,
    ['activeCars', 'i32'], ['carCoordinates', { f32: 180 }], ['carID', { i32: 60 }], ['playerCarID', 'i32'],
    ['penaltyTime', 'f32'], ['flag', 'i32'], ['penalty', 'i32'], ['idealLineOn', 'i32'], ['isInPitLane', 'i32'],
    ['surfaceGrip', 'f32'], ['mandatoryPitDone', 'i32'], ['windSpeed', 'f32'], ['windDirection', 'f32'],
    ['isSetupMenuVisible', 'i32'], ['mainDisplayIndex', 'i32'], ['secondaryDisplayIndex', 'i32'], ['tc', 'i32'],
    ['tcCut', 'i32'], ['engineMap', 'i32'], ['abs', 'i32'], ['fuelXLap', 'f32'], ['rainLights', 'i32'],
    ['flashingLights', 'i32'], ['lightsStage', 'i32'], ['exhaustTemperature', 'f32'], ['wiperLV', 'i32'],
    ['driverStintTotalTimeLeft', 'i32'], ['driverStintTimeLeft', 'i32'], ['rainTyres', 'i32'], ['sessionIndex', 'i32'],
    ['usedFuel', 'f32'], ['deltaLapTime', { wchar: 15 }], ['iDeltaLapTime', 'i32'], ['estimatedLapTime', { wchar: 15 }],
    ['iEstimatedLapTime', 'i32'], ['isDeltaPositive', 'i32'], ['iSplit', 'i32'], ['isValidLap', 'i32'],
    // ACC 1.8+: conditions (ACC_TRACK_GRIP_STATUS 0 green … 6 flooded, ACC_RAIN_INTENSITY 0 none … 5 thunderstorm).
    ['fuelEstimatedLaps', 'f32'], ['trackStatus', { wchar: 33 }], ['missingMandatoryPits', 'i32'], ['clock', 'f32'],
    ['directionLightsLeft', 'i32'], ['directionLightsRight', 'i32'], ['globalYellow', 'i32'], ['globalYellow1', 'i32'],
    ['globalYellow2', 'i32'], ['globalYellow3', 'i32'], ['globalWhite', 'i32'], ['globalGreen', 'i32'],
    ['globalChequered', 'i32'], ['globalRed', 'i32'], ['mfdTyreSet', 'i32'], ['mfdFuelToAdd', 'f32'],
    ['mfdTyrePressure', vec4], ['trackGripStatus', 'i32'], ['rainIntensity', 'i32'], ['rainIntensityIn10min', 'i32'],
    ['rainIntensityIn30min', 'i32'], ['currentTyreSet', 'i32'], ['strategyTyreSet', 'i32'], ['gapAhead', 'i32'], ['gapBehind', 'i32'],
])

export const STATIC = layout([
    ['smVersion', { wchar: 15 }], ['acVersion', { wchar: 15 }], ['numberOfSessions', 'i32'], ['numCars', 'i32'],
    ['carModel', { wchar: 33 }], ['track', { wchar: 33 }], ['playerName', { wchar: 33 }], ['playerSurname', { wchar: 33 }],
    ['playerNick', { wchar: 33 }], ['sectorCount', 'i32'], ['maxTorque', 'f32'], ['maxPower', 'f32'], ['maxRpm', 'i32'],
    ['maxFuel', 'f32'], ['suspensionMaxTravel', vec4], ['tyreRadius', vec4], ['maxTurboBoost', 'f32'],
    ['deprecated1', 'f32'], ['deprecated2', 'f32'], ['penaltiesEnabled', 'i32'], ['aidFuelRate', 'f32'],
    ['aidTireRate', 'f32'], ['aidMechanicalDamage', 'f32'], ['aidAllowTyreBlankets', 'i32'], ['aidStability', 'f32'],
    ['aidAutoClutch', 'i32'], ['aidAutoBlip', 'i32'], ['hasDRS', 'i32'], ['hasERS', 'i32'], ['hasKERS', 'i32'],
    ['kersMaxJ', 'f32'], ['engineBrakeSettingsCount', 'i32'], ['ersPowerControllerCount', 'i32'],
    ['trackSplineLength', 'f32'], ['trackConfiguration', { wchar: 33 }],
])

/** AC_STATUS in graphics.status. */
export const AC_STATUS = { off: 0, replay: 1, live: 2, pause: 3 } as const

/** AC_SESSION_TYPE in graphics.session, as LMU-style session names. */
export function sessionName(session: number): string | null {
    switch (session) {
        case 0: return 'Practice'
        case 1: return 'Qualify'
        case 2: return 'Race'
        case 3: return 'Hotlap'
        case 4: return 'Time Attack'
        case 7: return 'Hotstint'
        case 8: return 'Superpole'
        default: return null
    }
}
