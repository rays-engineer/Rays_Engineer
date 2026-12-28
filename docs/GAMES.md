# Live data of the games

The files LMU writes itself are described in [SCHEMA.md](SCHEMA.md); its local API and shared memory are at the end
of this page.

Assetto Corsa, Assetto Corsa Competizione and Assetto Corsa Rally write no
telemetry files. Rays Engineer records them itself while the game is selected in the app
(`src/worker/games/`) and stores each run as a `.duckdb` in LMU's table layout with our own
channel names — see [SCHEMA.md › Rays recordings](SCHEMA.md#rays-recordings).

> **Status: partly verified.** The formats come from community sources. What our own captures confirmed is
> marked as verified below (AC, AC Rally, LMU's REST API); the rest is unverified, above all ACC and LMU's
> shared memory. Following the rule for `SCHEMA.md` (only verified facts), it lives here. To capture: select the game, then
> *Settings › Diagnostics › Raw capture* (start before the stage / session, stop when done: raw pages + decoded JSON in
> `Documents\Rays Engineer\Captures`).
> Kunos captures hold the whole mapped pages (also bytes past the structs we know);
> `npm run capture-fields -- <capture folder>` lists which fields change and what lies past the structs.

## Kunos shared memory (AC, ACC, AC Rally)

Three named file mappings, the same names in all three games: `Local\acpmf_physics`,
`Local\acpmf_graphics`, `Local\acpmf_static`. C structs with `#pragma pack(4)`, `wchar_t`
strings. Field lists: `src/worker/games/kunos/layout.ts`.

Sources:
- [LuizZak/AssettoCorsaRallyTelemetryReader](https://github.com/LuizZak/AssettoCorsaRallyTelemetryReader)
  — AC Rally physics + static (C#, MIT).
- [decnet100/acr_telemetry](https://github.com/decnet100/acr_telemetry) — ACC/AC Rally recorder;
  `docs/FIELDS.md` lists which physics fields AC Rally fills, `vendor/acc_shared_memory_rs`
  the ACC graphics/static parsers.
- [Spacefreak18/simapi](https://github.com/Spacefreak18/simapi) `include/acdata.h`.

**AC verified with a capture** (2026-10-08, AC 1.16.4 / SM 1.7, `samples/ac/`: hotlap, Red Bull Ring
National, Ferrari F2004, 7 laps of which AC rejected laps 3–6):
- Physics + graphics layout: speed, `gas`/`brake` 0…1, `steerAngle` −1…1, `rpms`, `gear`, fuel,
  temperatures (°C), tyre pressure (psi), `carCoordinates` (= mean of `tyreContactPoint`) all plausible.
  AC leaves `slipAngle`, `slipRatio` at 0 and `brakeTemp` at the air temperature.
- `accG[0]` < 0 in right-hand corners, `accG[2]` > 0 when accelerating (against the change of
  `heading` / speed, with net right steering on the clockwise track).
- **Map:** x east, **z south** — with z as north the lap ran anticlockwise; the app uses −z.
- **Laps:** in a hotlap the first crossing does not raise `completedLaps`; `iCurrentTime` resets and
  `normalizedCarPosition` wraps at the line, and `iLastTime` can change one sample *before*
  `completedLaps`. The tracker takes either signal as the crossing.
- **Validity:** AC has no flag. The rejected laps are exactly those with `numberOfTyresOut` > 2 at
  some point (valid laps reached 2). AC's `bestTime` string only follows valid laps, `iBestTime` all.
- **Sectors:** `currentSectorIndex` steps 0 → 1 → 0 on this 2-sector layout; `lastSectorTime` is the
  sector just completed (at the crossing: the last sector). `sectorCount` is not needed.
- The static page is all zero until a session is loaded (the raw capture now waits for it).

| Topic | Taken as | To verify |
|---|---|---|
| Physics layout | identical for ACC and AC Rally; AC older versions end earlier (read up to the mapped size); AC verified | offsets of `tyreContactPoint`, `slipAngle` in AC Rally |
| Graphics layout | AC and ACC agree up to `normalizedCarPosition`; ACC then has `activeCars`, `carCoordinates[60]`, `carID[60]`, `playerCarID` | AC Rally: which graphics fields are filled (acr_telemetry: partly empty in 0.2/0.3) |
| `status` | 0 off, 1 replay, 2 live, 3 pause | |
| `accG` | x lateral (< 0 = right-hand corner), y vertical, z longitudinal (< 0 = braking); AC verified | sign in ACC |
| `steerAngle` | −1…1, 1 = full right; AC verified | |
| `clutch` | 1 = pedal released | |
| `gear` | 0 = R, 1 = N, 2 = 1st | |
| Temperatures | AC Rally Kelvin, AC/ACC °C | ACC tyre core temperature |
| `slipAngle` | radians | units in ACC |
| Position | AC/ACC `carCoordinates` (player slot); AC Rally the mean of the four `tyreContactPoint`s (0/0 when stopped); north = −z in AC and AC Rally (verified); ACC east = −x (2026-11-04: with x as east right steering turned anticlockwise on the Zolder sample and Oulton Park was mirrored left to right — ACC files before `RecorderVersion` 3 are flipped when read) | |
| Lap distance | `normalizedCarPosition × trackSplineLength` (AC). ACC leaves `trackSplineLength` at 0 (recordings had no `Lap Dist`): the tracker writes `normalizedCarPosition` and the writer multiplies it at the end of the run by the lap length measured as metres driven (speed) over lap position covered, also stored as `TrackLength` (needs ¼ lap, else no `Lap Dist`) | ACC: is `trackSplineLength` ever filled? |
| Lap timing | crossing = `completedLaps` up or position wrap + `iCurrentTime` reset; `iLastTime` = lap time; ACC `isValidLap`, AC `numberOfTyresOut` > 2 = invalid (AC verified) | ACC |
| Sectors | each `currentSectorIndex` step writes `Split Time` (time since the lap start), any count: AC's `lastSectorTime` is the sector just completed, summed up (AC verified, 2 sectors); ACC's is already the time since the lap start, taken as is (from a user's Monza laps, 3 sectors: summed up, S2 showed S1 + S2 — ACC files before `RecorderVersion` 4 are repaired when read) | ACC with a capture |
| Other fields | recorded raw as extra channels (`kunos/channels.ts`, [SCHEMA.md › Rays recordings](SCHEMA.md#rays-recordings)); in the AC capture (Ferrari F2004) 55 of them carry values — DRS / ERS / KERS stay 0 (the car has none) | meaning and units of DRS / ERS / KERS (AC with a car that has them), ACC's `tc` / `abs` / `engineMap` |

**AC Rally verified with captures** (2026-10-08 and 2026-10-09, `samples/acr/stage.json`: Alsace La
Mossig, Skoda Fabia RS Rally2):
- Physics filled and plausible: speed, `gas`/`brake` 0…1, `steerAngle`, `rpms`, temperatures in
  **Kelvin** (air ≈ 288 K, tyre core 288–315 K, brakes up to 428 K), `tyreContactPoint` positions,
  `slipAngle`. `accG` signs as in AC. **Map:** north = −z, as in AC (right steering turned
  anticlockwise with z as north; a recording looked mirrored).
- Graphics (read with ACC's layout): only `packetId`, `distanceTraveled` (metres driven, counting
  before the start too), `carCoordinates` and **`currentTime`** change. `currentTime` is the stage
  clock as text (`"02:46.562"`): `"00:00.000"` until the start, it runs from the moment the car may
  go and stops at the finish line, then stays. `iCurrentTime`, `status`, `completedLaps`,
  `iLastTime`, `penaltyTime`, `normalizedCarPosition` and the sectors stay 0.
- **Penalties** (here 5 s for hitting a marshal before the start, 4 s for a reset) are not in the
  telemetry: the recorded time is the clock without them.
- **Static** is all zero until the stage has loaded (32 s into the capture, before the car is on the
  start road), then it holds `track` ("Alsace La Mossig"), `carModel` ("Skoda Fabia RS Rally2"),
  `playerName` and `trackSplineLength` (9513.7 m — not the stage length of ~4.6 km). A page left
  over from another Kunos game stays mapped until the game overwrites it.
- Before the start the car is driven to the start line (here ~88 m, then 7 s standing), so a start
  from "moving off" was wrong. A reset onto the road moved the car 9 m.
- When AC Rally leaves the stage the position jumps to 0/0; when it closes, the physics page goes
  to zero (the packet counter keeps running).
- **Conditions** (verified 2026-10-21, AC Rally captures of Alsace Sommet, Hyundai i20 N Rally2, set
  to dry / road wetness 100 / snow level 100, and Wales Ospreys gravel at 00:00; whole pages): the
  game publishes **no** weather, wetness, snow, grip, wind or time of day. `surfaceGrip`, `windSpeed`,
  `windDirection`, `rainTyres`, `trackGripStatus`, `rainIntensity*`, `trackStatus`, `clock`,
  `tyreDirtyLevel`, `airDensity`, `tyreWear`, `carDamage` and `suspensionDamage` stay 0 in all four
  (also through a crash), `tyreCompound` stays empty, and nothing lies past the known structs.
  What does change:
  - `airTemp` / `roadTemp` (K): road = air + 0–0.4 K; they follow the menu's forecast and the
    stage's height (dry 5.5–11.8 °C for a 12 ° forecast, rain 2.7–8.9, snow −8.3 … −2.0, gravel 3.5–7.9).
  - Grip shows only in the driving: combined G (lat/long) p90 1.21 dry, 0.92 wet, 0.94 snow, 0.98
    gravel; tyre friction |(fx, fy)| / wheelLoad p90 1.24 / 0.85 / 0.86 / 1.14. `abs` is 1 in ~10 %
    of the wet and snow samples and never in the dry or on gravel (meaning unverified).
  - Setup: `brakeBias` (0.52 on tarmac, 0.50 on gravel), `fuel` (30 l), tyre pressures (27.4 psi
    tarmac, also wet and snow, 31.0 psi gravel) — the tyre choice itself is not named.
  - Impacts: `accG` spikes (9.6 G with 113 → 15 km/h at the crash 2.85–2.89 km into Wales Ospreys,
    32 G at 4.09 km); the 5 s penalty is not in the telemetry.
  - Static: `tyreRadius`, `maxRpm`, `maxTorque`, `maxPower`, `maxFuel`, `suspensionMaxTravel` stay 0.
  - So the app estimates the tyre radii while driving (`kunos/radius.ts`: speed / wheel angular speed
    while |slipRatio| < 0.02, median per wheel, kept per car): 0.320–0.335 m in these runs; that gives
    `Wheel Speed` and with it the wheelspin / lock-up analysis (before 2026-10-21 AC Rally recordings
    had no `Wheel Speed`).
  - Recorded setup: brake balance, tyre pressures and fuel at the stage start, as metadata `CarSetup`
    in LMU's format (`VM_BRAKE_BALANCE`, `WM_PRESSURE-W_FL`…, `VM_FUEL_LEVEL`) → Setup view.
  - The event settings (weather preset, start time, time speed, last stage and car) are in the save
    game `%LOCALAPPDATA%\acr\Saved\SaveGames\PlayerDataSaveSlot.sav` (UE GVAS, last event only):
    `/Script/acr.WeatherOptions/Preset` `(WeatherType=WT_CLEAR,…)`, `…/StartingTime`
    `(TimeSeconds=0.000000)`, `…/TimeSpeed` `WT_SPEEDREALISTIC`. Road wetness, snow level and grip
    level: not decoded yet.
- After a finish the next recording opens at once, before another stage may be picked; when the
  static page then names another stage or car, that open run is restarted (fixed 2026-10-21: a
  Wales Ospreys run had been saved as the Alsace Sommet before it).

### AC Rally stages

Recorded per stage run, starting once the static page names stage and car (a run begun earlier is
restarted then), and going on after the finish through the run-out until the game leaves the stage
(position 0/0) or the car has stood 2 s. The session lists the parts as Warmup / Stage / Cooldown;
only the stage is timed and can be compared or become the reference. Warmup and cooldown open on
their own in Analysis (by distance travelled from their start: their Lap Dist is 0 or stands still). With the stage clock (`currentTime`): start = the clock leaving 0, at
`t − clock`; finish = the clock standing still for 1.5 s while the game runs, time = the clock
(**official**); restart = the clock going back; jumps (resets) do not end the run. Without a clock
(older versions): start = the car moving off after standing ≥ 1 s; finish = graphics
`completedLaps`/`iLastTime`, else standing ≥ 5 s after ≥ 300 m (**measured**, metadata
`TimingSource=measured`, shown as ≈); a jump > 30 m ends the run. Lap distance: graphics
`distanceTraveled` since the start if it counts, else integrated speed. Track/car names: static
`track` / `trackConfiguration` / `carModel`. AC Rally leaves `smVersion` / `acVersion` empty;
a static page with these fields comes from AC / ACC (its section can outlive the game) and is ignored.

## LMU local REST API (`localhost:6397`)

LMU itself runs a web server for its UI on `localhost:6397`; the endpoint list is LMU's own
swagger page (`http://localhost:6397/swagger/index.html` while LMU runs: 183 endpoints, no response schemas). The app uses it only with **Settings › LMU connection** on
(`src/worker/games/lmu-rest.ts`).

Verified 2026-11-13 (LMU in the main menu):

| Endpoint | Answer |
|---|---|
| `GET /navigation/state` | `{ loadingStatus, state: { gameState, gamePhase, navigationState, appBuild, … } }` — answers in the menu; the app uses it as "LMU is running" |
| `GET /rest/watch/replays` | array of `{ id, replayName, replayDirectory, size, timestamp, metadata: { eventType, sceneDesc, session } }`; `replayName` = file name without `.Vcr`; `timestamp` = session start + ≈ 3 s (the result log's `DateTime`); `id` = index in this list |
| `GET /rest/replay/isActive` | `400 Cannot check replay status when not in a session` in the menu |
| `GET /rest/profile/profileInfo/getProfileInfo` | name, nick, nationality, language, Steam id — **no driver / safety rating** (no endpoint has one; the rating is online only) |
| `GET /rest/race/car`, `/rest/race/track` | installed cars (676) / tracks (39) with `image` / `thumbnail` paths; a track has `id`, `shortName` (venue + version, e.g. "Circuit de Spa-Francorchamps 1.31"), `name` (layout / event, e.g. "6 Hours of Spa-Francorchamps"), `sceneDesc` |
| `GET /rest/race/track/{id}/trackmap` | `text/plain` JSON array of `{ type, x, y, z }` world points ≈ 5 m apart (Spa 1725, Bahrain 1435). `type` 0 = **centre line**, closed loop (Spa 6931 m vs LMU's 6981.6 m, Bahrain 5347 m), `type` 1 = **pit lane** (open, 870 / 1020 m — the samples' pit-lane snippets lie 2.5 m from it), `type` 2–40 and 106–143 = two-point pieces of 4.8 m / 0.6 m (pit boxes?, unused). Same world as the GPS channels (SCHEMA.md › GPS): map point = (x, z + 6 632 400) in the app's map coordinates. Works in the main menu. |

Replays and result logs (files): the `.Vcr` in `UserData\Replays` is written together with the
result log (same mtime ± seconds), named `<track> <P1|Q1|R1> <n>` (5 of 5 pairs on 2026-11-07).

*Watch in LMU*, verified 2026-11-13 with a loaded replay:
- **PUT / POST need a body:** without one LMU answers `400`; with any JSON body (the value, or `{}`) `200`.
- `GET /rest/watch/play/{id}` loads the replay (it opened); `GET /rest/replay/isActive` then answers `true`.
- `PUT /rest/watch/replaytime/{time}` jumps to `time` = **the session clock in s** (the result log's `et`):
  after 250 / 700 / 90 the replay stood at session time 250.5 / 700.5 / 90.5 (read 1.5 s later; session time =
  `/rest/watch/sessionInfo` › `startEventTime` + game-phase time elapsed; that answer lags ≈ 1 s).
- `PUT /rest/watch/focus/{slotid}` answers `200` with a body; that the slot id is the result log's `Name(id)` is
  assumed (the test replay had one car, slot 0). `/rest/watch/standings` lists `slotID` per car.
- `/rest/watch/sessionInfo` › `currentEventTime` stays 0 in a replay.

Not used yet, answers unknown: `getIncidentsList/{minTimeBetweenContacts}`,
`standings/history`, `getBookmarkedTimestamps`, `strategy/*` — *Settings › Diagnostics › LMU API answers* saves them.
`/rest/watch/trackmap` (replay screen) answers `{}` in the menu; the per-layout map above is the one the app uses.

**Caution:** during the first test LMU closed right after `GET /rest/garage/summary` (404) /
`GET /rest/garage/getVehicleCondition` in the main menu. The app never calls garage endpoints.

## LMU shared memory (`LMU_Data`) — UNVERIFIED

LMU publishes its live data in the file mapping `LMU_Data` (plus events `LMU_Data_HoldEvent` /
`LMU_Data_DataEvent` and a spin lock `LMU_SharedMemoryLockData`). The layout comes from the SDK header
LMU installs in `<LMU>\Support\SharedMemoryInterface\` (`SharedMemoryInterface.hpp`, `InternalsPlugin.hpp`,
© Studio 397, not redistributable — not in this repository). The offsets in `src/worker/games/lmu/layout.ts`
were computed with `offsetof()` against that header (MinGW g++, `#pragma pack(4)`, x64) on 2026-11-13:
324 824 bytes in total, scoring at 1632 (`ScoringInfoV01` 548 bytes, `VehicleScoringInfoV01[104]` of 584 bytes
from 2192), telemetry at 128 464 (`activeVehicles`, `playerVehicleIdx`, `playerHasVehicle`, then
`TelemInfoV01[104]` of 1888 bytes from 128 468).

The app reads the player's car only, for the voice feedback (`src/worker/games/lmu/`; LMU's own `.duckdb`
recordings stay the sessions). Assumptions to check with *Settings › Diagnostics › LMU shared memory capture*:
- telemetry updates with the physics, scoring a few times per second (rFactor 2 behaviour),
- local axes x = left, y = up, z = rearward (gLat = −ax, gLon = +az), world map = (x, −z),
- `mLapStartET` moves on exactly at the finish line, `mTotalLaps` / `mLastLapTime` follow with scoring,
- `mFrontTireCompoundName` names the compound of `mFrontTireCompoundIndex` (stored per car, see below),
- reading without LMU's lock gives usable samples.

Tyre compound names per car and index (`results/compounds.ts`) come from the result logs (`fcompound`, verified)
and from the shared memory while driving; they replace "Compound #n" in Conditions after a tyre change.
