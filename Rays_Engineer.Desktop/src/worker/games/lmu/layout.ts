/**
 * LMU's shared memory "LMU_Data" (LMU 1.3, the SDK header LMU installs in
 * <LMU>\Support\SharedMemoryInterface\). The header may not be redistributed, so only the offsets
 * are written here — computed with offsetof() against that header (MinGW g++, #pragma pack(4),
 * x64), 2026-11-13. Not checked against a running game yet: docs/GAMES.md › LMU shared memory.
 *
 * Layout (SharedMemoryObjectOut, 324 824 bytes): generic (events, version) · paths · scoring
 * (ScoringInfoV01 + VehicleScoringInfoV01[104] + results stream) · telemetry (TelemInfoV01[104]).
 */

export const LMU_MAPPING = 'LMU_Data'
export const LMU_SIZE = 324_824
export const MAX_VEHICLES = 104

/** SharedMemoryScoringData at 1632. */
export const SCORING = {
    base: 1632,
    /** ScoringInfoV01, 548 bytes. */
    info: {
        size: 548,
        trackName: 0,      // char[64]
        session: 64,       // long: 0 testday, 1–4 practice, 5–8 qualifying, 9 warmup, 10–13 race
        currentET: 68,     // double
        lapDist: 88,       // double: track length (m)
        numVehicles: 104,  // long
        gamePhase: 108,    // uint8
        inRealtime: 115,   // bool: driving, not at the monitor
        playerName: 116,   // char[32]
        ambientTemp: 228,  // double °C
        trackTemp: 236,    // double °C
    },
    vehiclesOffset: 560,
    /** VehicleScoringInfoV01, 584 bytes. */
    vehicle: {
        size: 584,
        id: 0,             // long
        driverName: 4,     // char[32]
        vehicleName: 36,   // char[64]
        totalLaps: 100,    // short: laps completed
        sector: 102,       // int8: 0 = sector 3, 1 = sector 1, 2 = sector 2
        lapDist: 104,      // double (m)
        lastSector1: 152,  // double s
        lastSector2: 160,  // double s, cumulative
        lastLapTime: 168,  // double s
        curSector1: 176,   // double s
        curSector2: 184,   // double s, cumulative
        isPlayer: 196,     // bool
        control: 197,      // int8: 0 local player, 1 AI, 2 remote, 3 replay
        inPits: 198,       // bool
        place: 199,        // uint8
        vehicleClass: 200, // char[32]
        lapStartET: 256,   // double
    },
} as const

/** SharedMemoryTelemetryData at 128 464. */
export const TELEMETRY = {
    base: 128_464,
    activeVehicles: 0,     // uint8
    playerVehicleIdx: 1,   // uint8
    playerHasVehicle: 2,   // bool
    vehiclesOffset: 4,
    /** TelemInfoV01, 1888 bytes. */
    vehicle: {
        size: 1888,
        id: 0,             // long
        deltaTime: 4,      // double
        elapsedTime: 12,   // double: session clock
        lapNumber: 20,     // long
        lapStartET: 24,    // double
        vehicleName: 32,   // char[64]
        trackName: 96,     // char[64]
        pos: 160,          // TelemVect3 (x, y, z doubles), world m
        localVel: 184,     // TelemVect3 m/s, vehicle coordinates
        localAccel: 208,   // TelemVect3 m/s²
        gear: 352,         // long: -1 reverse, 0 neutral
        engineRPM: 356,    // double
        filteredThrottle: 420, // double 0–1
        filteredBrake: 428,    // double 0–1
        filteredSteering: 436, // double −1 (left) … 1 (right)
        filteredClutch: 444,   // double 0–1
        fuel: 524,             // double l
        lastImpactET: 552,     // double
        lastImpactMagnitude: 560, // double
        frontCompoundIndex: 606,  // uint8
        rearCompoundIndex: 607,   // uint8
        frontCompoundName: 620,   // char[18]
        rearCompoundName: 638,    // char[18]
        lapInvalidated: 745,      // bool
        absActive: 746,           // bool
        tcActive: 747,            // bool
    },
} as const

/** NUL-terminated (Latin-1 / UTF-8) string of at most `max` bytes. */
export function cString(v: DataView, offset: number, max: number): string {
    const bytes = new Uint8Array(v.buffer, v.byteOffset + offset, Math.min(max, v.byteLength - offset))
    const end = bytes.indexOf(0)
    return Buffer.from(bytes.subarray(0, end < 0 ? bytes.length : end)).toString('utf8').trim()
}

export interface LmuVec { x: number; y: number; z: number }

const vec = (v: DataView, o: number): LmuVec => ({ x: v.getFloat64(o, true), y: v.getFloat64(o + 8, true), z: v.getFloat64(o + 16, true) })

export interface LmuTelemetry {
    elapsedTime: number
    lapNumber: number
    lapStartET: number
    vehicleName: string
    trackName: string
    pos: LmuVec
    localVel: LmuVec
    localAccel: LmuVec
    gear: number
    rpm: number
    throttle: number
    brake: number
    steering: number
    clutch: number
    fuel: number
    lastImpactET: number
    lastImpactMagnitude: number
    frontCompound: { index: number; name: string }
    rearCompound: { index: number; name: string }
    lapInvalidated: boolean
}

/** One TelemInfoV01 (`v` starts at the vehicle). */
export function decodeTelemetry(v: DataView): LmuTelemetry {
    const T = TELEMETRY.vehicle
    return {
        elapsedTime: v.getFloat64(T.elapsedTime, true),
        lapNumber: v.getInt32(T.lapNumber, true),
        lapStartET: v.getFloat64(T.lapStartET, true),
        vehicleName: cString(v, T.vehicleName, 64),
        trackName: cString(v, T.trackName, 64),
        pos: vec(v, T.pos),
        localVel: vec(v, T.localVel),
        localAccel: vec(v, T.localAccel),
        gear: v.getInt32(T.gear, true),
        rpm: v.getFloat64(T.engineRPM, true),
        throttle: v.getFloat64(T.filteredThrottle, true),
        brake: v.getFloat64(T.filteredBrake, true),
        steering: v.getFloat64(T.filteredSteering, true),
        clutch: v.getFloat64(T.filteredClutch, true),
        fuel: v.getFloat64(T.fuel, true),
        lastImpactET: v.getFloat64(T.lastImpactET, true),
        lastImpactMagnitude: v.getFloat64(T.lastImpactMagnitude, true),
        frontCompound: { index: v.getUint8(T.frontCompoundIndex), name: cString(v, T.frontCompoundName, 18) },
        rearCompound: { index: v.getUint8(T.rearCompoundIndex), name: cString(v, T.rearCompoundName, 18) },
        lapInvalidated: v.getUint8(T.lapInvalidated) !== 0,
    }
}

export interface LmuScoringInfo {
    trackName: string
    session: number
    currentET: number
    trackLengthM: number
    numVehicles: number
    gamePhase: number
    inRealtime: boolean
    playerName: string
    ambientTemp: number
    trackTemp: number
}

export function decodeScoringInfo(v: DataView): LmuScoringInfo {
    const I = SCORING.info
    return {
        trackName: cString(v, I.trackName, 64),
        session: v.getInt32(I.session, true),
        currentET: v.getFloat64(I.currentET, true),
        trackLengthM: v.getFloat64(I.lapDist, true),
        numVehicles: Math.max(0, Math.min(MAX_VEHICLES, v.getInt32(I.numVehicles, true))),
        gamePhase: v.getUint8(I.gamePhase),
        inRealtime: v.getUint8(I.inRealtime) !== 0,
        playerName: cString(v, I.playerName, 32),
        ambientTemp: v.getFloat64(I.ambientTemp, true),
        trackTemp: v.getFloat64(I.trackTemp, true),
    }
}

export interface LmuVehicleScoring {
    id: number
    driverName: string
    vehicleName: string
    totalLaps: number
    /** LMU's numbering: 0 = sector 3, 1 = sector 1, 2 = sector 2. */
    sector: number
    lapDist: number
    lastSector1: number
    lastSector2: number
    lastLapTime: number
    curSector1: number
    curSector2: number
    isPlayer: boolean
    control: number
    inPits: boolean
    place: number
    vehicleClass: string
    lapStartET: number
}

/** One VehicleScoringInfoV01 (`v` starts at the vehicle). */
export function decodeVehicleScoring(v: DataView): LmuVehicleScoring {
    const S = SCORING.vehicle
    return {
        id: v.getInt32(S.id, true),
        driverName: cString(v, S.driverName, 32),
        vehicleName: cString(v, S.vehicleName, 64),
        totalLaps: v.getInt16(S.totalLaps, true),
        sector: v.getInt8(S.sector),
        lapDist: v.getFloat64(S.lapDist, true),
        lastSector1: v.getFloat64(S.lastSector1, true),
        lastSector2: v.getFloat64(S.lastSector2, true),
        lastLapTime: v.getFloat64(S.lastLapTime, true),
        curSector1: v.getFloat64(S.curSector1, true),
        curSector2: v.getFloat64(S.curSector2, true),
        isPlayer: v.getUint8(S.isPlayer) !== 0,
        control: v.getInt8(S.control),
        inPits: v.getUint8(S.inPits) !== 0,
        place: v.getUint8(S.place),
        vehicleClass: cString(v, S.vehicleClass, 32),
        lapStartET: v.getFloat64(S.lapStartET, true),
    }
}

/** LMU session number → the telemetry files' SessionType. */
export function sessionTypeOf(session: number): string | null {
    if (session >= 1 && session <= 4) return 'Practice'
    if (session >= 5 && session <= 8) return 'Qualify'
    if (session === 9) return 'Warmup'
    if (session >= 10 && session <= 13) return 'Race'
    return session === 0 ? 'Practice' : null
}
