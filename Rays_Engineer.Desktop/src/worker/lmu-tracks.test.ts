import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { GPS_NORTH_OFFSET_M, TrackMaps, meanDistance, toMapLines, venueOf } from './lmu-tracks'

/** A circle of radius r around (cx, cz) in world coordinates, as LMU map points. */
const circle = (type: number, r: number, cx = 0, cz = 0) => Array.from({ length: 72 }, (_, k) => ({ type, x: cx + r * Math.cos(k / 72 * 2 * Math.PI), y: 5, z: cz + r * Math.sin(k / 72 * 2 * Math.PI) }))

describe('LMU track maps', () => {
    it('names the venue without the version', () => {
        expect(venueOf('Circuit de Spa-Francorchamps 1.31')).toBe('Circuit de Spa-Francorchamps')
        expect(venueOf('Showroom 0.15')).toBe('Showroom')
    })

    it('places world points in map coordinates (x, z + 6 632 400), track and pit lane only', () => {
        const m = toMapLines([{ type: 0, x: -8.2, y: 0.1, z: 5.8 }, { type: 1, x: 3, y: 0, z: -4 }, { type: 7, x: 1, y: 1, z: 1 }])
        expect(m.track).toEqual([-8.2, 5.8 + GPS_NORTH_OFFSET_M])
        expect(m.pit).toEqual([3, -4 + GPS_NORTH_OFFSET_M])
    })

    it('measures how close a driven line lies to the lines', () => {
        const lines = [toMapLines(circle(0, 500)).track]
        const onTrack = Float32Array.from(circle(0, 503).flatMap(p => [p.x, p.z + GPS_NORTH_OFFSET_M]))
        expect(meanDistance(onTrack, lines)).toBeLessThan(5)
        expect(meanDistance(new Float32Array([0, 0]), lines)).toBe(Infinity) // no GPS
    })

    it('picks the layout of the venue that fits the driven line, from the cache without LMU', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'rays-tracks-'))
        mkdirSync(dir, { recursive: true })
        writeFileSync(join(dir, 'tracks.json'), JSON.stringify([
            { id: 'aaaaaaaa', shortName: 'Ring 1.0', name: 'Ring Long' },
            { id: 'bbbbbbbb', shortName: 'Ring 1.0', name: 'Ring Short' },
            { id: 'cccccccc', shortName: 'Elsewhere 2.1', name: 'Other' },
        ]))
        writeFileSync(join(dir, 'aaaaaaaa.json'), JSON.stringify(toMapLines(circle(0, 800))))
        writeFileSync(join(dir, 'bbbbbbbb.json'), JSON.stringify(toMapLines([...circle(0, 400), ...circle(1, 380)])))
        const maps = new TrackMaps(dir)
        const driven = Float32Array.from(circle(0, 402).flatMap(p => [p.x, p.z + GPS_NORTH_OFFSET_M]))
        const o = await maps.outline('Ring', driven, false)
        expect(o).toMatchObject({ trackId: 'bbbbbbbb', name: 'Ring Short' })
        expect(o!.pit.length).toBe(72 * 2)
        expect(await maps.outline('Ring', Float32Array.from(circle(0, 2000).flatMap(p => [p.x, p.z + GPS_NORTH_OFFSET_M])), false)).toBeNull()
        expect(await maps.outline('Nowhere', driven, false)).toBeNull()
    })
})
