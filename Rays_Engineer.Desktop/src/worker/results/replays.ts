/**
 * LMU replays (UserData\Replays\*.Vcr) of a result session. Verified on real files: LMU writes the
 * replay and the result log at the end of the session (same mtime ± seconds), and names the replay
 * "<track> <P1|Q1|R1 …> <n>" — the session letter + number of the log's session element.
 */
import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { ReplayRef } from '../../shared/results'

const MAX_GAP_MS = 120_000

/** "Practice1" → "P1", "Qualify" → "Q1", "Race" → "R1", "Warmup" → "W1". */
export function sessionCode(sessionKey: string): string {
    const n = /\d+$/.exec(sessionKey)?.[0] ?? '1'
    return `${sessionKey[0]!.toUpperCase()}${n}`
}

export interface ReplayFile {
    name: string
    path: string
    mtimeMs: number
}

export async function listReplays(folder: string | null): Promise<ReplayFile[]> {
    if (!folder) return []
    let names: string[]
    try { names = await readdir(folder) } catch { return [] }
    const out: ReplayFile[] = []
    for (const n of names) {
        if (!n.toLowerCase().endsWith('.vcr')) continue
        try {
            const path = join(folder, n)
            out.push({ name: n.slice(0, -4), path, mtimeMs: (await stat(path)).mtimeMs })
        } catch { /* removed meanwhile */ }
    }
    return out
}

/** The replay written together with a result log (mtime within 2 min, matching session code), or null. */
export function findReplay(replays: ReplayFile[], resultFileMtimeMs: number, sessionKey: string): ReplayRef | null {
    const code = ` ${sessionCode(sessionKey)} `
    let best: ReplayFile | null = null
    for (const r of replays) {
        if (!`${r.name} `.includes(code)) continue
        const gap = Math.abs(r.mtimeMs - resultFileMtimeMs)
        if (gap <= MAX_GAP_MS && (!best || gap < Math.abs(best.mtimeMs - resultFileMtimeMs))) best = r
    }
    return best ? { name: best.name, path: best.path } : null
}
