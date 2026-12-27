// The metric grammar (parseMetric).
import { ACHIEVEMENT_ID_RE } from './refs.ts';
import { POINT_PARTS } from './schema.ts';
import type { PointPart, ScoringPeriod } from './schema.ts';

// ------------------------------------------------------------------------------------------------ metric grammar

/** "a, b, and c" (Oxford comma) for messages; "a and b" for two. */
export function orList(items: readonly string[], word: 'and' | 'or'): string {
  if (items.length <= 2) return items.join(` ${word} `);
  return `${items.slice(0, -1).join(', ')}, ${word} ${items[items.length - 1]}`;
}

export type Metric =
  | { kind: 'count'; achievements: string[]; period: ScoringPeriod | null }
  | { kind: 'points'; achievements: string[]; period: ScoringPeriod | null }
  | { kind: 'pointsPart'; part: PointPart }
  | { kind: 'rankingScore' }
  | { kind: 'avg'; of: Metric; inner: string }
  | { kind: 'random' };

export type MetricParse = { ok: true; metric: Metric } | { ok: false; error: string };

/**
 * Parses the fixed metric grammar: `count:<id>`, `count:<id>@auto`, `points:<id>+<id>`,
 * `points:auto|teleop|noFouls|foulsReceived|foulsCommitted|total`, `rankingScore`, `avg:<metric>`, `random`. Syntax only;
 * `validateSeason` checks that the ids exist.
 *
 * Two small, symmetric additions let outside stats and other seasons map without code: `count:` takes `+` like
 * `points:` (DECODE GOAL RP counts two achievements), and both take an `@auto` or `@teleop` suffix (FTCScout
 * `autoParkPoints` = `points:park@auto`). Achievement ids never contain `+` or `@`, so the forms cannot be confused.
 */
export function parseMetric(id: string): MetricParse {
  if (typeof id !== 'string' || !id) return { ok: false, error: 'A metric must be a non-empty string.' };
  if (id === 'rankingScore') return { ok: true, metric: { kind: 'rankingScore' } };
  if (id === 'random') return { ok: true, metric: { kind: 'random' } };
  if (id.startsWith('avg:')) {
    const inner = id.slice(4);
    if (inner.startsWith('avg:')) return { ok: false, error: `"${id}" averages an average; use one avg: only.` };
    if (inner === 'random') return { ok: false, error: `"${id}" averages random, which has no value.` };
    const r = parseMetric(inner);
    if (!r.ok) return r;
    return { ok: true, metric: { kind: 'avg', of: r.metric, inner } };
  }
  const m = /^(count|points):(.+)$/.exec(id);
  if (m) {
    const kind = m[1] as 'count' | 'points';
    if (kind === 'points' && (POINT_PARTS as readonly string[]).includes(m[2])) return { ok: true, metric: { kind: 'pointsPart', part: m[2] as PointPart } };
    const pm = /^([^@]+)(?:@(auto|teleop))?$/.exec(m[2]);
    const ids = pm ? pm[1].split('+') : [];
    if (pm && ids.every((x) => ACHIEVEMENT_ID_RE.test(x))) {
      return { ok: true, metric: { kind, achievements: ids, period: (pm[2] as ScoringPeriod | undefined) ?? null } };
    }
    const forms = [`${kind}:<id>`, `${kind}:<id>+<id>`, `${kind}:<id>@auto`];
    if (kind === 'points') forms.push(`points:${POINT_PARTS.join('|')}`);
    return { ok: false, error: `"${id}" is not a ${kind} metric; use ${orList(forms, 'or')}.` };
  }
  return {
    ok: false,
    error: `"${id}" is not a metric. Metrics are count:<id>, count:<id>@auto, points:<id>+<id>, points:total, rankingScore, avg:<metric>, or random.`,
  };
}

/** Achievement ids a metric reads (empty for parts, rankingScore, and random). */
export function metricAchievements(m: Metric): string[] {
  if (m.kind === 'count' || m.kind === 'points') return m.achievements;
  if (m.kind === 'avg') return metricAchievements(m.of);
  return [];
}
