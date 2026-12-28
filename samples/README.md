# Sample recordings

Test fixtures only: every file here is read by an automated test or the smoke test, nothing is shipped with the
app. They are recordings in the format of the date in the file name. After a game update keep them (old recordings
must stay readable) and add a new one if the format changed; remove a file when no test uses it any more.
The driver names
(and chat texts) in them are made up; `Settings.JSON` and `libraryfolders.vdf` are written by hand in the
original format. Replace names before you add a file (`CONTRIBUTING.md`).

| What | From | Purpose |
|---|---|---|
| `*.duckdb` **and** `*.duckdb.wal` | `…\Le Mans Ultimate\UserData\Telemetry\` | schema analysis, reader tests — always copy both files of a recording; a `.wal` alone cannot be read |
| `Settings.JSON` | `…\Le Mans Ultimate\UserData\player\Settings.JSON` | "recording disabled" detection |
| `libraryfolders.vdf` (optional) | `…\Steam\steamapps\libraryfolders.vdf` | folder detection test |
| `ac/`, `acr/` | raw captures of AC / AC Rally | tracker tests (see their READMEs) |
| `recorded/*.duckdb` | recordings the app made of AC, ACC and AC Rally | reader / analysis fixtures for recorded games (see `recorded/README.md`) |

GitHub rejects files over 100 MB (browser upload: 25 MB) — zip large recordings or use a
shorter session. `.duckdb` files are git-ignored elsewhere but allowed in this folder, so
`git add samples/` works.

## Analysis

```bash
cd Rays_Engineer.Desktop
npm run inspect-duckdb -- ../samples          # writes ../samples/analysis/*.inspect.json
```

The reports contain the file's metadata (driver name, Steam ID, car setup): do not commit them.
