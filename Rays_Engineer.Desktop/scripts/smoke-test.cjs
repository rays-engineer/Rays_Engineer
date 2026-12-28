/**
 * Launches a built app and checks the essentials end to end:
 * window loads, worker answers, SQLite index opens, DuckDB reads a file,
 * network stays blocked, a recording imports, and the Claude MCP server (started
 * the way Claude Desktop starts it) analyses a lap and saves a note the app shows.
 *
 *   node scripts/smoke-test.cjs [path-to-executable]
 *
 * Without an argument it runs the unpackaged build (out/) with the dev Electron.
 */
const { _electron } = require('playwright-core')
const { spawn } = require('node:child_process')
const { existsSync, mkdtempSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { dirname, join, resolve } = require('node:path')

const root = resolve(__dirname, '..')
const SAMPLE = resolve(root, '..', 'samples', 'Bahrain International Circuit_Q_2026-09-18T14_34_20Z.duckdb')

/** Starts the MCP server like Claude does (newline-delimited JSON-RPC on stdio) and returns a tool caller. */
function startMcp(launch) {
    const child = spawn(launch.command, launch.args, { env: { ...process.env, ...launch.env }, stdio: ['pipe', 'pipe', 'inherit'] })
    const pending = new Map()
    let buffer = ''
    let nextId = 1
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', chunk => {
        buffer += chunk
        let nl
        while ((nl = buffer.indexOf('\n')) >= 0) {
            const msg = JSON.parse(buffer.slice(0, nl))
            buffer = buffer.slice(nl + 1)
            pending.get(msg.id)?.(msg)
            pending.delete(msg.id)
        }
    })
    const request = (method, params) => new Promise((resolve, reject) => {
        const id = nextId++
        const timer = setTimeout(() => reject(new Error(`MCP ${method} timed out`)), 60_000)
        pending.set(id, msg => { clearTimeout(timer); msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result) })
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
    })
    const tool = async (name, args) => {
        const r = await request('tools/call', { name, arguments: args })
        if (r.isError) throw new Error(`${name}: ${r.content[0].text}`)
        return r.content[0].text
    }
    return { request, tool, close: () => child.stdin.end() }
}

async function makeDuckDb(file) {
    const { DuckDBInstance } = await import('@duckdb/node-api')
    const db = await DuckDBInstance.create(file)
    const c = await db.connect()
    await c.run('CREATE TABLE t AS SELECT range::DOUBLE AS v FROM range(100)')
    c.closeSync()
    db.closeSync()
}

async function main() {
    const exe = process.argv[2]
    const work = mkdtempSync(join(tmpdir(), 'rays-smoke-'))
    const duck = join(work, 'smoke.duckdb')
    const report = join(work, 'smoke.inspect.json')
    await makeDuckDb(duck)

    // RAYS_TEST_USER_DATA: never touch the real profile (Electron ignores APPDATA for its user-data folder on Windows).
    const env = { ...process.env, APPDATA: work, XDG_CONFIG_HOME: work, RAYS_TEST_USER_DATA: join(work, 'Rays Engineer') }
    const app = exe
        ? await _electron.launch({ executablePath: resolve(exe), args: [], env })
        : await _electron.launch({ executablePath: require('electron'), args: [root], cwd: root, env })

    const step = (msg) => console.log(`ok - ${msg}`)
    let importedId = null
    try {
        await app.evaluate(({ dialog }, paths) => {
            dialog.showOpenDialog = async (a, b) => {
                const title = (b ?? a)?.title ?? ''
                return { canceled: false, filePaths: [title.startsWith('Import') ? paths.sample : paths.duck] }
            }
            dialog.showSaveDialog = async () => ({ canceled: false, filePath: paths.report })
        }, { duck, report, sample: SAMPLE })

        const page = await app.firstWindow()
        // A fresh profile has no startup game: the game picker comes first.
        await page.waitForSelector('text=Choose your game', { timeout: 30_000 })
        await page.click('button:has-text("Le Mans Ultimate")')
        await page.waitForSelector('nav >> text=Sessions', { timeout: 30_000 })
        step('window loaded, game picked')

        const isolated = await page.evaluate(() => typeof require === 'undefined' && typeof process === 'undefined')
        if (!isolated) throw new Error('renderer has Node access')
        step('renderer isolated')

        const blocked = await page.evaluate(() => fetch('https://example.com').then(() => false, () => true))
        if (!blocked) throw new Error('network request was not blocked')
        step('network blocked')

        await page.click('nav >> text=Settings')
        await page.waitForSelector('text=Telemetry folder', { timeout: 15_000 })
        step('SQLite index opened (settings rendered)')

        await page.waitForSelector('section[aria-label="Licenses"] summary:has-text("Third-party software")', { timeout: 15_000 })
        if (exe) {
            // electron-builder extraResources: the license files next to the packaged app.
            for (const f of ['LICENSE.txt', 'NOTICE.txt', 'THIRD_PARTY_LICENSES.txt']) {
                if (!existsSync(join(dirname(resolve(exe)), 'resources', f))) throw new Error(`${f} missing in the installed app`)
            }
        }
        step('licenses shown')

        await page.click('section[aria-label="Diagnostics"] >> text=Show tools')
        await page.click('text=Check worker')
        await page.waitForSelector('text=Trace transfer', { timeout: 15_000 })
        step('worker RPC + binary transfer')

        await page.click('text=Inspect .duckdb…')
        await page.waitForSelector('text=saved to', { timeout: 30_000 })
        const r = require(report)
        if (r.tables.length !== 1 || r.tables[0].rowCount !== 100) throw new Error('unexpected inspect result')
        step(`DuckDB read (${r.duckdbLibraryVersion})`)

        await page.click('nav >> text=Sessions')
        await page.click('button:has-text("Import")')
        await page.waitForSelector('text=Bahrain International Circuit', { timeout: 60_000 })
        step('LMU recording imported')

        await page.click('nav >> text=Settings')
        await page.waitForSelector('section[aria-label="Claude"] >> text=Claude Code', { timeout: 15_000 })
        const status = await page.evaluate(() => window.api.claude.status())
        const launch = JSON.parse(status.manualJson).mcpServers['rays-engineer']
        const mcp = startMcp(launch)
        try {
            const init = await mcp.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } })
            if (init.serverInfo.name !== 'rays-engineer') throw new Error('unexpected MCP server info')
            // On a PC with LMU installed the app also indexes the real LMU recordings: look for the import,
            // which MCP lists once parsed (it may wait behind those recordings).
            let imported = null
            for (const until = Date.now() + 120_000; !imported && Date.now() < until; await new Promise(r => setTimeout(r, 2_000))) {
                const text = await mcp.tool('list_sessions', { track: 'Bahrain', limit: 100 })
                imported = text.startsWith('[') ? JSON.parse(text).find(x => x.imported) ?? null : null
            }
            if (!imported) throw new Error('MCP list_sessions did not find the import')
            importedId = imported.session_id
            const { laps } = JSON.parse(await mcp.tool('get_session', { session_id: imported.session_id }))
            const lap = laps.find(l => l.kind === 'lap')
            const analysis = JSON.parse(await mcp.tool('analyse_lap', { lap_id: lap.lap_id }))
            if (!(analysis.corner_count > 5) || !analysis.traction_data.startsWith('LMU')) throw new Error('MCP analyse_lap returned no corners')
            await mcp.tool('set_lap_note', { lap_id: lap.lap_id, text: 'Claude: smoke test note' })
            step(`MCP server: ${analysis.corner_count} corners analysed, note saved`)
        } finally {
            mcp.close()
        }

        // Voice feedback: off by default; the switch is stored by the worker.
        const voice = page.locator('section[aria-label="Voice feedback"]')
        const toggle = voice.locator('button[role=switch][aria-label="Voice feedback"]')
        if (await toggle.getAttribute('aria-checked') !== 'false') throw new Error('voice feedback is not off by default')
        await toggle.click()
        await page.click('nav >> text=Sessions')
        await page.click('nav >> text=Settings')
        await page.waitForSelector('section[aria-label="Voice feedback"] button[role=switch][aria-checked="true"]', { timeout: 15_000 })
        await page.click('section[aria-label="Voice feedback"] button[role=switch]')
        step('voice feedback settings stored')

        // Open the imported session itself (with LMU installed the list has other Bahrain sessions too).
        await page.evaluate(id => { location.hash = `#/sessions/${id}` }, importedId)
        await page.waitForFunction(() => [...document.querySelectorAll('input[aria-label^="Note for lap"]')].some(i => i.value === 'Claude: smoke test note'), null, { timeout: 15_000 })
        step('note from Claude shown in the app')

        await page.click('button[aria-label^="Game:"]')
        await page.click('[role=menuitemradio] >> text=Assetto Corsa Competizione')
        await page.waitForSelector('text=No Assetto Corsa Competizione recordings yet', { timeout: 15_000 })
        await page.click('nav >> text=Recording')
        await page.waitForSelector('text=Record automatically', { timeout: 15_000 })
        step('game switched (live recorder status)')
    } finally {
        await app.close()
    }
}

main().catch(err => {
    console.error(`not ok - ${err.message}`)
    process.exit(1)
})
