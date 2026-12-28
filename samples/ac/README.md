# Assetto Corsa capture

Raw capture (Settings › Diagnostics › Raw capture) on 2026-10-08, AC 1.16.4 (shared memory 1.7): hotlap,
Red Bull Ring National (ks_red_bull_ring, layout_national, 2317.4 m), Ferrari F2004.
4215 samples at ~12 Hz. Used by `src/worker/games/kunos/circuit.test.ts`.

- `physics.bin`: physics page records (800 bytes, `PHYSICS` in `kunos/layout.ts`), back to back.
- `graphics.bin`: graphics page records (296 bytes, `GRAPHICS_AC`), back to back, paired 1:1 with physics.
- `times.json`: time of each record pair in ms since the first one.

Laps: 40.138, 38.984 (valid); 38.559, 38.528, 50.412, 44.217 (rejected by AC: more than two
tyres off the track); 38.821 (valid). The static page was still empty when the capture started,
so it is not included.
