import type { ModelColors, WallColors } from './theme'

/**
 * The track as a tilted model: a plate along the driven line with walls standing on it. Pure geometry
 * (tested) plus the canvas drawing; `components/analysis/ModelView.tsx` adds labels, hover and rotation.
 */

/** One point of the model, in lap order. */
export interface ModelPoint {
    /** Lap distance, m. */
    m: number
    /** Centre of the plate (east, north), m. */
    x: number
    y: number
    /** Foot of the wall; the plate's centre unless a lap's own line is shown. */
    wx: number
    wy: number
    /** Wall height as a share of the highest possible wall; positive = time lost, negative = gained, 0 = none. */
    wall: number
}

export interface ModelShape {
    points: ModelPoint[]
    /** The line returns to its start (a circuit). */
    closed: boolean
    /** Real width of the plate, m; null = a fixed width on screen. */
    plateM: number | null
    /** Pit lane beside the track, as [x0, y0, x1, y1, …]. */
    pit?: Float32Array
    /** The whole official centre line (closed), drawn under the plate where the lap covers only part of it. */
    circuit?: Float32Array
    /** Dots along the plate's centre, where the reference lap drove. */
    dotted?: boolean
}

export interface Size {
    w: number
    h: number
}

/** A projected point in canvas px: plate centre, wall foot, wall height and the direction across the plate. */
export interface ProjectedPoint {
    m: number
    x: number
    y: number
    wx: number
    wy: number
    /** Wall height, px (always positive). */
    z: number
    /** Unit vector across the plate on screen (before the tilt shortens it). */
    nx: number
    ny: number
    /** Distance from the viewer, for painting far to near. */
    depth: number
}

export interface Projection {
    points: ProjectedPoint[]
    closed: boolean
    /** Half the plate's width, px. */
    halfPlate: number
    scale: number
    pit: [number, number][]
    circuit: [number, number][]
}

/** Vertical shortening of the ground: 1 = straight from above. */
export const TILT = 0.58
const PAD = { left: 36, right: 64, top: 46, bottom: 58 }

/** Room around the model; less in a narrow pane, where the track needs the space. */
function padding({ w, h }: Size): typeof PAD {
    const k = Math.max(0.35, Math.min(1, w / 900, h / 560))
    return { left: PAD.left * k, right: PAD.right * k, top: Math.max(30, PAD.top * k), bottom: PAD.bottom * k }
}

/** Height of a full wall for a drawing of this size, px. */
export function wallHeight({ w, h }: Size): number {
    return Math.max(36, Math.min(170, h * 0.3, w * 0.22))
}

/**
 * Wall shape of one corner: rises from the corner's start to its slowest point and runs out along the
 * following straight, where the lost time keeps growing. `t` is the share of the full height at `m`.
 */
export function wallProfile(m: number, startM: number, apexM: number, endM: number): number {
    if (m <= startM || m >= endM) return 0
    if (m < apexM) {
        const t = (m - startM) / Math.max(1, apexM - startM)
        return t * t * (3 - 2 * t)
    }
    return Math.pow((endM - m) / Math.max(1, endM - apexM), 1.7)
}

/** Below this, the largest loss does not fill the full wall height: small differences stay small walls. */
export const FULL_WALL_MS = 250

export interface CornerWall {
    startM: number
    apexM: number
    /** Start of the next corner. */
    nextM: number
    lossMs: number
}

/** Wall share (−1…1) at a distance, from the time every corner costs. */
export function cornerWallAt(walls: readonly CornerWall[], m: number, maxLossMs: number, tailM: number): number {
    let v = 0
    for (const c of walls) {
        const share = wallProfile(m, c.startM - 20, c.apexM, Math.min(c.nextM, c.apexM + tailM)) * (c.lossMs / Math.max(FULL_WALL_MS, maxLossMs))
        if (Math.abs(share) > Math.abs(v)) v = share
    }
    return Math.max(-1, Math.min(1, v))
}

/** The nearest place on a closed line (x, y pairs); the point itself when the line is farther away than `maxM`. */
export function snapTo(line: Float32Array, x: number, y: number, maxM: number): [number, number] {
    const n = line.length / 2
    let best: [number, number] = [x, y]
    let bestD = maxM
    for (let j = 0; j < n; j++) {
        const k = (j + 1) % n
        const ax = line[2 * j]!, ay = line[2 * j + 1]!
        const dx = line[2 * k]! - ax, dy = line[2 * k + 1]! - ay
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)))
        const d = Math.hypot(ax + t * dx - x, ay + t * dy - y)
        if (d < bestD) { bestD = d; best = [ax + t * dx, ay + t * dy] }
    }
    return best
}

function rotated(p: { x: number; y: number }, cos: number, sin: number): [number, number] {
    return [p.x * cos - p.y * sin, p.x * sin + p.y * cos]
}

/** Scale and offset that fit plate and walls into the drawing at an angle (radians). */
function fit(shape: ModelShape, size: Size, angle: number): { scale: number; ox: number; oy: number; u0: number; v1: number } {
    const cos = Math.cos(angle), sin = Math.sin(angle)
    const H = wallHeight(size)
    const pad = padding(size)
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity
    const uv = shape.points.map(p => {
        const [u, v] = rotated(p, cos, sin)
        u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v)
        return v
    })
    const line = shape.circuit
    for (let k = 0; line && k + 1 < line.length; k += 2) {
        const [u, v] = rotated({ x: line[k]!, y: line[k + 1]! }, cos, sin)
        u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v)
    }
    const availW = Math.max(40, size.w - pad.left - pad.right)
    const availH = Math.max(40, size.h - pad.top - pad.bottom)
    let scale = Math.min(availW / Math.max(1, u1 - u0), availH / Math.max(1, (v1 - v0) * TILT))
    // Walls at the far side stick out at the top: shrink until they fit too.
    let top = 0
    for (let k = 0; k < 6; k++) {
        top = 0
        for (let i = 0; i < uv.length; i++) top = Math.min(top, (v1 - uv[i]!) * scale * TILT - Math.abs(shape.points[i]!.wall) * H)
        const height = (v1 - v0) * scale * TILT - top
        if (height <= availH + 0.5) break
        scale *= Math.max(0.5, (availH + top) / Math.max(1, height + top))
    }
    const height = (v1 - v0) * scale * TILT - top
    return { scale, u0, v1, ox: pad.left + (availW - (u1 - u0) * scale) / 2, oy: pad.top + (availH - height) / 2 - top }
}

/**
 * The angle that shows the model largest while its walls face the viewer and hide little of the track
 * behind them: a wall running away from the viewer is seen on its edge and says nothing.
 */
export function bestAngle(shape: ModelShape, size: Size): number {
    const step = Math.max(1, Math.floor(shape.points.length / 240))
    const coarse: ModelShape = { ...shape, points: shape.points.filter((_, i) => i % step === 0) }
    let best = 0
    let bestScore = -Infinity
    for (let deg = 0; deg < 360; deg += 6) {
        const angle = (deg * Math.PI) / 180
        const cos = Math.cos(angle), sin = Math.sin(angle)
        let facing = 0
        let weight = 0
        for (let i = 1; i < coarse.points.length; i++) {
            const a = coarse.points[i - 1]!, b = coarse.points[i]!
            const w = Math.abs(b.wall)
            if (w < 0.05) continue
            const [du, dv] = rotated({ x: b.x - a.x, y: b.y - a.y }, cos, sin)
            facing += w * (Math.abs(du) / (Math.hypot(du, dv) || 1))
            weight += w
        }
        // A single corner reads from left to right, as it is driven.
        const first = coarse.points[0]!, last = coarse.points[coarse.points.length - 1]!
        const forward = shape.closed || rotated(last, cos, sin)[0] >= rotated(first, cos, sin)[0] ? 1 : 0.7
        const score = fit(coarse, size, angle).scale * (weight ? 0.55 + 0.45 * (facing / weight) : 1) * Math.max(0.05, 1 - 8 * hiddenShare(coarse, size, angle)) * forward
        if (score > bestScore) { bestScore = score; best = angle }
    }
    return best
}

/** Share of the track that stands behind walls at an angle. */
function hiddenShare(shape: ModelShape, size: Size, angle: number): number {
    const pts = project(shape, size, angle).points
    const walls = pts.filter(p => p.z > 12)
    const reach = Math.max(3, size.w / 140)
    const hidden = pts.filter(p => walls.some(w => Math.abs(w.wx - p.x) < reach && p.y < w.wy - 12 && p.y > w.wy - w.z)).length
    return hidden / Math.max(1, pts.length)
}

export function project(shape: ModelShape, size: Size, angle: number): Projection {
    const { scale, ox, oy, u0, v1 } = fit(shape, size, angle)
    const cos = Math.cos(angle), sin = Math.sin(angle)
    const H = wallHeight(size)
    const n = shape.points.length
    const at = (i: number) => (shape.closed ? shape.points[(i + n) % n]! : shape.points[Math.max(0, Math.min(n - 1, i))]!)
    const points = shape.points.map((p, i): ProjectedPoint => {
        const [u, v] = rotated(p, cos, sin)
        const [wu, wv] = rotated({ x: p.wx, y: p.wy }, cos, sin)
        const a = at(i - 1), b = at(i + 1)
        const [du, dv] = rotated({ x: b.x - a.x, y: b.y - a.y }, cos, sin)
        const len = Math.hypot(du, dv) || 1
        return {
            m: p.m,
            x: ox + (u - u0) * scale,
            y: oy + (v1 - v) * scale * TILT,
            wx: ox + (wu - u0) * scale,
            wy: oy + (v1 - wv) * scale * TILT,
            z: Math.abs(p.wall) * H,
            nx: -dv / len,
            ny: -du / len,
            depth: v,
        }
    })
    const halfPlate = shape.plateM === null
        ? Math.max(4, Math.min(13, Math.min(size.w, size.h) * 0.022))
        : Math.max(9, Math.min(34, (shape.plateM / 2) * scale))
    const screen = (line?: Float32Array) => {
        const out: [number, number][] = []
        for (let k = 0; line && k + 1 < line.length; k += 2) {
            const [u, v] = rotated({ x: line[k]!, y: line[k + 1]! }, cos, sin)
            out.push([ox + (u - u0) * scale, oy + (v1 - v) * scale * TILT])
        }
        return out
    }
    return { points, closed: shape.closed, halfPlate, scale, pit: screen(shape.pit), circuit: screen(shape.circuit) }
}

function polygon(ctx: CanvasRenderingContext2D, pts: [number, number][], fill: string) {
    ctx.beginPath()
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
    ctx.closePath()
    ctx.fillStyle = fill
    ctx.strokeStyle = fill
    ctx.fill()
    ctx.stroke()
}

/** Face colour by where the wall looks: light falls from the left. */
function face(c: WallColors, slope: number): string {
    return slope > 0.12 ? c.light : slope < -0.35 ? c.dark : c.mid
}

/** Draws plate, shadow and walls, far parts first. `signs` gives loss (1) or gain (−1) per point. */
export function drawModel(ctx: CanvasRenderingContext2D, p: Projection, shape: ModelShape, colors: ModelColors, zoom: { min: number; max: number } | null = null): void {
    const pts = p.points
    const n = pts.length
    if (n < 2) return
    const last = p.closed ? n : n - 1
    const thickness = Math.max(4, p.halfPlate * 0.85)

    const centre = () => {
        ctx.beginPath()
        pts.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)))
        if (p.closed) ctx.closePath()
    }
    ctx.save()
    ctx.lineJoin = 'round'
    ctx.strokeStyle = colors.shadow
    for (const [dx, dy, blur, alpha] of [[p.halfPlate * 1.2, p.halfPlate * 2.6, p.halfPlate, 0.5], [4, thickness * 1.3, 4, 0.4]] as const) {
        ctx.save()
        ctx.translate(dx, dy)
        ctx.filter = `blur(${blur}px)`
        ctx.globalAlpha = alpha
        ctx.lineWidth = p.halfPlate * 1.9
        centre()
        ctx.stroke()
        ctx.restore()
    }

    const band = (line: [number, number][], width: number, closed: boolean) => {
        if (line.length < 2) return
        for (const [dy, color] of [[thickness * 0.6, colors.edgeLight], [0, colors.plate]] as const) {
            ctx.strokeStyle = color
            ctx.lineWidth = width
            ctx.beginPath()
            line.forEach(([x, y], i) => (i ? ctx.lineTo(x, y + dy) : ctx.moveTo(x, y + dy)))
            if (closed) ctx.closePath()
            ctx.stroke()
        }
    }
    band(p.circuit, p.halfPlate * 1.1, true)
    band(p.pit, p.halfPlate * 0.7, false)

    const corner = (i: number, side: number, z = 0): [number, number] => {
        const q = pts[i % n]!
        return [q.x + q.nx * side * p.halfPlate, q.y + q.ny * side * p.halfPlate * TILT - z]
    }
    const order = Array.from({ length: last }, (_, i) => i).sort((a, b) => pts[b]!.depth - pts[a]!.depth)
    ctx.lineWidth = 0.8
    for (const i of order) {
        for (const side of [-1, 1]) {
            if (pts[i]!.ny * side <= 0) continue
            polygon(ctx, [corner(i, side), corner(i + 1, side), corner(i + 1, side, -thickness), corner(i, side, -thickness)], pts[i]!.nx * side > 0 ? colors.edgeDark : colors.edgeLight)
        }
    }
    if (!p.closed) {
        for (const i of [0, n - 1]) polygon(ctx, [corner(i, -1), corner(i, 1), corner(i, 1, -thickness), corner(i, -1, -thickness)], colors.edgeDark)
    }
    for (const i of order) polygon(ctx, [corner(i, -1), corner(i + 1, -1), corner(i + 1, 1), corner(i, 1)], zoom && pts[i]!.m >= zoom.min && pts[i]!.m <= zoom.max ? colors.zoom : colors.plate)
    if (shape.plateM === null) {
        // Start / finish line across the plate.
        ctx.save()
        ctx.strokeStyle = colors.start
        ctx.lineWidth = 3
        ctx.beginPath()
        ctx.moveTo(...corner(0, -1))
        ctx.lineTo(...corner(0, 1))
        ctx.stroke()
        ctx.restore()
    }

    if (shape.dotted) {
        ctx.save()
        ctx.strokeStyle = colors.shadow
        ctx.lineWidth = 2
        ctx.lineCap = 'round'
        ctx.setLineDash([0.1, 7])
        centre()
        ctx.stroke()
        ctx.restore()
    }

    /** Slope of the wall on screen over a few points, so recording noise does not stripe it. */
    const reach = Math.max(2, Math.round(14 / Math.max(0.5, Math.hypot(pts[1]!.x - pts[0]!.x, pts[1]!.y - pts[0]!.y))))
    const slopeAt = (i: number) => {
        const a = p.closed ? pts[(i - reach + n) % n]! : pts[Math.max(0, i - reach)]!
        const b = p.closed ? pts[(i + 1 + reach) % n]! : pts[Math.min(n - 1, i + 1 + reach)]!
        const dx = b.x - a.x
        return ((b.y - a.y) / (Math.abs(dx) + 0.01)) * (dx < 0 ? -1 : 1)
    }
    const top = Math.max(2.5, p.halfPlate * 0.42)
    for (const i of order) {
        const a = pts[i]!, b = pts[(i + 1) % n]!
        if (a.z < 1 && b.z < 1) continue
        const sa = shape.points[i]!.wall, sb = shape.points[(i + 1) % n]!.wall
        const c = sa + sb >= 0 ? colors.loss : colors.gain
        polygon(ctx, [[a.wx, a.wy], [b.wx, b.wy], [b.wx, b.wy - b.z], [a.wx, a.wy - a.z]], face(c, slopeAt(i)))
        ctx.save()
        ctx.strokeStyle = c.top
        ctx.lineWidth = top
        ctx.lineCap = 'round'
        ctx.beginPath()
        ctx.moveTo(a.wx, a.wy - a.z)
        ctx.lineTo(b.wx, b.wy - b.z)
        ctx.stroke()
        ctx.restore()
    }
    ctx.restore()
}

/** The projected point nearest to a position on the canvas, on the plate or anywhere on its wall; null beyond `maxPx`. */
export function nearestPoint(p: Projection, x: number, y: number, maxPx: number): ProjectedPoint | null {
    let best: ProjectedPoint | null = null
    let bestD = maxPx
    for (const q of p.points) {
        const dy = y > q.wy ? y - q.wy : y < q.wy - q.z ? q.wy - q.z - y : 0
        const d = Math.hypot(x - q.wx, dy)
        // On a wall the nearest one counts, so ties go to the part closer to the viewer.
        if (d < bestD || (d === bestD && best !== null && q.depth < best.depth)) { bestD = d; best = q }
    }
    return best
}

/** The projected point at a lap distance. */
export function pointAt(p: Projection, m: number): ProjectedPoint | null {
    const pts = p.points
    if (!pts.length || m < pts[0]!.m - 20 || m > pts[pts.length - 1]!.m + 20) return null
    let lo = 0
    let hi = pts.length - 1
    while (hi - lo > 1) {
        const mid = (lo + hi) >> 1
        if (pts[mid]!.m <= m) lo = mid
        else hi = mid
    }
    return m - pts[lo]!.m <= pts[hi]!.m - m ? pts[lo]! : pts[hi]!
}

export interface LabelBox {
    key: number
    x: number
    /** Top of the wall (or the plate) under the label. */
    y: number
    w: number
    h: number
    /** Higher goes first and always gets a place. */
    priority: number
}

export interface PlacedLabel {
    key: number
    left: number
    top: number
    /** Where the leader line starts (the wall's top) and its x. */
    x: number
    y: number
}

/** Places labels above their corner without overlaps, if possible beside the walls and the track: raises them step by step, and drops what finds no place. */
export function placeLabels(boxes: readonly LabelBox[], size: Size, drawing?: Projection): PlacedLabel[] {
    const out: (PlacedLabel & { w: number; h: number })[] = []
    const hits = (l: number, t: number, w: number, h: number) => out.some(o => l < o.left + o.w + 4 && l + w + 4 > o.left && t < o.top + o.h + 2 && t + h + 2 > o.top)
    const covers = (what: 'all' | 'walls', l: number, t: number, w: number, h: number) => !!drawing?.points.some(p =>
        p.wx > l - 3 && p.wx < l + w + 3 && (what === 'all' || p.z > 3) && t < p.wy + drawing.halfPlate && t + h > p.wy - p.z - (what === 'all' ? drawing.halfPlate : 2))
    for (const b of [...boxes].sort((a, z) => z.priority - a.priority)) {
        let placed = false
        for (const pass of drawing ? (['all', 'walls', null] as const) : ([null] as const)) {
        for (const lift of (b.h > 30 ? [48, 70, 96, 126, 160, 200] : [26, 46, 66])) {
            for (const side of [1, -1]) {
                const left = side === 1 ? b.x + 7 : b.x - 7 - b.w
                const top = b.y - lift
                if (left < 0 || left + b.w > size.w || top < 0 || top + b.h > size.h || hits(left, top, b.w, b.h) || (pass && covers(pass, left, top, b.w, b.h))) continue
                out.push({ key: b.key, left, top, x: b.x, y: b.y, w: b.w, h: b.h })
                placed = true
                break
            }
            if (placed) break
        }
        if (placed) break
        }
    }
    return out.map(({ key, left, top, x, y }) => ({ key, left, top, x, y }))
}
