import { useCallback, useEffect, useState } from 'react'

/** The analysis views; each is a tab that can sit in any pane. */
export type ViewId = 'traces' | 'track map' | 'corners' | 'corner map' | 'consistency' | 'balance' | 'setup'

export const VIEWS: readonly ViewId[] = ['traces', 'track map', 'corners', 'corner map', 'consistency', 'balance', 'setup']

export const MAX_PANES = 4
const MIN_F = 0.15
const MAX_F = 0.85
export const DEFAULT_COL = 0.62
export const DEFAULT_SPLIT = 0.5

export interface Pane {
    tabs: ViewId[]
    active: ViewId
}

/** Which edge of a pane a tab was dropped on. */
export type Side = 'left' | 'right' | 'top' | 'bottom'

/**
 * How the panes are arranged: a leaf is a pane index, a split divides its area between `a` and `b`
 * (`row` = a left | b right, `col` = a above / b below); `f` is `a`'s share.
 */
export type Layout = number | Split
export interface Split {
    dir: 'row' | 'col'
    f: number
    a: Layout
    b: Layout
}

/** Steps from the root to a split, `a`/`b` per level ('' = the root). */
export type SplitPath = string

/** Panes of the analysis page and how they are arranged. */
export interface Workspace {
    panes: Pane[]
    layout: Layout
}

export type DropMode = 'tab' | 'new'

export const clampF = (f: number) => Math.max(MIN_F, Math.min(MAX_F, f))

const clone = (ws: Workspace): Workspace => ({ layout: ws.layout, panes: ws.panes.map(p => ({ tabs: [...p.tabs], active: p.active })) })

/** Graphs on the left, map and tables on the right. */
export function defaultWorkspace(): Workspace {
    return {
        panes: [
            { tabs: ['traces'], active: 'traces' },
            { tabs: ['track map', 'corners', 'corner map', 'consistency', 'balance', 'setup'], active: 'track map' },
        ],
        layout: { dir: 'row', f: DEFAULT_COL, a: 0, b: 1 },
    }
}

export function leaves(l: Layout): number[] {
    return typeof l === 'number' ? [l] : [...leaves(l.a), ...leaves(l.b)]
}

/** Puts pane `insert` next to pane `pane`, on the given side of it. */
function splitLeaf(l: Layout, pane: number, insert: number, side: Side): Layout {
    if (typeof l === 'number') {
        if (l !== pane) return l
        const dir = side === 'left' || side === 'right' ? 'row' : 'col'
        const first = side === 'left' || side === 'top'
        return { dir, f: DEFAULT_SPLIT, a: first ? insert : l, b: first ? l : insert }
    }
    return { ...l, a: splitLeaf(l.a, pane, insert, side), b: splitLeaf(l.b, pane, insert, side) }
}

/** Removes pane `pane` (its sibling takes the space) and renumbers the panes after it. */
function removeLeaf(l: Layout, pane: number): Layout | null {
    if (typeof l === 'number') return l === pane ? null : l > pane ? l - 1 : l
    const a = removeLeaf(l.a, pane)
    const b = removeLeaf(l.b, pane)
    if (a === null) return b
    if (b === null) return a
    return { ...l, a, b }
}

/** Drops empty panes from the list and the layout. */
function dropEmpty(ws: Workspace): Workspace {
    let { panes, layout } = ws
    for (let i = panes.length - 1; i >= 0; i--) {
        if (panes[i]!.tabs.length > 0) continue
        panes = panes.filter((_, j) => j !== i)
        layout = removeLeaf(layout, i) ?? 0
    }
    return { panes, layout }
}

/**
 * Moves a tab onto another pane (`'tab'`) or into a new pane on `side` of pane `to` (`'new'`, at most
 * MAX_PANES). Empty panes disappear.
 */
export function moveTab(ws: Workspace, from: number, tab: ViewId, to: number, mode: DropMode, side: Side = 'right'): Workspace {
    const src = ws.panes[from]
    if (!src || !src.tabs.includes(tab) || !ws.panes[to]) return ws
    if (mode === 'tab') {
        if (to === from) return src.active === tab ? ws : activateIn(ws, from, tab)
    } else if (ws.panes.length >= MAX_PANES || (to === from && src.tabs.length < 2)) {
        return ws
    }
    const next = clone(ws)
    const s = next.panes[from]!
    s.tabs = s.tabs.filter(t => t !== tab)
    if (s.active === tab) s.active = s.tabs[0] ?? tab
    if (mode === 'new') {
        next.layout = splitLeaf(next.layout, to, next.panes.length, side)
        next.panes.push({ tabs: [tab], active: tab })
    } else {
        next.panes[to]!.tabs.push(tab)
        next.panes[to]!.active = tab
    }
    return dropEmpty(next)
}

/** Closes a pane; its tabs join the first remaining pane. The last pane cannot be closed. */
export function closePane(ws: Workspace, i: number): Workspace {
    if (ws.panes.length < 2 || !ws.panes[i]) return ws
    const next = clone(ws)
    const [gone] = next.panes.splice(i, 1)
    next.panes[0]!.tabs.push(...gone!.tabs)
    next.layout = removeLeaf(next.layout, i) ?? 0
    return next
}

export function activateIn(ws: Workspace, pane: number, tab: ViewId): Workspace {
    const p = ws.panes[pane]
    if (!p || !p.tabs.includes(tab) || p.active === tab) return ws
    const next = clone(ws)
    next.panes[pane]!.active = tab
    return next
}

/** Makes a view visible: unchanged if a pane already shows it, else it becomes the active tab of the pane that holds it. */
export function reveal(ws: Workspace, view: ViewId): Workspace {
    if (ws.panes.some(p => p.active === view)) return ws
    const i = ws.panes.findIndex(p => p.tabs.includes(view))
    return i < 0 ? ws : activateIn(ws, i, view)
}

export function splitAt(l: Layout, path: SplitPath): Split | null {
    let node: Layout = l
    for (const step of path) {
        if (typeof node === 'number') return null
        node = step === 'a' ? node.a : node.b
    }
    return typeof node === 'number' ? null : node
}

/** Moves the divider of the split at `path`. */
export function setSplit(ws: Workspace, path: SplitPath, f: number): Workspace {
    const v = clampF(f)
    const target = splitAt(ws.layout, path)
    if (!target || target.f === v) return ws
    const set = (l: Layout, rest: string): Layout => {
        if (typeof l === 'number') return l
        if (rest === '') return { ...l, f: v }
        return rest[0] === 'a' ? { ...l, a: set(l.a, rest.slice(1)) } : { ...l, b: set(l.b, rest.slice(1)) }
    }
    return { ...ws, layout: set(ws.layout, path) }
}

export interface Rect {
    x0: number
    y0: number
    x1: number
    y1: number
}

export interface PlacedSplit {
    path: SplitPath
    dir: 'row' | 'col'
    /** The area the split divides. */
    area: Rect
    /** Where the divider sits, as a share of the whole width (row) or height (col). */
    at: number
}

/** Where each pane and divider goes, as shares (0–1) of the workspace. */
export function placeLayout(l: Layout): { panes: Map<number, Rect>; splits: PlacedSplit[] } {
    const panes = new Map<number, Rect>()
    const splits: PlacedSplit[] = []
    const walk = (node: Layout, r: Rect, path: string) => {
        if (typeof node === 'number') {
            panes.set(node, r)
            return
        }
        if (node.dir === 'row') {
            const at = r.x0 + (r.x1 - r.x0) * node.f
            splits.push({ path, dir: 'row', area: r, at })
            walk(node.a, { ...r, x1: at }, path + 'a')
            walk(node.b, { ...r, x0: at }, path + 'b')
        } else {
            const at = r.y0 + (r.y1 - r.y0) * node.f
            splits.push({ path, dir: 'col', area: r, at })
            walk(node.a, { ...r, y1: at }, path + 'a')
            walk(node.b, { ...r, y0: at }, path + 'b')
        }
    }
    walk(l, { x0: 0, y0: 0, x1: 1, y1: 1 }, '')
    return { panes, splits }
}

/**
 * What this comparison shows: views it lacks (no map, no setup) are hidden, views missing from the
 * saved layout are added to the first pane, empty panes are dropped. The saved layout keeps hidden
 * views, so they come back for the next comparison that has them.
 */
export function visibleWorkspace(ws: Workspace, available: readonly ViewId[]): Workspace {
    const has = new Set(available)
    const placed = new Set(ws.panes.flatMap(p => p.tabs))
    const panes = ws.panes.map(p => ({ tabs: p.tabs.filter(t => has.has(t)), active: p.active }))
    const missing = available.filter(v => !placed.has(v))
    const target = panes.find(p => p.tabs.length > 0) ?? panes[0]
    if (target) target.tabs.push(...missing)
    const shown = dropEmpty({ panes, layout: ws.layout })
    for (const p of shown.panes) if (!p.tabs.includes(p.active)) p.active = p.tabs[0]!
    if (shown.panes.length === 0) return { panes: [{ tabs: [...available], active: available[0] ?? 'traces' }], layout: 0 }
    return shown
}

/**
 * Applies a change made on the visible layout to the saved one: the visible panes replace the saved
 * ones, and hidden views go back to the pane they came from (else the first pane).
 */
export function mergeVisible(saved: Workspace, visible: Workspace, available: readonly ViewId[]): Workspace {
    const has = new Set(available)
    const next: Workspace = { layout: visible.layout, panes: visible.panes.map(p => ({ tabs: [...p.tabs], active: p.active })) }
    saved.panes.forEach((p, i) => {
        const hidden = p.tabs.filter(t => !has.has(t))
        if (hidden.length === 0) return
        const into = next.panes[Math.min(i, next.panes.length - 1)]!
        into.tabs.push(...hidden.filter(t => !into.tabs.includes(t)))
    })
    return next
}

/** The fixed arrangements of layouts saved before panes could be placed freely (`colF` / `rowF`). */
function legacyLayout(n: number, colF: number, rowF: number): Layout {
    if (n <= 1) return 0
    if (n === 2) return { dir: 'row', f: colF, a: 0, b: 1 }
    if (n === 3) return { dir: 'row', f: colF, a: 0, b: { dir: 'col', f: rowF, a: 1, b: 2 } }
    return { dir: 'col', f: rowF, a: { dir: 'row', f: colF, a: 0, b: 1 }, b: { dir: 'row', f: colF, a: 3, b: 2 } }
}

function parseLayout(raw: unknown, index: Map<number, number>): Layout | null {
    if (typeof raw === 'number') return index.get(raw) ?? null
    if (!raw || typeof raw !== 'object') return null
    const s = raw as Partial<Split>
    if (s.dir !== 'row' && s.dir !== 'col') return null
    if (typeof s.f !== 'number' || !Number.isFinite(s.f)) return null
    const a = parseLayout(s.a, index)
    const b = parseLayout(s.b, index)
    if (a === null || b === null) return null
    return { dir: s.dir, f: clampF(s.f), a, b }
}

/** Validates stored data; anything unusable falls back to the default layout. */
export function parseWorkspace(raw: unknown): Workspace {
    const fallback = defaultWorkspace()
    if (!raw || typeof raw !== 'object') return fallback
    const r = raw as { panes?: unknown; layout?: unknown; colF?: unknown; rowF?: unknown }
    if (!Array.isArray(r.panes)) return fallback
    const seen = new Set<ViewId>()
    const panes: Pane[] = []
    /** Stored pane index → index here (unusable panes are skipped). */
    const index = new Map<number, number>()
    ;(r.panes as unknown[]).slice(0, MAX_PANES).forEach((raw, i) => {
        const p = raw as { tabs?: unknown; active?: unknown } | null
        if (!p || !Array.isArray(p.tabs)) return
        const tabs: ViewId[] = []
        for (const t of p.tabs as unknown[]) {
            if (!VIEWS.includes(t as ViewId) || seen.has(t as ViewId)) continue
            seen.add(t as ViewId)
            tabs.push(t as ViewId)
        }
        if (tabs.length === 0) return
        index.set(i, panes.length)
        panes.push({ tabs, active: tabs.includes(p.active as ViewId) ? (p.active as ViewId) : tabs[0]! })
    })
    if (panes.length === 0) return fallback
    const missing = VIEWS.filter(v => !seen.has(v))
    panes[0]!.tabs.push(...missing)
    let layout = parseLayout(r.layout, index)
    const ids = layout === null ? [] : leaves(layout).sort((x, y) => x - y)
    if (layout === null || ids.length !== panes.length || ids.some((id, k) => id !== k)) {
        const f = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? clampF(v) : d)
        layout = legacyLayout(panes.length, f(r.colF, DEFAULT_COL), f(r.rowF, DEFAULT_SPLIT))
    }
    return { panes, layout }
}

const storageKey = (gameId: string) => `rays.analysis.workspace.${gameId}`

function load(gameId: string): Workspace {
    try {
        const v = localStorage.getItem(storageKey(gameId))
        return v ? parseWorkspace(JSON.parse(v)) : defaultWorkspace()
    } catch {
        return defaultWorkspace()
    }
}

/** The analysis layout of a game, remembered in localStorage. */
export function useWorkspace(gameId: string): [Workspace, (update: (ws: Workspace) => Workspace) => void] {
    const [state, setState] = useState(() => ({ gameId, ws: load(gameId) }))
    const current = state.gameId === gameId ? state.ws : load(gameId)
    useEffect(() => {
        if (state.gameId !== gameId) setState({ gameId, ws: load(gameId) })
    }, [gameId, state.gameId])
    const update = useCallback((fn: (ws: Workspace) => Workspace) => {
        setState(s => {
            const base = s.gameId === gameId ? s.ws : load(gameId)
            const ws = fn(base)
            if (ws === base) return s
            try { localStorage.setItem(storageKey(gameId), JSON.stringify(ws)) } catch { /* storage unavailable */ }
            return { gameId, ws }
        })
    }, [gameId])
    return [current, update]
}
