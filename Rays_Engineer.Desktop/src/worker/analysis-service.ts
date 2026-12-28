/**
 * Builds lap comparisons: reads lap traces, resamples them onto a shared
 * distance grid and derives delta time, track map and corners.
 */
import type { AnalysisResult, ChannelOption, CornerInfo, LapAnalysis, LapConditions } from '../shared/analysis'
import { pathCurvature } from '../shared/balance'
import { parseSetupJson } from '../shared/setup'
import type { LapRow, SessionRow } from '../shared/types'
import { detectCorners } from './analysis/corners'
import type { LapTrace } from './analysis/lap-trace'
import { resampleByDistance, timeDelta } from './analysis/resample'
import { decodeLapCore, encodeLapCore, type LapCore } from './trace-cache'
import { detectImpacts } from './analysis/impacts'
import { readChannelTraces, readLapConditions, readLapTrace, readRecordingSession, type RecordingSession } from './telemetry/reader'

export const STEP_M = 2
export const TRACE_HZ = 50     // inputs are recorded at up to 50–100 Hz
export const ANALYSIS_HZ = 10  // corner detection is tuned for 10 Hz
const CACHE_SIZE = 12
/** The line apex is searched this far around the slowest point, so a long corner's other bends don't win. */
const LINE_APEX_RANGE_M = 100

export interface LapSource {
    lap: LapRow
    session: SessionRow
    path: string
    /** The session's stored `CarSetup` JSON, if known. */
    setupJson?: string | null
    /** Name of an untimed segment (Warmup / Cooldown / Partial lap), viewed on its own. */
    part?: string | null
    /** LMU: tyre compound names of this car by index (results/compounds.ts). */
    compoundNames?: Record<number, string>
}

/**
 * Untimed segments (a stage's warmup / cooldown, out laps) have no usable lap distance
 * (it is 0 or stands still there): use the distance travelled since the segment start.
 */
export function withTravelledDistance(t: LapTrace): LapTrace {
    const distM = new Float32Array(t.count)
    for (let i = 1; i < t.count; i++) {
        const dt = Math.max(0, (t.timeMs[i]! - t.timeMs[i - 1]!) / 1000)
        distM[i] = distM[i - 1]! + ((t.speed[i]! + t.speed[i - 1]!) / 2 / 3.6) * dt
    }
    const total = distM[t.count - 1] ?? 0
    const norPos = Float32Array.from(distM, d => (total > 0 ? d / total : 0))
    return { ...t, distM, norPos }
}

class Lru<V> {
    private readonly map = new Map<string, V>()
    constructor(private readonly size: number) {}
    async get(key: string, make: () => Promise<V>): Promise<V> {
        const hit = this.map.get(key)
        if (hit !== undefined) {
            this.map.delete(key)
            this.map.set(key, hit)
            return hit
        }
        const v = await make()
        this.map.set(key, v)
        while (this.map.size > this.size) this.map.delete(this.map.keys().next().value!)
        return v
    }
}

const sessions = new Lru<RecordingSession>(CACHE_SIZE)
const traces = new Lru<LapTrace>(CACHE_SIZE * 2)

function recording(src: LapSource): Promise<RecordingSession> {
    return sessions.get(`${src.path}#${src.session.fileHash}`, () => readRecordingSession(src.path))
}

function trace(src: LapSource, rec: RecordingSession, hz: number): Promise<LapTrace> {
    return traces.get(`${src.session.fileHash}#${src.lap.lapNumber}@${hz}`, async () => {
        const t = await readLapTrace(src.path, rec, { startTs: src.lap.startTs, endTs: src.lap.endTs }, hz)
        return src.lap.kind === 'partial' ? withTravelledDistance(t) : t
    })
}

export interface TraceCache {
    get(lapId: number): Uint8Array | null
    put(lapId: number, data: Uint8Array): void
}

/**
 * Distance-resampled core traces + corners of one lap from its traces: `fine` (TRACE_HZ) for the grid,
 * `coarse` (ANALYSIS_HZ) for corner detection. Shared by recordings on disk and live laps in memory.
 */
export function lapCoreFromTraces(
    fine: LapTrace, coarse: LapTrace,
    opts: { partial: boolean; trackLengthM: number | null; channels: ChannelOption[]; conditions: LapConditions },
): LapCore {
    const d = resampleByDistance(fine, STEP_M, [
        { name: 'posX', data: fine.posX ?? new Float32Array(fine.count) },
        { name: 'posY', data: fine.posY ?? new Float32Array(fine.count) },
    ])
    return {
        stepM: STEP_M,
        n: d.distM.length,
        arrays: {
            timeMs: d.timeMs,
            speed: d.channels['speed']!,
            throttle: d.channels['throttle']!,
            brake: d.channels['brake']!,
            steer: d.channels['steer']!,
            gear: d.channels['gear'] ?? new Float32Array(d.distM.length),
            posX: d.channels['posX']!,
            posY: d.channels['posY']!,
        },
        // Corners belong to the timed lap / stage; a segment is only looked at.
        corners: opts.partial ? [] : detectCorners(coarse),
        trackLengthM: opts.partial ? (d.distM[d.distM.length - 1] ?? 0) : opts.trackLengthM,
        channels: opts.channels,
        conditions: opts.conditions,
        impacts: detectImpacts(fine),
    }
}

/** Distance-resampled core traces + corners of one lap, from the cache or freshly computed. */
async function lapCore(src: LapSource, cache: TraceCache | null): Promise<LapCore> {
    const hit = cache?.get(src.lap.id)
    const decoded = hit ? decodeLapCore(hit) : null
    if (decoded && decoded.stepM === STEP_M) return decoded

    const rec = await recording(src)
    const fine = await trace(src, rec, TRACE_HZ)
    const partial = src.lap.kind === 'partial'
    const core = lapCoreFromTraces(fine, partial ? fine : await trace(src, rec, ANALYSIS_HZ), {
        partial,
        trackLengthM: rec.trackLengthM,
        channels: rec.channels
            .filter(c => c.rows > 0)
            .map(c => ({ name: c.name, unit: c.unit, wheels: c.wheels }))
            .sort((a, b) => a.name.localeCompare(b.name)),
        conditions: await readLapConditions(src.path, rec, { startTs: src.lap.startTs, endTs: src.lap.endTs }, src.compoundNames),
    })
    try { cache?.put(src.lap.id, encodeLapCore(core)) } catch { /* cache is optional */ }
    return core
}

/** Extra channels (1 or 4 arrays each, on `fine`'s timeline) onto the lap's distance grid of `n` points. */
export function resampleExtras(fine: LapTrace, raw: Map<string, Float32Array[]>, n: number): Record<string, Float32Array[]> {
    const extra: Record<string, Float32Array[]> = {}
    if (!raw.size) return extra
    const inputs = [...raw].flatMap(([name, arrays]) => arrays.map((data, w) => ({ name: `x:${w}:${name}`, data })))
    const d = resampleByDistance(fine, STEP_M, inputs)
    for (const [name, arrays] of raw) extra[name] = arrays.map((_, w) => fitLength(d.channels[`x:${w}:${name}`]!, n))
    return extra
}

/** What a LapAnalysis says about the lap besides its traces. */
export type LapMeta = Pick<LapAnalysis, 'lapId' | 'sessionId' | 'lapNumber' | 'lapTimeMs' | 'part' | 'sectorMs' | 'isValid' | 'track' | 'car' | 'sessionType' | 'recordedAt'>

export interface AnalysisEntry {
    meta: LapMeta
    core: LapCore
    extra: Record<string, Float32Array[]>
}

/** Laps on one distance grid with deltas to the first (the reference), track map and corners in metres. */
export function assembleLaps(entries: AnalysisEntry[]): LapAnalysis[] {
    const refTime = { stepM: STEP_M, timeMs: entries[0]!.core.arrays.timeMs }
    return entries.map(({ meta, core: c, extra }, i): LapAnalysis => {
        const n = c.n
        const distM = Float32Array.from({ length: n }, (_, k) => k * STEP_M)
        const L = c.trackLengthM ?? 0
        const toM = (norPos: number) => norPos * L
        const mapX = c.arrays.posX
        const mapY = c.arrays.posY
        const curvature = pathCurvature(mapX, mapY, STEP_M)
        return {
            ...meta,
            stepM: STEP_M,
            distM,
            timeMs: c.arrays.timeMs,
            speed: c.arrays.speed,
            throttle: c.arrays.throttle,
            brake: c.arrays.brake,
            steer: c.arrays.steer,
            gear: c.arrays.gear,
            mapX,
            mapY,
            deltaMs: i === 0 ? null : timeDelta({ stepM: STEP_M, timeMs: c.arrays.timeMs }, refTime),
            corners: c.corners.map((k): CornerInfo => ({
                number: k.number,
                entryM: toM(k.entryNorPos),
                apexM: toM(k.apexNorPos),
                lineApexM: tightestPoint(curvature,
                    Math.max(toM(k.entryNorPos), toM(k.apexNorPos) - LINE_APEX_RANGE_M),
                    Math.min(toM(k.exitNorPos), toM(k.apexNorPos) + LINE_APEX_RANGE_M),
                    toM(k.apexNorPos)),
                exitM: toM(k.exitNorPos),
                minSpeedKmh: k.minSpeedKmh,
                entrySpeedKmh: k.entrySpeedKmh,
                exitSpeedKmh: k.exitSpeedKmh,
                brakeM: k.brakePointNorPos === null ? null : toM(k.brakePointNorPos),
                throttleM: k.throttleOpenNorPos === null ? null : toM(k.throttleOpenNorPos),
                isLeft: k.isLeft,
                peakGLat: k.peakGLat,
            })),
            conditions: c.conditions,
            impacts: c.impacts ?? [],
            extra,
        }
    })
}

/** One recorded lap as an assembleLaps input: its core (see lapCore) plus extra channels read on demand. */
export async function analysisEntry(src: LapSource, core: LapCore, extraChannels: string[] = []): Promise<AnalysisEntry> {
    // Extra channels are read on demand (not cached) and resampled onto the same grid.
    let extra: Record<string, Float32Array[]> = {}
    if (extraChannels.length) {
        const rec = await recording(src)
        const fine = await trace(src, rec, TRACE_HZ)
        extra = resampleExtras(fine, await readChannelTraces(src.path, rec, { startTs: src.lap.startTs, endTs: src.lap.endTs }, TRACE_HZ, extraChannels), core.n)
    }
    return {
        core,
        extra,
        meta: {
            lapId: src.lap.id,
            sessionId: src.session.id,
            lapNumber: src.lap.lapNumber,
            lapTimeMs: src.lap.kind === 'lap' ? src.lap.lapTimeMs : Math.round((src.lap.endTs - src.lap.startTs) * 1000),
            part: src.lap.kind === 'lap' ? null : (src.part ?? 'Partial lap'),
            sectorMs: src.lap.sectorMs,
            isValid: src.lap.isValid,
            track: src.session.trackLayout ?? src.session.track,
            car: src.session.car,
            sessionType: src.session.packageFormat === 'rlap' ? 'Lap' : src.session.sessionType,
            recordedAt: src.session.recordedAt,
        },
    }
}

/** A recorded lap ready for assembleLaps (core from the cache or the recording). */
export async function loadAnalysisEntry(src: LapSource, cache: TraceCache | null, extraChannels: string[] = []): Promise<AnalysisEntry> {
    return analysisEntry(src, await lapCore(src, cache), extraChannels)
}

export async function analyseLaps(sources: LapSource[], referenceLapId: number, extraChannels: string[] = [], cache: TraceCache | null = null): Promise<AnalysisResult> {
    if (sources.length === 0) throw new Error('No laps selected')
    const trackOf = (s: LapSource) => `${s.session.game}${s.session.track ?? ''}${s.session.trackLayout ?? ''}`
    if (new Set(sources.map(trackOf)).size > 1) throw new Error('Laps are from different tracks or layouts')
    const ordered = [...sources].sort((a, b) => (a.lap.id === referenceLapId ? -1 : b.lap.id === referenceLapId ? 1 : 0))

    // An untimed segment (warmup, cooldown, out lap) can be viewed, but only on its own.
    if (sources.length > 1 && sources.some(s => s.lap.kind !== 'lap'))
        throw new Error('Warmup, cooldown and incomplete laps can only be viewed on their own, not compared')
    const cores: LapCore[] = []
    for (const src of ordered) cores.push(await lapCore(src, cache))

    const trackLengthM = cores[0]!.trackLengthM

    const entries: AnalysisEntry[] = []
    for (let i = 0; i < ordered.length; i++) entries.push(await analysisEntry(ordered[i]!, cores[i]!, extraChannels))
    const laps = assembleLaps(entries)
    const setups: AnalysisResult['setups'] = {}
    for (const s of ordered) if (!(s.session.id in setups)) setups[s.session.id] = parseSetupJson(s.setupJson ?? null)
    return { trackLengthM, referenceLapId: ordered[0]!.lap.id, laps, setups, channels: cores[0]!.channels }
}

/** Distance of the highest path curvature between two distances; the fallback if there is none (no GPS). */
function tightestPoint(curvature: Float32Array, fromM: number, toM: number, fallbackM: number): number {
    let best = -1
    for (let i = Math.max(0, Math.round(fromM / STEP_M)); i <= Math.min(curvature.length - 1, Math.round(toM / STEP_M)); i++) {
        if (best < 0 || Math.abs(curvature[i]!) > Math.abs(curvature[best]!)) best = i
    }
    return best >= 0 && Math.abs(curvature[best]!) > 0 ? best * STEP_M : fallbackM
}

/** Grids are built from the same lap distance, so lengths match; guard anyway. */
function fitLength(a: Float32Array, n: number): Float32Array {
    if (a.length === n) return a
    const out = new Float32Array(n)
    out.set(a.subarray(0, n))
    if (a.length < n) out.fill(a[a.length - 1] ?? 0, a.length)
    return out
}
