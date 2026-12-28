# LMU file formats

Everything here is verified against real files; some of them are test fixtures in [`samples/`](../samples/).
What is not verified is marked as unknown or unverified — nothing is assumed.

## Telemetry recordings (`UserData\Telemetry\*.duckdb`)

Verified with DuckDB 1.5.6 against 11 recordings (Bahrain, Spa; Practice, Qualify, Race; GT3; five of them are
in `samples/`) and 5 older WAL files. The samples were copied into new files to replace the driver name;
tables, rows and row order are unchanged.

### File naming

`<TrackName>_<P|Q|R>_<RecordingTime>.duckdb`, e.g.
`Bahrain International Circuit_R_2026-09-18T14_44_00Z.duckdb`. The letter matches
`SessionType` (`Practice`, `Qualify`, `Race`); the timestamp equals `RecordingTime`.

### Storage

DuckDB storage with **16 KB blocks** (`pragma_database_size`: `block_size = 16384`).

### Empty recordings

A recording can contain **no tables at all** (`Circuit de Spa-Francorchamps_R_…`, 12 KB).
Several recordings are only seconds long (garage → pit lane) and contain no lap.

### Write-ahead log (`<file>.duckdb.wal`)

- LMU can leave a DuckDB WAL next to a recording after the session ends (older samples had
  WALs for sessions from April to September; the newer samples have none).
- Some WALs contain the whole database from creation, others only appended rows.
- A WAL cannot be read without its main `.duckdb` file: DuckDB discards a WAL whose
  identifier does not match the database.
- Consequences for the app: a recording is the pair `.duckdb` + `.wal`; the WAL is not a
  "still recording" signal; both files are hashed, archived and exported together.

### Tables

101 tables: 3 meta tables, one table per continuous channel (56) and one per event (42).
Table names equal the channel/event names (with spaces, quote them: `"Lap Dist"`).

#### `metadata` (`key VARCHAR, value VARCHAR`), 12 rows

| key | example | note |
|---|---|---|
| `Version` | `1` | |
| `DriverName` | `Test Driver` | replaced in the samples |
| `SteamID` | `0` | 0 in all samples |
| `RecordingTime` | `2026-09-18T14_44_00Z` | UTC, `_` instead of `:` |
| `SessionTime` | `14:00:17` | **in-game time of day at the recording start (`t0`)**, see *Conditions* |
| `SessionType` | `Practice` / `Qualify` / `Race` | note: `Qualify`, not "Qualifying" |
| `TrackName` | `Bahrain International Circuit` | |
| `TrackLayout` | `Bahrain International Circuit` | equals `TrackName` in all samples |
| `WeatherConditions` | `Overcast`, `Mostly Cloudy`, `Overcast & Light Rain` | |
| `CarName` | `Team WRT 2024 #46:LM`, `Garage 59 2026 #10:WEC` | |
| `CarClass` | `GT3` | |
| `CarSetup` | JSON, ~38 000 chars | see below |

`CarSetup` is an object of 172 entries keyed by setting id (`VM_BRAKE_BALANCE`, …), each
`{ available, diffComparisonValue, isFreeSetting, key, lastSavedStringValue, maxValue,
minValue, numChangesValue, stringValue, value }`, e.g. `stringValue: "9 (Understeer)", value: 9`.

#### `channelsList` (`channelName VARCHAR, frequency INTEGER, unit VARCHAR`)

One row per continuous channel. Frequencies follow `config.json` (Default preset in the
samples: 1, 2, 5, 7, 10, 20, 50, 100 Hz). Units seen: `C`, `%`, `RPM`, `m`, `L`, `G`, `deg`,
`m/s`, `s`, `km/h`, `kW`, `Nm`, `Pa`, `kPa`, empty.

#### `eventsList` (`eventName VARCHAR, unit VARCHAR`)

One row per event table (42 in the samples).

#### Continuous channel tables

Columns `value` or `value1`…`value4` (four wheels), **no timestamp column**. Rows are
samples at the channel's `frequency` in insertion order (`rowid`).

**Time of a row: `t0 + rowid / frequency`**, where `t0` is the first `GPS Time` value,
which equals the smallest event `ts` (identical in every sample). Evidence:
- `GPS Time` (100 Hz) deviates from `t0 + rowid/100` by at most 2.5 ms in all files.
- `rows / frequency` agrees across all channels of a file to within one sample.
- The `Lap Dist` (10 Hz) wrap at the finish line lies 0–80 ms after the matching
  `Current Sector` event, i.e. within one sample period.

`t0` is a session clock in seconds, not 0 (e.g. 17.96, 2970.115).

Value conventions verified from ranges:

| Channel | Range / unit |
|---|---|
| `Throttle Pos`, `Brake Pos` (+ `Unfiltered`) | 0–100 % |
| `Steering Pos` (+ `Unfiltered`) | −100…100 %, **> 0 = steering right** (La Source / Spa and T1 / Bahrain, both right-handers) |
| `Ground Speed` | km/h |
| `Wheel Speed` (`value1–4`) | m/s (max ≈ `Ground Speed` / 3.6). Front and rear are equal; only left vs right differ by the corner radius → **no wheel-slip information**. value1/value3 and value2/value4 are the same side; value1 is faster in right-hand corners → 1 = left (FL, FR, RL, RR) |
| `G Force Lat` | G — **actually longitudinal**: correlation −0.99 with d(speed)/dt, 0.93 with brake; ≈ +2 G under braking |
| `G Force Long` | G — **actually lateral**: correlation −0.95 with steering × v²; **< 0 in right-hand corners** |
| `G Force Vert` | G |
| `Lap Dist` | m since the finish line, resets at each crossing; ≈ track length before the wrap (Bahrain ≈ 5384 m, Spa ≈ 6976 m); small negative values (−2 m) occur |
| `Total Dist` | m, cumulative over the recording |
| `GPS Latitude/Longitude` | deg — **not real-world positions** (Bahrain samples at ≈ 60° N), but metrically consistent: with x = lon · 111 320 · cos(lat), y = lat · 110 540 the lap path length matches `Lap Dist` (5316 vs 5384 m, 6961 vs 6976 m) and right-hand corners turn clockwise (≥ 99.8 % of samples) — the map is correct up to rotation, not mirrored. **They are LMU's world coordinates projected around 60° N / 0° E:** x (as above) = world x, `lat · 110 540 − 6 632 400` = world z — every GPS point of the 10 non-empty samples lies on average 2.4–3.6 m (max 18 m) from LMU's official centre line or pit lane (`/rest/race/track/{id}/trackmap`, docs/GAMES.md), no rotation or scaling needed |

The app normalises the swapped G channels when reading: `gLat` = −`G Force Long`
(> 0 = right-hand corner), `gLon` = `G Force Lat` (> 0 = braking).

#### Event tables

Columns `ts DOUBLE` + `value` or `value1`…`value4`. A row is written at recording start
(`ts = t0`, current state) and **whenever the value changes** — not when it stays the same.

Lap-related events (all verified against each other in the race and qualifying samples):

| Event | Meaning |
|---|---|
| `Current Sector` | sector the car is in: `1`, `2`, then **`0` for sector 3**. A change to `1` is a **finish-line crossing** — including the rolling start of a race, where `Lap` does not count up |
| `Lap` | LMU's lap counter; changes at crossings but not at the race start; starts at 0 or 1 depending on the session |
| `Lap Time` | official time of the lap that just ended, written at the crossing; **0 = invalid lap** (no event if the previous lap was invalid too) |
| `Last Sector1` | sector 1 time of the lap that just ended; 0 = invalid sector |
| `Last Sector2` | **cumulative** sector 1+2 time of the lap that just ended; 0 = invalid |
| `Current Sector1`, `Current Sector2` | same values, written when the car enters the next sector |
| `Best LapTime`, `Current LapTime` | session best / last valid lap time |
| `In Pits` | 1 while in the pit lane |
| `Finish Status` | 1 after the chequered flag |

Example (race): crossings at 128.625 (start), 260.88, 385.14, 509.6, 633.16, 756.88; `Lap Time`
at 260.88 = 132.247 = 260.88 − 128.625 (± 8 ms); sector 1 = 42.734 = 171.36 − 128.625
(`Current Sector` → 2), sector 1+2 = 98.071 = 226.7 − 128.625 (`Current Sector` → 0).

Other events seen: `Gear` (TINYINT; 0 = neutral — every shift passes through 0 for ≈ 43 ms,
which the app ignores below 200 ms; negative = reverse is unverified), `TC`, `ABS` (BOOLEAN, active —
interventions, not the setting: they switch on and off many times per lap (2579 `TC` rows in the race sample),
and in all 10 samples `ABS` is true almost only with the brake pressed (≥ 90 % of its true samples with
`Brake Pos` > 5 %, ≥ 98 % in 6 of them) and `TC` with the throttle open (≥ 85 % with `Throttle Pos` > 5 %)),
`SurfaceTypes` (`value1–4`), `Sector1/2/3 Flag`, `Headlights State`, `TyresCompound`, …

#### Conditions

Verified against the 10 non-empty samples:

- **In-game time of day:** `SessionTime − t0` gives the same session start in every file of a
  session (Bahrain: 13:59:58–14:00:01 for P/R, 13:44:58–13:44:59 for P/Q; Spa: 14:44:58–14:44:59
  for 5 files), so the clock at a lap start is `SessionTime + (lapStart − t0)` (assumes time
  scale 1×, the only one seen).
- `Track Temperature`, `Ambient Temperature` — channels, 1 Hz, `C` (Bahrain 26–28 / 28–29, Spa 17–20 / 16).
- `Wind Speed` — channel, 1 Hz, `m/s` (7 in all samples); `Wind Heading` in rad.
- `Minimum Path Wetness` — event, FLOAT, `%`: 0 at Bahrain (dry), 12.5–40 at Spa
  (`WeatherConditions` "Overcast & Light Rain" and the files before it).
- Not used (meaning unverified): `OffpathWetness` (BOOLEAN though unit `%`), `CloudDarkness`
  (always false).
- `TyresCompound` — event, `value1–4` (FL, FR, RL, RR), compound index; one row at the start in every
  sample (no tyre change recorded). It matches the setup in all 10: 0 where `WM_COMPOUND-W_*` says
  `Medium`, 1 where it says `Wet` (both GT3 cars). The index → name mapping of other cars (Hypercar:
  several dry compounds) is unknown.
- `CarSetup` is the state at the recording start: `WM_COMPOUND-W_*` texts carry the tread left then
  (Bahrain R: `100% Medium` / `99% Medium` = `Tyres Wear` 99.997 / 99.02 at t0).
- **Tyres** (the app's conditions): compound = the setup's `WM_COMPOUND-W_FL` text without the
  tread prefix (`"99% Medium"` → `Medium`, Spa Q: `Wet`) while `TyresCompound` (at the middle of the
  lap) keeps its start index; after a change it reads `Compound #<index>` (front / rear when they
  differ), since the name of another index is unknown. Condition = `Tyres Wear` (`value1–4`, % tread left, 100 new; 86–100 in the samples), mean of
  the four over the lap.

**Lap segmentation used by the app:** boundaries are the recording start, every
`Current Sector` change to 1 after the start, and the recording end. A segment between two
crossings is a complete lap; its time and validity come from `Lap Time` at the closing
crossing, its sectors from `Last Sector1` / `Last Sector2`. Segments touching the
recording start or end are partial (out-lap, formation lap, unfinished lap).

## Rays recordings

The app's own recordings of AC, ACC and AC Rally (`src/worker/games/live/writer.ts`)
use the table layout above, so the same reader, lap segmentation and export apply. Verified by
round-trip tests (`src/worker/games/live/*.test.ts`); where the game data comes from:
[GAMES.md](GAMES.md).

- One file per run (session or stage run) in `<app data>\recordings\<game>\`; written to
  `.inprogress\` first, moved in when the run ends. Runs under 20 s or without motion are deleted.
- `metadata` keys: `Game` (`acr`, `ac`, `acc`; missing = LMU), `StartTime` (session clock of
  row 0, always `0` — moved by `.rlap` exports), `TrackName`, `TrackLayout`, `CarName`,
  `DriverName`, `SessionType`, `RecordingTime`, `TrackLength` (m), `TimingSource`
  (`official` | `measured`), `RecorderVersion`, plus game versions (`SMVersion`, `ACVersion`);
  AC Rally adds `CarSetup` (brake balance, tyre pressures, fuel at the stage start; LMU's format).
- Continuous channels at one fixed rate (25/50/100 Hz, sample and hold), units normalised:
  `Speed` km/h, `Throttle`/`Brake`/`Clutch` 0–100 %, `Steering` −100…100 % (> 0 right), `RPM`,
  `G Lat` (> 0 right-hand corner), `G Long` (> 0 braking), `G Vert`, `Lap Dist` m, `Pos X`/`Pos Y`
  m (east/north), `Ambient Temperature`/`Track Temperature` °C; per wheel (FL, FR, RL, RR):
  `Wheel Speed` m/s, `Susp Travel` mm, `Tyre Pressure` kPa, `Tyre Temp`/`Brake Temp` °C,
  `Slip Angle` deg, `Slip Ratio`, `Wheel Load` N. Channels a game does not deliver are left out.
- AC, ACC, AC Rally (`RecorderVersion` 2+): every other numeric value of the physics and graphics
  pages as an extra channel at the same rate — raw game values with the game's meaning (unverified,
  see [GAMES.md](GAMES.md)), only temperatures in °C and angles in deg. E.g. `DRS`, `DRS Available`,
  `DRS Enabled`, `KERS Charge`, `KERS Input`, `KERS Energy` (kJ), `ERS Power Level`, `ERS Recovery Level`,
  `ERS Charging`, `ERS Heat Charging`, `TC`, `ABS`, `TC Level`/`ABS Level`/`Engine Map` (ACC), `Fuel`,
  `Turbo Boost`, `Brake Bias`, `Damage Front`…, wheel channels `Tyre Wear`, `Tyre Temp Inner/Middle/Outer`,
  `Camber`, `Pad Life`, …; the full list with field names: `src/worker/games/kunos/channels.ts`.
  Extra channels that stay 0 for the whole run (things the car or game does not have) are left out.
  The static page's remaining fields are metadata `Static.<field>` (e.g. `Static.hasERS`, `Static.maxRpm`;
  empty fields left out).
- Tyres (AC, ACC): event `Tyre Compound` = index into metadata `TyreCompounds` (JSON array of the
  game's names, AC e.g. `Slick Medium (M)`, ACC `Dry` / `Wet`), written on change; the lap's compound is
  the one at its middle, with ACC's `Current Tyre Set`. AC Rally names no compound (empty in the game).
  Tyre condition per lap: the extra channel `Tyre Wear` (AC only: the grip of AC's wear curve,
  99.5 new → 100 scrubbed in, falling as it wears — `samples/ac`; ACC and AC Rally leave it 0).
- Events with LMU's semantics: `Gear`, `Current Sector` (a change to 1 = start/finish crossing),
  `Lap Time` (0 = invalid), `Last Sector1`, `Last Sector2` (cumulative), `In Pits`. A rally stage
  is one "lap" from the start to the finish crossing.
- `Split Time` (app only, for any number of sectors, e.g. AC's 2): one row per
  sector boundary, at the boundary, value = cumulative time since the lap start (s). If a lap has
  split rows, its sectors come from them (the last one ends at `Lap Time`) instead of
  `Last Sector1` / `Last Sector2`.

## Result logs (`UserData\Log\Results\*.xml`)

Verified against 253 real logs (March–November 2026, LMU 1.3, online
"Multiplayer" and offline "Race Weekend"; `samples/results` keeps five of them as test fixtures, with made-up driver names).
Parser: `src/worker/results/parser.ts`.

- **One file per session**, written once at the end of the session. File name
  `<local time of writing>-<2 digits><P1|Q1|R1>.xml`, e.g. `2026_09_29_18_13_49-61Q1.xml`;
  the time is the local end of the session, the letter + number name the session element.
- UTF-8, `<!DOCTYPE rF […]>`, root `<rFactorXML version="1.0">` → `<RaceResults>`.
- Header elements of `<RaceResults>`: `Setting` (`Multiplayer`, `Race Weekend`), `DateTime`
  (Unix time of the event start), `TrackVenue` (equals the telemetry `TrackName`), `TrackCourse`,
  `TrackEvent` (e.g. "6 Hours of Spa-Francorchamps"), `TrackLength` (m), `GameVersion`, rule settings
  (`DamageMult`, `FuelMult`, `TireMult`, `MechFailRate`, …).
- **One session element**: `<Practice1>`, `<Qualify>` or `<Race>` (no others seen). Inside:
  `DateTime` = **Unix time of the session start** (UTC), `Minutes`, `Laps` (`2147483647` = unlimited),
  `<Stream>` (events), one `<Driver>` per entry, `MostLapsCompleted`, `FormationAndStart`.

### Session clock

Every `et` (attribute of stream entries and laps) is the **same clock as `ts` in LMU's telemetry**
of that session. Evidence: Spa qualifying 2026-09-29 — the log's lap 3 of the user starts at
`et="291.4199"` with time `165.3161`; the recording `…_Q_2026-09-29T16_05_27Z.duckdb` has the finish
line crossing (`Current Sector` → 1, `Lap` → 2) at `ts` 291.42 and `Lap Time` 165.3161 at 456.74.
The log numbers that lap 3 where the telemetry `Lap` counter says 2: match laps by time, not number.

Session start (`DateTime`) and end (start + the last `et`/lap end in the log) bracket the telemetry
files of the session: their `RecordingTime` lies in between (Spa P and Q samples).

### `<Driver>`

`Name`, `VehName` (= telemetry `CarName`, e.g. "Garage 59 2026 #10:WEC"), `CarType`, `CarClass`,
`CarNumber`, `TeamName`, `isPlayer` (**online every human has `1`**, offline only the user — find the
user by name, e.g. the telemetry `DriverName` or `Settings.JSON` › `DRIVER` › `Player Name`),
`GridPos`, `Position`, `ClassGridPos`, `ClassPosition`, `BestLapTime` (s), `FinishTime` (s, session
clock), `Laps`, `Pitstops`, `FinishStatus` (`Finished Normally`, `DNF`, `DQ`, `None` in practice /
qualifying), `DNFReason` (`Accident`, `Engine`, `Suspension`, `DNF`), `ControlAndAids`, `Swap` (driver
changes). Grid / class grid only in races. The slot id is not in the driver block; it appears in the
stream as `Name(id)` and as `ID` attribute.

`<Lap num p et s1 s2 s3 topspeed fuel fuelUsed ve veUsed twfl twfr twrl twrr fcompound rcompound FL FR RL RR [pit="1"]>time</Lap>`:
`num` lap number (1 = first), `p` **overall position at the end of the lap**, `et` **session clock at
the lap start**, text = lap time in s or `--.----` (no time: invalid / out lap), `s1`–`s3` sector
times (missing = invalid), `topspeed` km/h, `fuel` / `fuelUsed` and `ve` / `veUsed` fractions of tank /
virtual energy (`ve` missing on cars without), `tw**` tyre wear per wheel (1 = new), compounds as
`<index>,<name>` (e.g. `0,Medium`), `pit="1"` on laps with a pit stop (258 of 15 423 laps).

### `<Stream>` entries (all with `et`)

| Element | Text / attributes | Notes |
|---|---|---|
| `Incident` | `A(15) reported contact (39.97) with another vehicle B(4)` / `… with Immovable` (also `Post`, `Sign`, `Wheel`, `Wing`, `Cone`) | Car-to-car contacts are reported **by both cars** (two entries, different values, within ≈ 0.1–0.5 s). The number's unit is unknown (seen 2–5000). |
| `Penalty` | `Driver`, `ID`, `Penalty` (`Drive Thru`, `Stop/Go`, `Time`, `Disqualify`), `Time`, `Laps`, `Reason` (`Speeding`, `Speeding In Pitlane`, `Track Limits`, `Exiting Pits Under Red`, `Out of position`, `Jumped the start`, `Erratic driving`, `Driving Too Slow`, energy limit — localised in the server's language) | |
| `TrackLimits` | `Driver`, `ID`, `Lap`, `WarningPoints`, `CurrentPoints`, `Resolution`; text `No Further Action` (most), `Warning`, `Invalid Lap Cut Track`, `Drive Through Penalty`, `Stop Go Penalty`, `Disqualify` | **Every entry is written twice** (identical). The penalty texts repeat a `Penalty` entry of the same moment. |
| `Sector` | `… reports new suspension damage` / `engine damage`; `… set new best for sector n` | |
| `Score` | `Name(id) lap=n point=0/1/2 t=… et=…` | sector timing, not used |
| `ChatMessage` | chat text | ignored by the app |

## Recording config (`UserData\Telemetry\config.json`)

```json
{
    "Channels": { "<channel>": { "Frequency": <Hz, integer>, "Name": "<channel>" }, … },
    "Events":   { "<event>":   { "Name": "<event>" }, … }
}
```

- LMU's default file: 56 channels, 42 events; frequencies 1–100 Hz. It is identical to the app's *Default*
  preset (`src/shared/presets/medium.json`).

## Player settings (`UserData\player\Settings.JSON`)

- JSON object of sections (`CHAT`, `Controls`, `DRIVER`, `Game Options`, …), CRLF line
  endings, two-space indentation, no BOM.
- Each option `"<name>"` may have a description sibling `"<name>#"`.
- Automatic recording: `"Game Options"` → `"Automatically Record Telemetry"`: `true | false`
  (description: *"Enables automatic telemetry recording every time you drive. Recordings
  can be manually run when this is off or stopped via the Telemetry Recording key bind."*).
- Related, untouched by the app: `"Record Replays"`, `"Record Hotlap"`.

## Steam (`steamapps\libraryfolders.vdf`)

- KeyValues text format: `"libraryfolders" { "<n>" { "path" "<dir>" … "apps" { "<appid>" "<size>" } } }`,
  backslashes escaped (`\\`).
- LMU's app id `2399420` appears in the `apps` block of the library it is installed in.
