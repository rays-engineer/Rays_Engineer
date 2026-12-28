/**
 * Writes one live run as a .duckdb recording in LMU's table layout
 * (docs/SCHEMA.md "Rays recordings"): a table per continuous channel with
 * rows at a fixed frequency (time = StartTime + rowid / frequency), a table
 * per event with ts + value, plus metadata / channelsList / eventsList.
 *
 * Frames arrive at the game's own rate and are put on the fixed grid by
 * sample-and-hold. Channels a game never delivered are dropped at the end, and so
 * are extra channels (raw game values) that stayed 0 for the whole run.
 */
import { DuckDBInstance, type DuckDBAppender, type DuckDBConnection } from '@duckdb/node-api'
import { RAYS_EVENTS } from '../../../shared/channels'
import { SCALAR_CHANNELS, WHEEL_CHANNELS, type ExtraChannel, type LiveFrame, type ScalarKey, type WheelKey } from './frame'

const SCALAR_KEYS = Object.keys(SCALAR_CHANNELS) as ScalarKey[]
const WHEEL_KEYS = Object.keys(WHEEL_CHANNELS) as WheelKey[]
const CORE_NAMES = new Set<string>([...SCALAR_KEYS.map(k => SCALAR_CHANNELS[k].name), ...WHEEL_KEYS.map(k => WHEEL_CHANNELS[k].name)])

const q = (ident: string) => `"${ident.replaceAll('"', '""')}"`
const lit = (s: string) => `'${s.replaceAll("'", "''")}'`

export const RECORDER_VERSION = 4 // 2: extra channels (raw game values), tyre compound; 3: ACC east = −x; 4: ACC split times not summed

export class RecordingWriter {
    private readonly scalar = new Map<ScalarKey, { app: DuckDBAppender; value: number; seen: boolean }>()
    private readonly wheel = new Map<WheelKey, { app: DuckDBAppender; value: number[]; seen: boolean }>()
    /** Extra channels by name; `nonZero` = kept at the end. */
    private readonly extra = new Map<string, { def: ExtraChannel; app: DuckDBAppender; value: number[]; nonZero: boolean }>()
    private readonly events = new Map<string, DuckDBAppender>()
    private eventsPending: Promise<void> = Promise.resolve()
    /** Tyre compound names in order of appearance; the "Tyre Compound" event holds the index. */
    private readonly compounds: string[] = []
    private rows = 0
    private t0: number | null = null
    private lastT: number | null = null
    private maxSpeed = 0
    private closed = false

    private constructor(
        private readonly instance: DuckDBInstance,
        private readonly conn: DuckDBConnection,
        readonly path: string,
        readonly hz: number,
    ) {}

    /** `meta` is written right away, so a run cut short by a crash is still a readable recording. */
    static async create(path: string, hz: number, meta: Record<string, string> = {}, extra: ExtraChannel[] = []): Promise<RecordingWriter> {
        const instance = await DuckDBInstance.create(path)
        const conn = await instance.connect()
        const w = new RecordingWriter(instance, conn, path, hz)
        for (const k of SCALAR_KEYS) {
            await conn.run(`CREATE TABLE ${q(SCALAR_CHANNELS[k].name)} (value FLOAT)`)
            w.scalar.set(k, { app: await conn.createAppender(SCALAR_CHANNELS[k].name), value: 0, seen: false })
        }
        for (const k of WHEEL_KEYS) {
            await conn.run(`CREATE TABLE ${q(WHEEL_CHANNELS[k].name)} (value1 FLOAT, value2 FLOAT, value3 FLOAT, value4 FLOAT)`)
            w.wheel.set(k, { app: await conn.createAppender(WHEEL_CHANNELS[k].name), value: [0, 0, 0, 0], seen: false })
        }
        for (const def of extra) {
            if (CORE_NAMES.has(def.name) || w.extra.has(def.name)) continue
            await conn.run(`CREATE TABLE ${q(def.name)} (${def.wheels ? 'value1 FLOAT, value2 FLOAT, value3 FLOAT, value4 FLOAT' : 'value FLOAT'})`)
            w.extra.set(def.name, { def, app: await conn.createAppender(def.name), value: def.wheels ? [0, 0, 0, 0] : [0], nonZero: false })
        }
        await conn.run('CREATE TABLE channelsList (channelName VARCHAR, frequency INTEGER, unit VARCHAR)')
        await conn.run('CREATE TABLE eventsList (eventName VARCHAR, unit VARCHAR)')
        await conn.run('CREATE TABLE metadata (key VARCHAR, value VARCHAR)')
        await w.writeMeta(meta, [...SCALAR_KEYS.map(k => SCALAR_CHANNELS[k]), ...WHEEL_KEYS.map(k => WHEEL_CHANNELS[k]), ...[...w.extra.values()].map(e => e.def)].map(c => [c.name, c.unit]))
        return w
    }

    /** Recording start on the source clock (the first frame); null before any frame. */
    get startT(): number | null {
        return this.t0
    }

    /** Seconds covered so far. */
    get duration(): number {
        return this.t0 === null || this.lastT === null ? 0 : this.lastT - this.t0
    }

    get topSpeedKmh(): number {
        return this.maxSpeed
    }

    frame(f: LiveFrame): void {
        if (this.closed) return
        if (this.t0 === null) this.t0 = f.t
        if (this.lastT !== null && f.t < this.lastT) return // clocks never run backwards within a run
        // Grid points before this frame keep the previous values (sample and hold).
        while (this.t0 + this.rows / this.hz < f.t) this.appendRow()
        for (const [k, v] of Object.entries(f.scalars) as [ScalarKey, number][]) {
            const s = this.scalar.get(k)
            if (s && Number.isFinite(v)) { s.value = v; s.seen = true }
        }
        for (const [k, v] of Object.entries(f.wheels) as [WheelKey, number[]][]) {
            const s = this.wheel.get(k)
            if (s && v.every(x => Number.isFinite(x))) { s.value = v; s.seen = true }
        }
        for (const [name, v] of Object.entries(f.extra ?? {})) {
            const s = this.extra.get(name)
            const vals = typeof v === 'number' ? [v] : v
            if (!s || vals.length !== s.value.length || !vals.every(x => Number.isFinite(x))) continue
            s.value = vals
            if (!s.nonZero && vals.some(x => x !== 0)) s.nonZero = true
        }
        if (f.gear !== undefined) this.event('Gear', f.t, f.gear, true)
        if (f.compound) this.compound(f.t, f.compound)
        this.maxSpeed = Math.max(this.maxSpeed, f.scalars.speed ?? 0)
        this.lastT = f.t
    }

    private readonly lastEvent = new Map<string, number>()

    /** A compound change: event with the name's index; the names are kept in metadata at once (a crashed run stays readable). */
    private compound(t: number, name: string): void {
        let i = this.compounds.indexOf(name)
        if (i < 0) {
            i = this.compounds.push(name) - 1
            const json = JSON.stringify(this.compounds)
            this.eventsPending = this.eventsPending.then(async () => {
                await this.conn.run(`DELETE FROM metadata WHERE key = 'TyreCompounds'`)
                await this.conn.run(`INSERT INTO metadata VALUES ('TyreCompounds', ${lit(json)})`)
            })
        }
        this.event(RAYS_EVENTS.tyreCompound, t, i, true)
    }

    /** Event at source time t. `onChange` skips values equal to the previous one (LMU writes events on change). */
    event(name: string, t: number, value: number, onChange = false): void {
        if (this.closed || !Number.isFinite(value)) return
        if (onChange && this.lastEvent.get(name) === value) return
        this.lastEvent.set(name, value)
        // Nothing happens before the recording starts (a start known from a game timer can lie earlier).
        const ts = Math.max(0, t - (this.t0 ?? t))
        this.eventsPending = this.eventsPending.then(async () => {
            let app = this.events.get(name)
            if (!app) {
                await this.conn.run(`CREATE TABLE ${q(name)} (ts DOUBLE, value DOUBLE)`)
                app = await this.conn.createAppender(name)
                this.events.set(name, app)
            }
            app.appendDouble(ts)
            app.appendDouble(value)
            app.endRow()
        })
    }

    /**
     * Start/finish crossing at t, with LMU's semantics: "Current Sector" changes to 1.
     * Without sector information the value would stay 1, so it drops to 0 just before.
     */
    crossing(t: number): void {
        // A crossing must lie after the recording start, where the first event row is the initial state.
        if (this.t0 !== null) t = Math.max(t, this.t0 + 0.002)
        if ((this.lastEvent.get('Current Sector') ?? 1) === 1) this.event('Current Sector', t - 0.001, 0)
        this.event('Current Sector', t, 1)
    }

    private appendRow(): void {
        for (const s of this.scalar.values()) {
            s.app.appendFloat(s.value)
            s.app.endRow()
        }
        for (const s of this.wheel.values()) {
            for (const v of s.value) s.app.appendFloat(v)
            s.app.endRow()
        }
        for (const s of this.extra.values()) {
            for (const v of s.value) s.app.appendFloat(v)
            s.app.endRow()
        }
        this.rows++
    }

    async flush(): Promise<void> {
        await this.eventsPending
        for (const s of this.scalar.values()) s.app.flushSync()
        for (const s of this.wheel.values()) s.app.flushSync()
        for (const s of this.extra.values()) s.app.flushSync()
        for (const a of this.events.values()) a.flushSync()
    }

    /**
     * Writes the meta tables and closes the file. Metadata gets StartTime = 0 (event ts are relative to the first frame).
     * `lapDistScale`: Lap Dist was written as a fraction of the lap, multiply it by this; null drops it.
     */
    async finish(meta: Record<string, string>, lapDistScale?: number | null): Promise<void> {
        if (this.closed) return
        if (this.rows === 0) this.appendRow() // at least one sample, so the recording is not "empty"
        await this.eventsPending
        this.closeAppenders()
        const c = this.conn
        const lapDist = this.scalar.get('lapDist')!
        if (lapDistScale === null) lapDist.seen = false
        else if (lapDistScale !== undefined && lapDist.seen) await c.run(`UPDATE ${q(SCALAR_CHANNELS.lapDist.name)} SET value = value * ${Number(lapDistScale)}`)
        const channels: [string, string][] = []
        for (const [k, s] of this.scalar) {
            if (s.seen) channels.push([SCALAR_CHANNELS[k].name, SCALAR_CHANNELS[k].unit])
            else await c.run(`DROP TABLE ${q(SCALAR_CHANNELS[k].name)}`)
        }
        for (const [k, s] of this.wheel) {
            if (s.seen) channels.push([WHEEL_CHANNELS[k].name, WHEEL_CHANNELS[k].unit])
            else await c.run(`DROP TABLE ${q(WHEEL_CHANNELS[k].name)}`)
        }
        for (const [name, s] of this.extra) {
            if (s.nonZero) channels.push([name, s.def.unit])
            else await c.run(`DROP TABLE ${q(name)}`)
        }
        await this.writeMeta(meta, channels)
        await c.run('CHECKPOINT')
        this.close()
    }

    private async writeMeta(meta: Record<string, string>, channels: [string, string][]): Promise<void> {
        const c = this.conn
        await c.run('DELETE FROM channelsList')
        for (const [name, unit] of channels) await c.run(`INSERT INTO channelsList VALUES (${lit(name)}, ${this.hz}, ${lit(unit)})`)
        await c.run('DELETE FROM eventsList')
        for (const name of this.events.keys()) await c.run(`INSERT INTO eventsList VALUES (${lit(name)}, '')`)
        await c.run('DELETE FROM metadata')
        const all = { ...meta, StartTime: '0', RecorderVersion: String(RECORDER_VERSION), ...(this.compounds.length ? { TyreCompounds: JSON.stringify(this.compounds) } : {}) }
        for (const [k, v] of Object.entries(all)) await c.run(`INSERT INTO metadata VALUES (${lit(k)}, ${lit(v)})`)
    }

    /** Closes without meta tables (the caller deletes the file). */
    async abort(): Promise<void> {
        if (this.closed) return
        await this.eventsPending.catch(() => {})
        this.closeAppenders()
        this.close()
    }

    private closeAppenders(): void {
        for (const s of this.scalar.values()) s.app.closeSync()
        for (const s of this.wheel.values()) s.app.closeSync()
        for (const s of this.extra.values()) s.app.closeSync()
        for (const a of this.events.values()) a.closeSync()
    }

    private close(): void {
        this.closed = true
        this.conn.closeSync()
        this.instance.closeSync()
    }
}
