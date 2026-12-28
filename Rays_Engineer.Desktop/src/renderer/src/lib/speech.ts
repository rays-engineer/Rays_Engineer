/**
 * Speaking the live feedback (src/worker/feedback): Piper through the worker (WAV played with Web
 * Audio), falling back to the system voices (speechSynthesis — offline SAPI voices on Windows).
 * The queue speaks one announcement at a time and drops what got too old to be useful.
 */
import type { FeedbackLanguage, FeedbackMessage, FeedbackSettings, SpeechStatus } from '../../../shared/feedback'

export interface SpeakOptions {
    language: FeedbackLanguage
    /** 0…1 */
    volume: number
}

export type Synthesize = (text: string, voiceId: string | null, language: FeedbackLanguage) => Promise<Uint8Array>

export interface SpeechOutput {
    /** Resolves when spoken or cancelled; rejects if this output cannot speak. */
    speak(text: string, opts: SpeakOptions): Promise<void>
    cancel(): void
}

/** The system's voices; `voiceName` null = the first voice of the language. */
export class SystemSpeech implements SpeechOutput {
    constructor(private readonly voiceName: string | null) {}

    speak(text: string, opts: SpeakOptions): Promise<void> {
        const synth = typeof speechSynthesis === 'undefined' ? null : speechSynthesis
        if (!synth) return Promise.reject(new Error('No system speech'))
        return new Promise(resolve => {
            const u = new SpeechSynthesisUtterance(text)
            const voices = synth.getVoices()
            const voice = voices.find(v => v.name === this.voiceName) ?? voices.find(v => v.lang.toLowerCase().startsWith(opts.language))
            if (voice) u.voice = voice
            u.lang = voice?.lang ?? (opts.language === 'de' ? 'de-DE' : 'en-GB')
            u.volume = opts.volume
            // Some systems never report the end (no speech engine): do not block the queue for ever.
            const guard = setTimeout(resolve, 5000 + text.length * 120)
            u.onend = () => { clearTimeout(guard); resolve() }
            u.onerror = () => { clearTimeout(guard); resolve() }
            synth.speak(u)
        })
    }

    cancel(): void {
        if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel()
    }
}

/** Piper voices: `synthesize` returns WAV bytes (the worker runs piper). */
export class PiperSpeech implements SpeechOutput {
    private source: AudioBufferSourceNode | null = null
    private ctx: AudioContext | null = null
    private done: (() => void) | null = null

    constructor(private readonly voiceId: string | null, private readonly synthesize: Synthesize) {}

    async speak(text: string, opts: SpeakOptions): Promise<void> {
        const wav = await this.synthesize(text, this.voiceId, opts.language)
        this.ctx ??= new AudioContext()
        const ctx = this.ctx
        const buffer = await ctx.decodeAudioData(wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength) as ArrayBuffer)
        await new Promise<void>(resolve => {
            const src = ctx.createBufferSource()
            const gain = ctx.createGain()
            gain.gain.value = opts.volume
            src.buffer = buffer
            src.connect(gain).connect(ctx.destination)
            this.source = src
            this.done = resolve
            src.onended = () => { this.source = null; this.done = null; resolve() }
            src.start()
        })
    }

    cancel(): void {
        try { this.source?.stop() } catch { /* already stopped */ }
        this.source = null
        this.done?.()
        this.done = null
    }
}

/** `primary`, and `fallback` whenever it cannot speak (Piper missing or failing). */
export class FallbackSpeech implements SpeechOutput {
    constructor(private readonly primary: SpeechOutput, private readonly fallback: SpeechOutput) {}

    async speak(text: string, opts: SpeakOptions): Promise<void> {
        try {
            await this.primary.speak(text, opts)
        } catch {
            await this.fallback.speak(text, opts)
        }
    }

    cancel(): void {
        this.primary.cancel()
        this.fallback.cancel()
    }
}

/** The output for the settings: a chosen voice, else Piper when it has a voice of the language, else the system. */
export function speechOutputFor(s: FeedbackSettings, status: SpeechStatus | null, synthesize: Synthesize): SpeechOutput {
    if (s.voice.startsWith('system:')) return new SystemSpeech(s.voice.slice(7))
    const system = new SystemSpeech(null)
    if (s.voice.startsWith('piper:')) return new FallbackSpeech(new PiperSpeech(s.voice.slice(6), synthesize), system)
    const piper = status?.piper.voices.some(v => v.language.toLowerCase().startsWith(s.language))
    return piper ? new FallbackSpeech(new PiperSpeech(null, synthesize), system) : system
}

/**
 * One announcement at a time. A message that waited longer than its maxAgeMs is dropped
 * (circuit: about a lap); cancel('stage') stops the stage analysis when the next stage starts.
 */
export class SpeechQueue {
    private queue: FeedbackMessage[] = []
    private active: FeedbackMessage | null = null
    private current: { out: SpeechOutput; opts: SpeakOptions } | null = null

    constructor(private output: () => { out: SpeechOutput; opts: SpeakOptions } | null, private readonly now: () => number = Date.now) {}

    get speaking(): FeedbackMessage | null {
        return this.active
    }

    enqueue(m: FeedbackMessage): void {
        // A newer lap message makes an older waiting one pointless.
        if (m.kind === 'lap') this.queue = this.queue.filter(q => q.kind !== 'lap')
        this.queue.push(m)
        void this.next()
    }

    cancel(kind: FeedbackMessage['kind']): void {
        this.queue = this.queue.filter(q => q.kind !== kind)
        if (this.active?.kind === kind) this.current?.out.cancel()
    }

    private async next(): Promise<void> {
        if (this.active) return
        let m: FeedbackMessage | undefined
        while ((m = this.queue.shift()) && this.now() - m.createdAt > m.maxAgeMs) { /* too old */ }
        if (!m) return
        const o = this.output()
        if (!o) return
        this.active = m
        this.current = o
        try {
            await o.out.speak(m.text, { ...o.opts, language: m.language })
        } catch { /* nothing could speak it */ } finally {
            this.active = null
            this.current = null
        }
        void this.next()
    }
}
