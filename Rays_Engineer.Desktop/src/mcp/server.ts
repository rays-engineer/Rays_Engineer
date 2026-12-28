/**
 * A minimal Model Context Protocol server over stdio (newline-delimited JSON-RPC 2.0):
 * tools and prompts, nothing else. Written out instead of pulling in the SDK (and its
 * HTTP stack) — the app talks to no network, and this is all Claude Desktop / Claude Code need.
 */
import type { Readable, Writable } from 'node:stream'

/** Newest first; the client's version is accepted when we know it, else we answer with ours. */
export const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']

export interface JsonSchema {
    type: 'object'
    properties: Record<string, Record<string, unknown>>
    required?: string[]
    additionalProperties?: boolean
}

export interface ToolDef {
    name: string
    title: string
    description: string
    inputSchema: JsonSchema
    readOnly: boolean
    /** Returns the text Claude reads; a thrown error becomes a tool error Claude sees. */
    run(args: Record<string, unknown>): Promise<string> | string
}

export interface PromptDef {
    name: string
    title: string
    description: string
    arguments: { name: string; description: string; required: boolean }[]
    render(args: Record<string, string>): string
}

interface Request {
    jsonrpc: '2.0'
    id?: string | number | null
    method: string
    params?: Record<string, unknown>
}

type Response =
    | { jsonrpc: '2.0'; id: string | number | null; result: unknown }
    | { jsonrpc: '2.0'; id: string | number | null; error: { code: number; message: string } }

const PARSE_ERROR = -32700
const INVALID_REQUEST = -32600
const METHOD_NOT_FOUND = -32601
const INVALID_PARAMS = -32602

class RpcError extends Error {
    constructor(readonly code: number, message: string) { super(message) }
}

export class McpServer {
    private readonly tools: Map<string, ToolDef>
    private readonly prompts: Map<string, PromptDef>

    constructor(
        private readonly info: { name: string; title: string; version: string },
        private readonly instructions: string,
        tools: ToolDef[],
        prompts: PromptDef[],
    ) {
        this.tools = new Map(tools.map(t => [t.name, t]))
        this.prompts = new Map(prompts.map(p => [p.name, p]))
    }

    /** Handles one parsed message; null for notifications (no reply). */
    async handle(msg: unknown): Promise<Response | null> {
        if (!msg || typeof msg !== 'object' || (msg as Request).jsonrpc !== '2.0' || typeof (msg as Request).method !== 'string') {
            const id = msg && typeof msg === 'object' && 'id' in msg ? ((msg as Request).id ?? null) : null
            return { jsonrpc: '2.0', id, error: { code: INVALID_REQUEST, message: 'Invalid request' } }
        }
        const req = msg as Request
        const isNotification = req.id === undefined
        try {
            const result = await this.dispatch(req.method, req.params ?? {})
            return isNotification ? null : { jsonrpc: '2.0', id: req.id ?? null, result }
        } catch (err) {
            if (isNotification) return null
            const code = err instanceof RpcError ? err.code : -32603
            return { jsonrpc: '2.0', id: req.id ?? null, error: { code, message: err instanceof Error ? err.message : String(err) } }
        }
    }

    private async dispatch(method: string, params: Record<string, unknown>): Promise<unknown> {
        switch (method) {
            case 'initialize': {
                const asked = typeof params['protocolVersion'] === 'string' ? params['protocolVersion'] : ''
                return {
                    protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
                    capabilities: { tools: { listChanged: false }, prompts: { listChanged: false } },
                    serverInfo: this.info,
                    instructions: this.instructions,
                }
            }
            case 'ping':
                return {}
            case 'notifications/initialized':
            case 'notifications/cancelled':
                return null
            case 'tools/list':
                return {
                    tools: [...this.tools.values()].map(t => ({
                        name: t.name,
                        title: t.title,
                        description: t.description,
                        inputSchema: t.inputSchema,
                        annotations: { title: t.title, readOnlyHint: t.readOnly, destructiveHint: false, openWorldHint: false },
                    })),
                }
            case 'tools/call': {
                const tool = this.tools.get(String(params['name']))
                if (!tool) throw new RpcError(INVALID_PARAMS, `Unknown tool: ${String(params['name'])}`)
                const args = params['arguments'] && typeof params['arguments'] === 'object' ? (params['arguments'] as Record<string, unknown>) : {}
                try {
                    return { content: [{ type: 'text', text: await tool.run(args) }] }
                } catch (err) {
                    return { content: [{ type: 'text', text: `Error: ${err instanceof Error ? err.message : String(err)}` }], isError: true }
                }
            }
            case 'prompts/list':
                return {
                    prompts: [...this.prompts.values()].map(p => ({ name: p.name, title: p.title, description: p.description, arguments: p.arguments })),
                }
            case 'prompts/get': {
                const prompt = this.prompts.get(String(params['name']))
                if (!prompt) throw new RpcError(INVALID_PARAMS, `Unknown prompt: ${String(params['name'])}`)
                const raw = params['arguments'] && typeof params['arguments'] === 'object' ? (params['arguments'] as Record<string, unknown>) : {}
                const args = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, String(v ?? '')]))
                for (const a of prompt.arguments) if (a.required && !args[a.name]) throw new RpcError(INVALID_PARAMS, `Missing argument: ${a.name}`)
                return {
                    description: prompt.description,
                    messages: [{ role: 'user', content: { type: 'text', text: prompt.render(args) } }],
                }
            }
            default:
                throw new RpcError(METHOD_NOT_FOUND, `Method not found: ${method}`)
        }
    }

    /** Serves newline-delimited JSON-RPC on the streams until `input` ends. */
    serve(input: Readable, output: Writable): Promise<void> {
        const write = (r: Response) => output.write(`${JSON.stringify(r)}\n`)
        let buffer = ''
        let queue: Promise<void> = Promise.resolve()
        const line = (text: string) => {
            if (!text.trim()) return
            let msg: unknown
            try { msg = JSON.parse(text) } catch {
                write({ jsonrpc: '2.0', id: null, error: { code: PARSE_ERROR, message: 'Parse error' } })
                return
            }
            // Requests are answered in order; a long analysis holds back the next answer, not the read.
            queue = queue.then(async () => {
                const replies = Array.isArray(msg) ? await Promise.all(msg.map(m => this.handle(m))) : [await this.handle(msg)]
                for (const r of replies) if (r) write(r)
            })
        }
        return new Promise(resolve => {
            input.setEncoding('utf8')
            input.on('data', (chunk: string) => {
                buffer += chunk
                let nl: number
                while ((nl = buffer.indexOf('\n')) >= 0) {
                    line(buffer.slice(0, nl))
                    buffer = buffer.slice(nl + 1)
                }
            })
            input.on('end', () => {
                line(buffer)
                void queue.then(resolve)
            })
        })
    }
}
