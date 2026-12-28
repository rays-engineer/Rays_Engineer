import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEFAULT_FEEDBACK_SETTINGS } from '../../shared/feedback'
import { cleanFeedbackSettings } from './settings'
import { SpeechGate, quietWindows, speakingTimeS } from './speech-gate'
import { findPiper, pickVoice, speechStatus, synthesize } from './piper'

/** A 1 km lap at 2 m: braking zones at 100–200 m and 600–700 m, full throttle elsewhere; 50 m/s. */
function lap() {
    const n = 501
    const brake = Float32Array.from({ length: n }, (_, i) => ((i * 2 >= 100 && i * 2 < 200) || (i * 2 >= 600 && i * 2 < 700) ? 0.8 : 0))
    return { stepM: 2, timeMs: Float32Array.from({ length: n }, (_, i) => i * 40), brake, throttle: Float32Array.from(brake, b => (b > 0 ? 0 : 1)) }
}

describe('speaking on a straight', () => {
    const windows = quietWindows(lap())

    it('finds the straights of the lap (at least 2 s long)', () => {
        expect(windows.map(w => [w.fromM, w.toM])).toEqual([[200, 598], [700, 1000]]) // 0–98 m takes 1.96 s
        expect(windows[0]!.durationS).toBeCloseTo(7.96, 2)
    })

    it('waits for a straight with enough room instead of talking into the braking zone', () => {
        const g = new SpeechGate<string>()
        g.offer('msg', 'Plus drei Zehntel, das meiste in Kurve 4: zu früh gebremst.', windows, 1000)
        expect(speakingTimeS('a b c d e')).toBeCloseTo(2.5, 5)
        expect(g.position(10)).toBeNull()   // 88 m (1.8 s) to the braking zone: too little
        expect(g.position(150)).toBeNull()  // braking
        expect(g.position(220)).toBe('msg') // the next straight
        expect(g.waiting).toBe(false)
    })

    it('speaks at once right after the line if the straight is long enough', () => {
        const g = new SpeechGate<string>()
        g.offer('msg', 'Neue Bestzeit.', [{ fromM: 0, toM: 400, durationS: 8 }], 1000)
        expect(g.position(5)).toBe('msg')
    })

    it('without a position or straights at once; dropped after a lap of waiting', () => {
        const g = new SpeechGate<string>()
        g.offer('a', 'x', windows, 1000)
        expect(g.position(null)).toBe('a')
        g.offer('b', 'x', [], 1000)
        expect(g.position(500)).toBe('b')
        const late = new SpeechGate<string>()
        late.offer('d', 'one two three four five six seven eight nine ten', [{ fromM: 50, toM: 60, durationS: 2 }, { fromM: 400, toM: 420, durationS: 3 }], 1000)
        // the longest straight is too short for the whole message: it starts at its beginning
        expect(late.position(300)).toBeNull()
        expect(late.position(405)).toBe('d')
        const never = new SpeechGate<string>()
        never.offer('e', 'x y', [{ fromM: 900, toM: 990, durationS: 2 }], 1000)
        for (const m of [100, 500, 800, 50]) expect(never.position(m)).toBeNull()
        expect(never.position(150)).toBeNull() // round the line and on: a full lap without a chance
        expect(never.waiting).toBe(false)
    })
})

describe('Piper', () => {
    function install(withVoice = true) {
        const dir = mkdtempSync(join(tmpdir(), 'rays-piper-'))
        mkdirSync(join(dir, 'piper'))
        const exe = join(dir, 'piper', process.platform === 'win32' ? 'piper.exe' : 'piper')
        // A stand-in for piper: writes the text it reads as the "WAV" to --output_file.
        writeFileSync(exe, '#!/bin/sh\nout="$4"\ncat > "$out"\n')
        chmodSync(exe, 0o755)
        if (withVoice) {
            mkdirSync(join(dir, 'voices'))
            writeFileSync(join(dir, 'voices', 'de_DE-thorsten-medium.onnx'), '')
            writeFileSync(join(dir, 'voices', 'de_DE-thorsten-medium.onnx.json'), JSON.stringify({ language: { code: 'de_DE' } }))
            writeFileSync(join(dir, 'voices', 'en_GB-alan-low.onnx'), '')
            writeFileSync(join(dir, 'voices', 'en_GB-alan-low.onnx.json'), JSON.stringify({ language: { code: 'en_GB' } }))
            writeFileSync(join(dir, 'voices', 'broken.onnx'), '') // no config: not a voice
        }
        return { dir, exe }
    }

    it('finds the executable and the voices with their language', () => {
        const { dir, exe } = install()
        const p = findPiper(dir)!
        expect(p.executable).toBe(exe)
        expect(p.voices.map(v => [v.id, v.language])).toEqual([['de_DE-thorsten-medium', 'de_DE'], ['en_GB-alan-low', 'en_GB']])
        expect(pickVoice(p, null, 'en')!.id).toBe('en_GB-alan-low')
        expect(pickVoice(p, 'de_DE-thorsten-medium', 'en')!.id).toBe('de_DE-thorsten-medium')
        expect(speechStatus(dir).piper).toMatchObject({ found: true, problem: null })
        expect(speechStatus(install(false).dir).piper).toMatchObject({ found: false, problem: expect.stringContaining('No voice') })
        expect(speechStatus(mkdtempSync(join(tmpdir(), 'rays-empty-'))).piper.problem).toContain('No piper')
        expect(speechStatus(null).piper).toMatchObject({ found: false, problem: null })
        expect(speechStatus(join(tmpdir(), 'rays-no-such-folder'), false).piper).toMatchObject({ found: false, dir: null, problem: null })
    })

    it.skipIf(process.platform === 'win32')('runs piper as a child process and returns its output file', async () => {
        const { dir } = install()
        const p = findPiper(dir)!
        const wav = await synthesize(p.executable, p.voices[0]!.model, 'Neue  Bestzeit.\n')
        expect(Buffer.from(wav).toString('utf8')).toBe('Neue Bestzeit.\n')
        await expect(synthesize(join(dir, 'missing'), p.voices[0]!.model, 'x')).rejects.toThrow()
    })
})

describe('settings', () => {
    it('defaults: off, normal on circuits, detailed in rally', () => {
        expect(DEFAULT_FEEDBACK_SETTINGS).toMatchObject({ enabled: false, circuitVerbosity: 'normal', rallyVerbosity: 'detailed' })
    })
    it('keeps valid values only', () => {
        const s = cleanFeedbackSettings({ enabled: true, language: 'fr' as 'de', volume: 3, circuitVerbosity: 'loud' as 'normal', rallyVerbosity: 'best-only', piperDir: 'C:\\piper' })
        expect(s).toMatchObject({ enabled: true, language: 'de', volume: 1, circuitVerbosity: 'normal', rallyVerbosity: 'best-only', piperDir: 'C:\\piper' })
    })
})
