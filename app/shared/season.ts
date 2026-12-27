/**
 * Season pack format `kinetic.season/1`: types for the whole schema, the validator, the
 * metric grammar, the zone and element id grammars, and the one timing source `seasonTiming()`.
 *
 * Every game fact (periods, cues, points, ranking points, fouls, rules, and result words) lives in a JSON pack, never in
 * code, so Kinetic works for any FTC team and any season. With no pack, `NO_SEASON_TIMING` and `GENERIC_RESULTS` keep
 * today's behavior (30 s AUTO, no transition, 120 s TELEOP, "Endgame" at 20 s; score, high, low, and miss).
 *
 * Pure and node-importable: no runtime imports outside ./season/, no DOM, no I/O. Zone ids are checked for their
 * grammar, and against the pack's `fieldPreset` when the caller passes the preset's zone ids
 * (`validateSeason(raw, { zonesFor })`); the zones themselves and `resolveZone` live in `field/presets/index.ts`, because `@shared` is the lowest layer and cannot import
 * `src/field`.
 *
 * This file only gathers the parts in ./season/, without the helpers they share among themselves.
 */

export * from './season/schema.ts';
export * from './season/results.ts';
export * from './season/timing.ts';
export { isZoneRef, otherAlliance, parseElementRef, parseZoneRef, resolveZoneRef } from './season/refs.ts';
export type { ZoneAlliance } from './season/refs.ts';
export { metricAchievements, parseMetric } from './season/metrics.ts';
export type { Metric, MetricParse } from './season/metrics.ts';
export * from './season/lookups.ts';
export type { ValidateOptions } from './season/checks.ts';
export * from './season/validate.ts';
