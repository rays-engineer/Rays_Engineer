/**
 * Piper (https://github.com/rhasspy/piper), a local neural text-to-speech engine: the user unpacks
 * it with one or more voices (`<name>.onnx` + `<name>.onnx.json`) into a folder chosen in Settings.
 * Nothing is downloaded — the app stays offline. Each announcement runs piper once as a child
 * process and returns the WAV bytes; the renderer plays them.
 */
import { spawn } from 'node:child_process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import type { PiperVoice, SpeechStatus } from '../../shared/feedback'

const SYNTH_TIMEOUT_MS = 20_000
const EXECUTABLES = process.platform === 'win32' ? ['piper.exe'] : ['piper']

function list(dir: string): string[] {
    try { return readdirSync(dir) } catch { return [] }
}

function isDir(p: string): boolean {
    try { return statSync(p).isDirectory() } catch { return false }
}

function isFile(p: string): boolean {
    try { return statSync(p).isFile() } catch { return false }
}

/** The folder and its sub-folders up to `depth` levels. */
function folders(dir: string, depth: number): string[] {
    if (!isDir(dir)) return []
    const out = [dir]
    if (depth > 0) for (const name of list(dir)) out.push(...folders(join(dir, name), depth - 1))
    return out
}

export interface PiperInstall {
    executable: string
    voices: (PiperVoice & { model: string })[]
}

/** Piper and its voices in `dir` (searched two levels deep, as the release archives unpack). */
export function findPiper(dir: string | null): PiperInstall | null {
    if (!dir) return null
    const dirs = folders(dir, 2)
    const executable = dirs.flatMap(d => EXECUTABLES.map(e => join(d, e))).find(isFile) ?? null
    if (!executable) return null
    const voices: PiperInstall['voices'] = []
    for (const d of dirs) {
        for (const name of list(d)) {
            if (!name.endsWith('.onnx')) continue
            const model = join(d, name)
            let language = ''
            try {
                const cfg = JSON.parse(readFileSync(`${model}.json`, 'utf8')) as { language?: { code?: string } }
                language = cfg.language?.code ?? ''
            } catch { continue } // every voice comes with its config
            voices.push({ id: basename(name, '.onnx'), name: basename(name, '.onnx'), language, model })
        }
    }
    voices.sort((a, b) => a.id.localeCompare(b.id))
    return { executable, voices }
}

/** `chosen` = picked by the user; the default folder only reports problems once it exists. */
export function speechStatus(dir: string | null, chosen = true): SpeechStatus {
    const p = findPiper(dir)
    if (!chosen && !p && !(dir && isDir(dir))) dir = null
    return {
        piper: {
            found: !!p && p.voices.length > 0,
            dir,
            chosen,
            executable: p?.executable ?? null,
            voices: p ? p.voices.map(({ id, name, language }) => ({ id, name, language })) : [],
            problem: !dir ? null : !p ? 'No piper executable in this folder.' : !p.voices.length ? 'No voice (.onnx with its .onnx.json) in this folder.' : null,
        },
    }
}

/** The voice to use: the chosen id, else the first of the language ("de" matches de_DE). */
export function pickVoice(install: PiperInstall, voiceId: string | null, language: string): PiperInstall['voices'][number] | null {
    return install.voices.find(v => v.id === voiceId)
        ?? install.voices.find(v => v.language.toLowerCase().startsWith(language.toLowerCase()))
        ?? null
}

/** Speaks `text` with `model` into a WAV file and returns its bytes. */
export async function synthesize(executable: string, model: string, text: string): Promise<Uint8Array> {
    const out = join(tmpdir(), `rays-voice-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.wav`)
    try {
        await new Promise<void>((resolve, reject) => {
            const child = spawn(executable, ['-m', model, '-f', out], { cwd: dirname(executable), windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] })
            let err = ''
            child.stderr.on('data', d => { err = (err + String(d)).slice(-2000) })
            const timer = setTimeout(() => { child.kill(); reject(new Error('Piper took too long')) }, SYNTH_TIMEOUT_MS)
            child.on('error', e => { clearTimeout(timer); reject(e) })
            child.on('close', code => {
                clearTimeout(timer)
                if (code === 0) resolve()
                else reject(new Error(`Piper failed (${code}): ${err.trim().split('\n').pop() ?? ''}`))
            })
            child.stdin.end(`${text.replace(/\s+/g, ' ').trim()}\n`)
        })
        return new Uint8Array(await readFile(out))
    } finally {
        await rm(out, { force: true })
    }
}
