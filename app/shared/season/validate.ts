// The validator (validateSeason).
import { Checker, clone, isObj, RESERVED_ACHIEVEMENT_IDS, wordCount } from './checker.ts';
import type { Obj } from './checker.ts';
import {
  checkAchievement, checkAchievementRef, checkElementRef, checkMetric, checkParamRef, checkPhaseTime, checkRuleCheck,
  checkZoneRef, checkZonesOnPreset,
} from './checks.ts';
import type { Ctx, ValidateOptions } from './checks.ts';
import { orList } from './metrics.ts';
import { ACHIEVEMENT_ID_RE, ELEMENT_ID_RE, ID_RE } from './refs.ts';
import { EVENT_TIERS, POINT_PARTS, RESULT_TONES, SEASON_FORMAT, SEASON_FORMAT_MAJOR } from './schema.ts';
import type { AchievementInputKind, PeriodKind, SeasonPack, SeasonValidation } from './schema.ts';
import { periodKind } from './timing.ts';

/**
 * Validates a raw season pack (parsed JSON). Errors carry a path and a plain fix, like the Auto Builder parse helpers.
 * An unknown `format` major is refused before anything else. Returns the pack with defaults filled (empty lists for
 * optional lists, `staging.reserve` also accepted at the top level), or `pack: null` when there are errors. With
 * `options.zonesFor`, zone ids are also checked against the pack's `fieldPreset` (see `ValidateOptions`).
 */
export function validateSeason(raw: unknown, options: ValidateOptions = {}): SeasonValidation {
  const c = new Checker();
  const fail = (): SeasonValidation => ({ pack: null, errors: c.errors, warnings: c.warnings });
  if (!isObj(raw)) {
    c.err('', 'The season pack is not a JSON object.', 'Check that the file is a season pack (it starts with { "format": "kinetic.season/1", ...).');
    return fail();
  }
  const format = raw.format;
  if (typeof format !== 'string') {
    c.err('format', 'The pack has no "format".', `Add "format": "${SEASON_FORMAT}".`);
    return fail();
  }
  const fm = /^kinetic\.season\/(\d+)(?:\.\d+)*$/.exec(format);
  if (!fm) {
    c.err('format', `"${format}" is not a Kinetic season pack format.`, `Use "format": "${SEASON_FORMAT}".`);
    return fail();
  }
  if (Number(fm[1]) !== SEASON_FORMAT_MAJOR) {
    c.err(
      'format',
      `This pack uses season format ${fm[1]}, and this version of Kinetic reads format ${SEASON_FORMAT_MAJOR}.`,
      Number(fm[1]) > SEASON_FORMAT_MAJOR ? 'Update Kinetic, or use a pack made for this version.' : `Use a pack made for format ${SEASON_FORMAT_MAJOR}.`,
    );
    return fail();
  }

  const pack = clone(raw);
  // Top-level `reserve` is accepted and moved into `staging` (a pack may have it in either place). It is never dropped silently:
  // with no `staging` to hold it, or with a second reserve already in `staging`, it is an error.
  if (pack.reserve !== undefined) {
    if (!isObj(pack.staging)) {
      c.err('reserve', 'The reserve needs a "staging" block to belong to.', 'Add "staging" with its "preload", and move "reserve" into it.');
    } else if (pack.staging.reserve !== undefined) {
      c.err('reserve', 'The pack has two reserves: one at the top level and one in "staging".', 'Keep one of them.');
    } else {
      pack.staging.reserve = pack.reserve;
      delete pack.reserve;
    }
  }

  // Identity and source
  const id = c.str(pack, 'id', '', true);
  if (id !== undefined && !ID_RE.test(id)) c.err('id', `The pack id "${id}" has characters that are not allowed.`, 'Use lowercase letters, digits, and dashes, such as "ftc-2026-biobuzz".');
  c.str(pack, 'name', '', true);
  c.str(pack, 'years', '', true);
  c.str(pack, 'program', '', true);
  const from = c.date(pack, 'activeFrom', '', false);
  const to = c.date(pack, 'activeTo', '', false);
  if (from && to && from > to) c.err('activeTo', `activeTo (${to}) is before activeFrom (${from}).`, 'Swap the two dates.');
  const ids = c.obj(pack, 'seasonIds', '', false);
  if (ids) {
    for (const k of ['ftcEventsApi', 'ftcScout', 'eventPortal']) {
      const v = ids[k];
      if (v !== undefined && typeof v !== 'number' && typeof v !== 'string') c.err(`seasonIds.${k}`, `"${k}" must be a number or text.`, 'Use the season number, such as 2026.');
    }
  }
  const src = c.obj(pack, 'source', '', true);
  if (src) {
    c.str(src, 'document', 'source', true);
    c.str(src, 'version', 'source', true);
    c.str(src, 'url', 'source', true);
    c.date(src, 'checkedOn', 'source', true);
    c.str(src, 'teamUpdatesThrough', 'source', false);
    c.str(src, 'qaUrl', 'source', false);
  }
  const changelog = c.arr(pack, 'changelog', '', false);
  changelog.forEach((e, i) => {
    const p = `changelog[${i}]`;
    if (!isObj(e)) return c.err(p, 'Each changelog entry must be an object.', 'Write { "version": ..., "date": ..., "note": ... }.');
    c.str(e, 'version', p, true);
    c.date(e, 'date', p, true);
    c.str(e, 'note', p, true);
  });
  c.str(pack, 'fieldPreset', '', false);
  c.str(pack, 'tagLayout', '', false);
  const mv = c.obj(pack, 'minVersions', '', false);
  if (mv) for (const k of ['sdk', 'rcApp', 'hubFirmware', 'rule']) c.str(mv, k, 'minVersions', false);

  // Alliances
  const alliances = c.arr(pack, 'alliances', '', true);
  if (Array.isArray(pack.alliances) && (alliances.length !== 2 || !alliances.includes('red') || !alliances.includes('blue'))) {
    c.err('alliances', 'FTC matches have a red and a blue alliance.', 'Use "alliances": ["red", "blue"].');
  }
  c.num(pack, 'robotsPerAlliance', '', true, { min: 1, int: true });

  // Periods
  const ctx: Ctx = { periodIds: new Set(), periodSeconds: new Map(), elements: new Map(), achievements: new Map(), params: new Set(), zoneRefs: [] };
  const periods = c.arr(pack, 'periods', '', true);
  const kinds: PeriodKind[] = [];
  for (const [pd, p, pid] of c.idList(periods, 'periods', 'period', /^[A-Za-z][A-Za-z0-9-]*$/, 'Use letters, digits, and dashes, such as "auto".')) {
    c.str(pd, 'label', p, true);
    const sec = c.num(pd, 'seconds', p, true, { min: 0 });
    if (sec === 0) c.err(`${p}.seconds`, 'A period cannot be 0 seconds long.', 'Remove the period, or give it its length in seconds.');
    const dc = c.bool(pd, 'driverControl', p, true);
    const sc = c.oneOf(pd, 'scoring', p, ['normal', 'penalized'] as const, false);
    ctx.periodIds.add(pid);
    ctx.periodSeconds.set(pid, typeof sec === 'number' ? sec : Infinity);
    if (dc !== undefined) kinds.push(periodKind({ driverControl: dc, scoring: sc }));
  }
  if (Array.isArray(pack.periods)) {
    const rank: Record<PeriodKind, number> = { auto: 0, transition: 1, teleop: 2 };
    if (!kinds.includes('auto')) c.err('periods', 'There is no AUTO period (a period with "driverControl": false).', 'Add the AUTO period first, for example { "id": "auto", "label": "AUTO", "seconds": 30, "driverControl": false }.');
    if (!kinds.includes('teleop')) c.err('periods', 'There is no TELEOP period (a period with "driverControl": true).', 'Add the TELEOP period last, for example { "id": "teleop", "label": "TELEOP", "seconds": 120, "driverControl": true }.');
    for (let i = 1; i < kinds.length; i++) {
      if (rank[kinds[i]] < rank[kinds[i - 1]]) {
        c.err(`periods[${i}]`, 'Periods are out of order.', 'List AUTO first, then the transition, then TELEOP.');
        break;
      }
    }
  }

  // Cues
  const cues = c.arr(pack, 'cues', '', false);
  for (const [cu, p] of c.idList(cues, 'cues', 'cue', /^[A-Za-z][A-Za-z0-9-]*$/, 'Use letters, digits, and dashes.')) {
    c.str(cu, 'label', p, true);
    checkPhaseTime(c, ctx, cu, p, 'phase', true);
    c.str(cu, 'tone', p, false);
    c.oneOf(cu, 'style', p, ['endgame', 'info'] as const, false);
  }

  // Elements
  const elements = c.arr(pack, 'elements', '', true);
  for (const [el, p, eid] of c.idList(elements, 'elements', 'element', ELEMENT_ID_RE, 'Use letters, digits, and dashes, starting with a letter (no ":").')) {
    c.str(el, 'label', p, true);
    c.num(el, 'count', p, false, { min: 0, int: true });
    c.num(el, 'perAlliance', p, false, { min: 0, int: true });
    c.num(el, 'diameterIn', p, false, { min: 0 });
    c.str(el, 'colorName', p, true);
    const owned = c.bool(el, 'owned', p, false);
    ctx.elements.set(eid, { owned: owned === true });
  }

  // Params
  const params = c.arr(pack, 'params', '', false);
  for (const [pa, p, pid] of c.idList(params, 'params', 'param', ACHIEVEMENT_ID_RE, 'Use letters and digits, starting with a letter.')) {
    c.str(pa, 'label', p, true);
    c.str(pa, 'unit', p, true);
    if (!('default' in pa)) c.err(p, '"default" is missing.', 'Add "default": null for a value the team measures, or a number.');
    else c.num(pa, 'default', p, true, { nullable: true });
    c.oneOf(pa, 'kind', p, ['measured', 'rule'] as const, true);
    if (pa.element !== undefined) checkElementRef(c, ctx, pa.element, `${p}.element`, false);
    c.str(pa, 'rule', p, false);
    ctx.params.add(pid);
  }

  // Match setup (before achievements: patterns name it)
  const setups = c.arr(pack, 'matchSetup', '', false);
  const setupMap = new Map<string, Obj>();
  for (const [ms, p, sid] of c.idList(setups, 'matchSetup', 'match setup', /^[A-Za-z][A-Za-z0-9-]*$/, 'Use letters, digits, and dashes.')) {
    c.str(ms, 'label', p, true);
    const choices = c.arr(ms, 'choices', p, true);
    if (Array.isArray(ms.choices) && !choices.length) c.err(`${p}.choices`, 'A match setup needs at least one choice.', 'Add the choices the user picks from before START.');
    // Plain text choices are accepted and turned into { id, label }.
    ms.choices = choices.map((ch) => (typeof ch === 'string' ? { id: ch, label: ch } : ch));
    for (const [ch, cp] of c.idList(ms.choices as unknown[], `${p}.choices`, 'choice', /^[A-Za-z0-9][A-Za-z0-9-]*$/, 'Use letters, digits, and dashes.')) {
      c.str(ch, 'label', cp, true);
      if (ch.pattern !== undefined) {
        const pat = c.arr(ch, 'pattern', cp, false);
        if (!pat.length) c.err(`${cp}.pattern`, 'A pattern needs at least one element.', 'List element refs such as ["green", "purple", "purple"].');
        pat.forEach((e, i) => checkElementRef(c, ctx, e, `${cp}.pattern[${i}]`));
      }
    }
    setupMap.set(sid, ms);
  }

  // Achievements
  const achievements = c.arr(pack, 'achievements', '', true);
  if (Array.isArray(pack.achievements) && !achievements.length) c.err('achievements', 'The pack has no achievements.', 'Add at least one scoring achievement.');
  const achList = c.idList(achievements, 'achievements', 'achievement', ACHIEVEMENT_ID_RE, 'Use letters and digits, starting with a letter, such as "hiveTip".');
  for (const [a, p, aid] of achList) {
    if (RESERVED_ACHIEVEMENT_IDS.has(aid)) {
      c.err(`${p}.id`, `"${aid}" is a reserved metric name.`, `Rename the achievement; ${orList(POINT_PARTS, 'and')} are taken by points:<part>.`);
      continue;
    }
    ctx.achievements.set(aid, typeof a.input === 'string' ? (a.input as AchievementInputKind) : undefined);
  }
  for (const [a, p] of achList) checkAchievement(c, ctx, a, p, setupMap);

  // Staging and reserve
  const staging = c.obj(pack, 'staging', '', false);
  if (staging) {
    const pre = c.obj(staging, 'preload', 'staging', true);
    if (pre) {
      checkElementRef(c, ctx, pre.element, 'staging.preload.element');
      c.num(pre, 'count', 'staging.preload', true, { min: 0, int: true });
      c.str(pre, 'rule', 'staging.preload', false);
    }
    const siz = c.arr(staging, 'startInZones', 'staging', false);
    siz.forEach((z, i) => {
      const p = `staging.startInZones[${i}]`;
      if (!isObj(z)) return c.err(p, 'Each start entry must be an object.', 'Write { "zone": ..., "element": ..., "count": ... }.');
      checkZoneRef(c, ctx, z.zone, `${p}.zone`);
      checkElementRef(c, ctx, z.element, `${p}.element`);
      c.num(z, 'count', p, true, { min: 0, int: true });
    });
    if (staging.startInZones === undefined) staging.startInZones = [];
    const res = c.obj(staging, 'reserve', 'staging', false);
    if (res) {
      const rp = 'staging.reserve';
      checkElementRef(c, ctx, res.element, `${rp}.element`, false);
      c.num(res, 'staged', rp, true, { min: 0, int: true });
      const per = c.obj(res, 'perAchievement', rp, true);
      if (per) {
        checkAchievementRef(c, ctx, per.id, `${rp}.perAchievement.id`);
        c.bool(per, 'ownOnly', `${rp}.perAchievement`, true);
      }
      const all = c.obj(res, 'allAt', rp, true);
      if (all) {
        if (all.phase !== undefined) checkPhaseTime(c, ctx, all, `${rp}.allAt`, 'phase', false);
        else c.num(all, 'remainingS', `${rp}.allAt`, true, { min: 0 });
      }
      c.str(res, 'rule', rp, true);
      c.bool(res, 'derived', rp, true);
    }
  }

  // Ranking points
  const rps = c.arr(pack, 'rankingPoints', '', false);
  for (const [r, p] of c.idList(rps, 'rankingPoints', 'ranking point', /^[A-Za-z][A-Za-z0-9-]*$/, 'Use letters, digits, and dashes.')) {
    c.str(r, 'label', p, true);
    c.num(r, 'rp', p, true, { min: 0 });
    if (r.metric !== undefined) {
      checkMetric(c, ctx, r.metric, `${p}.metric`, { allowAvg: false, allowRandom: false, allowRankingScore: false });
      const th = c.obj(r, 'threshold', p, true);
      if (th) {
        if (!('default' in th)) c.err(`${p}.threshold`, '"default" is missing.', 'Add the threshold for most events, such as "default": 16.');
        for (const tier of EVENT_TIERS) if (tier in th) c.num(th, tier, `${p}.threshold`, false, { min: 0, nullable: true });
      }
    } else if (r.threshold !== undefined) {
      c.err(`${p}.threshold`, 'A threshold needs a "metric" to compare against.', 'Add a "metric", or remove "threshold" (win and tie have neither).');
    }
  }

  // Tiebreakers
  const tbs = c.arr(pack, 'tiebreakers', '', false);
  tbs.forEach((t, i) => checkMetric(c, ctx, t, `tiebreakers[${i}]`, { allowAvg: true, allowRandom: true, allowRankingScore: true }));
  const ri = tbs.indexOf('random');
  if (ri >= 0 && ri !== tbs.length - 1) c.err(`tiebreakers[${ri}]`, '"random" must be the last tiebreaker.', 'Move "random" to the end.');

  // Fouls
  const fouls = c.obj(pack, 'fouls', '', true);
  if (fouls) {
    c.num(fouls, 'minor', 'fouls', true, { min: 0 });
    c.num(fouls, 'major', 'fouls', true, { min: 0 });
    c.oneOf(fouls, 'creditTo', 'fouls', ['opponent'] as const, true);
  }

  // Rules
  const rules = c.arr(pack, 'rules', '', false);
  const roles = new Set<string>();
  for (const [r, p] of c.idList(rules, 'rules', 'rule', /^[A-Za-z0-9][A-Za-z0-9.-]*$/, 'Use the rule number, such as "G407".')) {
    const h = c.str(r, 'headline', p, true);
    if (h !== undefined && wordCount(h) > 12) {
      c.err(`${p}.headline`, `The headline has ${wordCount(h)} words; the limit is 12.`, "Shorten it to 12 words or fewer, in Kinetic's own words (never the manual's text).");
    }
    c.str(r, 'penalty', p, true);
    c.str(r, 'unit', p, false);
    if (r.refs !== undefined) {
      const refs = c.arr(r, 'refs', p, false);
      if (!refs.every((x) => typeof x === 'string' && x)) c.err(`${p}.refs`, '"refs" must be a list of text values.', 'Write it as ["QA34", "QA40"].');
    }
    if (r.check !== undefined) {
      if (Array.isArray(r.check)) r.check.forEach((ck, i) => checkRuleCheck(c, ctx, ck, `${p}.check[${i}]`));
      else checkRuleCheck(c, ctx, r.check, `${p}.check`);
    }
    const role = c.oneOf(r, 'role', p, ['telemetry', 'wireless'] as const, false);
    if (role) {
      if (roles.has(role)) c.err(`${p}.role`, `Two rules have the role "${role}".`, 'Give the role to one rule only.');
      roles.add(role);
    }
  }

  // Results
  const results = c.arr(pack, 'results', '', false);
  for (const [r, p] of c.idList(results, 'results', 'result', /^[A-Za-z][A-Za-z0-9]*$/, 'Use letters and digits, starting with a letter, such as "intoCell".')) {
    c.str(r, 'label', p, true);
    c.str(r, 'symbol', p, true);
    c.oneOf(r, 'tone', p, RESULT_TONES, true);
    c.bool(r, 'hit', p, true);
    if (r.achievement !== undefined) checkAchievementRef(c, ctx, r.achievement, `${p}.achievement`);
    if (r.feeds !== undefined) checkAchievementRef(c, ctx, r.feeds, `${p}.feeds`);
  }

  // Launch rules
  const launch = c.obj(pack, 'launch', '', false);
  if (launch) {
    const lr = c.arr(launch, 'rules', 'launch', true);
    lr.forEach((l, i) => {
      const p = `launch.rules[${i}]`;
      if (!isObj(l)) return c.err(p, 'Each launch rule must be an object.', 'Write { "achievements": [...], "areas": [...], "containment": ..., "illegal": {...} }.');
      const achs = c.arr(l, 'achievements', p, true);
      if (Array.isArray(l.achievements) && !achs.length) c.err(`${p}.achievements`, 'A launch rule needs at least one achievement.', 'List the achievements it limits.');
      achs.forEach((a, j) => checkAchievementRef(c, ctx, a, `${p}.achievements[${j}]`));
      const areas = c.arr(l, 'areas', p, true);
      if (Array.isArray(l.areas) && !areas.length) c.err(`${p}.areas`, 'A launch rule needs at least one area.', 'List the zone ids launches must come from.');
      areas.forEach((z, j) => checkZoneRef(c, ctx, z, `${p}.areas[${j}]`));
      c.oneOf(l, 'containment', p, ['full', 'partial'] as const, true);
      const ill = c.obj(l, 'illegal', p, true);
      if (ill) {
        c.bool(ill, 'scores', `${p}.illegal`, true);
        c.oneOf(ill, 'foul', `${p}.illegal`, ['minor', 'major'] as const, true);
        c.oneOf(ill, 'unit', `${p}.illegal`, ['piece', 'match'] as const, true);
        c.str(ill, 'rule', `${p}.illegal`, true);
      }
    });
  }

  // Value models
  const vms = c.arr(pack, 'valueModels', '', false);
  for (const [vm, p] of c.idList(vms, 'valueModels', 'value model', /^[A-Za-z][A-Za-z0-9]*$/, 'Use letters and digits, starting with a letter.')) {
    c.str(vm, 'label', p, true);
    const per = c.arr(vm, 'perPiece', p, true);
    per.forEach((e, i) => {
      const ep = `${p}.perPiece[${i}]`;
      if (!isObj(e)) return c.err(ep, 'Each entry must be an object.', 'Write { "achievement": ..., "factor": ... }.');
      checkAchievementRef(c, ctx, e.achievement, `${ep}.achievement`);
      const f = e.factor;
      if (typeof f === 'number') {
        if (!Number.isFinite(f) || f < 0) c.err(`${ep}.factor`, 'The factor cannot be negative.', 'Use 0 or more.');
      } else if (isObj(f) && typeof f.param === 'string') checkParamRef(c, ctx, f.param, `${ep}.factor.param`);
      else if (isObj(f) && typeof f.per === 'string') checkParamRef(c, ctx, f.per, `${ep}.factor.per`);
      else c.err(`${ep}.factor`, 'The factor must be a number, { "param": id }, or { "per": id }.', 'Use a number such as 2, or { "per": "tipThreshold" }.');
    });
  }

  // Import map
  const im = c.obj(pack, 'importMap', '', false);
  if (im) {
    for (const src of ['ftcEventsApi', 'ftcScout']) {
      const m = c.obj(im, src, 'importMap', false);
      if (!m) continue;
      for (const [k, v] of Object.entries(m)) {
        if (k === 'note') continue;
        checkMetric(c, ctx, v, `importMap.${src}.${k}`, { allowAvg: false, allowRandom: false, allowRankingScore: true });
      }
    }
  }

  checkZonesOnPreset(c, ctx, pack.fieldPreset, options.zonesFor);

  if (c.errors.length) return fail();

  // Defaults for optional lists
  const out = pack as Obj;
  for (const k of ['changelog', 'cues', 'params', 'rankingPoints', 'tiebreakers', 'rules', 'results', 'valueModels', 'matchSetup']) {
    if (out[k] === undefined) out[k] = [];
  }
  if (out.launch === undefined) out.launch = { rules: [] };
  return { pack: out as SeasonPack, errors: [], warnings: c.warnings };
}
