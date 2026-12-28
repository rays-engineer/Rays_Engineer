/**
 * The tools Claude can call. Answers are compact JSON (or CSV for traces): numbers rounded,
 * distances in m from the start line, speeds in km/h, times in ms unless formatted.
 */
import { stagePart, type LapAnalysis } from '../shared/analysis'
import { formatDelta, formatLapTime } from '../shared/format'
import { GAMES, RELEASED_GAME_IDS } from '../shared/games'
import type { LapRow, SessionRow } from '../shared/types'
import { rpmOf, type CornerMetrics, type CornerReport } from '../worker/coaching/coach'
import { CoachData, LAP_NOTE_MAX, parseGame } from './coach-data'
import type { ToolDef } from './server'

/** Corners shown in full by analyse_lap unless `all_corners` is set (rally stages have 100+). */
const DETAIL_CORNERS = 12
const MAX_TRACE_POINTS = 600

// ── argument parsing ─────────────────────────────────────────────────────────

function int(args: Record<string, unknown>, key: string): number
function int(args: Record<string, unknown>, key: string, optional: true): number | undefined
function int(args: Record<string, unknown>, key: string, optional = false): number | undefined {
    const v = args[key]
    if (v === undefined || v === null || v === '') {
        if (optional) return undefined
        throw new Error(`${key} is required`)
    }
    const n = typeof v === 'number' ? v : Number(v)
    if (!Number.isInteger(n)) throw new Error(`${key} must be an integer`)
    return n
}

function num(args: Record<string, unknown>, key: string): number | undefined {
    const v = args[key]
    if (v === undefined || v === null || v === '') return undefined
    const n = Number(v)
    if (!Number.isFinite(n)) throw new Error(`${key} must be a number`)
    return n
}

function str(args: Record<string, unknown>, key: string): string | undefined {
    const v = args[key]
    return v === undefined || v === null || v === '' ? undefined : String(v)
}

// ── formatting ───────────────────────────────────────────────────────────────

const r0 = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v))
const r1 = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v * 10) / 10)
const r2 = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v * 100) / 100)

/** Leaves out null / empty values so answers stay short. */
function compact<T extends Record<string, unknown>>(o: T): Partial<T> {
    return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && !v.length))) as Partial<T>
}

function json(v: unknown): string {
    return JSON.stringify(v)
}

function lapKind(lap: LapRow, all: LapRow[], s: SessionRow): string {
    if (lap.kind === 'lap') return GAMES[s.game].lapModel === 'stage' ? 'stage' : 'lap'
    return GAMES[s.game].lapModel === 'stage' ? stagePart(lap, all).toLowerCase() : 'partial lap'
}

function sessionSummary(s: SessionRow) {
    return compact({
        session_id: s.id,
        game: s.game,
        track: s.trackLayout ?? s.track,
        car: s.car,
        car_class: s.carClass,
        session_type: s.packageFormat === 'rlap' ? 'Lap' : s.sessionType,
        recorded_at: s.recordedAt,
        // Only imports carry someone else's name; own recordings may carry the player's.
        driver: s.origin === 'import' ? s.driver : null,
        imported: s.origin === 'import' || null,
        laps: s.lapCount,
        best: s.bestLapMs === null ? null : formatLapTime(s.bestLapMs),
        timing: s.timing === 'measured' ? 'measured by the recorder (approximate)' : null,
        weather: s.weather,
        tags: s.tags,
        note: s.note ? (s.note.length > 200 ? `${s.note.slice(0, 200)}…` : s.note) : null,
    })
}

function lapSummary(lap: LapAnalysis, row: LapRow) {
    return compact({
        lap_id: lap.lapId,
        session_id: lap.sessionId,
        number: lap.lapNumber,
        time: lap.lapTimeMs === null ? null : formatLapTime(lap.lapTimeMs),
        part: lap.part,
        valid: lap.isValid,
        sectors_ms: lap.sectorMs.some(s => s !== null) ? lap.sectorMs : null,
        track: lap.track,
        car: lap.car,
        session_type: lap.sessionType,
        recorded_at: lap.recordedAt,
        conditions: compact({
            weather: lap.conditions.weather,
            time_of_day: lap.conditions.timeOfDay,
            track_c: r1(lap.conditions.trackTempC),
            air_c: r1(lap.conditions.airTempC),
            wetness_pct: r0(lap.conditions.wetnessPct),
            tyre_compound: lap.conditions.tyreCompound,
            // 100 = best; LMU tread left, AC grip from its wear curve (99.5 new, 100 scrubbed in).
            tyre_condition_pct: r1(lap.conditions.tyreWearPct),
        }),
        // Crashes / hits from the G channels: time lost there is not a driving-technique problem.
        impacts: lap.impacts.length ? lap.impacts.map(m => ({ at_m: r0(m.atM), from_kmh: r0(m.fromKmh), to_kmh: r0(m.toKmh) })) : null,
        note: row.note,
    })
}

function metrics(m: CornerMetrics | null) {
    if (!m) return null
    return compact({
        brake_m: r0(m.brakeM),
        peak_brake_pct: r0(m.peakBrakePct),
        brake_build_up_s: r2(m.brakeBuildUpS),
        brake_release_m: r0(m.brakeReleaseM),
        coast_s: m.coastS >= 0.05 ? r2(m.coastS) : null,
        entry_kmh: r0(m.entryKmh),
        min_kmh: r0(m.minKmh),
        slowest_at_m: r0(m.apexM),
        apex_m: r0(m.lineApexM),
        throttle_on_m: r0(m.throttleM),
        throttle_to_full_s: r2(m.throttleToFullS),
        throttle_lifts: m.throttleLifts || null,
        exit_kmh: r0(m.exitKmh),
        exit_m: r0(m.exitM),
        gear: m.gearAtApex,
        wheelspin_pct: r0(m.spinPct),
        lock_pct: r0(m.lockPct),
        countersteer_m: m.countersteerM || null,
        rpm_at_slowest: r0(m.rpmAtApex),
        rpm_one_gear_down: r0(m.rpmOneDown),
        rpm_one_gear_up: r0(m.rpmOneUp),
        upshift_after_slowest_m: r0(m.upshiftAfterApexM),
        exit_accel_g: r2(m.exitAccelG),
        corner_time_ms: r0(m.timeMs),
    })
}

function cornerJson(c: CornerReport) {
    return compact({
        corner: c.corner,
        label: c.label,
        time_lost_ms: c.loss ? { entry: r0(c.loss.entryMs), exit: r0(c.loss.exitMs), straight_after: r0(c.loss.straightMs), total: r0(c.loss.totalMs) } : null,
        lap: metrics(c.lap),
        reference: metrics(c.reference),
        findings: c.findings.map(f => ({ kind: f.kind, phase: f.phase, severity: f.severity, at_m: f.atM, detail: f.detail })),
        unmatched: c.lap ? null : 'This corner could not be matched on the lap (different line or an incident).',
    })
}

const TRACTION_TEXT = {
    'lmu-aids': 'LMU traction control / ABS activity (LMU records no wheel slip)',
    'wheel-speed': 'wheel speeds against the car speed',
} as const

function traceCsv(laps: { label: string; lap: LapAnalysis }[], fromM: number, toM: number, stepM: number, extra: (l: LapAnalysis, i: number) => (number | null)[] = () => [], extraHeader: string[] = []): string {
    const step = Math.max(stepM, (toM - fromM) / MAX_TRACE_POINTS)
    const cols = ['dist_m']
    for (const { label } of laps) cols.push(`${label}_kmh`, `${label}_throttle_pct`, `${label}_brake_pct`, `${label}_steer_pct`, `${label}_gear`)
    cols.push(...extraHeader)
    const rows = [cols.join(',')]
    for (let m = fromM; m <= toM + 1e-6; m += step) {
        const row: (number | string | null)[] = [Math.round(m)]
        for (const { lap } of laps) {
            const i = Math.round(m / lap.stepM)
            if (i < 0 || i >= lap.distM.length) { row.push('', '', '', '', ''); continue }
            row.push(r0(lap.speed[i]!), r0(lap.throttle[i]! * 100), r0(lap.brake[i]! * 100), r0(lap.steer[i]!), lap.gear[i] ? lap.gear[i]! : '')
        }
        const main = laps[laps.length - 1]!.lap
        row.push(...extra(main, Math.round(m / main.stepM)).map(v => (v === null ? '' : v)))
        rows.push(row.join(','))
    }
    return rows.join('\n')
}

// ── tools ────────────────────────────────────────────────────────────────────

export function createTools(data: CoachData): ToolDef[] {
    const idProp = (d: string) => ({ type: 'integer', description: d })
    return [
        {
            name: 'list_sessions',
            title: 'List sessions',
            description: 'Recorded sessions (circuit sessions and rally stage runs) in Rays Engineer, newest first. Filter by game, track or car (substring match).',
            readOnly: true,
            inputSchema: {
                type: 'object',
                properties: {
                    game: { type: 'string', enum: [...RELEASED_GAME_IDS], description: RELEASED_GAME_IDS.map(g => `${g} = ${GAMES[g].name}`).join(', ') },
                    track: { type: 'string', description: 'Part of the track or stage name' },
                    car: { type: 'string', description: 'Part of the car name' },
                    limit: { type: 'integer', description: 'Default 20, max 100' },
                },
            },
            run: args => {
                const rows = data.sessions({ game: parseGame(args['game']), track: str(args, 'track'), car: str(args, 'car'), limit: int(args, 'limit', true) })
                if (!rows.length) return 'No sessions found. Sessions appear after the user drove with Rays Engineer recording (or LMU recording telemetry) or imported .rses / .rlap files.'
                return json(rows.map(sessionSummary))
            },
        },
        {
            name: 'get_session',
            title: 'Get session',
            description: 'One session with all its laps / stage parts (lap ids, times, sectors, validity, notes) and the reference lap for its track and car.',
            readOnly: true,
            inputSchema: { type: 'object', properties: { session_id: idProp('Session id from list_sessions') }, required: ['session_id'] },
            run: args => {
                const { session, laps, reference, note } = data.session(int(args, 'session_id'))
                return json({
                    session: sessionSummary(session),
                    note: note || null,
                    reference: reference && { lap_id: reference.lapId, session_id: reference.sessionId, time: formatLapTime(reference.lapTimeMs), track: reference.track, car: reference.car },
                    laps: laps.map(l => compact({
                        lap_id: l.id,
                        number: l.lapNumber,
                        kind: lapKind(l, laps, session),
                        time: l.kind === 'lap' && l.lapTimeMs !== null ? formatLapTime(l.lapTimeMs) : null,
                        duration_s: l.kind === 'lap' ? null : r1(l.endTs - l.startTs),
                        sectors_ms: l.sectorMs.some(s => s !== null) ? l.sectorMs : null,
                        valid: l.kind === 'lap' ? l.isValid : null,
                        in_pits: l.inPits || null,
                        is_reference: l.isReference || null,
                        note: l.note,
                    })),
                })
            },
        },
        {
            name: 'analyse_lap',
            title: 'Analyse lap',
            description: 'Corner-by-corner analysis of one lap or stage run: brake point, pressure and build-up, coasting, slowest point, throttle application, wheelspin / TC, lock-ups / ABS, countersteer, gear and engine speed (rpm at the slowest point and one gear up / down, exit acceleration), exit speed — against a reference lap with the time lost per corner phase, plus computed findings (including gear choice). Also the gearbox the lap shows (km/h per 1000 rpm per gear, shift point). Corners are sorted by time lost (most expensive first).',
            readOnly: true,
            inputSchema: {
                type: 'object',
                properties: {
                    lap_id: idProp('Lap id from get_session'),
                    reference_lap_id: idProp('Lap to compare with (same track). Default: the best valid lap of the same track and car; 0 = no comparison.'),
                    all_corners: { type: 'boolean', description: `Show every corner in full (default: the ${DETAIL_CORNERS} most relevant, the rest as a short list)` },
                },
                required: ['lap_id'],
            },
            run: async args => {
                const lapId = int(args, 'lap_id')
                const refArg = int(args, 'reference_lap_id', true)
                const c = await data.compare(lapId, refArg ?? null)
                const lapRow = data.lapRow(lapId)
                const refRow = c.ref ? data.lapRow(c.ref.lapId) : null
                const hasRef = c.ref !== null
                const relevance = (k: CornerReport) => hasRef
                    ? (k.loss?.totalMs ?? 0)
                    : k.findings.reduce((s, f) => s + (f.severity === 'high' ? 3 : f.severity === 'medium' ? 2 : 1), 0)
                const sorted = [...c.coaching.corners].sort((a, b) => relevance(b) - relevance(a) || a.corner - b.corner)
                const all = args['all_corners'] === true || args['all_corners'] === 'true'
                const detailed = all ? sorted : sorted.filter((k, i) => i < DETAIL_CORNERS || k.findings.some(f => f.severity === 'high'))
                const rest = sorted.filter(k => !detailed.includes(k))
                const sectorGaps = c.ref && c.lap.sectorMs.length === c.ref.sectorMs.length
                    ? c.lap.sectorMs.map((s, i) => (s !== null && c.ref!.sectorMs[i] != null ? s - c.ref!.sectorMs[i]! : null))
                    : null
                return json(compact({
                    lap: lapSummary(c.lap, lapRow),
                    reference: c.ref && refRow ? compact({
                        ...lapSummary(c.ref, refRow),
                        chosen: c.referenceReason === 'best-other-lap'
                            ? 'best other valid lap of this track and car (the analysed lap is itself the fastest: findings show corners where the other lap was still better)'
                            : c.referenceReason === 'track-reference' ? 'reference lap (best valid lap) of this track and car' : 'requested',
                        driver: c.refSource?.session.origin === 'import' ? c.refSource.session.driver : null,
                        car: c.ref.car !== c.lap.car ? c.ref.car : null,
                    }) : null,
                    no_reference: hasRef ? null : (refArg === 0
                        ? 'Comparison switched off: only absolute findings.'
                        : 'No other valid lap of this track and car yet: only absolute findings. A second lap or an imported faster lap (.rlap) enables comparisons.'),
                    gap: c.coaching.gapMs === null ? null : formatDelta(c.coaching.gapMs),
                    sector_gaps_ms: sectorGaps,
                    traction_data: c.coaching.traction ? TRACTION_TEXT[c.coaching.traction] : 'none recorded',
                    gearbox: c.coaching.gears ? compact({
                        shift_rpm: r0(c.coaching.gears.shiftRpm),
                        max_rpm: r0(c.coaching.gears.maxRpm),
                        kmh_per_1000rpm: Object.fromEntries(Object.entries(c.coaching.gears.kmhPer1000).map(([g, v]) => [g, r1(v)])),
                    }) : null,
                    driver_aids: c.aids.tcLevel !== null || c.aids.absLevel !== null ? compact({ tc_level: r1(c.aids.tcLevel), abs_level: r1(c.aids.absLevel) }) : null,
                    corner_count: c.coaching.corners.length,
                    corners: detailed.map(cornerJson),
                    other_corners: rest.length ? rest.map(k => compact({ corner: k.corner, label: k.label, time_lost_ms: r0(k.loss?.totalMs), findings: k.findings.length || null })) : null,
                }))
            },
        },
        {
            name: 'corner_detail',
            title: 'Corner detail',
            description: 'Speed, throttle, brake, steering, gear and rpm through one corner every few metres as CSV — the reference first, then the lap — plus the time delta and wheelspin / lock-up (or TC / ABS) of the lap.',
            readOnly: true,
            inputSchema: {
                type: 'object',
                properties: {
                    lap_id: idProp('Lap id'),
                    corner: idProp('Corner number as in analyse_lap'),
                    reference_lap_id: idProp('Default: as analyse_lap; 0 = none'),
                    step_m: { type: 'number', description: 'Spacing of the rows in m (default 5, min 2)' },
                },
                required: ['lap_id', 'corner'],
            },
            run: async args => {
                const lapId = int(args, 'lap_id')
                const corner = int(args, 'corner')
                const c = await data.compare(lapId, int(args, 'reference_lap_id', true) ?? null)
                const base = c.ref ?? c.lap
                const k = base.corners.findIndex(x => x.number === corner)
                if (k < 0) throw new Error(`Corner ${corner} not found (the lap has ${base.corners.length} corners)`)
                const bc = base.corners[k]!
                const report = c.coaching.corners.find(x => x.corner === corner)
                const starts = [bc.brakeM ?? bc.entryM, report?.lap?.brakeM ?? bc.entryM, bc.entryM]
                const ends = [bc.exitM, report?.lap?.exitM ?? bc.exitM, report?.lap?.throttleM ?? bc.exitM]
                const fromM = Math.max(0, Math.min(...starts) - 40)
                const toM = Math.min((base.distM.length - 1) * base.stepM, Math.max(...ends) + 60)
                const stepM = Math.max(2, num(args, 'step_m') ?? 5)
                const laps = c.ref ? [{ label: 'ref', lap: c.ref }, { label: 'lap', lap: c.lap }] : [{ label: 'lap', lap: c.lap }]
                const t = c.lapTraction
                const rpm = rpmOf(c.lap)
                const extraHeader = [...(rpm ? ['lap_rpm'] : []), ...(c.lap.deltaMs ? ['delta_ms'] : []), ...(t ? [t.source === 'lmu-aids' ? 'tc_active' : 'wheelspin', t.source === 'lmu-aids' ? 'abs_active' : 'lock'] : [])]
                const csv = traceCsv(laps, fromM, toM, stepM, (l, i) => {
                    const ok = i >= 0 && i < l.distM.length
                    const out: (number | null)[] = []
                    if (rpm) out.push(ok && i < rpm.length ? r0(rpm[i]!) : null)
                    if (l.deltaMs) out.push(ok && i < l.deltaMs.length ? r0(l.deltaMs[i]!) : null)
                    if (t) out.push(ok ? r1(t.spin[i]!) : null, ok ? r1(t.lock[i]!) : null)
                    return out
                }, extraHeader)
                return `${json(compact({ corner, label: (bc.isLeft ? 'L' : 'R'), from_m: r0(fromM), to_m: r0(toM), summary: report ? cornerJson(report) : null }))}\n\n${csv}`
            },
        },
        {
            name: 'session_overview',
            title: 'Session overview',
            description: 'Lap times, best and theoretical best sectors, and per corner segment: the best time and which lap set it, the mean, the spread over the laps, and the spread of brake points and minimum speeds — where the driver is inconsistent and what the best laps did.',
            readOnly: true,
            inputSchema: { type: 'object', properties: { session_id: idProp('Session id') }, required: ['session_id'] },
            run: async args => {
                const o = await data.overview(int(args, 'session_id'))
                const timed = o.laps.filter(l => l.kind === 'lap' && l.lapTimeMs !== null)
                const valid = timed.filter(l => l.isValid)
                const best = [...(valid.length ? valid : timed)].sort((a, b) => a.lapTimeMs! - b.lapTimeMs!)[0]
                const nSectors = Math.max(0, ...valid.map(l => l.sectorMs.length))
                const bestSectors = Array.from({ length: nSectors }, (_, i) => {
                    const v = valid.map(l => l.sectorMs[i]).filter((s): s is number => s != null)
                    return v.length ? Math.min(...v) : null
                })
                const numberOf = new Map(o.laps.map(l => [l.id, l.lapNumber]))
                const segs = o.consistency?.segments ?? []
                return json(compact({
                    session: sessionSummary(o.session),
                    laps: timed.map(l => compact({
                        lap_id: l.id,
                        number: l.lapNumber,
                        time: formatLapTime(l.lapTimeMs),
                        gap_to_best: best && best.lapTimeMs !== null ? formatDelta(l.lapTimeMs! - best.lapTimeMs) : null,
                        valid: l.isValid,
                        in_pits: l.inPits || null,
                        sectors_ms: l.sectorMs.some(s => s !== null) ? l.sectorMs : null,
                        note: l.note,
                    })),
                    best_sectors_ms: bestSectors.some(s => s !== null) ? bestSectors : null,
                    theoretical_best: bestSectors.length && bestSectors.every(s => s !== null) ? formatLapTime(bestSectors.reduce((a, b) => a! + b!, 0)) : null,
                    analysed_laps: o.analysed.length ? o.analysed.map(l => l.lapNumber) : null,
                    optimal_from_corners: o.consistency ? formatLapTime(o.consistency.optimalMs) : null,
                    corner_segments: segs.length ? [...segs].sort((a, b) => b.sdMs - a.sdMs).map(s => compact({
                        corner: s.corner || null,
                        label: s.label,
                        from_m: r0(s.fromM),
                        to_m: r0(s.toM),
                        best_ms: r0(s.bestMs),
                        best_lap: numberOf.get(s.bestLapId),
                        mean_ms: r0(s.meanMs),
                        spread_ms: r0(s.sdMs),
                        brake_point_spread_m: r1(s.brakePointSdM),
                        min_speed_spread_kmh: r1(s.minSpeedSdKmh),
                    })) : null,
                    hint: o.analysed.length ? 'corner_segments: sorted by spread (sd over the laps), most inconsistent first; each runs from a corner\'s brake point to the next one\'s.' : 'Fewer than two complete laps: no consistency analysis.',
                }))
            },
        },
        {
            name: 'get_channel',
            title: 'Get channel',
            description: 'Any recorded channel of a lap on the distance grid as CSV (e.g. "Engine RPM", "Tyre Temp", "TyresTempCentre", "Susp Travel", "TC", "ABS"). Without `channel` it lists the channels available.',
            readOnly: true,
            inputSchema: {
                type: 'object',
                properties: {
                    lap_id: idProp('Lap id'),
                    channel: { type: 'string', description: 'Channel name exactly as listed' },
                    from_m: { type: 'number', description: 'Start, m (default 0)' },
                    to_m: { type: 'number', description: 'End, m (default: end of lap)' },
                    step_m: { type: 'number', description: 'Spacing in m (default 10, min 2; at most 600 rows)' },
                },
                required: ['lap_id'],
            },
            run: async args => {
                const lapId = int(args, 'lap_id')
                const channel = str(args, 'channel')
                const c = await data.compare(lapId, 0, channel ? [channel] : [])
                if (!channel) {
                    return json({
                        channels: c.channels.map(ch => `${ch.name}${ch.unit ? ` [${ch.unit}]` : ''}${ch.wheels ? ' (per wheel)' : ''}`),
                        events: c.lapSource.session.game === 'lmu' ? 'Single-value event tables can be read too, e.g. TC, ABS, TCLevel, ABSLevel, Gear (0/1 for booleans).' : null,
                    })
                }
                const arrays = c.lap.extra[channel]
                if (!arrays) throw new Error(`Channel "${channel}" is not in this recording. Call get_channel without a channel for the list.`)
                const end = (c.lap.distM.length - 1) * c.lap.stepM
                const fromM = Math.max(0, num(args, 'from_m') ?? 0)
                const toM = Math.min(end, num(args, 'to_m') ?? end)
                if (toM <= fromM) throw new Error(`Empty range (the lap is ${Math.round(end)} m long)`)
                const step = Math.max(2, num(args, 'step_m') ?? 10, (toM - fromM) / MAX_TRACE_POINTS)
                const names = arrays.length === 4 ? ['FL', 'FR', 'RL', 'RR'] : ['value']
                const rows = [['dist_m', 'kmh', ...names].join(',')]
                for (let m = fromM; m <= toM + 1e-6; m += step) {
                    const i = Math.min(c.lap.distM.length - 1, Math.round(m / c.lap.stepM))
                    rows.push([Math.round(m), r0(c.lap.speed[i]!), ...arrays.map(a => r2(a[i]!))].join(','))
                }
                return `${channel}\n${rows.join('\n')}`
            },
        },
        {
            name: 'get_setup',
            title: 'Get car setup',
            description: 'The car setup stored in a session\'s recording (LMU only: every setting as shown in the garage).',
            readOnly: true,
            inputSchema: { type: 'object', properties: { session_id: idProp('Session id') }, required: ['session_id'] },
            run: args => {
                const setup = data.setup(int(args, 'session_id'))
                if (!setup) return 'This recording has no car setup (only LMU stores one).'
                return json(setup.map(e => ({ setting: e.key, value: e.text })))
            },
        },
        {
            name: 'get_session_result',
            title: 'Get session result',
            description: "LMU only: the official result of the session from LMU's result log — start and finishing position (overall and in class), the user's position, time, pit stops, compound and tyre wear per lap, the field's best laps, and every incident of the user (contacts with other cars or objects, penalties with reason, track-limit warnings, damage) with the time in the session, the lap id, the distance and corner on the lap, and the places lost (position at the end of the previous lap vs the end of the next lap). Positions come from LMU; the corner from the lap's analysis.",
            readOnly: true,
            inputSchema: { type: 'object', properties: { session_id: idProp('Session id from list_sessions (an LMU session)') }, required: ['session_id'] },
            run: async args => {
                const res = await data.sessionResult(int(args, 'session_id'))
                if (!res) return 'No LMU result log matches this session (only LMU writes them; they appear in Rays Engineer once LMU has written UserData\\Log\\Results for the session).'
                const { detail: { result: r }, findings } = res
                const me = r.player
                return json(compact({
                    session_type: r.sessionType,
                    online: r.online,
                    event: r.trackEvent,
                    drivers: r.drivers.length,
                    note: me ? null : 'The user is not in this result log (name differs).',
                    user: me && compact({
                        car: me.carType, car_class: me.carClass, grid: me.gridPos, position: me.position,
                        class_grid: me.classGridPos, class_position: me.classPosition,
                        class_size: r.drivers.filter(d => d.carClass === me.carClass).length,
                        status: me.finishStatus, dnf_reason: me.dnfReason, pit_stops: me.pitstops,
                        best: formatLapTime(me.bestLapMs),
                        laps: me.laps.map(l => compact({
                            n: l.num, p: l.position, time: l.timeMs !== null ? formatLapTime(l.timeMs) : null, pit: l.pit || null,
                            compound: l.compound, wear: l.wear?.map(w => r2(w)), fuel: r2(l.fuel), energy: r2(l.energy),
                        })),
                    }),
                    field_best: formatLapTime(r.fieldBestMs),
                    class_best: r.classBestMs !== r.fieldBestMs ? formatLapTime(r.classBestMs) : null,
                    top: r.drivers.slice(0, 5).map(d => compact({ p: d.position, name: d.name, car: d.carType, class: d.carClass, best: formatLapTime(d.bestLapMs) })),
                    incidents: findings.map(f => compact({
                        type: f.type, session_time_s: r1(f.et), lap: f.logLap, lap_id: f.lapId, s_into_lap: f.secondsIntoLap,
                        distance_m: f.distanceM, corner: f.corner, other: f.other, impact: r0(f.impact), detail: f.detail,
                        position_before: f.positionBefore, position_after: f.positionAfter, places_lost: f.placesLost,
                    })),
                }))
            },
        },
        {
            name: 'set_lap_note',
            title: 'Save lap note',
            description: `Saves a note on a lap or stage run; Rays Engineer shows it as one line next to the lap (the full text on hover), so keep it short: the 2–3 key actions, e.g. "Claude: T1 brake 15 m later · T4 throttle earlier, less TC". Appends to the existing note by default; at most ${LAP_NOTE_MAX} characters in total.`,
            readOnly: false,
            inputSchema: {
                type: 'object',
                properties: {
                    lap_id: idProp('Lap id'),
                    text: { type: 'string', description: 'Note text (plain text)' },
                    mode: { type: 'string', enum: ['append', 'replace'], description: 'append (default) keeps the user\'s note; replace only when the user asks' },
                },
                required: ['lap_id', 'text'],
            },
            run: args => {
                const text = str(args, 'text')
                if (!text?.trim()) throw new Error('text is empty')
                const body = data.setLapNote(int(args, 'lap_id'), text, args['mode'] === 'replace' ? 'replace' : 'append')
                return `Saved. The lap note now reads:\n${body}`
            },
        },
        {
            name: 'set_session_note',
            title: 'Save session note',
            description: 'Saves the note of a session (e.g. a debrief and the plan for the next session). Appends to the existing note by default.',
            readOnly: false,
            inputSchema: {
                type: 'object',
                properties: {
                    session_id: idProp('Session id'),
                    text: { type: 'string', description: 'Note text (plain text)' },
                    mode: { type: 'string', enum: ['append', 'replace'], description: 'append (default) keeps the user\'s note; replace only when the user asks' },
                },
                required: ['session_id', 'text'],
            },
            run: args => {
                const text = str(args, 'text')
                if (!text?.trim()) throw new Error('text is empty')
                const body = data.setSessionNote(int(args, 'session_id'), text, args['mode'] === 'replace' ? 'replace' : 'append')
                return `Saved. The session note now has ${body.length} characters.`
            },
        },
    ]
}
