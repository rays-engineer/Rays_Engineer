// CHANGELOG.md (repo root): shown in Settings › About and, per version, used as the release notes
// (scripts/changelog-notes.ts). The format is described in the file's header comment.

export interface ChangelogGroup {
    title: string // Added, Changed, Fixed, Removed, …
    items: string[]
}

export interface ChangelogRelease {
    version: string // 'Unreleased' or x.y.z
    date: string | null
    groups: ChangelogGroup[]
}

export const UNRELEASED = 'Unreleased'

const RELEASE = /^## \[([^\]]+)\](?:\s+[–—-]\s+(\d{4}-\d{2}-\d{2}))?\s*$/

export function parseChangelog(text: string): ChangelogRelease[] {
    const releases: ChangelogRelease[] = []
    let release: ChangelogRelease | null = null
    let group: ChangelogGroup | null = null
    const lines = text.replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/)
    for (const line of lines) {
        const r = RELEASE.exec(line)
        if (r) {
            release = { version: r[1], date: r[2] ?? null, groups: [] }
            releases.push(release)
            group = null
        } else if (release && line.startsWith('### ')) {
            group = { title: line.slice(4).trim(), items: [] }
            release.groups.push(group)
        } else if (group && /^[-*] /.test(line)) {
            group.items.push(line.slice(2).trim())
        } else if (group && group.items.length > 0 && /^\s+\S/.test(line)) {
            group.items[group.items.length - 1] += ' ' + line.trim() // wrapped list item
        }
    }
    return releases
}

/** The markdown of one version's section, without its `## [x.y.z]` heading; null if missing or empty. */
export function changelogSection(text: string, version: string): string | null {
    const release = parseChangelog(text).find(r => r.version === version)
    if (!release || release.groups.every(g => g.items.length === 0)) return null
    return release.groups
        .filter(g => g.items.length > 0)
        .map(g => `### ${g.title}\n\n${g.items.map(i => `- ${i}`).join('\n')}`)
        .join('\n\n')
}
