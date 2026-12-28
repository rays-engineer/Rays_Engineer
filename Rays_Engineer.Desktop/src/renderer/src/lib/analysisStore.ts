import { create } from 'zustand'
import type { AnalysisFocus } from '@shared/results'
import type { CompareLap, ExtraChart } from './compare'

export type { ExtraChart } from './compare'

export const MAX_COMPARE = 4
export const WHEELS = ['FL', 'FR', 'RL', 'RR'] as const

const EXTRA_KEY = 'rays.analysis.extraCharts'

function loadExtra(): ExtraChart[] {
    try {
        const v = JSON.parse(localStorage.getItem(EXTRA_KEY) ?? '[]') as ExtraChart[]
        return Array.isArray(v) ? v.filter(e => typeof e.channel === 'string' && typeof e.wheel === 'number') : []
    } catch {
        return []
    }
}

function saveExtra(v: ExtraChart[]): void {
    try { localStorage.setItem(EXTRA_KEY, JSON.stringify(v)) } catch { /* storage unavailable */ }
}

/** Views that move the shared cursor. */
export type CursorSource = 'chart' | 'map' | 'corners' | 'corner map' | 'balance'

interface AnalysisState {
    /** Laps to compare; the reference is analysed first and drawn in grey. */
    lapIds: number[]
    referenceLapId: number | null
    /** Distance under the cursor (m), shared by every analysis view. */
    cursorM: number | null
    /** Which view set the cursor, so a view can tell its own hover from another pane's. */
    cursorSource: CursorSource | null
    /** Corner picked by a click (Corners, Corner map), shared by the views; null = none yet. */
    focusCorner: number | null
    /** Compared lap whose losses the track and corner models show; null = the first one. */
    shownLapId: number | null
    /** Last chart the mouse entered; the readout shows its value as an extra column. */
    hoverChart: string | null
    /** Visible distance range (m), null = whole lap. */
    zoom: { min: number; max: number } | null
    /** A moment to zoom to once the analysis has loaded (incident timeline); cleared when applied. */
    focus: AnalysisFocus | null
    /** Additional channel charts below the standard traces (remembered per user). */
    extraCharts: ExtraChart[]
    /** Laps collected for a comparison, possibly from several sessions (reference + MAX_COMPARE). */
    basket: CompareLap[]
    /** Reference picked in the basket; null = fastest lap. */
    basketRef: number | null
    setExtraCharts: (v: ExtraChart[]) => void
    select: (lapIds: number[], referenceLapId: number | null) => void
    setCursor: (m: number | null, source?: CursorSource) => void
    setFocusCorner: (n: number | null) => void
    setShownLap: (lapId: number) => void
    setHoverChart: (key: string | null) => void
    setZoom: (z: { min: number; max: number } | null) => void
    /** Opens one lap on its own, zoomed to `offsetS` seconds after its start. */
    openAt: (focus: AnalysisFocus) => void
    clearFocus: () => void
    toggleBasket: (lap: CompareLap) => void
    removeFromBasket: (lapId: number) => void
    clearBasket: () => void
    setBasketRef: (lapId: number | null) => void
    /** Forget laps and comparison basket (another game was chosen). */
    reset: () => void
}

export const useAnalysisStore = create<AnalysisState>(set => ({
    lapIds: [],
    referenceLapId: null,
    cursorM: null,
    cursorSource: null,
    focusCorner: null,
    shownLapId: null,
    hoverChart: null,
    zoom: null,
    focus: null,
    extraCharts: loadExtra(),
    basket: [],
    basketRef: null,
    setExtraCharts: v => { saveExtra(v); set({ extraCharts: v }) },
    select: (lapIds, referenceLapId) => set({ lapIds, referenceLapId, cursorM: null, cursorSource: null, focusCorner: null, shownLapId: null, hoverChart: null, zoom: null, focus: null }),
    setCursor: (m, source = 'chart') => set({ cursorM: m, cursorSource: m === null ? null : source }),
    setFocusCorner: n => set({ focusCorner: n }),
    setShownLap: lapId => set({ shownLapId: lapId }),
    setHoverChart: key => set({ hoverChart: key }),
    setZoom: z => set({ zoom: z }),
    openAt: focus => set({ lapIds: [focus.lapId], referenceLapId: focus.lapId, cursorM: null, cursorSource: null, focusCorner: null, shownLapId: null, hoverChart: null, zoom: null, focus }),
    clearFocus: () => set({ focus: null }),
    toggleBasket: lap => set(s => (s.basket.some(l => l.lapId === lap.lapId)
        ? { basket: s.basket.filter(l => l.lapId !== lap.lapId) }
        : s.basket.length < MAX_COMPARE + 1 ? { basket: [...s.basket, lap] } : {})),
    removeFromBasket: lapId => set(s => ({ basket: s.basket.filter(l => l.lapId !== lapId) })),
    clearBasket: () => set({ basket: [], basketRef: null }),
    setBasketRef: lapId => set({ basketRef: lapId }),
    reset: () => set({ lapIds: [], referenceLapId: null, cursorM: null, cursorSource: null, focusCorner: null, shownLapId: null, hoverChart: null, zoom: null, focus: null, basket: [], basketRef: null }),
}))
