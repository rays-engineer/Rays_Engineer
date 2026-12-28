/**
 * Rays Engineer's MCP server for Claude Desktop / Claude Code (docs/CLAUDE_INTEGRATION.md).
 * Runs as a separate process: the app's own executable with ELECTRON_RUN_AS_NODE=1 and this
 * script (so the native modules built for Electron load), started by Claude over stdio.
 * The app does not need to be running; nothing here opens a port or talks to the network.
 */
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { format } from 'node:util'
import { CoachData } from './coach-data'
import { INSTRUCTIONS, PROMPTS } from './instructions'
import { McpServer } from './server'
import { createTools } from './tools'

// stdout carries the protocol: everything else goes to stderr (Claude logs it).
for (const level of ['log', 'info', 'warn', 'debug'] as const) {
    console[level] = (...args: unknown[]) => { process.stderr.write(`${format(...args)}\n`) }
}

/** Electron's userData of the app ("Rays Engineer" under the platform's config folder). */
function defaultUserData(): string {
    if (process.platform === 'win32') return join(process.env['APPDATA'] ?? join(homedir(), 'AppData', 'Roaming'), 'Rays Engineer')
    if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support', 'Rays Engineer')
    return join(process.env['XDG_CONFIG_HOME'] ?? join(homedir(), '.config'), 'Rays Engineer')
}

function appVersion(): string {
    try {
        return String((JSON.parse(readFileSync(join(__dirname, '..', '..', 'package.json'), 'utf8')) as { version?: string }).version ?? '0.0.0')
    } catch {
        return '0.0.0'
    }
}

const data = new CoachData(process.env['RAYS_USER_DATA'] || defaultUserData())
const server = new McpServer(
    { name: 'rays-engineer', title: 'Rays Engineer', version: appVersion() },
    INSTRUCTIONS,
    createTools(data),
    PROMPTS,
)

void server.serve(process.stdin, process.stdout).then(() => {
    data.close()
    process.exit(0)
})
