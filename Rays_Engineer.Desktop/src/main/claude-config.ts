/**
 * Registers Rays Engineer's MCP server (src/mcp) with Claude Desktop and builds the
 * Claude Code command. Claude starts the server itself: the app's executable in Node mode
 * (ELECTRON_RUN_AS_NODE) with out/main/mcp.js. No Electron imports, so vitest can run it.
 */
import { existsSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ClaudeDesktopConfig, ClaudeStatus } from '../shared/ipc'

export const SERVER_NAME = 'rays-engineer'

export interface McpLaunch {
    command: string
    args: string[]
    env: Record<string, string>
}

export function mcpLaunch(execPath: string, mainDir: string, userDataDir: string): McpLaunch {
    return {
        command: execPath,
        args: [join(mainDir, 'mcp.js')],
        env: { ELECTRON_RUN_AS_NODE: '1', RAYS_USER_DATA: userDataDir },
    }
}

/**
 * Claude Desktop's config files: the standard location and, for the Microsoft Store build,
 * its virtualised copy under %LOCALAPPDATA%\Packages\Claude_*. Only folders that exist count
 * (Claude Desktop installed and started once).
 */
export function claudeDesktopConfigPaths(env: { platform: NodeJS.Platform; appData: string; localAppData?: string; home: string }): string[] {
    const dirs: string[] = []
    if (env.platform === 'win32') {
        dirs.push(join(env.appData, 'Claude'))
        const packages = env.localAppData ? join(env.localAppData, 'Packages') : null
        if (packages && existsSync(packages)) {
            for (const p of safeList(packages)) if (/^Claude_/i.test(p)) dirs.push(join(packages, p, 'LocalCache', 'Roaming', 'Claude'))
        }
    } else if (env.platform === 'darwin') {
        dirs.push(join(env.home, 'Library', 'Application Support', 'Claude'))
    } else {
        dirs.push(join(env.appData, 'Claude'))
    }
    return dirs.filter(d => isDir(d)).map(d => join(d, 'claude_desktop_config.json'))
}

function safeList(dir: string): string[] {
    try { return readdirSync(dir) } catch { return [] }
}

function isDir(p: string): boolean {
    try { return statSync(p).isDirectory() } catch { return false }
}

type ConfigJson = Record<string, unknown> & { mcpServers?: Record<string, unknown> }

/** null = not JSON / not an object (left untouched). */
export function parseConfig(text: string | null): ConfigJson | null {
    if (text === null || !text.trim()) return {}
    try {
        const v = JSON.parse(text) as unknown
        return v && typeof v === 'object' && !Array.isArray(v) ? (v as ConfigJson) : null
    } catch {
        return null
    }
}

export function entryState(config: ConfigJson | null, launch: McpLaunch): ClaudeDesktopConfig['state'] {
    if (!config) return 'unreadable'
    const e = config.mcpServers?.[SERVER_NAME] as Partial<McpLaunch> | undefined
    if (!e) return 'not-connected'
    const same = e.command === launch.command
        && JSON.stringify(e.args ?? []) === JSON.stringify(launch.args)
        && Object.entries(launch.env).every(([k, v]) => e.env?.[k] === v)
    return same ? 'connected' : 'outdated'
}

/** The config with our server added (or updated); every other key is kept as it was. */
export function withServer(config: ConfigJson, launch: McpLaunch): ConfigJson {
    const servers = config.mcpServers && typeof config.mcpServers === 'object' ? config.mcpServers : {}
    return { ...config, mcpServers: { ...servers, [SERVER_NAME]: launch } }
}

export function withoutServer(config: ConfigJson): ConfigJson {
    if (!config.mcpServers || !(SERVER_NAME in config.mcpServers)) return config
    const { [SERVER_NAME]: _removed, ...rest } = config.mcpServers
    void _removed
    return { ...config, mcpServers: rest }
}

function readText(path: string): string | null {
    try { return readFileSync(path, 'utf8') } catch { return null }
}

/** Writes via a temp file + rename; the first change keeps the original as `.rays-backup`. */
function writeConfig(path: string, before: string | null, config: ConfigJson): void {
    const backup = `${path}.rays-backup`
    if (before !== null && !existsSync(backup)) writeFileSync(backup, before, 'utf8')
    const tmp = `${path}.rays-tmp`
    writeFileSync(tmp, `${JSON.stringify(config, null, 2)}\n`, 'utf8')
    renameSync(tmp, path)
}

export function updateDesktopConfigs(paths: string[], launch: McpLaunch, connect: boolean): void {
    for (const path of paths) {
        const before = readText(path)
        const config = parseConfig(before)
        if (!config) throw new Error(`${path} is not valid JSON — fix or remove it in a text editor first.`)
        const next = connect ? withServer(config, launch) : withoutServer(config)
        if (next !== config || before === null) writeConfig(path, before, next)
    }
}

/** For PowerShell and cmd alike: double quotes around anything with spaces. */
function quote(s: string): string {
    return /[\s"]/.test(s) ? `"${s.replaceAll('"', '\\"')}"` : s
}

export function claudeCodeCommand(launch: McpLaunch): string {
    const env = Object.entries(launch.env).map(([k, v]) => `--env ${quote(`${k}=${v}`)}`).join(' ')
    return `claude mcp add --transport stdio --scope user ${env} ${SERVER_NAME} -- ${[launch.command, ...launch.args].map(quote).join(' ')}`
}

export function claudeStatus(paths: string[], launch: McpLaunch): ClaudeStatus {
    return {
        desktopConfigs: paths.map(path => ({ path, state: entryState(parseConfig(readText(path)), launch) })),
        codeCommand: claudeCodeCommand(launch),
        manualJson: JSON.stringify({ mcpServers: { [SERVER_NAME]: launch } }, null, 2),
    }
}
