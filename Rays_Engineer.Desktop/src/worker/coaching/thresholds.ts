/**
 * Thresholds of the live feedback summaries (summary.ts) in one place. Times in seconds,
 * distances in metres. The per-corner findings have their own constants in coach.ts.
 */
export const FEEDBACK_THRESHOLDS = {
    /** A corner loss below this is not worth mentioning. */
    minLossS: 0.05,
    /** An improvement below this is not worth mentioning. */
    minGainS: 0.05,
    /** Losses a lap summary lists. */
    lapLosses: 3,
    /** Losses a stage summary lists. */
    stageLosses: 5,
    /** Stage segment length when the game reports no splits. */
    stageSegmentM: 1000,
    /** Racing line further than this from the reference's in a corner = WIDE_LINE. */
    wideLineM: 3,
    /** Corner minimum speed this much below the reference = LOW_MIN_SPEED (without another cause). */
    lowMinSpeedKmh: 3,
    /** Deceleration above this (G) with little brake = an impact. */
    impactG: 3.5,
    /** Below this speed mid-stage (after having been faster than `spinFromKmh`) = spin or off. */
    stoppedKmh: 15,
    spinFromKmh: 40,
    /** Steering beyond this (% of lock) shortly before such a stop = a spin, else off the road. */
    spinSteerPct: 50,
    /** The car jumping this far between two samples = reset onto the road after going off. */
    resetJumpM: 30,
    /** Stage losses with the same cause closer than this are one mistake. */
    sameMistakeM: 300,
    /** Incidents this close to the start or finish are ignored (launch, stop control). */
    incidentMarginM: 100,
    /** A live lap with telemetry gaps longer than this, or covering less of the lap, is not analysed. */
    maxFrameGapS: 1,
    minLapCoverage: 0.95,
} as const
