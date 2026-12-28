/**
 * Writes the release notes of one version from CHANGELOG.md (repo root), for release.yml.
 * Fails if the changelog has no (non-empty) section for the version.
 *
 *   node --experimental-strip-types scripts/changelog-notes.ts <version> <out file>
 */
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { changelogSection } from '../src/shared/changelog.ts'

const [version, out] = process.argv.slice(2)
if (!version || !out) {
    console.error('Usage: changelog-notes.ts <version> <out file>')
    process.exit(2)
}
const text = await readFile(resolve(import.meta.dirname, '../../CHANGELOG.md'), 'utf8')
const notes = changelogSection(text, version)
if (!notes) {
    console.error(`CHANGELOG.md has no section "## [${version}] – <date>" with entries. Rename [Unreleased] to [${version}] before releasing.`)
    process.exit(1)
}
await writeFile(out, notes + '\n')
console.log(notes)
