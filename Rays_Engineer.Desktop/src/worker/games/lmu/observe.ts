/**
 * LMU shared memory → the circuit tracker's observation (CircuitObs), so LMU live uses the same
 * lap tracking as AC / ACC. Pure (tested in observe.test.ts).
 *
 * - Telemetry (TelemInfoV01) updates with the physics; scoring (VehicleScoringInfoV01) only a few
 *   times per second (rFactor 2 heritage). "Lap Dist" comes from scoring and is carried forward
 *   with the speed between scoring updates; it restarts at 0 when telemetry's lap start time moves
 *   on, so the tracker sees the crossing at once (scoring's lap count follows within a second).
 * - LMU's sector numbering (1, 2, then 0 for sector 3) becomes 0, 1, 2; the time of the sector just
 *   completed comes from the current / last sector times (cumulative like LMU's telemetry files).
 * - Axes (rFactor 2): local x = left, y = up, z = rearward — so gLat = −ax, gLon = +az (braking > 0).
 *   UNVERIFIED for LMU (docs/GAMES.md › LMU shared memory). World position: map (x, z) like LMU's GPS.
 */
import type { CircuitObs } from '../kunos/circuit'
import type { LiveFrame } from '../live/frame'
import { sessionTypeOf, type LmuScoringInfo, type LmuTelemetry, type LmuVehicleScoring } from './layout'

const G = 9.80665

/** 1, 2, 0 → 0, 1, 2. */
export function sectorIndex(lmuSector: number): number {
    return lmuSector === 1 ? 0 : lmuSector === 2 ? 1 : 2
}

export class LmuObserver {
    private lastScoringDist: number | null = null
    private lapStartET: number | null = null
    private dist: number | null = null
    private lastT: number | null = null
    private sector = -1
    private lastSectorMs = 0

    reset(): void {
        this.lastScoringDist = this.dist = this.lastT = this.lapStartET = null
        this.sector = -1
        this.lastSectorMs = 0
    }

    observe(t: number, fresh: boolean, telem: LmuTelemetry, info: LmuScoringInfo, veh: LmuVehicleScoring): CircuitObs {
        const v = telem.localVel
        const speedMs = Math.hypot(v.x, v.y, v.z)
        const L = info.trackLengthM > 100 ? info.trackLengthM : null

        // Lap distance: back to 0 the moment telemetry starts a new lap (exact line crossing, physics rate),
        // else scoring's value when it changes, else carried forward with the speed.
        const newLap = this.lapStartET !== null && telem.lapStartET > this.lapStartET + 1
        this.lapStartET = telem.lapStartET
        if (newLap) {
            this.dist = 0
            this.lastScoringDist = veh.lapDist
        } else if (this.lastScoringDist === null || veh.lapDist !== this.lastScoringDist) {
            this.lastScoringDist = veh.lapDist
            this.dist = veh.lapDist
        } else if (this.dist !== null && this.lastT !== null && fresh) {
            this.dist += speedMs * Math.max(0, t - this.lastT)
            if (L !== null && this.dist >= L) this.dist -= L
        }
        this.lastT = t

        const idx = sectorIndex(veh.sector)
        if (idx !== this.sector) {
            if (this.sector >= 0) {
                this.lastSectorMs = idx === 1 ? veh.curSector1 * 1000
                    : idx === 2 ? (veh.curSector2 - veh.curSector1) * 1000
                    : veh.lastLapTime > 0 && veh.lastSector2 > 0 ? (veh.lastLapTime - veh.lastSector2) * 1000 : 0
                if (!(this.lastSectorMs > 0)) this.lastSectorMs = 0
            }
            this.sector = idx
        }

        const a = telem.localAccel
        const frame: LiveFrame = {
            t,
            scalars: {
                speed: speedMs * 3.6,
                throttle: telem.throttle * 100,
                brake: telem.brake * 100,
                clutch: telem.clutch * 100,
                steer: telem.steering * 100,
                rpm: telem.rpm,
                gLat: -a.x / G,
                gLon: a.z / G,
                gVert: a.y / G,
                ...(this.dist !== null ? { lapDist: this.dist } : {}),
                posX: telem.pos.x,
                posY: telem.pos.z, // LMU's GPS y is world z (verified via the official track map), so +z
                airTemp: info.ambientTemp,
                trackTemp: info.trackTemp,
            },
            wheels: {},
            gear: telem.gear,
            compound: telem.frontCompound.name || undefined,
        }

        const track = info.trackName || telem.trackName
        const car = veh.vehicleName || telem.vehicleName
        return {
            t,
            live: fresh && info.inRealtime && veh.control === 0,
            paused: !fresh,
            frame,
            sessionKey: `${track}|${car}|${info.session}`,
            info: {
                track,
                trackLayout: track,
                car,
                driver: veh.driverName || info.playerName || null,
                sessionType: sessionTypeOf(info.session),
                trackLengthM: L,
            },
            completedLaps: Math.max(0, veh.totalLaps),
            lastLapMs: veh.lastLapTime > 0 ? Math.round(veh.lastLapTime * 1000) : 0,
            currentLapMs: Math.max(0, (telem.elapsedTime - telem.lapStartET) * 1000),
            lapPos: this.dist !== null && L !== null ? this.dist / L : null,
            splineLengthM: L,
            lapValid: !telem.lapInvalidated,
            sectorIndex: idx,
            lastSectorMs: this.lastSectorMs,
            inPits: veh.inPits,
        }
    }
}
