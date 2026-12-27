// The validator's checks of one part of a pack: refs, metrics, rule checks, and achievements.
import { isObj } from './checker.ts';
import type { Checker, Obj } from './checker.ts';
import { metricAchievements, orList, parseMetric } from './metrics.ts';
import { ACHIEVEMENT_ID_RE, isZoneRef, parseElementRef, parseZoneRef } from './refs.ts';
import { ACHIEVEMENT_INPUTS, ALLIANCES, ASSESS_KINDS, RULE_CHECK_KINDS, SCORING_PERIODS } from './schema.ts';
import type { AchievementInputKind, RuleCheckKind } from './schema.ts';

export interface Ctx {
  periodIds: Set<string>;
  periodSeconds: Map<string, number>;
  elements: Map<string, { owned: boolean }>;
  achievements: Map<string, AchievementInputKind | undefined>;
  params: Set<string>;
  /** Every well-formed zone ref and its path, checked against the field preset's zones at the end. */
  zoneRefs: { ref: string; path: string }[];
}

function listHint(ids: Iterable<string>): string {
  const a = [...ids];
  return a.length ? `Use one of: ${a.join(', ')}.` : 'Add it to the pack first.';
}

export function checkElementRef(c: Checker, ctx: Ctx, ref: unknown, path: string, allowVariant = true): void {
  if (typeof ref !== 'string') {
    c.err(path, 'An element ref must be text.', 'Use an element id such as "pollen", or "nectar:red" for an owned element.');
    return;
  }
  const r = parseElementRef(ref);
  if (!r || !ctx.elements.has(r.element)) {
    c.err(path, `"${ref}" names an element that does not exist.`, listHint(ctx.elements.keys()));
    return;
  }
  if (r.alliance && !allowVariant) {
    c.err(path, `"${ref}" names a colored variant; this place takes the plain element id.`, `Use "${r.element}".`);
    return;
  }
  if (r.alliance && !ctx.elements.get(r.element)!.owned) {
    c.err(path, `"${ref}" adds a color, but "${r.element}" is not owned by an alliance.`, `Use "${r.element}", or set "owned": true on the element.`);
  }
}

export function checkZoneRef(c: Checker, ctx: Ctx, ref: unknown, path: string): void {
  if (!isZoneRef(ref)) {
    c.err(path, `${JSON.stringify(ref)} is not a zone id.`, 'Use lowercase dot-separated names such as "loading.red", "half.own", or "perimeter".');
    return;
  }
  ctx.zoneRefs.push({ ref, path });
}

/**
 * Zone ids against the field preset's zones. `half.own` and `half.opponent` need both `half.red` and
 * `half.blue`. Only runs when the caller can list a preset's zones (`@shared` cannot import `src/field`).
 */
export function checkZonesOnPreset(c: Checker, ctx: Ctx, fieldPreset: unknown, zonesFor: ValidateOptions['zonesFor']): void {
  if (!zonesFor || !ctx.zoneRefs.length) return;
  if (fieldPreset === undefined) {
    c.warn('fieldPreset', 'The pack names zones but no field preset, so Kinetic cannot place them on the field.', 'Add "fieldPreset" with the id of the field the zones belong to, such as "biobuzz-2026".');
    return;
  }
  // A fieldPreset that is present but not text already has its own error; a second message would only repeat it.
  if (typeof fieldPreset !== 'string' || !fieldPreset.trim()) return;
  const known = zonesFor(fieldPreset);
  if (!known) {
    c.warn('fieldPreset', `Kinetic has no zones for the field preset "${fieldPreset}", so the pack's zone ids are not checked.`, 'Use a field preset that this version of Kinetic knows, or update Kinetic.');
    return;
  }
  const have = new Set(known);
  for (const { ref, path } of ctx.zoneRefs) {
    const z = parseZoneRef(ref)!;
    const need = z.alliance === 'own' || z.alliance === 'opponent' ? ALLIANCES.map((a) => `${z.base}.${a}`) : [ref];
    const missing = need.filter((id) => !have.has(id));
    if (missing.length) {
      c.err(path, `"${ref}" is not a zone of the field preset "${fieldPreset}" (missing ${orList(missing.map((m) => `"${m}"`), 'and')}).`, listHint(known));
    }
  }
}

export function checkAchievementRef(c: Checker, ctx: Ctx, ref: unknown, path: string): void {
  if (typeof ref !== 'string' || !ctx.achievements.has(ref)) {
    c.err(path, `${JSON.stringify(ref)} names an achievement that does not exist.`, listHint(ctx.achievements.keys()));
  }
}

export function checkParamRef(c: Checker, ctx: Ctx, ref: unknown, path: string): void {
  if (typeof ref !== 'string' || !ctx.params.has(ref)) {
    c.err(path, `${JSON.stringify(ref)} names a param that does not exist.`, listHint(ctx.params));
  }
}

export function checkPhaseTime(c: Checker, ctx: Ctx, o: Obj, path: string, phaseKey: string, phaseRequired: boolean): void {
  const phase = c.str(o, phaseKey, path, phaseRequired);
  const r = c.num(o, 'remainingS', path, true, { min: 0 });
  if (phase !== undefined && !ctx.periodIds.has(phase)) {
    c.err(`${path}.${phaseKey}`, `"${phase}" is not a period id.`, listHint(ctx.periodIds));
    return;
  }
  if (phase !== undefined && typeof r === 'number' && r > (ctx.periodSeconds.get(phase) ?? Infinity)) {
    c.err(`${path}.remainingS`, `${r} s is longer than the ${phase} period (${ctx.periodSeconds.get(phase)} s).`, `Use a value from 0 to ${ctx.periodSeconds.get(phase)}.`);
  }
}

interface MetricRules {
  allowAvg: boolean;
  allowRandom: boolean;
  allowRankingScore: boolean;
}

export function checkMetric(c: Checker, ctx: Ctx, id: unknown, path: string, rules: MetricRules): void {
  if (typeof id !== 'string') {
    c.err(path, 'A metric must be text.', 'Use a metric such as "count:hiveTip" or "points:total".');
    return;
  }
  const r = parseMetric(id);
  if (!r.ok) {
    c.err(path, r.error, 'Fix the metric to match the grammar in docs/seasons.md.');
    return;
  }
  const m = r.metric;
  if (m.kind === 'avg' && !rules.allowAvg) c.err(path, `"${id}" is an average; only tiebreakers may average.`, `Use "${m.inner}".`);
  if (m.kind === 'random' && !rules.allowRandom) c.err(path, '"random" is only allowed as the last tiebreaker.', 'Use a count: or points: metric.');
  const inner = m.kind === 'avg' ? m.of : m;
  if (inner.kind === 'rankingScore' && !rules.allowRankingScore) {
    c.err(path, '"rankingScore" is made from ranking points, so a ranking point cannot use it.', 'Use a count: or points: metric.');
  }
  for (const a of metricAchievements(m)) {
    if (!ctx.achievements.has(a)) c.err(path, `"${id}" names the achievement "${a}", which does not exist.`, listHint(ctx.achievements.keys()));
  }
}

export function checkRuleCheck(c: Checker, ctx: Ctx, v: unknown, path: string): void {
  if (!isObj(v)) {
    c.err(path, 'A rule check must be an object with a "kind".', `Use { "kind": ... } with one of: ${RULE_CHECK_KINDS.join(', ')}.`);
    return;
  }
  const kind = c.str(v, 'kind', path, true);
  if (kind === undefined) return;
  if (!(RULE_CHECK_KINDS as readonly string[]).includes(kind)) {
    c.warn(`${path}.kind`, `This version of Kinetic does not know the rule check "${kind}" and ignores it.`, `Known checks: ${RULE_CHECK_KINDS.join(', ')}.`);
    return;
  }
  const box = (key: string) => {
    const b = v[key];
    if (!Array.isArray(b) || b.length !== 3 || !b.every((x) => typeof x === 'number' && x > 0)) {
      c.err(`${path}.${key}`, `"${key}" must be three positive numbers (inches).`, 'Write it as [18, 18, 18].');
    }
  };
  const strList = (key: string) => {
    if (v[key] === undefined) return;
    const l = v[key];
    if (!Array.isArray(l) || !l.every((x) => typeof x === 'string' && x)) c.err(`${path}.${key}`, `"${key}" must be a list of text values.`, 'Write it as ["A", "B"].');
  };
  switch (kind as RuleCheckKind) {
    case 'autoSide':
      strList('red');
      strList('blue');
      break;
    case 'timeGate': {
      if (v.action !== undefined) c.str(v, 'action', path, false);
      const nb = c.obj(v, 'notBefore', path, false);
      if (nb) checkPhaseTime(c, ctx, nb, `${path}.notBefore`, 'phase', false);
      if (v.during !== undefined) {
        const d = c.arr(v, 'during', path, false);
        d.forEach((p, i) => {
          if (typeof p !== 'string' || !ctx.periodIds.has(p)) c.err(`${path}.during[${i}]`, `${JSON.stringify(p)} is not a period id.`, listHint(ctx.periodIds));
        });
      }
      break;
    }
    case 'possession': {
      c.num(v, 'max', path, true, { min: 0, int: true });
      const els = c.arr(v, 'elements', path, true);
      els.forEach((e, i) => checkElementRef(c, ctx, e, `${path}.elements[${i}]`, false));
      break;
    }
    case 'forbidControl':
      checkElementRef(c, ctx, v.element, `${path}.element`, false);
      c.oneOf(v, 'owner', path, ['opponent'] as const, true);
      break;
    case 'startBox':
      box('in');
      break;
    case 'expansionBox':
      box('in');
      c.oneOf(v, 'verticalFrom', path, ['field', 'robot'] as const, false);
      c.oneOf(v, 'relativeTo', path, ['robot', 'field'] as const, false);
      c.bool(v, 'softwareLimitsCount', path, false);
      break;
    case 'actuators':
      c.num(v, 'motors', path, false, { min: 0, int: true });
      c.num(v, 'servos', path, false, { min: 0, int: true });
      c.num(v, 'expansionHubs', path, false, { min: 0, int: true });
      break;
    case 'startPose':
    case 'preload':
      break;
  }
}

export function checkAchievement(c: Checker, ctx: Ctx, a: Obj, p: string, setupIds: Map<string, Obj>): void {
  c.str(a, 'label', p, true);
  c.str(a, 'rule', p, false);
  const input = c.oneOf(a, 'input', p, ACHIEVEMENT_INPUTS, true);
  const pts = c.obj(a, 'points', p, false);
  if (pts) for (const k of SCORING_PERIODS) c.num(pts, k, `${p}.points`, false, { min: 0 });
  if (pts) {
    for (const k of Object.keys(pts)) {
      if (!(SCORING_PERIODS as readonly string[]).includes(k) && k !== 'note') {
        c.err(`${p}.points.${k}`, `"${k}" is not a scoring period.`, 'Use "auto" and "teleop" only.');
      }
    }
  }
  if (a.assess !== undefined) {
    const list = Array.isArray(a.assess) ? a.assess : [a.assess];
    list.forEach((x, i) => {
      if (typeof x !== 'string' || !(ASSESS_KINDS as readonly string[]).includes(x)) {
        c.err(Array.isArray(a.assess) ? `${p}.assess[${i}]` : `${p}.assess`, `${JSON.stringify(x)} is not an assessment time.`, `Use one of: ${ASSESS_KINDS.join(', ')}.`);
      }
    });
  }
  c.oneOf(a, 'autoCutoff', p, ['teleopStart'] as const, false);
  c.oneOf(a, 'sides', p, ['own', 'both'] as const, false);
  const unlock = c.obj(a, 'unlock', p, false);
  if (unlock) checkPhaseTime(c, ctx, unlock, `${p}.unlock`, 'phase', true);

  if (input === 'levels') {
    const levels = c.arr(a, 'levels', p, true);
    if (Array.isArray(a.levels) && !levels.length) c.err(`${p}.levels`, 'A levels achievement needs at least one level.', 'Add levels such as { "id": "partial", "label": "Partial", "points": 5 }.');
    const ok = c.idList(levels, `${p}.levels`, 'level', ACHIEVEMENT_ID_RE, 'Use letters and digits, starting with a letter.');
    for (const [lv, lp] of ok) {
      c.str(lv, 'label', lp, true);
      c.num(lv, 'points', lp, true, { min: 0 });
    }
    const bonus = c.obj(a, 'allianceBonus', p, false);
    if (bonus) {
      c.num(bonus, 'points', `${p}.allianceBonus`, true, { min: 0 });
      const when = c.obj(bonus, 'when', `${p}.allianceBonus`, true);
      if (when) {
        const lvl = c.str(when, 'allRobots', `${p}.allianceBonus.when`, true);
        if (lvl !== undefined && !ok.some(([, , id]) => id === lvl)) {
          c.err(`${p}.allianceBonus.when.allRobots`, `"${lvl}" is not one of this achievement's levels.`, listHint(ok.map(([, , id]) => id)));
        }
      }
    }
  } else if (a.allianceBonus !== undefined) {
    c.err(`${p}.allianceBonus`, 'Only a levels achievement can have an alliance bonus.', 'Remove "allianceBonus" or set "input": "levels".');
  }

  if (input === 'stack') {
    const s = c.obj(a, 'stack', p, true);
    if (s) {
      const sp = `${p}.stack`;
      const count = c.num(s, 'count', sp, true, { min: 1, int: true });
      const names = c.arr(s, 'names', sp, true);
      if (typeof count === 'number' && Array.isArray(s.names) && names.length !== count) {
        c.err(`${sp}.names`, `There are ${names.length} names for ${count} stacks.`, `Give exactly ${count} names.`);
      }
      names.forEach((n, i) => {
        if (typeof n !== 'string' || !n) c.err(`${sp}.names[${i}]`, 'Each stack name must be text.', 'Use a short name such as "Audience".');
      });
      const els = c.arr(s, 'elements', sp, true);
      els.forEach((e, i) => checkElementRef(c, ctx, e, `${sp}.elements[${i}]`, false));
      c.num(s, 'perElementIfOwned', sp, true, { min: 0 });
      const owner = c.obj(s, 'owner', sp, true);
      if (owner) {
        c.oneOf(owner, 'by', `${sp}.owner`, ['topmost'] as const, true);
        checkElementRef(c, ctx, owner.element, `${sp}.owner.element`, false);
        if (typeof owner.element === 'string' && ctx.elements.has(owner.element) && !ctx.elements.get(owner.element)!.owned) {
          c.err(`${sp}.owner.element`, `"${owner.element}" decides the owner, so it must be owned by an alliance.`, `Set "owned": true on "${owner.element}".`);
        }
      }
      const bb = c.obj(s, 'bottomBonus', sp, false);
      if (bb) {
        checkElementRef(c, ctx, bb.element, `${sp}.bottomBonus.element`, false);
        c.num(bb, 'points', `${sp}.bottomBonus`, true, { min: 0 });
        c.bool(bb, 'reading', `${sp}.bottomBonus`, false);
      }
    }
  }

  if (input === 'pattern') {
    const pt = c.obj(a, 'pattern', p, true);
    if (pt) {
      const pp = `${p}.pattern`;
      c.num(pt, 'slots', pp, true, { min: 1, int: true });
      const setup = c.str(pt, 'setup', pp, true);
      if (setup !== undefined) {
        const s = setupIds.get(setup);
        if (!s) c.err(`${pp}.setup`, `"${setup}" is not a matchSetup id.`, listHint(setupIds.keys()));
        else if (Array.isArray(s.choices) && s.choices.some((ch) => !isObj(ch) || !Array.isArray(ch.pattern) || !ch.pattern.length)) {
          c.err(`${pp}.setup`, `Every choice of matchSetup "${setup}" needs a "pattern" for this achievement.`, 'Add "pattern": ["green", "purple", "purple"] to each choice.');
        }
      }
      const per = c.obj(pt, 'perMatch', pp, true);
      if (per) for (const k of SCORING_PERIODS) c.num(per, k, `${pp}.perMatch`, false, { min: 0 });
    }
  }
}

export interface ValidateOptions {
  /**
   * The zone ids of a field preset, or undefined when Kinetic has no such preset. With it, every zone id in the pack
   * (starting zones and launch areas) must exist on the pack's `fieldPreset`. The app passes `presetZoneIds` from
   * `field/presets/index.ts`; without it only the zone id grammar is checked.
   */
  zonesFor?: (presetId: string) => readonly string[] | undefined;
}
