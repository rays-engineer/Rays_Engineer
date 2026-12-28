/**
 * "Watch in LMU": opens a session's replay in the running game and jumps to a moment, following the
 * user's car. Uses LMU's local REST API (src/worker/games/lmu-rest.ts, docs/GAMES.md › LMU REST API).
 */
import type { ReplayRef } from '../../shared/results'
import * as rest from '../games/lmu-rest'

const LOAD_TIMEOUT_MS = 90_000
/** Start a little before the moment so the approach is visible. */
const LEAD_S = 5

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

async function retry(fn: () => Promise<void>, tries = 4, waitMs = 1_000): Promise<void> {
    for (let i = 1; ; i++) {
        try { return await fn() } catch (err) {
            if (i >= tries) throw err
            await sleep(waitMs)
        }
    }
}

export async function watchInLmu(replay: ReplayRef, opts: { et: number | null; slot: number | null }): Promise<string> {
    await rest.navigationState()
    const entry = (await rest.listReplays()).find(r => r.replayName === replay.name)
    if (!entry) throw new Error(`LMU does not list the replay "${replay.name}"`)
    await rest.playReplay(entry.id)

    const until = Date.now() + LOAD_TIMEOUT_MS
    while (!(await rest.replayActive())) {
        if (Date.now() > until) throw new Error('LMU did not finish loading the replay')
        await sleep(1_000)
    }
    // Right after loading LMU may still refuse commands: a few tries, then the error.
    await retry(async () => {
        if (opts.slot !== null) await rest.focusSlot(opts.slot)
        if (opts.et !== null) await rest.seekReplay(Math.max(0, opts.et - LEAD_S))
    })
    return opts.et !== null ? 'Replay opened in LMU at the incident' : 'Replay opened in LMU'
}
