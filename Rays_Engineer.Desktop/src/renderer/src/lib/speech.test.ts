import { describe, expect, it } from 'vitest'
import { DEFAULT_FEEDBACK_SETTINGS, type FeedbackMessage, type SpeechStatus } from '../../../shared/feedback'
import { FallbackSpeech, PiperSpeech, SpeechQueue, SystemSpeech, speechOutputFor, type SpeechOutput } from './speech'

/** An output that "speaks" until finished or cancelled. */
class FakeOutput implements SpeechOutput {
    spoken: string[] = []
    cancelled = 0
    private finish: (() => void) | null = null
    constructor(private readonly fail = false) {}
    speak(text: string): Promise<void> {
        if (this.fail) return Promise.reject(new Error('no piper'))
        this.spoken.push(text)
        return new Promise(resolve => { this.finish = resolve })
    }
    done(): void { const f = this.finish; this.finish = null; f?.() }
    cancel(): void { this.cancelled++; this.done() }
}

const msg = (id: number, kind: FeedbackMessage['kind'], createdAt: number, maxAgeMs = 60_000): FeedbackMessage =>
    ({ id, kind, text: `${kind} ${id}`, language: 'de', createdAt, maxAgeMs })
const tick = () => new Promise(r => setTimeout(r, 0))

describe('speech queue', () => {
    it('speaks one announcement at a time, in order', async () => {
        const out = new FakeOutput()
        const q = new SpeechQueue(() => ({ out, opts: { language: 'de', volume: 1 } }), () => 0)
        q.enqueue(msg(1, 'stage', 0))
        q.enqueue(msg(2, 'stage', 0))
        await tick()
        expect(out.spoken).toEqual(['stage 1'])
        out.done()
        await tick()
        expect(out.spoken).toEqual(['stage 1', 'stage 2'])
    })

    it('drops what waited longer than its max age, and older lap messages for a newer one', async () => {
        const out = new FakeOutput()
        let now = 0
        const q = new SpeechQueue(() => ({ out, opts: { language: 'de', volume: 1 } }), () => now)
        q.enqueue(msg(1, 'stage', 0))
        q.enqueue(msg(2, 'lap', 0, 40_000))
        q.enqueue(msg(3, 'lap', 0, 40_000)) // replaces 2
        q.enqueue(msg(4, 'stage', 0, 10_000))
        await tick()
        now = 45_000 // the lap message is a lap old by the time stage 1 is done
        out.done()
        await tick()
        expect(out.spoken).toEqual(['stage 1'])
        expect(q.speaking).toBeNull()
    })

    it('cancels the stage analysis when the next stage starts', async () => {
        const out = new FakeOutput()
        const q = new SpeechQueue(() => ({ out, opts: { language: 'de', volume: 1 } }), () => 0)
        q.enqueue(msg(1, 'stage', 0))
        q.enqueue(msg(2, 'stage', 0))
        await tick()
        q.cancel('stage')
        await tick()
        expect(out.cancelled).toBe(1)
        expect(out.spoken).toEqual(['stage 1'])
        expect(q.speaking).toBeNull()
    })
})

describe('speech outputs', () => {
    it('falls back to the system voice when Piper cannot speak', async () => {
        const system = new FakeOutput()
        const s = new FallbackSpeech(new FakeOutput(true), system)
        const p = s.speak('Neue Bestzeit.', { language: 'de', volume: 1 })
        await tick()
        expect(system.spoken).toEqual(['Neue Bestzeit.'])
        system.done()
        await p
    })

    it('picks Piper only with a voice of the language, or when chosen', () => {
        const synth = async () => new Uint8Array()
        const status = (lang: string): SpeechStatus => ({ piper: { found: true, dir: 'x', chosen: true, executable: 'x', voices: [{ id: 'v', name: 'v', language: lang }], problem: null } })
        const auto = { ...DEFAULT_FEEDBACK_SETTINGS, language: 'de' as const }
        expect(speechOutputFor(auto, status('de_DE'), synth)).toBeInstanceOf(FallbackSpeech)
        expect(speechOutputFor(auto, status('en_GB'), synth)).toBeInstanceOf(SystemSpeech)
        expect(speechOutputFor(auto, null, synth)).toBeInstanceOf(SystemSpeech)
        expect(speechOutputFor({ ...auto, voice: 'system:Microsoft Hedda' }, status('de_DE'), synth)).toBeInstanceOf(SystemSpeech)
        expect(speechOutputFor({ ...auto, voice: 'piper:v' }, null, synth)).toBeInstanceOf(FallbackSpeech)
        expect(PiperSpeech).toBeDefined()
    })
})
