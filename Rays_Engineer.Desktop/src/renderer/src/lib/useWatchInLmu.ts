import type { SessionResult } from '@shared/results'
import { useWorkerQuery } from './useWorker'
import { callWorker } from './worker'

/** Whether "Watch in LMU" can be offered and why not. */
export function useWatchInLmu(result: SessionResult | null): { available: boolean; reason: string | null; watch: (et: number | null) => Promise<string> } {
    const { data } = useWorkerQuery('getLmuConnection', [])
    const reason = !result?.replay ? null
        : !data?.enabled ? 'Turn on Settings › LMU connection to open replays in LMU'
        : null
    return {
        available: !!result?.replay && !!data?.enabled,
        reason,
        watch: async et => (await callWorker('watchInLmu', { resultId: result!.resultId, et })).message,
    }
}
