/** Real captures from samples/ replayed through the trackers (tests only). */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CircuitObs } from '../games/kunos/circuit'
import { GRAPHICS_AC, PHYSICS, decode, type Layout } from '../games/kunos/layout'
import type { StageObs } from '../games/kunos/acr'
import { circuitObs, stageObs } from '../games/kunos/observe'

const SAMPLES = join(__dirname, '..', '..', '..', '..', 'samples')

/** samples/ac: AC hotlap at the Red Bull Ring National, 7 laps — 1, 2 and 7 valid (40.138, 38.984, 38.821). */
export function acHotlap(): CircuitObs[] {
    const dir = join(SAMPLES, 'ac')
    const rec = (f: string, l: Layout) => {
        const raw = readFileSync(join(dir, f))
        return Array.from({ length: raw.byteLength / l.size }, (_, i) => decode(l, new DataView(raw.buffer, raw.byteOffset + i * l.size, l.size)))
    }
    const physics = rec('physics.bin', PHYSICS)
    const graphics = rec('graphics.bin', GRAPHICS_AC)
    const times = JSON.parse(readFileSync(join(dir, 'times.json'), 'utf8')) as number[]
    // The capture has no static page; these are its values (wheel radii as a single-seater's).
    const statics = { track: 'ks_red_bull_ring', trackConfiguration: 'layout_national', carModel: 'ks_ferrari_f2004', trackSplineLength: 2317.4475, tyreRadius: [0.33, 0.33, 0.34, 0.34] }
    return physics.map((p, i) => circuitObs('ac', times[i]! / 1000, true, p, graphics[i]!, statics))
}

/**
 * samples/acr/stage.json: AC Rally, Alsace La Mossig, Skoda Fabia RS Rally2 — stage clock from
 * 61.0 s, a reset onto the road at 216 s, clock stops at 02:46.562, the game leaves the stage at 237 s.
 */
export function acrStage(): StageObs[] {
    const c = JSON.parse(readFileSync(join(SAMPLES, 'acr', 'stage.json'), 'utf8')) as {
        tMs: number[]; packetId: number[]; speedKmh: number[]; posX: number[]; posZ: number[]
        currentTime: string[]; distanceTraveled: number[]; completedLaps: number[]; iLastTime: number[]
        statics: { tMs: number; track: string; carModel: string; playerName: string; trackSplineLength: number }[]
    }
    return c.tMs.map((ms, i) => {
        const statics = [...c.statics].reverse().find(s => s.tMs <= ms) ?? null
        const x = c.posX[i]!, z = c.posZ[i]!
        const physics = { speedKmh: c.speedKmh[i]!, tyreContactPoint: [x, 0, z, x, 0, z, x, 0, z, x, 0, z] }
        const graphics = { currentTime: c.currentTime[i]!, distanceTraveled: c.distanceTraveled[i]!, completedLaps: c.completedLaps[i]!, iLastTime: c.iLastTime[i]! }
        return stageObs(ms / 1000, i > 0 && c.packetId[i] !== c.packetId[i - 1], physics, graphics, statics)
    })
}
