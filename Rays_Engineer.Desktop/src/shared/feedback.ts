/** Live voice feedback (src/worker/feedback): settings and what the worker sends the renderer to speak. */

export type FeedbackLanguage = 'de' | 'en'
/** best-only = only new personal bests; normal; detailed. */
export type FeedbackVerbosity = 'best-only' | 'normal' | 'detailed'

export interface FeedbackSettings {
    enabled: boolean
    language: FeedbackLanguage
    /** 0…1 */
    volume: number
    /** 'auto' = a Piper voice of the language if there is one, else the system voice; 'piper:<id>' or 'system:<name>'. */
    voice: string
    circuitVerbosity: FeedbackVerbosity
    rallyVerbosity: FeedbackVerbosity
    /** Folder with Piper (piper.exe + voices); null = none chosen. */
    piperDir: string | null
}

export const DEFAULT_FEEDBACK_SETTINGS: FeedbackSettings = {
    enabled: false,
    language: 'de',
    volume: 0.8,
    voice: 'auto',
    circuitVerbosity: 'normal',
    rallyVerbosity: 'detailed',
    piperDir: null,
}

export interface FeedbackMessage {
    id: number
    kind: 'lap' | 'stage'
    text: string
    language: FeedbackLanguage
    /** Date.now() when the worker released it. */
    createdAt: number
    /** Drop it if it could not start within this long (≈ one lap). */
    maxAgeMs: number
}

/** worker → renderer, with the 'feedback' event. */
export type FeedbackEvent =
    | { type: 'say'; message: FeedbackMessage }
    /** The next stage started: stop the stage analysis. */
    | { type: 'cancel'; kind: 'stage' }

export interface PiperVoice {
    id: string
    name: string
    language: string
}

export interface SpeechStatus {
    /** chosen = the folder was picked in Settings (else the default <data folder>\piper is looked at). */
    piper: { found: boolean; dir: string | null; chosen: boolean; executable: string | null; voices: PiperVoice[]; problem: string | null }
}
