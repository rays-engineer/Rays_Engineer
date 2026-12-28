/**
 * Kunos page values → normalised frames and tracker observations, per game.
 * Units differ between the games (docs/GAMES.md): AC Rally reports
 * temperatures in Kelvin, AC and ACC in °C.
 */
import { KELVIN, PSI_TO_KPA, RAD_TO_DEG, finite, wheels, type LiveFrame, type RunInfo } from '../live/frame'
import type { CircuitObs } from './circuit'
import { parseClock, type StageObs } from './acr'
import { kunosChannels, kunosExtras } from './channels'
import { AC_STATUS, sessionName, type Value } from './layout'

export type KunosGame = 'ac' | 'acc' | 'acr'
export type Page = Record<string, Value>

const num = (p: Page | null, k: string): number => finite(p?.[k]) ?? 0
const str = (p: Page | null, k: string): string => (typeof p?.[k] === 'string' ? (p[k] as string).trim() : '')

/**
 * Player position in metres (east, north) — x/z of the world, y is up. AC and AC Rally: z points
 * south, so north is −z (verified 2026-10-08: with north = z the clockwise Red Bull Ring ran
 * anticlockwise in AC, and right steering turned anticlockwise on the map). ACC: x points west,
 * so east is −x (2026-11-04: with x as east right steering turned anticlockwise on Zolder, and
 * Oulton Park looked mirrored left to right — older ACC files: reader.ts).
 */
export function playerPosition(game: KunosGame, physics: Page, graphics: Page | null): { x: number; y: number } | null {
    const p = worldPosition(game, physics, graphics)
    return p && (game === 'acc' ? { x: -p.x, y: p.y } : { x: p.x, y: -p.y })
}

function worldPosition(game: KunosGame, physics: Page, graphics: Page | null): { x: number; y: number } | null {
    const coords = graphics?.['carCoordinates']
    if (game !== 'acr' && Array.isArray(coords)) {
        let slot = 0
        if (game === 'acc') {
            const ids = graphics?.['carID']
            const player = num(graphics, 'playerCarID')
            slot = Array.isArray(ids) ? Math.max(0, ids.indexOf(player)) : 0
        }
        const x = coords[slot * 3]
        const z = coords[slot * 3 + 2]
        if (x !== undefined && z !== undefined && (x !== 0 || z !== 0)) return { x, y: z }
    }
    // AC Rally (and fallback): centre of the four tyre contact points, filled in its physics page.
    const tc = physics['tyreContactPoint']
    if (Array.isArray(tc) && tc.length >= 12) {
        const x = (tc[0]! + tc[3]! + tc[6]! + tc[9]!) / 4
        const z = (tc[2]! + tc[5]! + tc[8]! + tc[11]!) / 4
        if (Math.abs(x) >= 0.5 || Math.abs(z) >= 0.5) return { x, y: z } // 0/0 while stopped = invalid
    }
    return null
}

/** `radii`: estimated tyre radii where the static page has none (AC Rally, see radius.ts). */
export function kunosFrame(game: KunosGame, t: number, physics: Page, graphics: Page | null, statics: Page | null, radii: number[] | null = null): LiveFrame {
    const temp = (v: number) => (game === 'acr' ? v - KELVIN : v)
    const fromStatic = statics?.['tyreRadius']
    const radius = Array.isArray(fromStatic) && fromStatic.every(r => r > 0) ? fromStatic : radii
    const accG = Array.isArray(physics['accG']) ? physics['accG'] : [0, 0, 0]
    const pos = playerPosition(game, physics, graphics)
    const f: LiveFrame = {
        t,
        scalars: {
            speed: num(physics, 'speedKmh'),
            throttle: num(physics, 'gas') * 100,
            brake: num(physics, 'brake') * 100,
            // Kunos: clutch 1 = pedal released.
            clutch: (1 - num(physics, 'clutch')) * 100,
            steer: num(physics, 'steerAngle') * 100,
            rpm: num(physics, 'rpms'),
            // accG: x lateral (< 0 = right-hand corner), y vertical, z longitudinal (< 0 = braking).
            gLat: -(accG[0] ?? 0),
            gLon: -(accG[2] ?? 0),
            gVert: accG[1] ?? 0,
            ...(pos ? { posX: pos.x, posY: pos.y } : {}),
        },
        wheels: {},
        gear: num(physics, 'gear') - 1, // 0 = reverse, 1 = neutral
        compound: compoundName(str(graphics, 'tyreCompound')),
        extra: kunosExtras(game, physics, graphics),
    }
    const airTemp = finite(physics['airTemp'])
    const roadTemp = finite(physics['roadTemp'])
    if (airTemp) f.scalars.airTemp = temp(airTemp)
    if (roadTemp) f.scalars.trackTemp = temp(roadTemp)
    if (game !== 'acr' && graphics) {
        // ACC leaves trackSplineLength at 0: then the circuit tracker measures the length (circuit.ts).
        const len = splineLength(statics)
        const nor = finite(graphics['normalizedCarPosition'])
        if (len && nor !== undefined) f.scalars.lapDist = nor * len
    }
    const w = f.wheels
    const ang = physics['wheelAngularSpeed']
    if (Array.isArray(ang) && Array.isArray(radius) && radius.every(r => r > 0))
        w.wheelSpeed = wheels(ang.map((a, i) => Math.abs(a) * (radius[i] ?? 0)))
    w.suspTravel = wheels(physics['suspensionTravel'], v => v * 1000)
    w.tyrePressure = wheels(physics['wheelsPressure'], v => v * PSI_TO_KPA)
    w.tyreTemp = wheels(physics['tyreCoreTemperature'], temp)
    w.brakeTemp = wheels(physics['brakeTemp'], temp)
    w.slipAngle = wheels(physics['slipAngle'], v => v * RAD_TO_DEG)
    w.slipRatio = wheels(physics['slipRatio'])
    w.wheelLoad = wheels(physics['wheelLoad'])
    for (const k of Object.keys(w) as (keyof typeof w)[]) {
        // Pages of older versions end early or leave a block at zero: drop channels with no data.
        if (!w[k] || w[k]!.every(v => v === 0)) delete w[k]
    }
    return f
}

/** The graphics page's tyreCompound: AC names it ("Slick Medium (M)"), ACC says dry_compound / wet_compound, AC Rally leaves it empty. */
export function compoundName(raw: string): string {
    const acc = /^(dry|wet)_compound$/i.exec(raw)
    return acc ? (acc[1]!.toLowerCase() === 'dry' ? 'Dry' : 'Wet') : raw
}

/** Static trackSplineLength in metres; null when the game does not fill it (ACC). */
function splineLength(statics: Page | null): number | null {
    const len = num(statics, 'trackSplineLength')
    return len > 100 ? len : null
}

export function kunosRunInfo(game: KunosGame, graphics: Page | null, statics: Page | null): RunInfo {
    const config = str(statics, 'trackConfiguration')
    const track = str(statics, 'track') || (game === 'acr' ? 'Unknown stage' : 'Unknown track')
    const driver = [str(statics, 'playerName'), str(statics, 'playerSurname')].filter(Boolean).join(' ')
    const len = splineLength(statics)
    return {
        track,
        trackLayout: config && config !== track ? `${track} ${config}` : null,
        car: str(statics, 'carModel') || 'Unknown car',
        driver: driver || str(statics, 'playerNick') || null,
        sessionType: game === 'acr' ? 'Stage' : sessionName(num(graphics, 'session')),
        trackLengthM: game !== 'acr' ? len : null,
        extra: { SMVersion: str(statics, 'smVersion'), ACVersion: str(statics, 'acVersion'), ...staticMeta(statics) },
        channels: kunosChannels(game),
    }
}

/** Static page fields the run info does not name otherwise. */
const STATIC_NAMED = new Set(['smVersion', 'acVersion', 'carModel', 'track', 'playerName', 'playerSurname', 'playerNick', 'trackConfiguration'])

/** The rest of the static page (car limits, aids, DRS / ERS / KERS, …) as metadata `Static.<field>`; empty fields are left out. */
export function staticMeta(statics: Page | null): Record<string, string> {
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(statics ?? {})) {
        if (STATIC_NAMED.has(k) || k.startsWith('deprecated')) continue
        const text = Array.isArray(v) ? (v.some(x => x !== 0) ? v.map(x => +x.toFixed(6)).join(',') : '') : typeof v === 'number' ? (v !== 0 ? String(+v.toFixed(6)) : '') : v.trim()
        if (text) out[`Static.${k}`] = text
    }
    return out
}

/**
 * ACC: isValidLap. AC has no flag; it invalidates a lap once more than two tyres are off
 * the track (numberOfTyresOut > 2; verified 2026-10-08: exactly the laps AC rejected).
 */
function lapValid(game: 'ac' | 'acc', physics: Page, graphics: Page): boolean | null {
    if (game === 'acc') return 'isValidLap' in graphics ? num(graphics, 'isValidLap') !== 0 : null
    return 'numberOfTyresOut' in physics ? num(physics, 'numberOfTyresOut') <= 2 : null
}

export function circuitObs(game: 'ac' | 'acc', t: number, fresh: boolean, physics: Page, graphics: Page, statics: Page | null): CircuitObs {
    const info = kunosRunInfo(game, graphics, statics)
    const status = num(graphics, 'status')
    return {
        t,
        live: fresh && status === AC_STATUS.live,
        paused: !fresh || status === AC_STATUS.pause,
        frame: kunosFrame(game, t, physics, graphics, statics),
        sessionKey: [info.track, info.trackLayout, info.car, num(graphics, 'session'), num(graphics, 'sessionIndex')].join('|'),
        info,
        completedLaps: num(graphics, 'completedLaps'),
        lastLapMs: num(graphics, 'iLastTime'),
        currentLapMs: num(graphics, 'iCurrentTime'),
        lapPos: finite(graphics['normalizedCarPosition']) ?? null,
        splineLengthM: splineLength(statics),
        lapValid: lapValid(game, physics, graphics),
        sectorIndex: num(graphics, 'currentSectorIndex'),
        lastSectorMs: num(graphics, 'lastSectorTime'),
        // ACC: the split time since the lap start (a user's Monza laps: S1 + S2 in the S2 column).
        lastSectorCumulative: game === 'acc',
        inPits: num(graphics, 'isInPitLane') !== 0 || num(graphics, 'isInPit') !== 0,
    }
}

/**
 * What the physics page tells of the setup (AC Rally, verified 2026-10-21: brake balance, fuel,
 * tyre pressures; nothing else of the setup or the tyre choice), as LMU's `CarSetup` JSON so
 * the Setup view shows it. Pressures are the current ones — taken at the stage start, where the
 * tyres are still near their cold pressure. Null while the page is empty.
 */
export function kunosSetupJson(physics: Page): string | null {
    const out: Record<string, { stringValue: string; value: number }> = {}
    const bias = num(physics, 'brakeBias')
    if (bias > 0 && bias < 1) out['VM_BRAKE_BALANCE'] = { stringValue: `${(bias * 100).toFixed(1)}:${(100 - bias * 100).toFixed(1)}`, value: bias }
    const p = wheels(physics['wheelsPressure'], v => v * PSI_TO_KPA)
    if (p && p.every(v => v > 50)) {
        ;(['FL', 'FR', 'RL', 'RR'] as const).forEach((w, i) => { out[`WM_PRESSURE-W_${w}`] = { stringValue: `${p[i]!.toFixed(0)} kPa`, value: p[i]! } })
    }
    const fuel = num(physics, 'fuel')
    if (fuel > 0) out['VM_FUEL_LEVEL'] = { stringValue: `${fuel.toFixed(1)} L`, value: fuel }
    return Object.keys(out).length ? JSON.stringify(out) : null
}

/**
 * AC Rally leaves smVersion / acVersion empty (recordings 2026-10-30). A static page that has
 * them is left over by AC or ACC (its section can outlive the game) and names their track and car.
 */
export function acrStatics(statics: Page | null): Page | null {
    return str(statics, 'smVersion') || str(statics, 'acVersion') ? null : statics
}

export function stageObs(t: number, live: boolean, physics: Page, graphics: Page | null, pageStatics: Page | null, radii: number[] | null = null): StageObs {
    const statics = acrStatics(pageStatics)
    return {
        t,
        live,
        frame: kunosFrame('acr', t, physics, graphics, statics, radii),
        info: kunosRunInfo('acr', graphics, statics),
        named: !!(str(statics, 'track') || str(statics, 'carModel')),
        setupJson: kunosSetupJson(physics),
        speedKmh: num(physics, 'speedKmh'),
        pos: playerPosition('acr', physics, graphics),
        gfx: graphics
            ? {
                completedLaps: num(graphics, 'completedLaps'),
                lastLapMs: num(graphics, 'iLastTime'),
                distanceTraveled: num(graphics, 'distanceTraveled'),
                clockS: parseClock(graphics['currentTime']),
            }
            : null,
    }
}
