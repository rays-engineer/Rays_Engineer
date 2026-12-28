/**
 * LMU's local REST API (the game's own web server on localhost:6397; endpoint list
 * while LMU runs: http://localhost:6397/swagger/index.html).
 *
 * The app's only network access: opt-in (Settings › LMU connection, off by default),
 * loopback only, a fixed port, paths built here from a fixed list — never a host or URL from outside.
 * Endpoint meanings and response formats are listed in docs/GAMES.md › LMU REST API; what is not
 * verified there is marked so.
 *
 * Garage endpoints are never called: during testing LMU closed after GET /rest/garage/* in the main menu.
 */
import { request } from 'node:http'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const HOST = 'localhost'
const PORT = 6397
const TIMEOUT_MS = 3_000
const MAX_BODY = 4 * 1024 * 1024

export interface RestResponse {
    status: number
    body: string
}

/** Thrown when LMU does not answer (not running, or its web server not up yet). */
export class LmuNotRunningError extends Error {
    constructor() { super('LMU is not running (or its local API at localhost:6397 is not reachable)') }
}

interface RawResponse {
    status: number
    body: Buffer
    contentType: string
}

/**
 * LMU's server answers 400 to a PUT / POST without a body (verified 2026-11-13: `PUT /rest/watch/replaytime/120`
 * without body → 400, with body `120` or `{}` → 200), so those always carry a JSON body.
 */
function callRaw(method: 'GET' | 'PUT' | 'POST', path: string, timeoutMs = TIMEOUT_MS, body?: unknown): Promise<RawResponse> {
    if (!/^\/(rest|navigation)\/[\w./%-]*$/.test(path)) return Promise.reject(new Error(`Refused path ${path}`))
    const payload = method === 'GET' ? null : Buffer.from(JSON.stringify(body ?? {}), 'utf8')
    const headers: Record<string, string | number> = { Accept: 'application/json' }
    if (payload) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = payload.length }
    return new Promise((resolve, reject) => {
        const req = request({ host: HOST, port: PORT, path, method, timeout: timeoutMs, headers }, res => {
            const chunks: Buffer[] = []
            let size = 0
            res.on('data', (c: Buffer) => {
                size += c.length
                if (size > MAX_BODY) { req.destroy(new Error('Response too large')); return }
                chunks.push(c)
            })
            res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks), contentType: String(res.headers['content-type'] ?? '') }))
            res.on('error', reject)
        })
        req.on('timeout', () => req.destroy(new LmuNotRunningError()))
        req.on('error', err => reject((err as NodeJS.ErrnoException).code === 'ECONNREFUSED' ? new LmuNotRunningError() : err))
        req.end(payload ?? undefined)
    })
}

async function call(method: 'GET' | 'PUT' | 'POST', path: string, timeoutMs = TIMEOUT_MS, body?: unknown): Promise<RestResponse> {
    const r = await callRaw(method, path, timeoutMs, body)
    return { status: r.status, body: r.body.toString('utf8') }
}

async function json<T>(method: 'GET' | 'PUT' | 'POST', path: string, timeoutMs?: number): Promise<T> {
    const r = await call(method, path, timeoutMs)
    if (r.status < 200 || r.status >= 300) throw new Error(`LMU answered ${r.status} for ${path}${r.body ? `: ${r.body.slice(0, 200)}` : ''}`)
    return (r.body ? JSON.parse(r.body) : null) as T
}

const seg = (v: string | number) => encodeURIComponent(String(v))

// ── Verified responses (2026-11-13) ─────────────────────────

export interface LmuNavigationState {
    gameState: string | null
    gamePhase: string | null
    navigationState: string | null
}

/** GET /navigation/state — answers in every game state; used as "is LMU running". */
export async function navigationState(): Promise<LmuNavigationState> {
    const r = await json<{ state?: Record<string, unknown> }>('GET', '/navigation/state')
    const s = r?.state ?? {}
    const str = (k: string) => (typeof s[k] === 'string' ? s[k] as string : null)
    return { gameState: str('gameState'), gamePhase: str('gamePhase'), navigationState: str('navigationState') }
}

export interface LmuReplay {
    id: number
    replayName: string
    timestamp: number
}

/** GET /rest/watch/replays — the replays folder as LMU lists it; `id` is the index in this list (changes when replays are added). */
export async function listReplays(): Promise<LmuReplay[]> {
    const r = await json<unknown[]>('GET', '/rest/watch/replays', 10_000)
    return (Array.isArray(r) ? r : []).flatMap(x => {
        const o = x as Record<string, unknown>
        return typeof o['id'] === 'number' && typeof o['replayName'] === 'string'
            ? [{ id: o['id'] as number, replayName: o['replayName'] as string, timestamp: Number(o['timestamp'] ?? 0) }]
            : []
    })
}

export interface LmuCar {
    id: string
    /** e.g. "Team WRT 2024 #46:LM" — the telemetry's `CarName`. */
    displayName: string
}

/** GET /rest/race/car — installed cars (verified: `id`, `displayProperties.displayName`, `thumbnail` path). */
export async function listCars(): Promise<LmuCar[]> {
    const r = await json<unknown[]>('GET', '/rest/race/car', 15_000)
    return (Array.isArray(r) ? r : []).flatMap(x => {
        const o = x as Record<string, unknown>
        const name = (o['displayProperties'] as Record<string, unknown> | undefined)?.['displayName']
        return typeof o['id'] === 'string' && /^[0-9a-f]{8,64}$/i.test(o['id']) && typeof name === 'string' ? [{ id: o['id'], displayName: name }] : []
    })
}

/** GET /rest/race/car/{id}/thumbnail — image bytes; the format is checked by the caller (UNVERIFIED which LMU sends). */
export async function carThumbnail(id: string): Promise<Buffer> {
    if (!/^[0-9a-f]{8,64}$/i.test(id)) throw new Error('Bad car id')
    const r = await callRaw('GET', `/rest/race/car/${id}/thumbnail`, 10_000)
    if (r.status !== 200) throw new Error(`LMU answered ${r.status} for the car image`)
    return r.body
}

export interface LmuTrack {
    id: string
    /** Venue + version, e.g. "Circuit de Spa-Francorchamps 1.31". */
    shortName: string
    /** Layout / event name, e.g. "6 Hours of Spa-Francorchamps". */
    name: string
}

/** GET /rest/race/track — installed track layouts (verified 2026-11-13: 39 entries). */
export async function listTracks(): Promise<LmuTrack[]> {
    const r = await json<unknown[]>('GET', '/rest/race/track', 15_000)
    return (Array.isArray(r) ? r : []).flatMap(x => {
        const o = x as Record<string, unknown>
        return typeof o['id'] === 'string' && /^[0-9a-f]{8,64}$/i.test(o['id']) && typeof o['shortName'] === 'string' && typeof o['name'] === 'string'
            ? [{ id: o['id'], shortName: o['shortName'], name: o['name'] }]
            : []
    })
}

export interface LmuMapPoint {
    /** 0 = track centre line (closed loop), 1 = pit lane; higher = short pit / garage pieces. */
    type: number
    x: number
    y: number
    z: number
}

/** GET /rest/race/track/{id}/trackmap — JSON array of world points, ~5 m apart (verified 2026-11-13, Spa / Bahrain). */
export async function trackMap(id: string): Promise<LmuMapPoint[]> {
    if (!/^[0-9a-f]{8,64}$/i.test(id)) throw new Error('Bad track id')
    const r = await json<unknown[]>('GET', `/rest/race/track/${id}/trackmap`, 20_000)
    return (Array.isArray(r) ? r : []).flatMap(p => {
        const o = p as Record<string, unknown>
        const n = (k: string) => (typeof o[k] === 'number' && Number.isFinite(o[k]) ? o[k] as number : null)
        const type = n('type'), x = n('x'), y = n('y'), z = n('z')
        return type !== null && x !== null && y !== null && z !== null ? [{ type, x, y, z }] : []
    })
}

// ── Replay control (verified 2026-11-13 with a loaded replay, except play / focus on a real car) ──

/** GET /rest/watch/play/{id}: loads a replay. */
export async function playReplay(id: number): Promise<void> {
    const r = await call('GET', `/rest/watch/play/${seg(id)}`, 15_000)
    if (r.status >= 300) throw new Error(`LMU could not open the replay (${r.status}${r.body ? `: ${r.body.slice(0, 200)}` : ''})`)
}

/** GET /rest/replay/isActive: 400 outside a session, `true` with a replay loaded (both verified). */
export async function replayActive(): Promise<boolean> {
    const r = await call('GET', '/rest/replay/isActive')
    return r.status === 200 && /true/i.test(r.body)
}

async function put(path: string, value: number): Promise<void> {
    const r = await call('PUT', path, TIMEOUT_MS, value)
    if (r.status < 200 || r.status >= 300) throw new Error(`LMU answered ${r.status} for ${path}${r.body ? `: ${r.body.slice(0, 200)}` : ''}`)
}

/**
 * PUT /rest/watch/replaytime/{time}: jump to `time` = the session clock in s, the clock of the result log's `et`
 * (verified: after 300 / 600 / 200 the replay stood at session time ≈ 299 / 599 / 199).
 */
export async function seekReplay(seconds: number): Promise<void> {
    const t = Math.max(0, Math.round(seconds * 10) / 10)
    await put(`/rest/watch/replaytime/${seg(t)}`, t)
}

/** PUT /rest/watch/focus/{slotid}: follow a car (answers 200 with a body, verified); slot = the id in the result log (`Name(id)`), assumed. */
export async function focusSlot(slot: number): Promise<void> {
    await put(`/rest/watch/focus/${seg(slot)}`, slot)
}

// ── Capture of the not-yet-verified responses (Settings › Diagnostics) ────────

/**
 * Read-only endpoints whose answers are not verified yet. No profile endpoints (Steam id),
 * no garage endpoints (LMU closed during testing), nothing that changes state.
 */
export const CAPTURE_ENDPOINTS = [
    '/navigation/state',
    '/rest/sessions/GetSessionsInfoForEvent',
    '/rest/sessions/weather',
    '/rest/watch/sessionInfo',
    '/rest/watch/standings',
    '/rest/watch/standings/history',
    '/rest/watch/getIncidentsList/2',
    '/rest/watch/getBookmarkedTimestamps',
    '/rest/watch/focus',
    '/rest/watch/trackmap',
    '/rest/replay/isActive',
    '/rest/replay/CameraController/getCameraInfo',
    '/rest/strategy/overall',
    '/rest/strategy/usage',
    '/rest/strategy/pitstop-estimate',
] as const

/** Saves the answers of CAPTURE_ENDPOINTS as files into `folder` (one per endpoint, plus an index). */
export async function captureApi(folder: string): Promise<{ folder: string; files: number }> {
    await navigationState() // throws LmuNotRunningError first
    await mkdir(folder, { recursive: true })
    const index: { path: string; status: number; bytes: number }[] = []
    for (const path of CAPTURE_ENDPOINTS) {
        let r: RestResponse
        try { r = await call('GET', path, 10_000) } catch (err) { r = { status: 0, body: err instanceof Error ? err.message : String(err) } }
        const name = path.slice(1).replace(/[^\w.-]+/g, '_')
        await writeFile(join(folder, `${name}.txt`), r.body, 'utf8')
        index.push({ path, status: r.status, bytes: Buffer.byteLength(r.body) })
    }
    await writeFile(join(folder, 'index.json'), JSON.stringify({ capturedAt: new Date().toISOString(), responses: index }, null, 2), 'utf8')
    return { folder, files: index.length }
}
