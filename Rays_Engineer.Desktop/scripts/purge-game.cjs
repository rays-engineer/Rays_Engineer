/**
 * Removes everything the app recorded for one game: its sessions in the index (laps, notes,
 * tags, references and trace cache go with them), the recordings and archived / imported
 * copies under the app's data folder, and the raw captures (Documents\Rays Engineer\Captures\<game>-*).
 *
 *   npm run purge-game -- <ac|acc|acr>          list what would be removed
 *   npm run purge-game -- <ac|acc|acr> --yes    remove it
 *
 * Files go to the Recycle Bin; the index is backed up first (index.before-purge-<time>.sqlite).
 * The app must be closed. LMU is refused: its recordings are the game's own files.
 *
 * better-sqlite3 is built for Electron, so the work runs in Electron as Node (ELECTRON_RUN_AS_NODE).
 */
const { execFileSync, spawnSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const GAMES = ['ac', 'acc', 'acr']

if (!process.env.RAYS_PURGE_CHILD) {
    // Parent (plain Node): re-run this file inside Electron as Node.
    const electron = require('electron')
    const r = spawnSync(electron, [__filename, ...process.argv.slice(2)], {
        stdio: 'inherit',
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', RAYS_PURGE_CHILD: '1' },
    })
    process.exit(r.status ?? 1)
}

function fail(msg) {
    console.error(msg)
    process.exit(1)
}

function powershell(script) {
    return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' }).trim()
}

const args = process.argv.slice(2)
const game = args.find(a => !a.startsWith('--'))
const yes = args.includes('--yes')
if (game === 'lmu') fail('LMU is not supported: its recordings are the game\'s own files (UserData\\Telemetry).')
if (!GAMES.includes(game)) fail(`Usage: npm run purge-game -- <${GAMES.join('|')}> [--yes]`)
if (process.platform !== 'win32') fail('Windows only.')

const userData = path.join(process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming'), 'Rays Engineer')
const indexPath = path.join(userData, 'index.sqlite')
// Same folder as Electron's app.getPath('documents') (follows a OneDrive redirect).
const documents = powershell("[Environment]::GetFolderPath('MyDocuments')")
const capturesDir = path.join(documents, 'Rays Engineer', 'Captures')

// The app keeps the index open and writes recordings: it must not run.
// (This script runs in electron.exe from the repo too: leave out its own process.)
const running = powershell(
    "Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne " + process.pid + " -and ($_.Name -eq 'Rays Engineer.exe' -or " +
    "($_.Name -eq 'electron.exe' -and $_.CommandLine -like '*Rays_Engineer*' -and $_.CommandLine -notlike '*purge-game*')) } | ForEach-Object { $_.ProcessId }",
)
if (running && yes) fail('Rays Engineer is running — close it (and npm run dev) first.')
if (running) console.log('(Rays Engineer is running: fine for this dry run, but close it before --yes.)\n')

const inside = p => {
    const rel = path.relative(userData, p)
    return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel)
}
const exists = p => { try { fs.statSync(p); return true } catch { return false } }

const files = new Set()
let sessions = []
let db = null
if (exists(indexPath)) {
    const Database = require('better-sqlite3')
    db = new Database(indexPath, { readonly: !yes })
    sessions = db.prepare('SELECT id, file_path, archived_path, track, car, recorded_at FROM sessions WHERE game = ?').all(game)
    for (const s of sessions) {
        for (const p of [s.file_path, s.archived_path]) {
            // Only the app's own copies; never a file elsewhere on the disk.
            if (p && inside(p)) for (const f of [p, `${p}.wal`]) if (exists(f)) files.add(f)
        }
    }
}
const recDir = path.join(userData, 'recordings', game)
const walk = dir => {
    if (!exists(dir)) return
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name)
        if (e.isDirectory()) walk(p)
        else files.add(p)
    }
}
walk(recDir)
const captures = exists(capturesDir)
    ? fs.readdirSync(capturesDir, { withFileTypes: true }).filter(e => e.isDirectory() && e.name.startsWith(`${game}-`)).map(e => path.join(capturesDir, e.name))
    : []

console.log(`Game: ${game}`)
console.log(`\nSessions in the index (${sessions.length}):`)
for (const s of sessions) console.log(`  #${s.id}  ${s.recorded_at ?? '?'}  ${s.track ?? '?'} · ${s.car ?? '?'}`)
console.log(`\nFiles under ${userData} (${files.size}):`)
for (const f of files) console.log(`  ${path.relative(userData, f)}`)
console.log(`\nRaw captures in ${capturesDir} (${captures.length}):`)
for (const c of captures) console.log(`  ${path.basename(c)}`)

if (!sessions.length && !files.size && !captures.length) {
    console.log('\nNothing to remove.')
    process.exit(0)
}
if (!yes) {
    console.log('\nDry run — nothing removed. Run again with --yes to remove the above (files go to the Recycle Bin).')
    process.exit(0)
}

if (db && sessions.length) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const backup = path.join(userData, `index.before-purge-${stamp}.sqlite`)
    db.exec(`VACUUM INTO '${backup.replaceAll("'", "''")}'`)
    console.log(`\nIndex backed up to ${backup}`)
    db.pragma('foreign_keys = ON')
    const ids = sessions.map(s => s.id)
    db.transaction(() => {
        const del = db.prepare('DELETE FROM sessions WHERE id = ?')
        for (const id of ids) del.run(id)
        // Sessions of other games are untouched; references of this game have gone with their laps.
        db.prepare('DELETE FROM reference_laps WHERE game = ?').run(game)
    })()
    console.log(`Removed ${ids.length} sessions from the index.`)
}
if (db) db.close()

const targets = [...files, ...captures]
if (targets.length) {
    const list = path.join(os.tmpdir(), `rays-purge-${process.pid}.txt`)
    fs.writeFileSync(list, targets.join('\n'), 'utf8')
    powershell(
        'Add-Type -AssemblyName Microsoft.VisualBasic; ' +
        `Get-Content -LiteralPath '${list.replaceAll("'", "''")}' -Encoding UTF8 | ForEach-Object { ` +
        "if (Test-Path -LiteralPath $_ -PathType Container) { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($_, 'OnlyErrorDialogs', 'SendToRecycleBin') } " +
        "elseif (Test-Path -LiteralPath $_) { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($_, 'OnlyErrorDialogs', 'SendToRecycleBin') } }",
    )
    fs.rmSync(list, { force: true })
    console.log(`Moved ${files.size} files and ${captures.length} capture folders to the Recycle Bin.`)
}
console.log('Done.')
