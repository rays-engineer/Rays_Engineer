# Claude integration

Claude can analyse your laps and stage runs and tell you where you lose time: braking too early
or too softly, coasting, getting on the throttle late or hesitantly, too much throttle for the
grip (wheelspin / traction control), lock-ups, a slow exit. It works with **Claude Desktop** or
**Claude Code** installed on the same PC — Rays Engineer uses no API key and no Claude API.

## How it works

```
Claude Desktop / Claude Code
   │ starts it, talks over stdin/stdout (MCP, JSON-RPC)
   ▼
"Rays Engineer.exe" in Node mode (ELECTRON_RUN_AS_NODE=1) + resources\app.asar\out\main\mcp.js
   ├─ index.sqlite  (sessions, laps, references, notes; opened, never migrated)
   └─ .duckdb recordings, read through the same reader and analysis as the app
```

- The server comes with the app (`src/mcp/`). Claude starts it with the app's own executable,
  so the native modules built for Electron load; Rays Engineer itself does not need to be open.
- It opens no port and makes no network request. Rays Engineer stays offline; **what Claude
  reads is sent to Anthropic by the Claude app**, like anything else you give Claude.
- Claude can save notes (lap and session), nothing else. An open app shows them within ~2 s
  (the worker watches the index for changes from other processes).

## Set-up

**Settings › Claude** in Rays Engineer:

- **Connect Claude Desktop** adds the server to `claude_desktop_config.json`
  (`%APPDATA%\Claude\`, and the Microsoft Store build's copy under
  `%LOCALAPPDATA%\Packages\Claude_*\LocalCache\Roaming\Claude\`). Every other setting is kept;
  the first change saves the original as `claude_desktop_config.json.rays-backup`.
  Then quit Claude Desktop completely (also from the tray) and start it again.
- **Claude Code:** copy the `claude mcp add …` command shown there and run it once in a terminal.
- **Set up by hand:** the `mcpServers` entry to paste into any MCP client's config.

The entry names the installed executable and data folder. The Settings page shows *outdated* if
the app was installed elsewhere since — connect again. Updates install to the same place, so the
entry keeps working.

## Using it

Ask Claude in your own words, for example:

- „Analysiere meine letzte Session in Rays Engineer.“ / “Analyse my last session in Rays Engineer.”
- “Why am I slower in corner 4 than on my best lap?”
- “Debrief my last stint and write a plan for the next session into the session note.”

Or use the prompts the server offers (in Claude Desktop under the **+** menu): *Analyse my latest
session*, *Analyse a lap*, *Session debrief*. In **Analysis**, **Ask Claude** copies a request that
names exactly the laps you are looking at — paste it into Claude.

### One lap or several?

One lap or stage run is enough: Claude then gets the absolute findings (coasting, hesitant
throttle, wheelspin / TC, lock-ups / ABS, countersteer) and every corner's numbers. Comparisons
make the advice much more precise:

| You have | Claude compares with |
|---|---|
| one lap of a track + car | nothing — absolute findings only |
| several laps (any sessions) | the reference: the best valid lap of the same game, track and car; for the best lap itself, the next best |
| an imported faster lap (`.rlap`) | that lap, if it is the best or you ask for it |
| a whole session | consistency per corner and which lap was best where (`session_overview`) |

## Tools

| Tool | What it returns |
|---|---|
| `list_sessions` | sessions of all games, newest first; filter by game, track, car |
| `get_session` | laps / stage parts with ids, times, sectors, validity, notes; the reference lap |
| `analyse_lap` | per corner: brake point, peak pressure and build-up, brake release, coasting, slowest point, throttle-on, time to full throttle, lifts, wheelspin / TC, lock-up / ABS, countersteer, gear, exit speed — lap and reference; time lost per phase; findings. Corners sorted by time lost |
| `corner_detail` | one corner every few metres as CSV: speed, throttle, brake, steering, gear (reference and lap), delta, traction |
| `session_overview` | lap times, best / theoretical best sectors, per corner segment the best lap, mean and spread, brake-point and min-speed spread |
| `get_channel` | any recorded channel on the distance grid (or the list of channels) |
| `get_setup` | the car setup stored in the recording (LMU) |
| `get_session_result` | LMU only: the session's official result from LMU's result log — grid and finish (overall, class), position / time / pit / compound / tyre wear per lap, the field's best laps, and the user's incidents (contacts, penalties, track limits, damage) with lap, distance, corner and places lost |
| `set_lap_note`, `set_session_note` | save a note (appends by default) |

Lap notes are one line in the app (line breaks become “ · ”); session notes are free text.

## Findings

Computed in `src/worker/coaching/coach.ts` (deterministic, unit-tested); Claude interprets them.
The live voice feedback (`docs/VOICE_FEEDBACK.md`) uses the same findings.
Corners are those of the reference lap. A corner's time loss
is split into **entry** (brake point → slowest point) and **exit** (slowest point → next corner,
straight included).

| Finding | Against the reference when |
|---|---|
| `brake-early` | brake point ≥ 8 m earlier and time lost on entry |
| `brake-late` | brake point ≥ 8 m later but slower at the slowest point or the exit |
| `brake-soft` | peak brake pressure ≥ 15 points lower |
| `brake-slow-build-up` | 90 % of the peak pressure reached ≥ 0.15 s later |
| `overslowed` | slowest point ≥ 3 km/h slower |
| `entry-too-fast` | faster at the slowest point but ≥ 3 km/h slower out |
| `coasting` | ≥ 0.3 s without brake or throttle, 0.25 s more than the reference (alone: ≥ 0.5 s) |
| `throttle-late` | throttle-on ≥ 10 m later relative to the apex, time lost on exit |
| `throttle-hesitant` | full throttle ≥ 0.3 s later after throttle-on (alone: ≥ 2 lifts) |
| `wheelspin` | TC active ≥ 30 % (LMU) / a wheel ≥ 10 % faster than the car ≥ 20 % of the throttle phase, 10 points more than the reference |
| `oversteer-on-throttle` | countersteering on the throttle (rally: only with wheelspin) |
| `lock-up` | ABS active much more than the reference (LMU; ABS on its own is normal) / a wheel ≥ 15 % slower than the car under braking |
| `brake-past-apex` | still braking > 15 m past the slowest point |
| `exit-slow` | ≥ 3 km/h slower out, time lost on the following straight |
| `gear-too-high` | far below the shift point at the slowest point (< 60 %) while one gear lower still fits (≤ 92 %); against a reference only with weaker exit acceleration or a lower reference gear |
| `gear-too-low` | gear used up at the slowest point (≥ 85 % of the shift point or an upshift within 40 m) with wheelspin or that early upshift, while one gear higher still pulls (≥ 55 %) |
| `gear` | another gear than the reference at the slowest point (a hint, when no rule above applies) |

**Gears:** the lap itself shows the gearbox — km/h per 1000 rpm per gear (median on the throttle)
and the shift point (median rpm before upshifts); `analyse_lap` returns it as `gearbox` and per
corner `rpm_at_slowest`, `rpm_one_gear_down` / `_up`, `upshift_after_slowest_m`, `exit_accel_g`.
No torque curve is known: the shift point stands in for the top of the useful rev range.

Traction data: **LMU** records no wheel slip (`docs/SCHEMA.md`), but its `TC` and `ABS` events
mark interventions. The app's own recordings (AC, ACC, AC Rally) carry wheel speeds
(wheel rotation × tyre radius), compared with the car's speed; AC Rally / ACC wheel radii are
unverified (`docs/GAMES.md`).

## Development

- Server: `src/mcp/` (`server.ts` protocol, `tools.ts`, `coach-data.ts` data access,
  `instructions.ts` what Claude is told). Built as `out/main/mcp.js` (`electron.vite.config.ts`).
- Try it after `npm run build`:
  `ELECTRON_RUN_AS_NODE=1 RAYS_USER_DATA=<data folder> npx electron out/main/mcp.js`, then type
  JSON-RPC lines (`{"jsonrpc":"2.0","id":1,"method":"tools/list"}`).
- Claude Desktop config: `src/main/claude-config.ts`. The smoke test imports a sample, starts the
  server with the exact command from Settings, analyses a lap, saves a note and checks the app shows it.
