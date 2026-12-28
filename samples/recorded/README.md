# Recordings made by the app

Real recordings of AC and ACC, written by the app itself (`src/worker/games/live/writer.ts`)
from the game's shared memory. Same layout as LMU's files plus the metadata `Game` and
`RecorderVersion`; read through `src/worker/telemetry/reader.ts`. Kept as fixtures for the
reader, the analysis and the indexer of recorded games. Lap times are what the app indexed.

| File | Game | Recorded | Content |
|---|---|---|---|
| `oesterreichring1979_urd_redbull_x2010_s1_2026-10-30T12_02_43Z.duckdb` | AC 1.16.4 (SM 1.7) | 2026-10-30, `RecorderVersion` 2 | Hotlap, oesterreichring1979 no_chicane (5892.9 m), urd_redbull_x2010_s1: out-lap, 7 laps (lap 1 invalid; best 0:59.891, lap 5), in-lap |
| `Zolder_ferrari_296_gt3_2026-10-27T17_07_04Z.duckdb` | ACC (SM 1.9) | 2026-10-27, `RecorderVersion` 1, no `TrackLength` in the metadata | Hotlap, Zolder, Ferrari 296 GT3: out-lap, 8 laps (laps 5 and 7 invalid; best valid 1:31.345, lap 8), partial last lap |

The driver name in the metadata is replaced. No `.wal` files: finished recordings are
checkpointed.
