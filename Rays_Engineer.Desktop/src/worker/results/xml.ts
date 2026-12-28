/**
 * Minimal XML reader for LMU's result logs: elements, attributes and text, entities decoded.
 * The logs are small (< 0.5 MB), flat and machine-written; no namespaces, CDATA or mixed content.
 */

export interface XmlNode {
    name: string
    attrs: Record<string, string>
    text: string
    children: XmlNode[]
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

export function decodeEntities(s: string): string {
    if (!s.includes('&')) return s
    return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (m, e: string) => {
        if (e[0] === '#') {
            const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
            return Number.isFinite(code) ? String.fromCodePoint(code) : m
        }
        return ENTITIES[e] ?? m
    })
}

const ATTR = /([A-Za-z_][\w.-]*)\s*=\s*("([^"]*)"|'([^']*)')/g

function parseAttrs(s: string): Record<string, string> {
    const attrs: Record<string, string> = {}
    for (const m of s.matchAll(ATTR)) attrs[m[1]!] = decodeEntities(m[3] ?? m[4] ?? '')
    return attrs
}

/** Parses `xml` into its root element; throws on unbalanced tags. */
export function parseXml(xml: string): XmlNode {
    const root: XmlNode = { name: '#document', attrs: {}, text: '', children: [] }
    const stack: XmlNode[] = [root]
    const tag = /<(\?[^>]*\?|!--[\s\S]*?--|!DOCTYPE(?:[^[>]|\[[\s\S]*?\])*|\/?[A-Za-z_][\w.-]*[^>]*?\/?)>/g
    let last = 0
    for (const m of xml.matchAll(tag)) {
        const top = stack[stack.length - 1]!
        if (m.index! > last) top.text += xml.slice(last, m.index)
        last = m.index! + m[0].length
        const body = m[1]!
        if (body[0] === '?' || body[0] === '!') continue
        if (body[0] === '/') {
            const name = body.slice(1).trim()
            if (stack.length < 2 || top.name !== name) throw new Error(`Unexpected </${name}>`)
            top.text = decodeEntities(top.text.trim())
            stack.pop()
            continue
        }
        const selfClosing = body.endsWith('/')
        const inner = selfClosing ? body.slice(0, -1) : body
        const nameEnd = inner.search(/[\s/]|$/)
        const node: XmlNode = { name: inner.slice(0, nameEnd), attrs: parseAttrs(inner.slice(nameEnd)), text: '', children: [] }
        top.children.push(node)
        if (!selfClosing) stack.push(node)
    }
    if (stack.length !== 1) throw new Error(`Unclosed <${stack[stack.length - 1]!.name}>`)
    const el = root.children[0]
    if (!el) throw new Error('No root element')
    return el
}

export function child(n: XmlNode, name: string): XmlNode | undefined {
    return n.children.find(c => c.name === name)
}

export function childText(n: XmlNode, name: string): string | null {
    const c = child(n, name)
    return c && c.text !== '' ? c.text : null
}
