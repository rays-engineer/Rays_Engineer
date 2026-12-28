/**
 * LMU tyre compound names per car and index. LMU's telemetry files only write the index
 * (`TyresCompound`), and the index → name mapping differs per car. Known from:
 * - the result logs: every lap has `fcompound="<index>,<name>"` for every car (verified, SCHEMA.md),
 * - LMU's shared memory while driving (TelemInfoV01 compound index + name), stored in settings.
 */
import { getSetting, setSetting, type Db } from '../db'
import { listResults } from './store'

const KEY = 'lmu.compounds'

type Map_ = Record<string, Record<string, string>>

export function rememberCompound(db: Db, car: string, index: number, name: string): void {
    const all = getSetting<Map_>(db, KEY, {})
    if (all[car]?.[String(index)] === name) return
    setSetting(db, KEY, { ...all, [car]: { ...all[car], [String(index)]: name } })
}

/** Per database (the worker has one, tests many): rebuilt when the number of results changes. */
const caches = new WeakMap<Db, { count: number; byCar: Map<string, Record<number, string>> }>()

function fromResults(db: Db): Map<string, Record<number, string>> {
    const count = (db.prepare('SELECT COUNT(*) AS n FROM results').get() as { n: number }).n
    const cache = caches.get(db)
    if (cache && cache.count === count) return cache.byCar
    const byCar = new Map<string, Record<number, string>>()
    for (const r of listResults(db)) {
        for (const d of r.drivers) {
            if (!d.vehName) continue
            for (const l of d.laps) {
                if (l.compoundIndex === null || !l.compound) continue
                const m = byCar.get(d.vehName) ?? {}
                m[l.compoundIndex] ??= l.compound
                byCar.set(d.vehName, m)
            }
        }
    }
    caches.set(db, { count, byCar })
    return byCar
}

/** Index → name for an LMU car (`CarName` of the telemetry = `VehName` of the logs); empty if unknown. */
export function compoundNames(db: Db, car: string | null): Record<number, string> {
    if (!car) return {}
    const live = getSetting<Map_>(db, KEY, {})[car] ?? {}
    const out: Record<number, string> = { ...fromResults(db).get(car) }
    for (const [i, name] of Object.entries(live)) out[Number(i)] = name
    return out
}
