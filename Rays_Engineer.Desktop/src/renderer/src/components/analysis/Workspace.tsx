import clsx from 'clsx'
import { X } from 'lucide-react'
import { useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { DEFAULT_SPLIT, MAX_PANES, activateIn, closePane, moveTab, placeLayout, setSplit, splitAt, type DropMode, type PlacedSplit, type Rect, type Side, type ViewId, type Workspace as WorkspaceState } from '../../lib/workspace'

interface Drop {
    pane: number
    mode: DropMode
    side: Side
}

interface Props {
    ws: WorkspaceState
    onChange: (update: (ws: WorkspaceState) => WorkspaceState) => void
    label: (view: ViewId) => string
    render: (view: ViewId) => ReactNode
}

/** Within this share of a pane's width or height from an edge, a dropped tab opens a new pane. */
const EDGE = 0.28
const KEY_STEP = 0.03
/** Half the gap between panes, in px; the divider fills the gap. */
const HALF_GAP = 6

/** Absolute position of a pane: shares of the workspace, minus half a gap on every inner edge. */
function rectStyle(r: Rect): CSSProperties {
    const pos = (v: number) => `calc(${(v * 100).toFixed(3)}% + ${v > 0 ? HALF_GAP : 0}px)`
    const size = (a: number, b: number) => `calc(${((b - a) * 100).toFixed(3)}% - ${(a > 0 ? HALF_GAP : 0) + (b < 1 ? HALF_GAP : 0)}px)`
    return { left: pos(r.x0), top: pos(r.y0), width: size(r.x0, r.x1), height: size(r.y0, r.y1) }
}

function dividerStyle(s: PlacedSplit): CSSProperties {
    const at = `calc(${(s.at * 100).toFixed(3)}% - ${HALF_GAP}px)`
    const gap = `${HALF_GAP * 2}px`
    return s.dir === 'row'
        ? { ...rectStyle(s.area), left: at, width: gap }
        : { ...rectStyle(s.area), top: at, height: gap }
}

const OVERLAY: Record<Side, string> = {
    left: 'inset-y-1.5 left-1.5 w-[45%]',
    right: 'inset-y-1.5 right-1.5 w-[45%]',
    top: 'inset-x-1.5 top-1.5 h-[45%]',
    bottom: 'inset-x-1.5 bottom-1.5 h-[45%]',
}

/**
 * Analysis panes (up to four), each with its own tabs. A tab dragged onto a pane's edge opens a new
 * pane on that side of it, dropped in the middle it joins that pane; the dividers between panes can be dragged.
 */
export default function Workspace({ ws, onChange, label, render }: Props) {
    const area = useRef<HTMLDivElement>(null)
    const dragged = useRef<{ pane: number; tab: ViewId } | null>(null)
    const [drop, setDrop] = useState<Drop | null>(null)
    const [resizing, setResizing] = useState<PlacedSplit | null>(null)
    const n = ws.panes.length
    const placed = placeLayout(ws.layout)

    function onDragOver(i: number, e: DragEvent<HTMLDivElement>) {
        const d = dragged.current
        if (!d) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        const r = e.currentTarget.getBoundingClientRect()
        const fx = (e.clientX - r.left) / r.width
        const fy = (e.clientY - r.top) / r.height
        const dist: Record<Side, number> = { left: fx, right: 1 - fx, top: fy, bottom: 1 - fy }
        const side = (Object.keys(dist) as Side[]).reduce((a, b) => (dist[b] < dist[a] ? b : a))
        const canNew = n < MAX_PANES && !(d.pane === i && ws.panes[i]!.tabs.length < 2)
        const mode: DropMode = canNew && dist[side] < EDGE ? 'new' : 'tab'
        if (!drop || drop.pane !== i || drop.mode !== mode || drop.side !== side) setDrop({ pane: i, mode, side })
    }

    function onDrop(i: number, e: DragEvent<HTMLDivElement>) {
        e.preventDefault()
        const d = dragged.current
        dragged.current = null
        setDrop(null)
        if (d && drop?.pane === i) onChange(w => moveTab(w, d.pane, d.tab, i, drop.mode, drop.side))
    }

    function resizeTo(s: PlacedSplit, e: PointerEvent<HTMLButtonElement>) {
        const el = area.current
        if (resizing?.path !== s.path || !el) return
        const r = el.getBoundingClientRect()
        const f = s.dir === 'row'
            ? ((e.clientX - r.left) / r.width - s.area.x0) / (s.area.x1 - s.area.x0)
            : ((e.clientY - r.top) / r.height - s.area.y0) / (s.area.y1 - s.area.y0)
        onChange(w => setSplit(w, s.path, f))
    }

    function divider(s: PlacedSplit) {
        const row = s.dir === 'row'
        const active = resizing?.path === s.path
        return (
            <button key={`split-${s.path}`} type="button" style={dividerStyle(s)}
                aria-label={row ? 'Resize panes left and right' : 'Resize panes up and down'}
                title="Drag to resize · double-click resets · arrow keys"
                className={clsx('group absolute flex items-center justify-center touch-none focus:outline-none', row ? 'cursor-col-resize' : 'cursor-row-resize')}
                onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); setResizing(s) }}
                onPointerMove={e => resizeTo(s, e)}
                onPointerUp={() => setResizing(null)}
                onPointerCancel={() => setResizing(null)}
                onDoubleClick={() => onChange(w => setSplit(w, s.path, DEFAULT_SPLIT))}
                onKeyDown={(e: KeyboardEvent) => {
                    const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key]
                    if (!step) return
                    e.preventDefault()
                    onChange(w => setSplit(w, s.path, (splitAt(w.layout, s.path)?.f ?? DEFAULT_SPLIT) + step * KEY_STEP))
                }}>
                <span className={clsx('rounded-full transition-colors',
                    row ? 'w-0.5' : 'h-0.5',
                    active ? 'bg-accent' : 'bg-edge-strong group-hover:bg-accent group-focus-visible:bg-accent',
                    row ? (active ? 'h-full' : 'h-10 group-hover:h-full') : (active ? 'w-full' : 'w-10 group-hover:w-full'))} />
            </button>
        )
    }

    return (
        <div className={clsx('flex-1 min-h-0 flex p-3', resizing && 'select-none', resizing?.dir === 'row' && 'cursor-col-resize', resizing?.dir === 'col' && 'cursor-row-resize')}>
            <div ref={area} className="relative flex-1 min-w-0 min-h-0">
                {placed.splits.map(divider)}
                {ws.panes.map((pane, i) => (
                    <section key={i} aria-label={`Pane ${i + 1}`} style={rectStyle(placed.panes.get(i) ?? { x0: 0, y0: 0, x1: 1, y1: 1 })}
                        className="absolute flex flex-col overflow-hidden rounded-lg bg-card">
                        <div className="h-11 shrink-0 flex items-end gap-1 bg-hover px-1.5">
                            <div role="tablist" aria-label={`Pane ${i + 1} views`} className="ws-tabs flex min-w-0 gap-0.5 overflow-x-auto">
                                {pane.tabs.map(t => (
                                    <button key={t} role="tab" aria-selected={pane.active === t} draggable
                                        title="Drag onto another pane, or onto a pane edge for a new pane"
                                        onClick={() => onChange(w => activateIn(w, i, t))}
                                        onDragStart={e => {
                                            dragged.current = { pane: i, tab: t }
                                            e.dataTransfer.effectAllowed = 'move'
                                            e.dataTransfer.setData('text/plain', label(t))
                                        }}
                                        onDragEnd={() => { dragged.current = null; setDrop(null) }}
                                        className={clsx('h-9 shrink-0 whitespace-nowrap rounded-t-md px-3 text-sm transition-colors',
                                            pane.active === t ? 'bg-card font-semibold text-fg-strong' : 'text-fg-muted hover:bg-active hover:text-fg')}>
                                        {label(t)}
                                    </button>
                                ))}
                            </div>
                            {n > 1 && (
                                <button type="button" aria-label={`Close pane ${i + 1}`} title="Close pane (its tabs move to the first pane)"
                                    onClick={() => onChange(w => closePane(w, i))}
                                    className="mb-1 ml-auto flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-fg-subtle hover:bg-active hover:text-fg">
                                    <X size={14} />
                                </button>
                            )}
                        </div>
                        <div className="pane-body relative flex-1 min-h-0 flex flex-col"
                            onDragOver={e => onDragOver(i, e)}
                            onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null) && drop?.pane === i) setDrop(null) }}
                            onDrop={e => onDrop(i, e)}>
                            {render(pane.active)}
                            {drop?.pane === i && (
                                <div aria-hidden className={clsx('pointer-events-none absolute z-40 flex items-center justify-center rounded-lg border-2 border-accent bg-accent/10',
                                    drop.mode === 'new' ? OVERLAY[drop.side] : 'inset-1.5')}>
                                    <span className="rounded-lg border border-accent bg-accent-tint px-3.5 py-2 text-[13px] font-semibold text-accent">
                                        {drop.mode === 'new' ? 'New pane' : 'Add as tab'}
                                    </span>
                                </div>
                            )}
                        </div>
                    </section>
                ))}
            </div>
        </div>
    )
}
