# Releasing

For maintainers. A release is a GitHub release `vx.y.z` in this repository with the NSIS installer attached.

1. Everything for the release is merged into `main` and CI is green.
2. Pick the version `x.y.z` (patch for fixes, minor for features; no suffixes). The version in
   `package.json` does not matter, the workflow sets it from the branch name.
3. In [`CHANGELOG.md`](CHANGELOG.md), rename `## [Unreleased]` to `## [x.y.z] – YYYY-MM-DD` and add a new empty
   `## [Unreleased]` above it, through a pull request. The section becomes the release notes.
4. Create the branch `release/x.y.z` from `main`. That starts `release.yml`: lint, tests, build, installer,
   smoke test, then the release with the tag `vx.y.z` on the built commit.
5. Watch the run under _Actions › Release_, then install the result once over the old version.

If it fails, fix the cause on `main`, then delete and create the branch again.

Only the built-in `GITHUB_TOKEN` is used. Only maintainers may create `release/*` branches (repository ruleset).
The installer is not code-signed: a certificate would carry its owner's name.
