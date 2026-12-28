import { PassThrough } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { PROMPTS } from './instructions'
import { McpServer, PROTOCOL_VERSIONS, type ToolDef } from './server'

const echo: ToolDef = {
    name: 'echo',
    title: 'Echo',
    description: 'Echoes',
    readOnly: true,
    inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    run: args => {
        if (!args['text']) throw new Error('text is required')
        return `echo: ${String(args['text'])}`
    },
}

const server = () => new McpServer({ name: 'rays-engineer', title: 'Rays Engineer', version: '1.0.0' }, 'Be helpful.', [echo], PROMPTS)

describe('MCP server', () => {
    it('negotiates the protocol version and announces tools and prompts', async () => {
        const s = server()
        const known = await s.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } })
        expect(known).toMatchObject({ id: 1, result: { protocolVersion: '2025-03-26', serverInfo: { name: 'rays-engineer' }, instructions: 'Be helpful.' } })
        expect((known as { result: { capabilities: object } }).result.capabilities).toEqual({ tools: { listChanged: false }, prompts: { listChanged: false } })
        const unknown = await s.handle({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '1999-01-01' } })
        expect(unknown).toMatchObject({ result: { protocolVersion: PROTOCOL_VERSIONS[0] } })
    })

    it('lists and calls tools; a failing tool is a tool error, not a protocol error', async () => {
        const s = server()
        const list = await s.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
        expect(list).toMatchObject({ result: { tools: [{ name: 'echo', annotations: { readOnlyHint: true, openWorldHint: false } }] } })
        expect(await s.handle({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'echo', arguments: { text: 'hi' } } }))
            .toEqual({ jsonrpc: '2.0', id: 2, result: { content: [{ type: 'text', text: 'echo: hi' }] } })
        expect(await s.handle({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'echo', arguments: {} } }))
            .toEqual({ jsonrpc: '2.0', id: 3, result: { content: [{ type: 'text', text: 'Error: text is required' }], isError: true } })
        expect(await s.handle({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'nope' } })).toMatchObject({ error: { code: -32602 } })
    })

    it('renders prompts and rejects missing arguments', async () => {
        const s = server()
        const list = await s.handle({ jsonrpc: '2.0', id: 1, method: 'prompts/list' }) as { result: { prompts: { name: string }[] } }
        expect(list.result.prompts.map(p => p.name)).toEqual(['analyse-latest', 'analyse-lap', 'session-debrief'])
        const got = await s.handle({ jsonrpc: '2.0', id: 2, method: 'prompts/get', params: { name: 'analyse-lap', arguments: { lap_id: '42' } } })
        expect(JSON.stringify(got)).toContain('analyse lap 42')
        expect(await s.handle({ jsonrpc: '2.0', id: 3, method: 'prompts/get', params: { name: 'analyse-lap' } })).toMatchObject({ error: { code: -32602 } })
    })

    it('answers ping, ignores notifications and rejects unknown methods', async () => {
        const s = server()
        expect(await s.handle({ jsonrpc: '2.0', id: 1, method: 'ping' })).toEqual({ jsonrpc: '2.0', id: 1, result: {} })
        expect(await s.handle({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull()
        expect(await s.handle({ jsonrpc: '2.0', method: 'resources/list' })).toBeNull()
        expect(await s.handle({ jsonrpc: '2.0', id: 2, method: 'resources/list' })).toMatchObject({ error: { code: -32601 } })
        expect(await s.handle({ id: 3 })).toMatchObject({ id: 3, error: { code: -32600 } })
    })

    it('serves newline-delimited JSON over streams, in order, across chunk boundaries', async () => {
        const input = new PassThrough()
        const output = new PassThrough()
        let text = ''
        output.on('data', d => { text += String(d) })
        const done = server().serve(input, output)
        const a = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'echo', arguments: { text: 'one' } } })
        input.write(a.slice(0, 10))
        input.write(`${a.slice(10)}\n{not json}\n`)
        input.end(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' })}`)
        await done
        const lines = text.trim().split('\n').map(l => JSON.parse(l) as { id: number | null; error?: { code: number } })
        expect(lines.find(l => l.id === null)?.error?.code).toBe(-32700)
        expect(lines.filter(l => l.id !== null).map(l => l.id)).toEqual([1, 2])
    })
})
