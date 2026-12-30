# Rays Engineer

Offline Windows app for sim-racing telemetry: **Le Mans Ultimate**, **Assetto Corsa**, **ACC** and
**Assetto Corsa Rally**. Reads LMU's own recordings, records the other games live and compares laps by
distance, so you see where you lose time and why. No account, no cloud, no tracking: the app blocks
every outgoing request.

- **Download:** [Releases](https://github.com/rays-engineer/Rays_Engineer/releases) (Windows 10/11, 64-bit).
  The installer is not code-signed, so SmartScreen warns: **More info → Run anyway**.
- **How to use it, with screenshots:** [`docs/USER_GUIDE.md`](docs/USER_GUIDE.md)
- **Questions, feedback, sharing laps:** [Discord](https://discord.gg/J68sD3CMHb)
- **Bugs and feature requests:** [Issues](https://github.com/rays-engineer/Rays_Engineer/issues)

This is a hobby project, made in spare time: no guaranteed support, answers can take a while.

## Build it yourself

Node.js 22, npm, Windows:

```bash
cd Rays_Engineer.Desktop
npm install
npm run dev          # app with hot reload
npm test             # unit tests
npm run lint
npm run build        # typecheck + production build
```

Debugging, architecture and security model: [`Rays_Engineer.Desktop/README.md`](Rays_Engineer.Desktop/README.md).
Want to help? Start with [`CONTRIBUTING.md`](CONTRIBUTING.md).

## Docs

|                                                            |                                                     |
| ---------------------------------------------------------- | --------------------------------------------------- |
| [`docs/USER_GUIDE.md`](docs/USER_GUIDE.md)                 | features and how to use the app                     |
| [`docs/GAMES.md`](docs/GAMES.md)                           | the games' data formats (sources, what is verified) |
| [`docs/SCHEMA.md`](docs/SCHEMA.md)                         | LMU file formats as verified against real files     |
| [`docs/VOICE_FEEDBACK.md`](docs/VOICE_FEEDBACK.md)         | live voice feedback                                 |
| [`docs/CLAUDE_INTEGRATION.md`](docs/CLAUDE_INTEGRATION.md) | the Claude integration (MCP server)                 |
| [`CHANGELOG.md`](CHANGELOG.md)                             | changes per version                                 |
| [`RELEASING.md`](RELEASING.md)                             | publishing a release (maintainers)                  |

## License

[GNU General Public License v3.0](LICENSE). Copyright (C) 2026 Rays Engineer contributors.

Rays Engineer is an independent tool and is not affiliated with, endorsed or sponsored by the makers or
publishers of the supported games. All game names and trademarks belong to their owners and are used only
to say which games the app works with.
