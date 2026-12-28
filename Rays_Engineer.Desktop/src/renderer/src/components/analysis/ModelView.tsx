import clsx from 'clsx'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { useAnalysisStore, type CursorSource } from '../../lib/analysisStore'
import { bestAngle, drawModel, nearestPoint, placeLabels, pointAt, project, type ModelShape } from '../../lib/model'
import { useChartPalette } from '../../lib/theme'
import { useSize } from '../../lib/useSize'

export interface ModelLabel {
    key: number
    /** Lap distance of the point it names. */
    m: number
    text: string
    /** Second part in the colour of its sign, e.g. "+0.871". */
    value?: string
    tone?: 'loss' | 'gain'
    /** Second line, for a call-out; the label then gets a dot on the plate. */
    sub?: string
    strong?: boolean
    priority: number
    title?: string
    onClick?: () => void
}

interface Props {
    shape: ModelShape
    /** Decides the viewing angle; stays the same while the shown lap changes, so the track does not jump. */
    angleShape?: ModelShape
    labels: ModelLabel[]
    source: CursorSource
    ariaLabel: string
    /** Marks the charts' zoomed range on the track. */
    showZoom?: boolean
    onPick?: (m: number) => void
    children?: ReactNode
}

const HOVER_PX = 30
const DRAG_PX = 4
const KEY_TURN = Math.PI / 24

/** The track (or a part of it) as a model: hover moves the shared cursor, dragging turns it, a click picks a place. */
export default function ModelView({ shape, angleShape, labels, source, ariaLabel, showZoom = false, onPick, children }: Props) {
    const holder = useRef<HTMLDivElement>(null)
    const canvas = useRef<HTMLCanvasElement>(null)
    const size = useSize(holder)
    const palette = useChartPalette()
    const zoom = useAnalysisStore(s => (showZoom ? s.zoom : null))
    const [turn, setTurn] = useState(0)
    const drag = useRef<{ x: number; turn: number; moved: boolean } | null>(null)
    const [dragging, setDragging] = useState(false)

    const basis = angleShape ?? shape
    // Roughly the same proportions keep the angle, so resizing a pane does not spin the track.
    const aspect = size ? Math.round(Math.log2(size.w / size.h) * 2) : null
    const base = useMemo(() => (aspect === null ? 0 : bestAngle(basis, { w: 560 * Math.pow(2, aspect / 2), h: 560 })), [basis, aspect])
    useEffect(() => setTurn(0), [basis])
    const projection = useMemo(() => (size && shape.points.length > 1 ? project(shape, size, base + turn) : null), [shape, size, base, turn])

    useEffect(() => {
        const el = canvas.current
        if (!el || !size || !projection) return
        const dpr = window.devicePixelRatio || 1
        el.width = Math.round(size.w * dpr)
        el.height = Math.round(size.h * dpr)
        const ctx = el.getContext('2d')!
        ctx.scale(dpr, dpr)
        ctx.clearRect(0, 0, size.w, size.h)
        drawModel(ctx, projection, shape, palette.model, zoom)
    }, [projection, shape, size, palette, zoom])

    const placed = useMemo(() => {
        if (!projection || !size) return []
        const boxes = labels.flatMap(l => {
            const p = pointAt(projection, l.m)
            if (!p) return []
            const w = l.text.length * (l.strong ? 10 : 8) + (l.value ? l.value.length * 9 + 8 : 0) + 4
            if (l.sub) return [{ key: l.key, x: p.wx, y: p.wy - p.z, w: Math.max(w, l.sub.length * 7.4 + 8), h: 44, priority: l.priority }]
            return [{ key: l.key, x: p.wx, y: p.wy - p.z, w, h: l.strong ? 22 : 18, priority: l.priority }]
        })
        return placeLabels(boxes, size, projection).map(b => ({ ...b, label: labels.find(l => l.key === b.key)! }))
    }, [projection, labels, size])

    function locate(e: PointerEvent<HTMLElement>) {
        if (!projection || !holder.current) return null
        const r = holder.current.getBoundingClientRect()
        return nearestPoint(projection, e.clientX - r.left, e.clientY - r.top, HOVER_PX)
    }

    function onMove(e: PointerEvent<HTMLCanvasElement>) {
        const d = drag.current
        if (d) {
            const dx = e.clientX - d.x
            if (!d.moved && Math.abs(dx) < DRAG_PX) return
            d.moved = true
            setDragging(true)
            setTurn(d.turn + dx * 0.007)
            return
        }
        const p = locate(e)
        const { setCursor, cursorSource } = useAnalysisStore.getState()
        if (p) setCursor(p.m, source)
        else if (cursorSource === source) setCursor(null, source)
    }

    function onUp(e: PointerEvent<HTMLCanvasElement>) {
        const d = drag.current
        drag.current = null
        setDragging(false)
        if (!d || d.moved) return
        const p = locate(e)
        if (p) onPick?.(p.m)
    }

    function onLeave() {
        const { setCursor, cursorSource } = useAnalysisStore.getState()
        if (cursorSource === source) setCursor(null, source)
    }

    function onKey(e: KeyboardEvent) {
        const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key]
        if (!step) return
        e.preventDefault()
        setTurn(t => t + step * KEY_TURN)
    }

    return (
        <div ref={holder} className="relative h-full min-h-0 w-full overflow-hidden">
            <canvas ref={canvas} tabIndex={0} role="img" aria-label={`${ariaLabel}. Arrow keys turn it.`} title="Drag to turn"
                className={clsx('absolute inset-0 block h-full w-full touch-none focus-visible:outline-offset-[-2px]', dragging ? 'cursor-grabbing' : 'cursor-pointer')}
                onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, turn, moved: false } }}
                onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => { drag.current = null; setDragging(false) }}
                onPointerLeave={onLeave} onKeyDown={onKey} />
            <svg className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden>
                {placed.map(b => <line key={b.key} x1={b.x} x2={b.x} y1={b.y} y2={b.top + 2} className="stroke-fg" strokeWidth={1.2} />)}
                {projection && <CursorDot at={m => pointAt(projection, m)} />}
            </svg>
            {placed.map(({ key, left, top, label: l }) => {
                if (l.sub) {
                    return (
                        <span key={key} className="num pointer-events-none absolute -ml-1 whitespace-nowrap rounded bg-panel/90 px-1 leading-tight" style={{ left, top }}>
                            <span className="block text-[15px] font-semibold text-fg-strong">{l.text}</span>
                            <span className="block text-xs text-fg-muted">{l.sub}</span>
                        </span>
                    )
                }
                const body = (
                    <>
                        <span className={l.strong ? 'num text-[15px] font-semibold text-fg-strong' : 'num text-xs font-medium text-fg-muted'}>{l.text}</span>
                        {l.value && <span className={clsx('num text-[15px] font-medium', l.tone === 'gain' ? 'text-gain-fg' : 'text-loss-fg')}>{l.value}</span>}
                    </>
                )
                const cls = 'absolute -ml-1 flex items-baseline gap-2 whitespace-nowrap rounded bg-panel/80 px-1 py-0.5 leading-none'
                return l.onClick
                    ? <button key={key} type="button" title={l.title} onClick={l.onClick} className={clsx(cls, 'underline-offset-4 hover:underline')} style={{ left, top }}>{body}</button>
                    : <span key={key} title={l.title} className={cls} style={{ left, top }}>{body}</span>
            })}
            {children}
        </div>
    )
}

function CursorDot({ at }: { at: (m: number) => { wx: number; wy: number; z: number } | null }) {
    const m = useAnalysisStore(s => s.cursorM)
    const p = m === null ? null : at(m)
    if (!p) return null
    return (
        <g>
            <line x1={p.wx} x2={p.wx} y1={p.wy} y2={p.wy - p.z} className="stroke-fg-strong" strokeWidth={1.5} />
            <circle cx={p.wx} cy={p.wy - p.z} r={6.5} className="fill-fg-strong stroke-raised" strokeWidth={2.5} />
        </g>
    )
}
