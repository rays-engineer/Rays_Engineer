/**
 * Voice feedback in the renderer: its settings and Piper's status (shared by Settings and the
 * player), and the one speech queue the worker's announcements go into.
 */
import type { FeedbackEvent, FeedbackSettings, SpeechStatus } from '@shared/feedback'
import { create } from 'zustand'
import { SpeechQueue, speechOutputFor, type Synthesize } from './speech'
import { callWorker, onWorkerEvent } from './worker'

interface FeedbackStore {
    settings: FeedbackSettings | null
    status: SpeechStatus | null
    load(): Promise<void>
    update(next: Partial<FeedbackSettings>): Promise<void>
    refreshStatus(): Promise<void>
}

export const useFeedbackStore = create<FeedbackStore>((set, get) => ({
    settings: null,
    status: null,
    async load() {
        const [settings, status] = await Promise.all([callWorker('getFeedbackSettings', undefined), callWorker('getSpeechStatus', undefined)])
        set({ settings, status })
    },
    async update(next) {
        const settings = await callWorker('setFeedbackSettings', next)
        set({ settings })
        if ('piperDir' in next) await get().refreshStatus()
    },
    async refreshStatus() {
        set({ status: await callWorker('getSpeechStatus', undefined) })
    },
}))

const synthesize: Synthesize = async (text, voiceId, language) => (await callWorker('synthesizeSpeech', { text, voiceId, language })).wav

export const speechQueue = new SpeechQueue(() => {
    const { settings, status } = useFeedbackStore.getState()
    if (!settings) return null
    return { out: speechOutputFor(settings, status, synthesize), opts: { language: settings.language, volume: settings.volume } }
})

/** Speaks the worker's announcements while the feature is on; returns the unsubscribe function. */
export function startVoiceFeedback(): () => void {
    void useFeedbackStore.getState().load().catch(() => {})
    return onWorkerEvent('feedback', data => {
        const e = data as FeedbackEvent
        if (e?.type === 'cancel') speechQueue.cancel(e.kind)
        else if (e?.type === 'say' && useFeedbackStore.getState().settings?.enabled) speechQueue.enqueue(e.message)
    })
}
