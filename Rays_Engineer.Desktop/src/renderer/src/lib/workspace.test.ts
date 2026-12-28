import { describe, expect, it } from 'vitest'
import { VIEWS, closePane, defaultWorkspace, leaves, mergeVisible, moveTab, parseWorkspace, placeLayout, reveal, setSplit, visibleWorkspace, type Layout, type ViewId, type Workspace } from './workspace'

const chain = (n: number): Layout => (n <= 1 ? 0 : { dir: 'row', f: 0.5, a: chain(n - 1), b: n - 1 })
const ws = (...panes: ViewId[][]): Workspace => ({ panes: panes.map(tabs => ({ tabs, active: tabs[0]! })), layout: chain(panes.length) })
const tabs = (w: Workspace) => w.panes.map(p => p.tabs)

describe('analysis workspace', () => {
    it('starts with the graphs left and everything else right', () => {
        const d = defaultWorkspace()
        expect(tabs(d)).toEqual([['traces'], ['track map', 'corners', 'corner map', 'consistency', 'balance', 'setup']])
        expect(d.panes.flatMap(p => p.tabs).sort()).toEqual([...VIEWS].sort())
    })

    it('moves a tab into a new pane, up to four panes', () => {
        let w = ws(['traces', 'corners', 'balance', 'setup'])
        w = moveTab(w, 0, 'corners', 0, 'new')
        w = moveTab(w, 0, 'balance', 1, 'new')
        w = moveTab(w, 0, 'setup', 0, 'new')
        expect(tabs(w)).toEqual([['traces'], ['corners'], ['balance'], ['setup']])
        expect(w.panes[3]!.active).toBe('setup')
        expect(moveTab(w, 1, 'corners', 1, 'new')).toBe(w)
    })

    it('does not split a pane off its own last tab', () => {
        const w = ws(['traces'], ['corners'])
        expect(moveTab(w, 1, 'corners', 1, 'new')).toBe(w)
    })

    it('adds a tab to another pane and drops the emptied pane', () => {
        const w = moveTab(ws(['traces'], ['corners', 'setup'], ['balance']), 2, 'balance', 0, 'tab')
        expect(tabs(w)).toEqual([['traces', 'balance'], ['corners', 'setup']])
        expect(w.panes[0]!.active).toBe('balance')
    })

    it('keeps a valid active tab in the pane a tab left', () => {
        const w0 = ws(['corners', 'setup'], ['traces'])
        const w = moveTab(w0, 0, 'corners', 1, 'tab')
        expect(w.panes[0]!.active).toBe('setup')
        expect(w0.panes[0]!.tabs).toEqual(['corners', 'setup'])
    })

    it('closing a pane moves its tabs to the first pane', () => {
        const w = closePane(ws(['traces'], ['corners'], ['setup']), 1)
        expect(tabs(w)).toEqual([['traces', 'corners'], ['setup']])
        const one = ws(['traces'])
        expect(closePane(one, 0)).toBe(one)
    })

    it('reveals a view only when no pane shows it', () => {
        const w = ws(['traces'], ['track map', 'corners'])
        expect(reveal(w, 'traces')).toBe(w)
        expect(reveal(w, 'corners').panes[1]!.active).toBe('corners')
    })

    it('opens a new pane on the side of the pane it was dropped on', () => {
        let w = ws(['traces', 'corners', 'balance', 'setup'])
        w = moveTab(w, 0, 'corners', 0, 'new', 'bottom')
        expect(w.layout).toEqual({ dir: 'col', f: 0.5, a: 0, b: 1 })
        w = moveTab(w, 0, 'balance', 1, 'new', 'left')
        expect(w.layout).toEqual({ dir: 'col', f: 0.5, a: 0, b: { dir: 'row', f: 0.5, a: 2, b: 1 } })
        w = moveTab(w, 0, 'setup', 0, 'new', 'top')
        const r = placeLayout(w.layout).panes
        expect(r.get(3)).toEqual({ x0: 0, y0: 0, x1: 1, y1: 0.25 })
        expect(r.get(0)).toEqual({ x0: 0, y0: 0.25, x1: 1, y1: 0.5 })
        expect(r.get(2)).toEqual({ x0: 0, y0: 0.5, x1: 0.5, y1: 1 })
        expect(r.get(1)).toEqual({ x0: 0.5, y0: 0.5, x1: 1, y1: 1 })
    })

    it("gives an emptied pane's space to its neighbour and renumbers the rest", () => {
        let w = ws(['traces', 'corners'], ['setup'])
        w = moveTab(w, 0, 'corners', 1, 'new', 'bottom')
        // pane 1 (setup) is split: setup above, corners below; moving setup away removes pane 1.
        w = moveTab(w, 1, 'setup', 0, 'tab')
        expect(tabs(w)).toEqual([['traces', 'setup'], ['corners']])
        expect(w.layout).toEqual({ dir: 'row', f: 0.5, a: 0, b: 1 })
        const c = closePane(w, 0)
        expect(c.layout).toBe(0)
    })

    it('clamps divider positions', () => {
        const w = ws(['traces'], ['corners'])
        expect((setSplit(w, '', 0.01).layout as { f: number }).f).toBeCloseTo(0.15)
        expect((setSplit(w, '', 2).layout as { f: number }).f).toBeCloseTo(0.85)
        expect(setSplit(w, 'a', 0.3)).toBe(w)
    })

    it('hides views a comparison lacks and keeps them for later', () => {
        const saved = ws(['traces'], ['setup'], ['corners', 'corner map'])
        const available: ViewId[] = ['traces', 'track map', 'corners', 'consistency']
        const vis = visibleWorkspace(saved, available)
        expect(tabs(vis)).toEqual([['traces', 'track map', 'consistency'], ['corners']])

        const moved = moveTab(vis, 1, 'corners', 0, 'tab')
        const merged = mergeVisible(saved, moved, available)
        expect(tabs(merged)).toEqual([['traces', 'track map', 'consistency', 'corners', 'setup', 'corner map']])
    })

    it('restores stored layouts and repairs broken ones', () => {
        expect(parseWorkspace(null)).toEqual(defaultWorkspace())
        expect(parseWorkspace({ panes: 'x' })).toEqual(defaultWorkspace())
        const w = parseWorkspace({ panes: [{ tabs: ['corners', 'nope', 'corners'], active: 'gone' }, { tabs: [] }], colF: 9 })
        expect(w.panes).toHaveLength(1)
        expect(w.panes[0]!.active).toBe('corners')
        expect(w.panes[0]!.tabs.sort()).toEqual([...VIEWS].sort())
        expect(w.layout).toBe(0)
    })

    it('keeps a stored arrangement and turns old fixed layouts into one', () => {
        const old = parseWorkspace({ panes: [{ tabs: ['traces'] }, { tabs: ['corners'] }, { tabs: ['setup'] }], colF: 0.7, rowF: 0.4 })
        expect(old.layout).toEqual({ dir: 'row', f: 0.7, a: 0, b: { dir: 'col', f: 0.4, a: 1, b: 2 } })
        const saved = moveTab(ws(['traces', 'corners'], ['setup']), 0, 'corners', 1, 'new', 'top')
        expect(parseWorkspace(JSON.parse(JSON.stringify(saved))).layout).toEqual(saved.layout)
        // A layout naming panes that no longer exist falls back to the fixed arrangement.
        const broken = parseWorkspace({ panes: [{ tabs: ['traces'] }, { tabs: [] }, { tabs: ['setup'] }], layout: { dir: 'col', f: 0.5, a: 0, b: 1 } })
        expect(leaves(broken.layout).sort()).toEqual([0, 1])
    })
})
