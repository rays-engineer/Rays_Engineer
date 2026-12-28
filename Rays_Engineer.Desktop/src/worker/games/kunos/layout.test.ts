import { describe, expect, it } from 'vitest'
import { GRAPHICS_AC, GRAPHICS_ACC, PHYSICS, STATIC, decode } from './layout'

const offset = (l: typeof PHYSICS, name: string) => l.fields.get(name)?.offset

describe('Kunos page layouts', () => {
    it('places physics fields like the C struct', () => {
        expect(offset(PHYSICS, 'gas')).toBe(4)
        expect(offset(PHYSICS, 'speedKmh')).toBe(28)
        expect(offset(PHYSICS, 'velocity')).toBe(32)
        expect(offset(PHYSICS, 'accG')).toBe(44)
        expect(offset(PHYSICS, 'wheelSlip')).toBe(56)
        // 9 four-wheel blocks after wheelSlip: drs follows at 56 + 9·16.
        expect(offset(PHYSICS, 'drs')).toBe(200)
    })

    it('pads wchar strings before numbers (graphics)', () => {
        // 4 × wchar[15] = 120 bytes after packetId/status/session.
        expect(offset(GRAPHICS_ACC, 'completedLaps')).toBe(132)
        expect(offset(GRAPHICS_ACC, 'tyreCompound')).toBe(176)
        // wchar[33] = 66 bytes → 242, padded to 244.
        expect(offset(GRAPHICS_ACC, 'replayTimeMultiplier')).toBe(244)
        expect(offset(GRAPHICS_ACC, 'normalizedCarPosition')).toBe(248)
        expect(offset(GRAPHICS_AC, 'carCoordinates')).toBe(252)
        expect(offset(GRAPHICS_ACC, 'activeCars')).toBe(252)
        expect(offset(GRAPHICS_ACC, 'carCoordinates')).toBe(256)
        expect(offset(GRAPHICS_ACC, 'carID')).toBe(256 + 60 * 12)
        expect(offset(GRAPHICS_ACC, 'playerCarID')).toBe(256 + 60 * 12 + 240)
    })

    it('places the ACC 1.8+ conditions after isValidLap', () => {
        const valid = offset(GRAPHICS_ACC, 'isValidLap')!
        expect(offset(GRAPHICS_ACC, 'trackStatus')).toBe(valid + 8)
        // wchar[33] = 66 bytes, padded to 68.
        expect(offset(GRAPHICS_ACC, 'missingMandatoryPits')).toBe(valid + 8 + 68)
        // missingMandatoryPits, clock, 2 lights, 8 flags, mfdTyreSet, mfdFuelToAdd, 4 pressures.
        expect(offset(GRAPHICS_ACC, 'trackGripStatus')).toBe(valid + 8 + 68 + 18 * 4)
        expect(offset(GRAPHICS_ACC, 'rainIntensity')).toBe(offset(GRAPHICS_ACC, 'trackGripStatus')! + 4)
        expect(GRAPHICS_ACC.size).toBe(offset(GRAPHICS_ACC, 'gapBehind')! + 4)
    })

    it('pads the player strings of the static page', () => {
        expect(offset(STATIC, 'numberOfSessions')).toBe(60)
        expect(offset(STATIC, 'carModel')).toBe(68)
        expect(offset(STATIC, 'track')).toBe(134)
        // Five wchar[33] end at 398; sectorCount is aligned to 400.
        expect(offset(STATIC, 'sectorCount')).toBe(400)
    })

    it('decodes numbers, arrays and strings, and skips fields past a short page', () => {
        const buf = new ArrayBuffer(STATIC.size)
        const v = new DataView(buf)
        const put = (at: number, s: string) => [...s].forEach((c, i) => v.setUint16(at + i * 2, c.charCodeAt(0), true))
        put(0, '1.9')
        put(134, 'monza')
        v.setInt32(400, 3, true)
        v.setFloat32(offset(STATIC, 'tyreRadius')! + 4, 0.33, true)
        const d = decode(STATIC, v)
        expect(d['smVersion']).toBe('1.9')
        expect(d['track']).toBe('monza')
        expect(d['sectorCount']).toBe(3)
        expect((d['tyreRadius'] as number[])[1]).toBeCloseTo(0.33, 5)

        const short = decode(STATIC, new DataView(buf, 0, 404))
        expect(short['sectorCount']).toBe(3)
        expect(short).not.toHaveProperty('trackSplineLength')
    })
})
