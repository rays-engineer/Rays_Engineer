/**
 * Summarises a Kunos raw capture (Settings › Diagnostics › Raw capture):
 * which fields of physics / graphics / static change, their range, and which 4-byte words
 * past the known structs are ever non-zero (fields a game added that we do not know yet).
 *
 *   npm run capture-fields -- <capture folder> [--game ac|acc|acr] [--all]
 *
 * --all also lists the constant fields. The game defaults to the folder name ("acr-2026-…").
 */
import { readFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { GRAPHICS_AC, GRAPHICS_ACC, PHYSICS, STATIC, decode, type Layout, type Value } from '../src/worker/games/kunos/layout.ts'

interface Stats { min: number; max: number; distinct: Set<string>; nonZero: number }

function fmt(v: number): string {
    return Number.isInteger(v) ? String(v) : v.toPrecision(5)
}

function describe(s: Stats): string {
    if (s.distinct.size <= 6) return [...s.distinct].join(' | ')
    if (s.min === Infinity) return `${[...s.distinct].slice(0, 4).join(' | ')} … (${s.distinct.size} values)` // text
    return `${fmt(s.min)} … ${fmt(s.max)} (${s.distinct.size} values)`
}

function add(stats: Map<string, Stats>, key: string, v: number | string): void {
    let s = stats.get(key)
    if (!s) stats.set(key, (s = { min: Infinity, max: -Infinity, distinct: new Set(), nonZero: 0 }))
    if (typeof v === 'number') {
        if (!Number.isFinite(v)) return
        s.min = Math.min(s.min, v)
        s.max = Math.max(s.max, v)
        if (v !== 0) s.nonZero++
        if (s.distinct.size < 500) s.distinct.add(fmt(v))
    } else {
        if (v !== '') s.nonZero++
        if (s.distinct.size < 500) s.distinct.add(JSON.stringify(v))
    }
}

/** Record size from the capture's README ("graphics.bin: records of 4096 bytes"), else the struct size. */
function recordSize(readme: string, file: string, known: number): number {
    const m = new RegExp(`${file.replace('.', '\\.')}[^\\n]*?(?:records of|page,) (\\d+) bytes`).exec(readme)
    return m ? Number(m[1]) : known
}

async function page(dir: string, file: string, l: Layout, readme: string, showAll: boolean): Promise<void> {
    let raw: Buffer
    try { raw = await readFile(join(dir, file)) } catch { console.log(`\n## ${file}: missing`); return }
    const size = recordSize(readme, file, l.size)
    const n = Math.floor(raw.byteLength / size)
    console.log(`\n## ${file}: ${n} records of ${size} bytes (known struct ${l.size})`)
    const fields = new Map<string, Stats>()
    const extra = new Map<string, Stats>()
    for (let i = 0; i < n; i++) {
        const view = new DataView(raw.buffer, raw.byteOffset + i * size, size)
        for (const [name, v] of Object.entries(decode(l, view)) as [string, Value][]) {
            if (Array.isArray(v)) v.forEach((x, k) => add(fields, `${name}[${k}]`, x))
            else add(fields, name, v)
        }
        for (let at = l.size; at + 4 <= size; at += 4) {
            const int = view.getInt32(at, true)
            if (int === 0 && !extra.has(`+${at}`)) continue
            add(extra, `+${at}`, int)
        }
    }
    const rows = [...fields].filter(([, s]) => showAll || s.distinct.size > 1)
    for (const [name, s] of rows) console.log(`  ${name.padEnd(28)} ${s.distinct.size > 1 ? 'varies ' : 'const  '} ${describe(s)}`)
    if (!showAll) console.log(`  (${fields.size - rows.length} constant fields hidden; --all shows them)`)
    if (extra.size) {
        console.log(`  past the known struct (byte offset: as int32 / as float32):`)
        for (const [at, s] of extra) {
            const off = Number(at.slice(1))
            const floats = new Set<string>()
            for (let i = 0; i < n && floats.size < 6; i++) floats.add(fmt(raw.readFloatLE(i * size + off)))
            console.log(`    ${at.padEnd(7)} nonzero in ${s.nonZero}/${n}: ${describe(s)}  ~f32: ${[...floats].join(' | ')}`)
        }
    } else if (size > l.size) {
        console.log('  nothing past the known struct (all zero)')
    }
}

async function main(): Promise<void> {
    const args = process.argv.slice(2)
    const showAll = args.includes('--all')
    const gameIdx = args.indexOf('--game')
    const game = gameIdx >= 0 ? args[gameIdx + 1] : undefined
    const dirArg = args.find((a, i) => !a.startsWith('--') && !(gameIdx >= 0 && i === gameIdx + 1))
    if (!dirArg) {
        console.error('usage: npm run capture-fields -- <capture folder> [--game ac|acc|acr] [--all]')
        process.exit(2)
    }
    const dir = resolve(dirArg)
    const g = game ?? basename(dir).split('-')[0]
    const readme = await readFile(join(dir, 'README.txt'), 'utf8').catch(() => '')
    console.log(`# ${dir} (${g})`)
    if (readme) console.log(readme.trim().split('\n').at(-1))
    await page(dir, 'physics.bin', PHYSICS, readme, showAll)
    await page(dir, 'graphics.bin', g === 'ac' ? GRAPHICS_AC : GRAPHICS_ACC, readme, showAll)
    await page(dir, 'static.bin', STATIC, readme, showAll)
}

main().catch(err => {
    console.error(err)
    process.exit(1)
})
