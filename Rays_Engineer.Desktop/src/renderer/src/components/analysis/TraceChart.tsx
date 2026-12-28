import { useEffect, useRef } from 'react'
import uPlot from 'uplot'
import 'uplot/dist/uPlot.min.css'
import { useAnalysisStore } from '../../lib/analysisStore'
import { useChartPalette, type ChartPalette } from '../../lib/theme'

export interface TraceSeries {
    label: string
    color: string
    values: (number | null)[]
    width?: number
}

interface Props {
    title: string
    x: number[]
    series: TraceSeries[]
    height: number
    yRange?: [number, number]
    formatY?: (v: number) => string
    stepped?: boolean
    zeroLine?: boolean
    /** Distance labels; only the bottom chart shows them. */
    showX?: boolean
    /** Identifies the chart for the readout's hovered-channel column. */
    readKey?: string
    /** Dashed vertical lines at these distances (impacts), in their lap's colour. */
    markers?: { x: number; color: string }[]
}

const SYNC_KEY = 'laps'

/** True while charts show a cursor set by another view (map, corner table…), so they don't publish it back. */
let applyingExternal = false

/** Shows a cursor at distance `m` (null hides it) that came from another view. */
function showExternalCursor(u: uPlot, m: number | null) {
    const w = u.over.clientWidth
    const left = m === null ? -10 : u.valToPos(m, 'x')
    applyingExternal = true
    try {
        u.setCursor({ left: left >= 0 && left <= w ? left : -10, top: u.over.clientHeight / 2 })
    } finally {
        applyingExternal = false
    }
}
const axis = (p: ChartPalette) => ({ stroke: p.axis, grid: { stroke: p.grid, width: 1 }, ticks: { stroke: p.ticks, width: 1 }, font: '12px "Hanken Grotesk Variable", sans-serif' })

/**
 * One uPlot chart over lap distance. All charts share cursor (uPlot sync) and
 * zoom (analysis store), so scrubbing one moves the others, the map and the readout.
 */
export default function TraceChart({ title, x, series, height, yRange, formatY, stepped, zeroLine, showX, readKey, markers }: Props) {
    const holder = useRef<HTMLDivElement>(null)
    const plot = useRef<uPlot | null>(null)
    const zoom = useAnalysisStore(s => s.zoom)
    const palette = useChartPalette()

    useEffect(() => {
        const el = holder.current
        if (!el) return
        const { setCursor, setZoom } = useAnalysisStore.getState()
        // uPlot fits the x scale to the data while it is built; that must not clear the shared zoom.
        let built = false
        const AXIS = axis(palette)
        const paths = stepped ? uPlot.paths.stepped!({ align: 1 }) : undefined
        const opts: uPlot.Options = {
            width: el.clientWidth,
            height,
            legend: { show: false },
            cursor: {
                sync: { key: SYNC_KEY, setSeries: false },
                drag: { x: true, y: false, setScale: true },
                points: { size: 5 },
            },
            select: { show: true, left: 0, top: 0, width: 0, height: 0 },
            scales: {
                x: { time: false, min: zoom?.min, max: zoom?.max },
                y: yRange ? { range: yRange } : { auto: true },
            },
            axes: [
                showX
                    ? { ...AXIS, size: 30, values: (_u, v) => v.map(m => `${Math.round(m)} m`) }
                    : { ...AXIS, size: 6, values: (_u, v) => v.map(() => '') },
                { ...AXIS, size: 44, values: (_u, v) => v.map(n => (formatY ? formatY(n) : String(n))) },
            ],
            series: [
                {},
                ...series.map(s => ({ label: s.label, stroke: s.color, width: s.width ?? 1.25, points: { show: false }, paths, spanGaps: false })),
            ],
            hooks: {
                setCursor: [u => {
                    if (applyingExternal) return
                    const i = u.cursor.idx
                    setCursor(i == null ? null : (u.data[0][i] ?? null))
                }],
                setScale: [(u, key) => {
                    if (!built || key !== 'x') return
                    const { min, max } = u.scales.x
                    if (min == null || max == null) return
                    const full = min <= x[0]! && max >= x[x.length - 1]!
                    const cur = useAnalysisStore.getState().zoom
                    const next = full ? null : { min, max }
                    if (JSON.stringify(cur) !== JSON.stringify(next)) setZoom(next)
                }],
                ...(zeroLine || markers?.length ? {
                    draw: [(u: uPlot) => {
                        const ctx = u.ctx
                        ctx.save()
                        ctx.lineWidth = 1
                        if (zeroLine) {
                            const y = u.valToPos(0, 'y', true)
                            ctx.strokeStyle = palette.zeroLine
                            ctx.beginPath()
                            ctx.moveTo(u.bbox.left, y)
                            ctx.lineTo(u.bbox.left + u.bbox.width, y)
                            ctx.stroke()
                        }
                        ctx.setLineDash([4, 3])
                        ctx.lineWidth = 1.5
                        for (const m of markers ?? []) {
                            const px = u.valToPos(m.x, 'x', true)
                            if (px < u.bbox.left || px > u.bbox.left + u.bbox.width) continue
                            ctx.strokeStyle = m.color
                            ctx.beginPath()
                            ctx.moveTo(px, u.bbox.top)
                            ctx.lineTo(px, u.bbox.top + u.bbox.height)
                            ctx.stroke()
                        }
                        ctx.restore()
                    }],
                } : {}),
            },
        }
        const u = new uPlot(opts, [x, ...series.map(s => s.values)] as uPlot.AlignedData, el)
        plot.current = u
        built = true
        const z = useAnalysisStore.getState().zoom
        if (z) u.setScale('x', z)
        const ro = new ResizeObserver(() => u.setSize({ width: el.clientWidth, height }))
        ro.observe(el)
        const unsub = useAnalysisStore.subscribe((s, prev) => {
            if (s.cursorM === prev.cursorM && s.cursorSource === prev.cursorSource) return
            if (s.cursorSource !== 'chart') showExternalCursor(u, s.cursorM)
        })
        return () => {
            unsub()
            ro.disconnect()
            u.destroy()
            plot.current = null
        }
        // The chart is rebuilt when its data changes; zoom is applied separately below.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [x, series, height, yRange, stepped, zeroLine, showX, palette, markers])

    useEffect(() => {
        const u = plot.current
        if (!u) return
        const min = zoom?.min ?? x[0]!
        const max = zoom?.max ?? x[x.length - 1]!
        if (u.scales.x.min !== min || u.scales.x.max !== max) u.setScale('x', { min, max })
    }, [zoom, x])

    return (
        <div>
            <div className="px-1 text-sm font-semibold text-fg">{title}</div>
            {/* Keeps its height while the chart is rebuilt, or the scroll column shrinks and jumps to the top. */}
            <div ref={holder} style={{ minHeight: height }} onDoubleClick={() => useAnalysisStore.getState().setZoom(null)}
                onMouseEnter={() => useAnalysisStore.getState().setHoverChart(readKey ?? null)} />
        </div>
    )
}
