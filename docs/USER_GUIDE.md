# User guide

What Rays Engineer does and how to use it. Changes per version: [`../CHANGELOG.md`](../CHANGELOG.md).

## Features

|                                                                                                                                                                                                      | Status |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| Game picker on start (or a fixed startup game), switch game in the sidebar — sessions, references and settings per game                                                                              | ✅     |
| AC, ACC, AC Rally: live recording from the games' shared memory — AC and AC Rally checked with real captures, ACC not yet, see [`GAMES.md`](GAMES.md)                                                           | 🧪     |
| Finds LMU's telemetry folder automatically (all Steam libraries, Documents) — changeable in Settings                                                                                                 | ✅     |
| Watches the folder and indexes new recordings once LMU has finished writing them                                                                                                                     | ✅     |
| Optional archive of every recording in the app's data folder (survives deletion in LMU)                                                                                                              | ✅     |
| Turn LMU's _Automatically Record Telemetry_ on/off from the app                                                                                                                                      | ✅     |
| Recording presets — writes LMU's `config.json` (channel frequencies)                                                                                                                                 | ✅     |
| Session metadata, laps (official LMU lap times, validity), sector times                                                                                                                              | ✅     |
| Reference lap per track + car (fastest valid lap; a comparison can use another)                                                                                                                           | ✅     |
| Analysis: delta, speed, throttle, brake, steering and gear vs. a reference lap — by distance, synced scrubbing and zoom                                                                              | ✅     |
| Track map as a 3D model with the time lost per corner, corner table (min speed, time gained/lost per corner)                                                                                                                    | ✅     |
| Corner map: one corner at a time — GPS lines, brake point, apex and throttle-on per lap                                                                                                              | ✅     |
| Consistency: lap-time spread, sector and corner consistency, theoretical best                                                                                                                        | ✅     |
| Balance: under-/oversteer estimate along the lap, per phase and per corner                                                                                                                           | ✅     |
| Setup: compares the setups stored in two recordings and what changed on track                                                                                                                        | ✅     |
| Any other recorded channel (tyre/brake temperatures, pressures, fuel, suspension, …) as an extra synced chart                                                                                        | ✅     |
| Export / import sessions (`.rses`) and single laps (`.rlap`), import also by drag & drop                                                                                                             | ✅     |
| LMU race results from LMU's result logs: finishing position (overall and class), positions per lap, contacts / penalties / track limits per session — click an incident to see it in the traces | ✅     |
| Career: races, wins, podiums, positions gained, incidents per 100 km, clean-driving distance, penalties; personal bests per track + car (all games) | ✅     |
| LMU: open a session's replay in LMU at an incident (optional LMU connection to the game on this PC; so far tested with a single-car replay) | 🧪     |
| Notes and tags per session, filter in the session list                                                                                                                                               | ✅     |
| Delete sessions (the original recording goes to the Recycle Bin)                                                                                                                                     | ✅     |
| Live voice feedback: a race-engineer call after every valid lap (LMU, AC, ACC) and a debrief after each rally stage (AC Rally) — offline, German or English; LMU's live data is not yet checked against the running game, see [`VOICE_FEEDBACK.md`](VOICE_FEEDBACK.md) | ✅     |
| Ask Claude (Claude Desktop / Claude Code on the same PC, no API key) where you lose time — it can save its tips as notes, see [`CLAUDE_INTEGRATION.md`](CLAUDE_INTEGRATION.md)                       | ✅     |

No account, no cloud, no network access: the app blocks every outgoing request. (The optional
Claude integration runs through _your_ Claude app, which sends what Claude reads to Anthropic.
The optional LMU connection talks only to LMU itself on this PC, `localhost:6397`.)

## Install

1. Run `Rays.Engineer.Setup.<version>.exe` from the [releases](https://github.com/rays-engineer/Rays_Engineer/releases) — it is
   not code-signed, so Windows SmartScreen warns: **More info → Run anyway**.
2. Pick your game on the first screen.
3. LMU: _Automatically Record Telemetry_ must be on — the app shows its state on the
   **Recording** page and can switch it (close LMU first). AC / ACC / AC Rally: nothing to set
   up, keep Rays Engineer open while you drive.

## How it works

### 1. Sessions

Drive in LMU with telemetry recording on. Every recording shows up in **Sessions** as soon as
LMU has finished writing it — grouped by day, with track, session type, car, lap count, best lap,
tags and notes. Filter by text or session type; **Import** (or drag & drop) adds `.rses` /
`.rlap` files from someone else.

![Session list](images/sessions.png)

### 2. A session

Open a session for its lap times, best sectors, the reference lap for this track + car,
notes and tags. Delete or export it as `.rses` from the top right.

![Session detail](images/session.png)

**Result (LMU).** LMU writes a result log after every session (`UserData\Log\Results`). When one
matches the session (same track and session type, recorded during it), the session shows the
result: finishing position (overall, and in class in multi-class races) with places gained,
your best lap against the fastest of the field / class, a position-per-lap chart in races, and
the **Incidents** list — contacts (with the other car or the object hit), penalties with their
reason, track-limit warnings and damage. Click an incident to open its lap in **Analysis**,
zoomed to the moment it happened; **All drivers** lists everyone's. The lap table shows your
position after each lap; **Tyres & fuel per lap** lists compound, tyre wear, fuel and virtual energy
from the log. With the LMU connection on (Settings), **Watch in LMU** opens the session's replay in
LMU — per incident too — and the session shows LMU's picture of the car.

### 3. Pick laps to compare

Click a lap time to open that lap on its own, or tick laps — also from other
sessions on the same track — into the **Compare** panel. The starred lap is the reference.
Each lap can be exported on its own as `.rlap`.

![Laps and compare panel](images/compare-basket.png)

### 4. Traces and the analysis panes

Delta, speed, throttle, brake, steering and gear of every lap against the reference, by track
distance. The **Track map** tab next to it shows your track as a model: a wall stands in every corner
that costs time (blue where the lap is faster), and the three most expensive corners carry their loss.
Click a corner to zoom the charts to it, point at its label for the likely cause, drag to turn the
model; with several compared laps, pick the one to show above it. Below are the values at the cursor and the
conditions panel, which flags laps driven in noticeably different weather or on other tyres
(compound per lap and the tyres' condition, 100 % = best; AC Rally names no compound). Without a
recorded track position the tab has no map and is called **At cursor**.

The analysis can be split into up to four panes, each with its own tabs — by default the graphs
on the left and the map and tables on the right. Drag a tab onto the edge of a pane to open it in
a new pane on that side, or into the middle of a pane to add it there; drag the divider between
panes to resize them (double-click resets). **×** closes a pane and moves its tabs to the first one.
The layout is remembered per game.

All tabs follow one cursor, zoom and corner: hovering a chart moves the dot on the track map,
highlights the corner in **Corners**, switches **Corner map** to that corner and marks the
mini-sector in **Consistency** and the slide in **Balance**; hovering the track map or a corner row
shows the cursor in the charts.

![Traces](images/analysis.png)

Drag across a chart to zoom (double-click to reset). **+ Channel** adds any other recorded
channel as an extra synced chart — here the front-left tyre temperature through T1.

![Zoomed into T1 with tyre temperature](images/analysis-zoom.png)

### 5. Corners

Every corner of the reference lap with apex, minimum and exit speed and brake point, and per
compared lap how much time it gained or lost from braking to the next corner, so a slow exit counts
where it happens. Point at the time for the likely cause. Click a corner to zoom the
charts to it (**Traces** opens if no pane shows it).

![Corner table](images/corners.png)

### 6. Corner map

One corner at a time: **Speed gap** shows it as a model, with the speed difference to the reference as a
wall; **Driven lines** shows the lines from GPS with brake point, apex and throttle-on markers. Plus apex
speed, brake point, throttle application, exit speed and time for each lap.

![Corner map](images/corner-map.png)

### 7. Consistency

Best, average, standard deviation and spread of the compared laps, how consistent each sector and
each corner is, and the theoretical best lap from sectors and mini-sectors.

![Consistency](images/consistency.png)

### 8. Balance

LMU records no yaw rate or tyre slip, so balance is estimated from the steering you used against
the steering the car usually needs for that line and speed: understeer / oversteer share in
corners, per corner phase, along the lap and per corner.

![Balance](images/balance.png)

### 9. Setup

Compares the setups LMU stored in two recordings — only the settings that differ — next to what
changed on track: top speed, slow and fast corner speed, brake points and balance.

![Setup comparison](images/setup.png)

### 10. Recording

Switch LMU's _Automatically Record Telemetry_ on or off and choose how often each channel is
sampled — presets from Light to Detailed, or set every channel yourself. The app writes LMU's
own config files (close LMU first).

For Assetto Corsa, ACC and AC Rally the page shows what the recorder is doing (current run, last saved
recording), switches **Record automatically** on or off and sets the sample rate (25, 50 or 100 Hz). The app
records only while it is open and that game is selected.

![Recording settings](images/recording.png)

### 11. Career

**Career** in the sidebar sums up LMU's result logs: races, wins, podiums and DNFs, positions
gained (finish vs grid; the class result in multi-class races) with your best comeback,
incidents per 100 km (contacts, penalties and track-limit warnings — LMU's "No further action"
entries do not count), how far you drove since your last incident and the share of invalid laps in
your recordings. The **Incident map** shows where on a track your incidents happened, over all your
sessions there — one dot per incident, coloured by type (filter them with the chips below the map);
click a dot to open that lap in **Analysis** at the moment it happened. **Results** lists every
session you drove (click: the session, or the result alone if no telemetry was recorded).
**Personal bests** lists your best valid lap and the theoretical best (best sectors combined)
per track and car — for every game.

![Career](images/career.png)

With the LMU connection on, the **track map** and the **corner map** draw LMU's official
centre line and pit lane instead of your own line (fetched once per layout and kept, so they
also work later without LMU running).

Settings › **LMU live data** shows whether the app receives LMU's shared memory (used for the
voice feedback while you drive; nothing is recorded from it). Settings › **Race results** shows the
results folder and the match window (how many minutes before / after a session a recording may start
to belong to it). Settings › **Appearance** has four colour themes. Settings › **LMU connection**
(off by default) lets the app talk to LMU's own local API on this PC.

Settings › **Diagnostics** collects the tools for troubleshooting and bug reports — raw captures
of the live data, LMU's API answers, a structural report of a recording, a worker check. None of
them is needed for normal use.

### 12. Ask Claude

**Settings › Claude › Connect Claude Desktop** (or the `claude mcp add` command for Claude Code)
lets Claude read your sessions through a small local server that comes with the app. Then ask
“Analyse my last session in Rays Engineer” — Claude gets every corner measured against your
reference (brake point and pressure, coasting, throttle, wheelspin / TC, lock-ups, exit speed,
time lost per phase) and tells you what to change; it can save the key points as a lap note.
In **Analysis**, **Ask Claude** copies a request for the laps on screen. One lap is enough for
tips; with a reference lap they get much more precise. Details:
[`CLAUDE_INTEGRATION.md`](CLAUDE_INTEGRATION.md).

### 13. Voice feedback

**Settings › Voice feedback** (off by default): after every valid lap in Le Mans Ultimate, Assetto
Corsa or ACC a sentence or two in race-engineer radio style — a new best, or where the most time went and why —
spoken on the next straight; after a rally stage in AC Rally a 30–45 s debrief
during the cool-down, cut off when the next stage starts. German or English, rule-based and offline;
system voices or, optionally, [Piper](https://github.com/rhasspy/piper) voices you add yourself.
Details: [`VOICE_FEEDBACK.md`](VOICE_FEEDBACK.md).
