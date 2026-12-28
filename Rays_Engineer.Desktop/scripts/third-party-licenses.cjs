#!/usr/bin/env node
/**
 * Writes build/THIRD_PARTY_LICENSES.txt: name, version, license and the full license text of
 * every package the app ships — the production dependencies (bundled into out/ or shipped in
 * node_modules) with their transitive and installed optional dependencies, plus Electron.
 * Most of these licenses (MIT, BSD, ISC, Apache-2.0, OFL) require their text to travel with
 * the app. Chromium's own notices ship as LICENSES.chromium.html next to the exe (Electron).
 *
 * Runs on postinstall and before every build; the app shows the file in Settings › About and
 * electron-builder copies it into the install folder (extraResources). Fails when a shipped
 * package has no license or one outside ALLOWED, so nothing slips in unnoticed.
 */
const { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync } = require('node:fs')
const { dirname, join } = require('node:path')

const DESKTOP = join(__dirname, '..')
const OUT = join(DESKTOP, 'build', 'THIRD_PARTY_LICENSES.txt')

/** Licenses that allow redistribution as part of this GPL-3.0 app. */
const ALLOWED = new Set(['MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', 'OFL-1.1', '0BSD', 'BlueOak-1.0.0', 'Unlicense', 'CC0-1.0', 'Python-2.0', 'Zlib'])

/** Resolves a dependency the way Node does: node_modules of the requiring package, then upwards. */
function resolvePkg(name, fromDir) {
    for (let dir = fromDir; ; dir = dirname(dir)) {
        const candidate = join(dir, 'node_modules', name, 'package.json')
        if (existsSync(candidate)) return dirname(candidate)
        if (dirname(dir) === dir) return null
    }
}

function licenseOf(pkg) {
    const l = pkg.license ?? pkg.licenses
    if (typeof l === 'string') return l
    if (Array.isArray(l)) return l.map(x => x.type ?? x).join(' OR ')
    if (l && typeof l === 'object') return l.type
    return null
}

/** "(MIT OR Apache-2.0)" is fine if one alternative is allowed; "A AND B" needs both. */
function isAllowed(expr) {
    const e = expr.replace(/[()]/g, '').trim()
    if (e.includes(' OR ')) return e.split(' OR ').some(isAllowed)
    if (e.includes(' AND ')) return e.split(' AND ').every(isAllowed)
    return ALLOWED.has(e)
}

function licenseTexts(dir) {
    return readdirSync(dir)
        .filter(f => /^(licen[cs]e|copying|notice)/i.test(f))
        .sort()
        .map(f => readFileSync(join(dir, f), 'utf8').trim())
}

function main() {
    const root = JSON.parse(readFileSync(join(DESKTOP, 'package.json'), 'utf8'))
    const seen = new Map() // dir → entry
    // Electron ships as its runtime only: its own dependencies just download it at install time.
    const queue = [...Object.keys(root.dependencies ?? {}).map(name => ({ name, from: DESKTOP, optional: false, deps: true })),
        { name: 'electron', from: DESKTOP, optional: false, deps: false }]
    while (queue.length) {
        const { name, from, optional, deps } = queue.shift()
        const dir = resolvePkg(name, from)
        if (!dir) {
            if (optional) continue // optional platform packages of other platforms
            throw new Error(`${name} (required from ${from}) is not installed — run npm install`)
        }
        if (seen.has(dir)) continue
        const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
        seen.set(dir, { name: pkg.name, version: pkg.version, license: licenseOf(pkg), homepage: pkg.homepage ?? null, texts: licenseTexts(dir) })
        if (!deps) continue
        for (const dep of Object.keys(pkg.dependencies ?? {})) queue.push({ name: dep, from: dir, optional: false, deps: true })
        for (const dep of Object.keys(pkg.optionalDependencies ?? {})) queue.push({ name: dep, from: dir, optional: true, deps: true })
    }

    // The same version installed twice (nested node_modules) is listed once.
    const unique = new Map([...seen.values()].map(e => [`${e.name}@${e.version}`, e]))
    const entries = [...unique.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))
    const problems = entries.filter(e => !e.license || !isAllowed(e.license)).map(e => `${e.name}@${e.version}: ${e.license ?? 'no license field'}`)
    if (problems.length) {
        console.error(`Shipped packages with a missing or unreviewed license:\n  ${problems.join('\n  ')}\nCheck each license and add it to ALLOWED in scripts/third-party-licenses.cjs if it permits redistribution.`)
        process.exit(1)
    }

    const head = [
        'Rays Engineer — third-party software',
        '',
        'Rays Engineer includes the following open-source packages. Each is the property of its',
        'authors and is used under the license reproduced below. Chromium, which Electron contains,',
        'lists its own components in LICENSES.chromium.html in the installation folder.',
        '',
        ...entries.map(e => `  ${e.name} ${e.version} — ${e.license}`),
        '',
    ]
    const body = entries.map(e => [
        '='.repeat(78),
        `${e.name} ${e.version} — ${e.license}${e.homepage ? `\n${e.homepage}` : ''}`,
        '-'.repeat(78),
        e.texts.length ? e.texts.join('\n\n') : `Licensed under ${e.license}; the package includes no separate license file.`,
        '',
    ].join('\n'))
    mkdirSync(dirname(OUT), { recursive: true })
    writeFileSync(OUT, [...head, ...body].join('\n'))
    console.log(`third-party licenses: ${entries.length} packages → ${OUT}`)
}

main()
