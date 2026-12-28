import { describe, expect, it } from 'vitest'
import { SCALAR_CHANNELS, WHEEL_CHANNELS } from '../live/frame'
import { kunosChannels, kunosExtras } from './channels'
import { compoundName, kunosFrame, staticMeta } from './observe'

describe('Kunos extra channels', () => {
    it('declares unique names that do not clash with the normalised channels', () => {
        const core = new Set<string>([...Object.values(SCALAR_CHANNELS), ...Object.values(WHEEL_CHANNELS)].map(c => c.name))
        for (const game of ['ac', 'acc', 'acr'] as const) {
            const names = kunosChannels(game).map(c => c.name)
            expect(new Set(names).size).toBe(names.length)
            expect(names.filter(n => core.has(n))).toEqual([])
        }
    })

    it('has the ACC-only graphics fields only for the ACC layout', () => {
        const names = (g: 'ac' | 'acc' | 'acr') => kunosChannels(g).map(c => c.name)
        expect(names('ac')).toEqual(expect.arrayContaining(['ERS Power Level', 'DRS Enabled', 'KERS Charge', 'Game Wind Speed']))
        expect(names('ac')).not.toContain('Engine Map')
        expect(names('acc')).toEqual(expect.arrayContaining(['Engine Map', 'TC Level', 'Gap Ahead']))
        expect(names('acr')).toContain('Engine Map') // AC Rally is read with ACC's graphics layout
    })

    it('splits arrays and converts AC Rally temperatures', () => {
        const physics = {
            kersCharge: 0.5, carDamage: [1, 2, 3, 4, 5], heading: Math.PI,
            tyreTempM: [300, 0, 310, 320], tyreContactPoint: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
        }
        const ac = kunosExtras('ac', physics, { flag: 2 })
        expect(ac['KERS Charge']).toBe(0.5)
        expect(ac['Damage Centre']).toBe(5)
        expect(ac['Heading']).toBeCloseTo(180, 5)
        expect(ac['Tyre Temp Middle']).toEqual([300, 0, 310, 320])
        expect(ac['Tyre Contact Point Y']).toEqual([2, 5, 8, 11])
        expect(ac['Flag']).toBe(2)
        const acr = kunosExtras('acr', physics, null)
        expect((acr['Tyre Temp Middle'] as number[]).map(v => Math.round(v))).toEqual([27, 0, 37, 47]) // 0 stays empty
    })

    it('keeps the static page as metadata, without empty or named fields', () => {
        expect(staticMeta({ track: 'monza', hasERS: 1, hasDRS: 0, maxPower: 350.5, tyreRadius: [0.33, 0.33, 0.34, 0.34], suspensionMaxTravel: [0, 0, 0, 0], trackConfiguration: '' }))
            .toEqual({ 'Static.hasERS': '1', 'Static.maxPower': '350.5', 'Static.tyreRadius': '0.33,0.33,0.34,0.34' })
    })

    it('names the tyre compound', () => {
        expect(compoundName('dry_compound')).toBe('Dry')
        expect(compoundName('wet_compound')).toBe('Wet')
        expect(compoundName('Slick Medium (M)')).toBe('Slick Medium (M)')
        expect(kunosFrame('ac', 0, {}, { tyreCompound: 'Slick Medium (M)' }, null).compound).toBe('Slick Medium (M)')
        expect(kunosFrame('acr', 0, {}, { tyreCompound: '' }, null).compound).toBe('')
    })
})
