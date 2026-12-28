// In src/main because it reads files (src/shared is also type-checked for the renderer, without Node types).
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { UNRELEASED, changelogSection, parseChangelog } from '../shared/changelog'

const SAMPLE = `# Changelog

<!--
## [9.9.9] – 2000-01-01
-->

## [Unreleased]

### Added

- New thing

## [1.1.0] – 2026-11-05

### Added

- Feature **A**
- Feature \`B\` that is
  wrapped

### Fixed

- Bug

## [1.0.0] - 2026-10-01

### Added
`

describe('parseChangelog', () => {
    it('reads releases, groups and items, ignoring comments', () => {
        const r = parseChangelog(SAMPLE)
        expect(r.map(x => [x.version, x.date])).toEqual([[UNRELEASED, null], ['1.1.0', '2026-11-05'], ['1.0.0', '2026-10-01']])
        expect(r[1].groups).toEqual([
            { title: 'Added', items: ['Feature **A**', 'Feature `B` that is wrapped'] },
            { title: 'Fixed', items: ['Bug'] },
        ])
    })

    it('handles CRLF', () => {
        expect(parseChangelog(SAMPLE.replace(/\n/g, '\r\n'))[1].groups[0].items).toHaveLength(2)
    })
})

describe('changelogSection', () => {
    it('returns the section of a version', () => {
        expect(changelogSection(SAMPLE, '1.1.0')).toBe('### Added\n\n- Feature **A**\n- Feature `B` that is wrapped\n\n### Fixed\n\n- Bug')
    })

    it('is null for missing or empty versions', () => {
        expect(changelogSection(SAMPLE, '2.0.0')).toBeNull()
        expect(changelogSection(SAMPLE, '1.0.0')).toBeNull()
        expect(changelogSection(SAMPLE, '9.9.9')).toBeNull()
    })
})

describe('CHANGELOG.md', () => {
    it('parses: newest first, every release dated and with entries', () => {
        const text = readFileSync(resolve(__dirname, '../../../CHANGELOG.md'), 'utf8')
        const releases = parseChangelog(text)
        expect(releases.length).toBeGreaterThan(0)
        for (const [i, r] of releases.entries()) {
            if (r.version === UNRELEASED) { expect(i).toBe(0); continue }
            expect(r.version).toMatch(/^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/)
            expect(r.date).not.toBeNull()
            expect(changelogSection(text, r.version)).not.toBeNull()
        }
    })
})
