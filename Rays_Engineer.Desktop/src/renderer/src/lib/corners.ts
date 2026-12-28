import { matchCorner, type CornerInfo, type LapAnalysis } from '../../../shared/analysis'

export { matchCorner }

/** Short label next to the corner number: L / R. */
export function cornerTag(c: Pick<CornerInfo, 'isLeft'>): string {
    return c.isLeft ? 'L' : 'R'
}

/** Corner zones reach this far before the brake point (or entry) and after the exit. */
const ZONE_MARGIN_M = 50

/**
 * The corner a distance falls into: from its brake point (or entry) − 50 m to its exit + 50 m.
 * Where zones overlap, the corner with the nearest apex wins; null between corners.
 */
export function cornerAt<C extends Pick<CornerInfo, 'entryM' | 'brakeM' | 'exitM' | 'apexM'>>(corners: readonly C[], m: number | null): C | null {
    if (m === null) return null
    let best: C | null = null
    for (const c of corners) {
        const from = Math.min(c.entryM, c.brakeM ?? c.entryM) - ZONE_MARGIN_M
        if (m < from || m > c.exitM + ZONE_MARGIN_M) continue
        if (!best || Math.abs(c.apexM - m) < Math.abs(best.apexM - m)) best = c
    }
    return best
}

/** Grid index of a distance, clamped to the lap. */
export function indexAt(l: LapAnalysis, m: number): number {
    return Math.max(0, Math.min(l.distM.length - 1, Math.round(m / l.stepM)))
}

/**
 * One lap through one reference corner. Distances are relative to the reference
 * lap's line apex (tightest point of its GPS line) so laps compare by track position.
 */
export interface CornerLapStats {
    /** The lap's own line apex, metres from the finish line; null if the corner wasn't found in this lap. */
    apexM: number | null
    /** Minimum speed in the corner. */
    apexKmh: number | null
    /** First brake application, metres before the reference apex. */
    brakeBeforeM: number | null
    /** Highest brake pressure between the brake point and the slowest point, 0–1. */
    peakBrake: number | null
    /** Throttle rising again after its lowest point, metres after the reference apex (negative = before it). */
    throttleAfterM: number | null
    /** Speed at the reference corner's exit point. */
    exitKmh: number | null
}

export function cornerLapStats(lap: LapAnalysis, ref: CornerInfo, isRef: boolean): CornerLapStats {
    const c = isRef ? ref : matchCorner(lap.corners, ref)
    const exitI = indexAt(lap, ref.exitM)
    const exitKmh = exitI < lap.speed.length ? lap.speed[exitI]! : null
    if (!c) return { apexM: null, apexKmh: null, brakeBeforeM: null, peakBrake: null, throttleAfterM: null, exitKmh }

    let peakBrake: number | null = null
    if (c.brakeM !== null) {
        peakBrake = 0
        for (let i = indexAt(lap, c.brakeM); i <= indexAt(lap, c.apexM); i++) peakBrake = Math.max(peakBrake, lap.brake[i]!)
    }
    return {
        apexM: c.lineApexM,
        apexKmh: c.minSpeedKmh,
        brakeBeforeM: c.brakeM === null ? null : ref.lineApexM - c.brakeM,
        peakBrake,
        throttleAfterM: c.throttleM === null ? null : c.throttleM - ref.lineApexM,
        exitKmh,
    }
}

/** Distance range shown for a corner: from before the earliest brake point to after the exit and the latest throttle point. */
export function cornerWindow(ref: CornerInfo, stats: CornerLapStats[], lapLengthM: number): { fromM: number; toM: number } {
    let from = Math.min(ref.entryM, ref.brakeM ?? ref.entryM)
    let to = ref.exitM
    for (const s of stats) {
        if (s.brakeBeforeM !== null) from = Math.min(from, ref.lineApexM - s.brakeBeforeM)
        if (s.throttleAfterM !== null) to = Math.max(to, ref.lineApexM + s.throttleAfterM)
    }
    return { fromM: Math.max(0, from - 60), toM: Math.min(lapLengthM, to + 60) }
}
