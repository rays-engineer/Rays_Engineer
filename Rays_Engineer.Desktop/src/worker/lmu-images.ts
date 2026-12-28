/**
 * Car pictures from LMU (Settings › LMU connection): fetched once per car from LMU's local API and
 * kept in <userData>/lmu-cars, so they show without LMU running afterwards. Only PNG, JPEG and WebP
 * are accepted (checked by their first bytes).
 */
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { carThumbnail, listCars, type LmuCar } from './games/lmu-rest'

export interface CarImage {
    mime: 'image/png' | 'image/jpeg' | 'image/webp'
    data: Uint8Array
}

export function imageMime(b: Uint8Array): CarImage['mime'] | null {
    if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png'
    if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
    if (b.length > 12 && Buffer.from(b.subarray(0, 4)).toString('latin1') === 'RIFF' && Buffer.from(b.subarray(8, 12)).toString('latin1') === 'WEBP') return 'image/webp'
    return null
}

const EXT: Record<CarImage['mime'], string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }

export class CarImages {
    private cars: Promise<LmuCar[]> | null = null
    /** Cars LMU has no usable picture for (this run of the app). */
    private readonly missing = new Set<string>()

    constructor(private readonly dir: string) {}

    private file(car: string, mime: CarImage['mime']): string {
        return join(this.dir, `${createHash('sha1').update(car).digest('hex')}.${EXT[mime]}`)
    }

    /** From the cache; with `fetch`, asks LMU for a missing one. */
    async get(car: string, fetch: boolean): Promise<CarImage | null> {
        for (const mime of Object.keys(EXT) as CarImage['mime'][]) {
            try {
                const data = new Uint8Array(await readFile(this.file(car, mime)))
                if (imageMime(data) === mime) return { mime, data }
            } catch { /* not cached */ }
        }
        if (!fetch || this.missing.has(car)) return null
        try {
            this.cars ??= listCars()
            const list = await this.cars.catch(err => { this.cars = null; throw err })
            const entry = list.find(c => c.displayName === car)
            if (!entry) { this.missing.add(car); return null }
            const data = new Uint8Array(await carThumbnail(entry.id))
            const mime = imageMime(data)
            if (!mime) { this.missing.add(car); return null }
            await mkdir(this.dir, { recursive: true })
            await writeFile(this.file(car, mime), data)
            return { mime, data }
        } catch {
            return null // LMU not running: try again next time
        }
    }
}
