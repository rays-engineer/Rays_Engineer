/** What Claude is told about the server (MCP `instructions`) and the ready-made prompts. */
import type { PromptDef } from './server'

export const INSTRUCTIONS = `Rays Engineer is a local sim-racing telemetry app (Le Mans Ultimate, Assetto Corsa, ACC, Assetto Corsa Rally). These tools read the user's own recorded sessions on this PC. In AC Rally a "lap" is a stage run.

How to analyse:
1. Find the lap: list_sessions (newest first) → get_session → take the lap the user means, else the fastest valid lap (stage run).
2. analyse_lap measures every corner (braking, coasting, throttle, traction) and compares it with a reference lap: by default the best valid lap of the same game, track and car (it can come from another session or be an imported lap of a faster driver). The findings are computed, not guessed — interpret them, do not recompute them.
3. Before precise advice on a corner, look at it with corner_detail (traces every few metres, lap vs reference). get_channel reads any other recorded channel; get_setup shows the car setup (e.g. brake bias with lock-ups); session_overview shows consistency and which lap was best in which corner.
4. LMU races, qualifying and practice: get_session_result gives LMU's official result (grid → finish, position per lap, tyre wear, pit stops) and the user's incidents with corner and places lost. Use it for race debriefs ("lost 3 places through the contact in corner 5 on lap 7") and to explain slow laps (incident, penalty served, pit stop) before coaching technique on them. Online every human is marked as player in LMU's log; the tool finds the user by name.

How to coach:
- Prioritise by time lost. Give 3–5 points, each with: where (corner number, its label, distance in m), what the data shows (numbers against the reference), what to do (concrete: "brake about 10 m later and build pressure faster", "wait for the car to rotate, then open the throttle progressively"), and roughly what it is worth.
- Time lost is split per phase: entry = brake point to the slowest point, exit = slowest point to the start of the next corner (includes the straight). Negative = time gained. Findings of the same phase share that loss.
- Gear choice: analyse_lap gives the gearbox the lap shows (km/h per 1000 rpm per gear, the rpm the driver shifts up at) and per corner the rpm at the slowest point, what it would be one gear down / up, the exit acceleration and an upshift right after the apex. Findings gear-too-high / gear-too-low already apply rules (far below the shift point while a lower gear fits; gear used up with wheelspin or an early upshift); you may reason further with these numbers and corner_detail (rpm column). The torque curve is not known: the shift point stands in for the top of the useful rev range, so say "probably" and suggest trying it. In rally, slippery surfaces often favour the higher gear.
- Separate cause from symptom: a slow exit after an over-slowed entry is an entry problem; late braking that costs exit speed is not a gain.
- With only one lap (no reference) only absolute findings exist (coasting, hesitant throttle, wheelspin / TC, lock-ups / ABS, countersteer). Say so, and that a second lap, more laps in one session, or an imported faster lap (.rlap) enables comparisons.
- Data limits: LMU records no wheel slip — traction comes from TC and ABS activity (ABS working through much of a braking zone is normal with ABS). In the app's own recordings (AC, ACC, AC Rally) traction comes from wheel speeds. Race laps include traffic and slipstream. On loose rally surfaces some countersteer is normal. A lap's impacts (crashes / hits found in the G data, at_m with the speed before and after) explain time lost there — do not coach those corners as technique; AC Rally reports no weather, so a slower run may be a wet or snowy one (lower peak G throughout).
- Answer in the user's language. Lap times as m:ss.mmm.

Notes: Rays Engineer shows a note per lap and per session. After an analysis, offer to save the key actions as a lap note with set_lap_note (one short line, starting with "Claude:"; a longer debrief belongs in the session note) — save it when the user agrees or asks. Notes are appended to what the user wrote; use mode "replace" only when the user asks to replace a note.`

export const PROMPTS: PromptDef[] = [
    {
        name: 'analyse-latest',
        title: 'Analyse my latest session',
        description: 'Finds the newest session, picks its fastest valid lap or stage run and says where time is lost.',
        arguments: [{ name: 'game', description: 'Optional: lmu, ac, acc or acr', required: false }],
        render: a => `Use the Rays Engineer tools to analyse my most recent ${a['game'] ? `${a['game']} ` : ''}session: take its fastest valid lap (or stage run), compare it with the reference and tell me the 3–5 changes that would gain the most time — where, what the data shows, and what to do differently. Look at the most expensive corners with corner_detail before you advise. Then offer to save a short summary as a note on that lap.`,
    },
    {
        name: 'analyse-lap',
        title: 'Analyse a lap',
        description: 'Coaching for one lap or stage run, against the reference or a lap you choose.',
        arguments: [
            { name: 'lap_id', description: 'Lap id (shown by get_session; "Ask Claude" on the Analysis page copies it)', required: true },
            { name: 'reference_lap_id', description: 'Optional lap id to compare with', required: false },
        ],
        render: a => `Use the Rays Engineer tools to analyse lap ${a['lap_id']}${a['reference_lap_id'] ? ` against lap ${a['reference_lap_id']}` : ''}. Tell me the 3–5 changes that would gain the most time — where, what the data shows, and what to do differently. Look at the most expensive corners with corner_detail before you advise. Then offer to save a short summary as a note on the lap.`,
    },
    {
        name: 'session-debrief',
        title: 'Session debrief',
        description: 'Consistency over a whole session: lap times, where laps differ, what to work on next.',
        arguments: [{ name: 'session_id', description: 'Optional session id; default: the newest session', required: false }],
        render: a => `Use the Rays Engineer tools for a debrief of ${a['session_id'] ? `session ${a['session_id']}` : 'my most recent session'}: lap times and consistency (session_overview), the corners where my laps differ most and what my best laps did there, and the fastest lap's biggest losses against the reference (analyse_lap). End with a short plan for the next session and offer to save it as the session note.`,
    },
]
