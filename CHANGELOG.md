# Changelog

All notable changes to Rays Engineer. The app shows this file under Settings › Changelog, and each
release publishes its version's section as the release notes.

<!--
Format (parsed by Rays_Engineer.Desktop/src/shared/changelog.ts):
  ## [Unreleased]            changes on main that are not released yet
  ## [1.2.0] – 2026-11-05    one section per release, newest first
  ### Added | Changed | Fixed | Removed
  - one line per change (`code` and **bold** are allowed)
Before creating release/x.y.z, rename [Unreleased] to [x.y.z] – <date>; the release fails
without a section for its version.
-->

## [Unreleased]

## [1.0.0] – 2027-01-01

First open-source version.

### Added

- **Le Mans Ultimate**: finds LMU's telemetry folder, watches it and indexes new recordings; race results, incidents and a career page from LMU's result logs.
- **Assetto Corsa, ACC and Assetto Corsa Rally**: the app records them live from the games' shared memory while you drive.
- Analysis by distance against your best valid lap: traces, track model, corners, corner map, consistency, balance and setup, in up to four panes.
- Career: incident map, results and personal bests per track and car.
- Export and import of sessions (`.rses`) and single laps (`.rlap`).
- **Voice feedback** after a lap or rally stage, German or English, offline.
- **Claude integration**: Claude Desktop or Claude Code on the same PC can analyse your laps (Settings › Claude).
- Links to the Discord community and the bug tracker (Settings › About).
