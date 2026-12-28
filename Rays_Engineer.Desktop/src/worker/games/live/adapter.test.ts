import { describe, expect, it } from 'vitest'
import type { Db } from '../../db'
import { readLiveSettings } from './adapter'

/** A settings table in memory: only what getSetting() calls. */
function fakeDb(value: unknown): Db {
    return { prepare: () => ({ get: () => (value === undefined ? undefined : { value: JSON.stringify(value) }) }) } as unknown as Db
}

describe('readLiveSettings', () => {
    it('records at 50 Hz by default', () => {
        expect(readLiveSettings(fakeDb(undefined), 'acc')).toEqual({ paused: false, sampleHz: 50 })
    })
    it('keeps valid settings and replaces invalid ones', () => {
        expect(readLiveSettings(fakeDb({ paused: true, sampleHz: 100 }), 'acc')).toEqual({ paused: true, sampleHz: 100 })
        expect(readLiveSettings(fakeDb({ sampleHz: 7 }), 'acc').sampleHz).toBe(50)
    })
})
