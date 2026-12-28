/**
 * Channel names of the app's own recordings (games without recording files,
 * written by src/worker/games/live). The table layout is LMU's, see
 * docs/SCHEMA.md "Rays recordings"; the names and units are ours.
 */
export const RAYS = {
    speed: 'Speed',          // km/h
    throttle: 'Throttle',    // 0–100 %
    brake: 'Brake',          // 0–100 %
    clutch: 'Clutch',        // 0–100 %, 100 = pedal pressed
    steer: 'Steering',       // −100…100 %, > 0 = right
    rpm: 'RPM',
    gLat: 'G Lat',           // G, > 0 = right-hand corner
    gLon: 'G Long',          // G, > 0 = braking
    gVert: 'G Vert',         // G
    lapDist: 'Lap Dist',     // m since the lap / stage start
    posX: 'Pos X',           // m, map east
    posY: 'Pos Y',           // m, map north
    wheelSpeed: 'Wheel Speed',       // m/s, value1–4 = FL, FR, RL, RR
    suspTravel: 'Susp Travel',       // mm
    tyrePressure: 'Tyre Pressure',   // kPa
    tyreTemp: 'Tyre Temp',           // °C
    brakeTemp: 'Brake Temp',         // °C
    slipAngle: 'Slip Angle',         // deg
    slipRatio: 'Slip Ratio',
    wheelLoad: 'Wheel Load',         // N
    airTemp: 'Ambient Temperature',  // °C (same name as LMU, so conditions work unchanged)
    trackTemp: 'Track Temperature',  // °C
} as const

/** Event tables written by the recorders, with LMU's semantics (docs/SCHEMA.md). */
export const RAYS_EVENTS = {
    gear: 'Gear',                     // -1 = reverse, 0 = neutral
    currentSector: 'Current Sector',  // 1, 2, 0 = sector 3; a change to 1 = start/finish crossing
    lapTime: 'Lap Time',              // s, 0 = invalid
    lastSector1: 'Last Sector1',      // s
    lastSector2: 'Last Sector2',      // s, cumulative S1+S2
    splitTime: 'Split Time',          // s since the lap start, one row per sector boundary (any number of sectors)
    inPits: 'In Pits',
    tyreCompound: 'Tyre Compound',    // index into metadata TyreCompounds (JSON array of names), written on change
} as const

/** Channels the analysis always shows, so the "+ Channel" picker can leave them out. */
export const CORE_CHANNEL_NAMES = new Set<string>([
    // LMU
    'Ground Speed', 'Throttle Pos', 'Brake Pos', 'Steering Pos', 'Lap Dist', 'GPS Latitude', 'GPS Longitude', 'GPS Time',
    // Rays recordings
    RAYS.speed, RAYS.throttle, RAYS.brake, RAYS.steer, RAYS.posX, RAYS.posY,
])
