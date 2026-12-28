# Contributing

Thanks for helping. This is a hobby project, so reviews can take a while and not every idea gets merged.

## Before you start

- **Bugs:** open an issue with the bug form. **Security problems:** see [`SECURITY.md`](SECURITY.md), never a public issue.
- **Bigger changes** (new feature, new game, redesign): open an issue first, so nobody works for nothing.
  Small fixes can go straight to a pull request.

## Pull requests

1. Fork the repository, create a branch from `main`, keep one topic per pull request.
2. Set-up, commands and architecture: [`Rays_Engineer.Desktop/README.md`](Rays_Engineer.Desktop/README.md).
3. Run `npm run lint`, `npm test` and `npm run build`. CI repeats them and smoke-tests the installer.
4. User-facing changes get a line under `[Unreleased]` in [`CHANGELOG.md`](CHANGELOG.md).
5. A maintainer reviews and merges (squash).

AI tools are fine. You are responsible for what you submit: understand it, test it, and make sure it
follows the rules below.

## Rules for content

These keep the project legal and private. A pull request that breaks one is not merged.

- **No game content:** no text, images, sounds, models, tables or other data extracted from game files, no
  game logos, cover art or fonts, and no code that unpacks game archives or gets around a protection.
- **Only official or offered interfaces:** recordings and logs a game writes, shared memory, a local API,
  UDP telemetry. Document the layout in your own words; never copy SDK headers or a vendor's documents.
- **No code under an unknown or incompatible license.** Say where borrowed code comes from. New packages
  must pass `npm run licenses`.
- **No personal data:** recordings, logs, captures and screenshots contain driver names, sometimes Steam
  ids and names of other players. Replace them before you add a fixture (the samples use `Test Driver`).
- **No network access, no data collection, no ads, no donation links.**
- Name games in text only, and never suggest that a game's maker endorses the app.

## Rules for code

- UI texts, code and docs are English (the voice feedback also speaks German).
- Prefer a clean UI over more features.
- Data formats: only what is verified against real files goes into `docs/SCHEMA.md`; mark the rest as
  unverified in `docs/GAMES.md`.
- The sandbox, the CSP and the network block stay as strict as they are.

## License of contributions

Rays Engineer is licensed under the [GPL-3.0](LICENSE). By submitting a contribution you license it under
the same terms and confirm that you have the right to do so. You keep your copyright. If you wrote it for
an employer or during work, check first that you may publish it.
