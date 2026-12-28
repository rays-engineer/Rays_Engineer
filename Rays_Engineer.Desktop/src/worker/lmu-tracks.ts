/**
 * LMU's official track maps (Settings › LMU connection): the centre line and pit lane of every
 * installed layout from LMU's local API, kept in <userData>/lmu-tracks so they work without LMU
 * running afterwards.
 *
 * Placement (verified against all samples, docs/SCHEMA.md › GPS): LMU's GPS channels are its world
 * coordinates projected around 60° N / 0° E — the app's map x (lon·111320·cos lat) is world x, its
 * map y (lat·110540) is world z + 6 632 400. So a map point goes to (x, z + 6 632 400), no fitting.
 *
 * LMU's TrackName names the venue only ("Circuit de Spa-Francorchamps"); the layout (WEC, ELMS,
 * Endurance …) is the one whose lines lie closest to the driven line.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { listTracks, trackMap, type LmuMapPoint, type LmuTrack } from './games/lmu-rest'

/** World z → the app's map y. */
export const GPS_NORTH_OFFSET_M = 6_632_400
/** A layout fits when the driven line lies this close to its lines on average. */
const MAX_MEAN_DIST_M = 25

export interface TrackOutline {
    trackId: string
    /** Layout name, e.g. "6 Hours of Spa-Francorchamps". */
    name: string
    /** Centre line (closed loop) and pit lane as x, y pairs in the app's map coordinates. */
    track: Float32Array
    pit: Float32Array
}

interface CachedMap { track: number[]; pit: number[] }

/** "Circuit de Spa-Francorchamps 1.31" → "Circuit de Spa-Francorchamps". */
export function venueOf(shortName: string): string {
    return shortName.replace(/\s+\d+(\.\d+)*\s*$/, '').trim()
}

/** Map points → x, y pairs in map coordinates (types 0 and 1 only). */
export function toMapLines(points: LmuMapPoint[]): CachedMap {
    const line = (type: number) => points.filter(p => p.type === type).flatMap(p => [p.x, p.z + GPS_NORTH_OFFSET_M])
    return { track: line(0), pit: line(1) }
}

/** Mean distance (m) from each driven point to the nearest point of the lines (x, y pairs). */
export function meanDistance(driven: Float32Array, lines: number[][]): number {
    let sum = 0
    let n = 0
    for (let i = 0; i + 1 < driven.length; i += 2) {
        const x = driven[i]!, y = driven[i + 1]!
        if (x === 0 && y === 0) continue
        let best = Infinity
        for (const l of lines) for (let k = 0; k + 1 < l.length; k += 2) {
            const d = (l[k]! - x) ** 2 + (l[k + 1]! - y) ** 2
            if (d < best) best = d
        }
        sum += Math.sqrt(best)
        n++
    }
    return n ? sum / n : Infinity
}

export class TrackMaps {
    private tracks: LmuTrack[] | null = null
    private readonly maps = new Map<string, CachedMap>()

    constructor(private readonly dir: string) {}

    private async readJson<T>(name: string): Promise<T | null> {
        try { return JSON.parse(await readFile(join(this.dir, name), 'utf8')) as T } catch { return null }
    }

    private async writeJson(name: string, v: unknown): Promise<void> {
        await mkdir(this.dir, { recursive: true })
        await writeFile(join(this.dir, name), JSON.stringify(v))
    }

    private async trackList(fetch: boolean): Promise<LmuTrack[]> {
        if (this.tracks) return this.tracks
        const cached = await this.readJson<LmuTrack[]>('tracks.json')
        if (!fetch) return cached ?? []
        try {
            this.tracks = await listTracks()
            await this.writeJson('tracks.json', this.tracks)
        } catch {
            this.tracks = cached // LMU not running: the cached list until next time
        }
        return this.tracks ?? []
    }

    private async map(id: string, fetch: boolean): Promise<CachedMap | null> {
        const hit = this.maps.get(id) ?? await this.readJson<CachedMap>(`${id}.json`)
        if (hit && Array.isArray(hit.track) && hit.track.length >= 20) { this.maps.set(id, hit); return hit }
        if (!fetch) return null
        try {
            const m = toMapLines(await trackMap(id))
            if (m.track.length < 20) return null
            this.maps.set(id, m)
            await this.writeJson(`${id}.json`, m)
            return m
        } catch {
            return null
        }
    }

    /** The layout of `venue` that fits `driven` (map x, y pairs) best, or null. `fetch` = may ask LMU. */
    async outline(venue: string, driven: Float32Array, fetch: boolean): Promise<TrackOutline | null> {
        const candidates = (await this.trackList(fetch)).filter(t => venueOf(t.shortName) === venue)
        let best: { t: LmuTrack; m: CachedMap; d: number } | null = null
        for (const t of candidates) {
            const m = await this.map(t.id, fetch)
            if (!m) continue
            const d = meanDistance(driven, [m.track, m.pit])
            if (d <= MAX_MEAN_DIST_M && (!best || d < best.d)) best = { t, m, d }
        }
        return best ? { trackId: best.t.id, name: best.t.name, track: Float32Array.from(best.m.track), pit: Float32Array.from(best.m.pit) } : null
    }
}
