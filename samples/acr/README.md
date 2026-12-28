# Assetto Corsa Rally capture

`stage.json`: the fields the stage tracker needs from a raw capture (Settings › Diagnostics › Raw capture) on
2026-10-09: Alsace La Mossig, Skoda Fabia RS Rally2, 5577 samples at ~17 Hz. Columns, one entry
per sample: `tMs` (since the first sample), physics `packetId` / `speedKmh`, the position as the
mean of the four `tyreContactPoint`s (`posX`, `posZ`), graphics `currentTime` (stage clock text),
`distanceTraveled`, `completedLaps`, `iLastTime`; `statics` lists every version of the static page
(empty until 32 s). Used by `src/worker/games/kunos/acr.test.ts`.

The run: creep to the start line (a 5 s penalty for hitting a marshal), stage clock from 61.0 s,
stuck and reset onto the road at 216 s (4 s penalty), clock stops at 02:46.562. Penalties do not
appear in the telemetry.
