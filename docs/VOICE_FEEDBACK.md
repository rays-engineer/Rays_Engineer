# Live voice feedback

A race engineer on the radio, while you drive:

- **Circuit** (Le Mans Ultimate, Assetto Corsa, ACC): after every valid lap one or two sentences — a new best, else
  where the most time went and why ("Plus drei Zehntel, das meiste in Kurve 4: zu früh gebremst.").
- **Rally** (AC Rally): after the finish, during the cool-down, a debrief of 4–6
  sentences — result, the biggest losses with their place ("bei Kilometer 3,2"), the strongest
  section, one tip for the next run. Nothing is said during a stage; starting the next stage cuts
  the debrief off.

Rule-based and offline. Off by default: **Settings › Voice feedback**. Le Mans Ultimate is read
live from its shared memory (`src/worker/games/lmu/`, layout not yet checked against the game, see
[GAMES.md › LMU shared memory](GAMES.md)); its tracker writes into the tap with a sink behind it that
records nothing (`StateOnlySink`) — LMU's own recordings stay the sessions and the comparison laps.

## How it works

```
game → source → tracker ─► FeedbackTap ─► recorder (unchanged)
                               │ frames of the lap / stage, lap end / stage start / finish
                               ▼
                    FeedbackEngine: lap from the frames (live-trace.ts) → same analysis as the
                    Analysis page and Claude's MCP tools (analysis-service.ts, coaching/coach.ts)
                    → LapSummary / StageSummary (coaching/summary.ts) → TemplateFeedbackGenerator
                               │ 'feedback' worker event
                               ▼
                    renderer: SpeechQueue → Piper (worker runs piper.exe → WAV) or system voice
```

| Part | File |
|---|---|
| Lap end / stage start / finish from the tracker's events | `src/worker/feedback/tap.ts` |
| Lap from in-memory frames, completeness checks | `src/worker/feedback/live-trace.ts` |
| Comparison laps (best lap / run, previous run) from the index | `src/worker/feedback/index-source.ts` |
| Summaries, causes, incidents; thresholds | `src/worker/coaching/summary.ts`, `thresholds.ts` |
| Wording (de/en), priorities, variants | `src/worker/feedback/templates.ts` |
| Generator interface, history, fallback | `src/worker/feedback/generator.ts` |
| When to speak on a circuit | `src/worker/feedback/speech-gate.ts` |
| Piper | `src/worker/feedback/piper.ts` |
| Speech outputs and queue | `src/renderer/src/lib/speech.ts`, `feedbackStore.ts` |

### Mode

`GAMES[game].lapModel` (`src/shared/games.ts`): `circuit` = LMU, AC, ACC; `stage` = AC Rally. The
trackers already decide laps and stages per game; the tap only listens.

### Triggers

- **Circuit:** the tracker's crossing (lap counter up or the lap position wrapping), then the lap's
  `Lap Time` event (> 0 = valid, 0 = invalid / track limits). Skipped: the out-lap (no crossing
  before it), laps with the car in the pit lane at any moment (in-lap, out-lap from the pits),
  invalid laps, laps with telemetry gaps > 1 s or less than 95 % of the lap distance.
- **Rally:** the start crossing (→ `cancel`), the finish crossing with its `Lap Time` event (→
  debrief). Restarts and retirements never finish, so they get nothing.

### Comparison

- Circuit: the best lap = the faster of the index's best valid lap (same game, track, car) and the
  session's best so far; the previous valid lap of the session for "gains".
- Rally: the best run of the stage + car in the index; "previous run" = the newest one.
- Without a comparison (first lap ever): times only; rally gets incidents and absolute findings.

### LapSummary / StageSummary

`lapTime`, `deltaToBest`, `deltaToPrevious`, `isPersonalBest`, `sectors` (with `deltaToBest`),
`losses` (top 3 corners ≥ 0.05 s, each with `cause`), `gain` (largest improvement on the previous
lap). Causes: `EARLY_BRAKING | LATE_BRAKING | LOW_MIN_SPEED | LATE_THROTTLE | WIDE_LINE | UNKNOWN` —
from the per-corner findings of the more expensive phase (`coach.ts`); `WIDE_LINE` = lines more than
3 m apart in the corner; `UNKNOWN` keeps the finding (e.g. wheelspin, a gear too high / too low) for the
wording ("ein Gang zu hoch, der Motor dreht zu niedrig").

Stage: `stageTime`, `deltaToPrevious`, `deltaToBest`, `splits` (the game's, if it reports any — AC Rally does not — else 1 km
segments), `losses` (top 5, plus `OFF_TRACK | SPIN | HEAVY_IMPACT`), `strongest` section.
Incidents are **heuristics** (`thresholds.ts`): impact = deceleration > 3.5 G with little brake;
spin / off = slowing below 15 km/h mid-stage (spin with > 50 % steering in the 3 s before); off =
the car jumping > 30 m (reset onto the road). All thresholds live in `FEEDBACK_THRESHOLDS`.

### Wording

Circuit priority: new best > biggest loss > the same corner again (top loss in 2 of the last 3 laps) >
improvement; "Normal" = one sentence, "Detailed" = two, "Best only" = only new bests. Rally: "Normal" =
result, biggest loss, tip; "Detailed" = 4–6 sentences. Times in tenths ("drei Zehntel", "1,4 Sekunden"),
lap times as "1 23 Komma 4". Several variants per sentence; a variant the last 3 announcements used
(or that starts like one of their sentences) is avoided.

The app stays offline: there is no online / Claude API generator. `FeedbackGenerator` and
`FallbackFeedbackGenerator` only allow another *local* generator to be plugged in later
(`createGenerator` in `live-feedback.ts`), with the templates as fallback.

### When it speaks

- **Circuit:** not straight after the line if a braking zone follows. The lap just driven gives the
  straights (no brake, ≥ 90 % throttle, ≥ 2 s); the announcement starts where the rest of a straight
  takes at least min(4 s, its speaking time). If the straight after the line is long enough that is
  right away; otherwise on the next one (on the Red Bull Ring National capture: 5–6 s after the line).
  A message not spoken within a lap is dropped; a newer lap message replaces an older waiting one.
- **Rally:** right after the finish; cancelled when the next stage starts.

The analysis of a lap takes well under a second (tested on the AC capture).

## Piper

[Piper](https://github.com/rhasspy/piper) gives natural local voices. The app neither downloads
(it blocks all network access) nor bundles it (≈ 20 MB engine + 60 MB per voice, voice licences
vary). Instead: download the Windows release (`piper_windows_amd64.zip`) and voices (`.onnx` +
`.onnx.json`, e.g. `de_DE-thorsten-medium`, `en_GB-alan-medium`) yourself, unpack into a folder and
choose it under **Settings › Voice feedback › Piper voices** (or put it in `%APPDATA%\Rays Engineer\piper`).
Without Piper, or when it fails, the system voices speak (`speechSynthesis` — Windows' own offline
voices; install German / English voices in Windows if missing).

## Tests

`src/worker/feedback/*.test.ts`, `src/worker/coaching/summary.test.ts`, `src/renderer/src/lib/speech.test.ts`.
Fixtures: the AC hotlap capture (`samples/ac`, 7 laps, 4 rejected by AC), the AC Rally stage capture
(`samples/acr`, with a gap at the reset, so no debrief), LMU Bahrain laps for the summaries, plus small synthetic sessions (pit laps,
telemetry gaps, incidents).
