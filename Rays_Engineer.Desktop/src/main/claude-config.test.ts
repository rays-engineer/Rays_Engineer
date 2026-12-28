import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
    claudeCodeCommand, claudeDesktopConfigPaths, claudeStatus, entryState, mcpLaunch, parseConfig, updateDesktopConfigs, withServer, withoutServer,
} from './claude-config'

const launch = mcpLaunch('C:\\Program Files\\Rays Engineer\\Rays Engineer.exe', 'C:\\Program Files\\Rays Engineer\\resources\\app.asar\\out\\main', 'C:\\Users\\me\\AppData\\Roaming\\Rays Engineer')

describe('Claude Desktop config', () => {
    it('adds, recognises and removes the server, keeping everything else', () => {
        const other = { preferences: { theme: 'dark' }, mcpServers: { files: { command: 'npx', args: ['x'] } } }
        const added = withServer(other, launch)
        expect(added.mcpServers).toEqual({ files: other.mcpServers.files, 'rays-engineer': launch })
        expect(added['preferences']).toEqual({ theme: 'dark' })
        expect(entryState(added, launch)).toBe('connected')
        expect(entryState(other, launch)).toBe('not-connected')
        expect(entryState(withServer(other, { ...launch, command: 'D:\\old\\Rays Engineer.exe' }), launch)).toBe('outdated')
        expect(withoutServer(added)).toEqual(other)
        expect(entryState(parseConfig('{ broken'), launch)).toBe('unreadable')
        expect(parseConfig('')).toEqual({})
    })

    it('writes the config with a backup and refuses to touch invalid JSON', () => {
        const dir = mkdtempSync(join(tmpdir(), 'rays-claude-'))
        const file = join(dir, 'claude_desktop_config.json')
        writeFileSync(file, '{"globalShortcut": "Ctrl+Space"}')
        updateDesktopConfigs([file], launch, true)
        const written = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
        expect(written['globalShortcut']).toBe('Ctrl+Space')
        expect(claudeStatus([file], launch).desktopConfigs).toEqual([{ path: file, state: 'connected' }])
        expect(readFileSync(`${file}.rays-backup`, 'utf8')).toBe('{"globalShortcut": "Ctrl+Space"}')
        updateDesktopConfigs([file], launch, false)
        expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ globalShortcut: 'Ctrl+Space', mcpServers: {} })

        const fresh = join(dir, 'new.json')
        updateDesktopConfigs([fresh], launch, true)
        expect(entryState(parseConfig(readFileSync(fresh, 'utf8')), launch)).toBe('connected')

        writeFileSync(file, '{ not json')
        expect(() => updateDesktopConfigs([file], launch, true)).toThrow(/not valid JSON/)
        expect(readFileSync(file, 'utf8')).toBe('{ not json')
    })

    it('finds the standard and the Microsoft Store config folders that exist', () => {
        const root = mkdtempSync(join(tmpdir(), 'rays-claude-'))
        const appData = join(root, 'Roaming')
        const local = join(root, 'Local')
        mkdirSync(join(appData, 'Claude'), { recursive: true })
        mkdirSync(join(local, 'Packages', 'Claude_pzs8sxrjxfjjc', 'LocalCache', 'Roaming', 'Claude'), { recursive: true })
        mkdirSync(join(local, 'Packages', 'Other_123'), { recursive: true })
        expect(claudeDesktopConfigPaths({ platform: 'win32', appData, localAppData: local, home: root })).toEqual([
            join(appData, 'Claude', 'claude_desktop_config.json'),
            join(local, 'Packages', 'Claude_pzs8sxrjxfjjc', 'LocalCache', 'Roaming', 'Claude', 'claude_desktop_config.json'),
        ])
        expect(claudeDesktopConfigPaths({ platform: 'win32', appData: join(root, 'none'), home: root })).toEqual([])
    })

    it('builds the Claude Code command with quoted paths', () => {
        expect(claudeCodeCommand(launch)).toBe(
            'claude mcp add --transport stdio --scope user --env ELECTRON_RUN_AS_NODE=1 --env "RAYS_USER_DATA=C:\\Users\\me\\AppData\\Roaming\\Rays Engineer" '
            + `rays-engineer -- "C:\\Program Files\\Rays Engineer\\Rays Engineer.exe" "${launch.args[0]}"`)
        expect(launch.args[0]).toMatch(/mcp\.js$/)
    })
})
