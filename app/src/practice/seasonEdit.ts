/**
 * Custom season editor, the pure half (PRACTICE-MATCH-SPEC §4.1 and T22; item 11 plan S25): copy a pack under a new
 * id, read and set a value at a validator path (`rankingPoints[0].threshold.default`), list the values the editor
 * offers, and check the edited pack again with `validateSeason`.  `SeasonEditor.tsx` is the dialog; it saves through
 * `seasons.write` (lib/season.ts `saveImportedSeason`), so a shipped pack is never written: an edit is always a copy.
 *
 * The editor changes values, not structure.  It lists what the pack has (periods, cues, achievement points, ranking
 * point thresholds, fouls, and the pack's name, id, and rules date), so it works for any season.  Adding or removing
 * periods, achievements, or rules is a JSON edit (Export pack, then Import pack; docs/seasons.md).
 *
 * Pure and node-importable (node --test): type-only imports from @shared, runtime imports with the .ts extension.
 * Nothing here mutates its input: `setAt` copies the objects along the path.
 */
import type { SeasonError, SeasonValidation, ValidateOptions } from '@shared/season';
import { validateSeason } from '../../shared/season.ts';
import { parseDecimal } from '../lib/num.ts';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** The longest pack id `seasons.write` accepts as a file name (SEASON_NAME_RE in shared/ipc.ts). */
export const SEASON_ID_MAX = 64;
const ID_RE = /^[a-z0-9][a-z0-9-]*$/;

// ------------------------------------------------------------------------------------------------ paths

/** `rankingPoints[0].threshold.default` -> ['rankingPoints', 0, 'threshold', 'default']. Throws on a bad path. */
export function parsePath(path: string): (string | number)[] {
  const out: (string | number)[] = [];
  const re = /([A-Za-z_$][\w$-]*)|\[(\d+)\]|(\.)/g;
  let pos = 0;
  let expectKey = true;
  for (let m = re.exec(path); m; m = re.exec(path)) {
    if (m.index !== pos) break;
    pos = re.lastIndex;
    if (m[1] !== undefined) {
      if (!expectKey) throw new Error(`Bad path: ${path}`);
      out.push(m[1]);
      expectKey = false;
    } else if (m[2] !== undefined) {
      if (expectKey) throw new Error(`Bad path: ${path}`);
      out.push(Number(m[2]));
    } else {
      if (expectKey) throw new Error(`Bad path: ${path}`);
      expectKey = true;
    }
  }
  if (pos !== path.length || expectKey || !out.length) throw new Error(`Bad path: ${path}`);
  return out;
}

/** The value at a path, or undefined when any step is missing. */
export function getAt(raw: unknown, path: string): unknown {
  let cur: unknown = raw;
  for (const k of parsePath(path)) {
    if (typeof k === 'number') {
      if (!Array.isArray(cur)) return undefined;
      cur = cur[k];
    } else {
      if (!isObj(cur)) return undefined;
      cur = cur[k];
    }
  }
  return cur;
}

/**
 * A copy of `raw` with the value at `path` set (`undefined` removes an object key).  Only the objects and lists along
 * the path are copied; the input is never changed.  Every step but the last must exist (the editor sets values, it
 * does not build structure), and a list index must be inside the list.
 */
export function setAt<T>(raw: T, path: string, value: unknown): T {
  const keys = parsePath(path);
  const step = (node: unknown, i: number): unknown => {
    const k = keys[i];
    const last = i === keys.length - 1;
    if (typeof k === 'number') {
      if (!Array.isArray(node) || k >= node.length) throw new Error(`Nothing at ${path}`);
      const copy = node.slice();
      if (last) copy[k] = value;
      else copy[k] = step(node[k], i + 1);
      return copy;
    }
    if (!isObj(node)) throw new Error(`Nothing at ${path}`);
    const copy: Obj = { ...node };
    if (last) {
      if (value === undefined) delete copy[k];
      else copy[k] = value;
    } else {
      copy[k] = step(node[k], i + 1);
    }
    return copy;
  };
  return step(raw, 0) as T;
}

// ------------------------------------------------------------------------------------------------ copies

/** A deep copy of parsed JSON (the editor works on the file as written, unknown keys and notes included). */
export function cloneRaw<T>(raw: T): T {
  return JSON.parse(JSON.stringify(raw)) as T;
}

/** The file text of an edited pack: two-space JSON and a final newline, like Export pack. */
export function packText(raw: unknown): string {
  return `${JSON.stringify(raw, null, 2)}\n`;
}

/** A free pack id for a copy: `<base>-copy`, then `<base>-copy-2`, ... (at most SEASON_ID_MAX characters). */
export function copyId(baseId: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const base = (ID_RE.test(baseId) ? baseId : 'season').replace(/-copy(?:-\d+)?$/, '');
  for (let n = 1; ; n++) {
    const tail = n === 1 ? '-copy' : `-copy-${n}`;
    const id = `${base.slice(0, SEASON_ID_MAX - tail.length).replace(/-+$/, '')}${tail}`;
    if (!used.has(id)) return id;
  }
}

/** The name a copy starts with: "Custom BIOBUZZ" (a name that already starts with "Custom" stays). */
export function copyName(name: unknown): string {
  const n = typeof name === 'string' && name.trim() ? name.trim() : 'season';
  return /^custom\b/i.test(n) ? n : `Custom ${n}`;
}

/** A copy of a pack under a new id and name. The source is not changed. */
export function copyPack<T>(raw: T, id: string, name: string): T {
  const copy = cloneRaw(raw);
  if (!isObj(copy)) throw new Error('The season pack is not a JSON object.');
  return { ...copy, id, name } as T;
}

export interface EditStart {
  /** The pack being edited (a copy when the source is shipped). */
  raw: Obj;
  /** True when the editor works on a new copy (a shipped pack, which is never written). */
  copied: boolean;
}

/**
 * Where an edit starts: a shipped pack is copied under a free id (`taken`: every pack id Kinetic knows) and the name
 * "Custom <name>"; an imported pack (already the user's own file) is edited as it is.
 */
export function startEdit(text: string, origin: 'shipped' | 'imported', taken: Iterable<string>): EditStart {
  const raw: unknown = JSON.parse(text);
  if (!isObj(raw)) throw new Error('The season pack is not a JSON object.');
  if (origin === 'imported') return { raw: cloneRaw(raw), copied: false };
  const id = typeof raw.id === 'string' ? raw.id : 'season';
  return { raw: copyPack(raw, copyId(id, taken), copyName(raw.name)), copied: true };
}

// ------------------------------------------------------------------------------------------------ check

/**
 * The validator on the edited pack, plus the two rules of a saved copy: its id must not be a shipped pack's id (a copy
 * never replaces a shipped pack), and it must be a file name `seasons.write` accepts (at most SEASON_ID_MAX characters).
 */
export function checkEdited(raw: unknown, shippedIds: Iterable<string>, options: ValidateOptions = {}): SeasonValidation {
  const v = validateSeason(raw, options);
  const extra: SeasonError[] = [];
  const id = isObj(raw) ? raw.id : undefined;
  if (typeof id === 'string') {
    if (new Set(shippedIds).has(id)) {
      extra.push({ path: 'id', message: `Kinetic ships a pack with the id "${id}", and a copy cannot replace it.`, fix: `Use another id, such as "${copyId(id, [id])}".` });
    }
    if (id.length > SEASON_ID_MAX) extra.push({ path: 'id', message: `The id is ${id.length} characters long.`, fix: `Use at most ${SEASON_ID_MAX} characters.` });
  }
  if (!extra.length) return v;
  return { pack: null, errors: [...extra, ...v.errors], warnings: v.warnings };
}

/** The problems of one field: the errors whose path is exactly the field's path. */
export function errorsAt(errors: readonly SeasonError[], path: string): SeasonError[] {
  return errors.filter((e) => e.path === path);
}

// ------------------------------------------------------------------------------------------------ fields

export type EditKind = 'number' | 'text' | 'date';

/** One value the editor offers. */
export interface EditField {
  /** Validator path of the value, for example `periods[0].seconds`. */
  path: string;
  /** Short label (the column word in a row with several fields, else the row label). */
  label: string;
  kind: EditKind;
  /** An empty number field means null ("not set", for example a threshold still to be announced). */
  nullable?: boolean;
  /** An empty field removes the key. */
  optional?: boolean;
}

/** One line of the editor: a label, a hint, and one or more fields. */
export interface EditRow {
  id: string;
  label: string;
  hint?: string;
  fields: EditField[];
}

export interface EditGroup {
  id: 'pack' | 'timing' | 'scoring' | 'ranking' | 'fouls';
  title: string;
  /** One line under the title. */
  note?: string;
  rows: EditRow[];
}

const str = (v: unknown, fallback: string) => (typeof v === 'string' && v.trim() ? v.trim() : fallback);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const isNum = (v: unknown) => typeof v === 'number';
const EVENT_TIER_LABELS: [string, string][] = [
  ['default', 'Threshold'],
  ['regional', 'Regional'],
  ['championship', 'Championship'],
];

/** The values the editor offers for this pack, grouped. Only values the pack has are listed. */
export function editFields(raw: unknown): EditGroup[] {
  const p = isObj(raw) ? raw : {};
  const periods = list(p.periods).filter(isObj);
  const periodLabel = (id: unknown) => {
    const pd = periods.find((x) => x.id === id);
    return str(pd?.label, typeof id === 'string' ? id.toUpperCase() : 'the period');
  };

  const source = isObj(p.source) ? p.source : null;
  const pack: EditGroup = {
    id: 'pack',
    title: 'Pack',
    rows: [
      { id: 'name', label: 'Name', hint: 'Shown in the Season list, with the years.', fields: [{ path: 'name', label: 'Name', kind: 'text' }] },
      {
        id: 'id',
        label: 'Pack id',
        hint: 'Lowercase letters, digits, and dashes. A project can name it in kinetic.project.json.',
        fields: [{ path: 'id', label: 'Pack id', kind: 'text' }],
      },
    ],
  };
  if (source) {
    pack.rows.push(
      {
        id: 'source.teamUpdatesThrough',
        label: 'Team Updates through',
        hint: 'The last Team Update these values follow, such as TU12.',
        fields: [{ path: 'source.teamUpdatesThrough', label: 'Team Updates through', kind: 'text', optional: true }],
      },
      {
        id: 'source.checkedOn',
        label: 'Checked on',
        hint: 'The day you last compared the pack with the manual. The Season rules card reminds you after 14 days.',
        fields: [{ path: 'source.checkedOn', label: 'Checked on', kind: 'date' }],
      },
    );
  }

  const timing: EditGroup = { id: 'timing', title: 'Match timing', rows: [] };
  periods.forEach((pd, i) => {
    if (!('seconds' in pd)) return;
    timing.rows.push({ id: `periods[${i}]`, label: str(pd.label, `Period ${i + 1}`), hint: 'Length in seconds.', fields: [{ path: `periods[${i}].seconds`, label: str(pd.label, `Period ${i + 1}`), kind: 'number' }] });
  });
  list(p.cues).forEach((c, i) => {
    if (!isObj(c) || !('remainingS' in c)) return;
    const label = str(c.label, `Cue ${i + 1}`);
    timing.rows.push({ id: `cues[${i}]`, label, hint: `Timer cue: seconds left in ${periodLabel(c.phase)}.`, fields: [{ path: `cues[${i}].remainingS`, label, kind: 'number' }] });
  });

  const scoring: EditGroup = { id: 'scoring', title: 'Scoring', note: 'Points for each achievement.', rows: [] };
  list(p.achievements).forEach((a, i) => {
    if (!isObj(a)) return;
    const at = `achievements[${i}]`;
    const fields: EditField[] = [];
    if (isObj(a.points)) {
      for (const k of ['auto', 'teleop']) if (k in a.points) fields.push({ path: `${at}.points.${k}`, label: periodLabel(k), kind: 'number' });
    }
    list(a.levels).forEach((lv, j) => {
      if (isObj(lv) && 'points' in lv) fields.push({ path: `${at}.levels[${j}].points`, label: str(lv.label, `Level ${j + 1}`), kind: 'number' });
    });
    if (isObj(a.allianceBonus) && 'points' in a.allianceBonus) fields.push({ path: `${at}.allianceBonus.points`, label: 'Alliance bonus', kind: 'number' });
    if (isObj(a.stack)) {
      if ('perElementIfOwned' in a.stack) fields.push({ path: `${at}.stack.perElementIfOwned`, label: 'Per piece if owned', kind: 'number' });
      if (isObj(a.stack.bottomBonus) && 'points' in a.stack.bottomBonus) fields.push({ path: `${at}.stack.bottomBonus.points`, label: 'Bottom bonus', kind: 'number' });
    }
    if (isObj(a.pattern) && isObj(a.pattern.perMatch)) {
      for (const k of ['auto', 'teleop']) if (k in a.pattern.perMatch) fields.push({ path: `${at}.pattern.perMatch.${k}`, label: `Pattern, ${periodLabel(k)}`, kind: 'number' });
    }
    if (fields.length) scoring.rows.push({ id: at, label: str(a.label, str(a.id, `Achievement ${i + 1}`)), fields });
  });

  const ranking: EditGroup = { id: 'ranking', title: 'Ranking points', note: 'Leave a threshold empty while it is still to be announced.', rows: [] };
  list(p.rankingPoints).forEach((r, i) => {
    if (!isObj(r)) return;
    const at = `rankingPoints[${i}]`;
    const fields: EditField[] = [];
    if ('rp' in r) fields.push({ path: `${at}.rp`, label: 'RP', kind: 'number' });
    if (isObj(r.threshold)) {
      for (const [tier, label] of EVENT_TIER_LABELS) {
        if (tier in r.threshold) fields.push({ path: `${at}.threshold.${tier}`, label, kind: 'number', nullable: true });
      }
    }
    if (fields.length) ranking.rows.push({ id: at, label: str(r.label, str(r.id, `Ranking point ${i + 1}`)), fields });
  });

  const fouls: EditGroup = { id: 'fouls', title: 'Fouls', note: 'Points the opponent receives.', rows: [] };
  if (isObj(p.fouls)) {
    if ('minor' in p.fouls) fouls.rows.push({ id: 'fouls.minor', label: 'Minor foul', fields: [{ path: 'fouls.minor', label: 'Minor foul', kind: 'number' }] });
    if ('major' in p.fouls) fouls.rows.push({ id: 'fouls.major', label: 'Major foul', fields: [{ path: 'fouls.major', label: 'Major foul', kind: 'number' }] });
  }

  return [pack, timing, scoring, ranking, fouls].filter((g) => g.rows.length);
}

/** The text a field shows for its value (empty for null, a missing key, or a value of the wrong type). */
export function fieldText(raw: unknown, field: EditField): string {
  const v = getAt(raw, field.path);
  if (field.kind === 'number') return isNum(v) && Number.isFinite(v as number) ? String(v) : '';
  return typeof v === 'string' ? v : '';
}

/**
 * The value a field's text stores.  Numbers: a number, else null (the validator names a required field that is not
 * a number, with its path).  Text and dates: the text as typed (the validator names an empty required one).  An empty
 * optional field removes its key.
 */
export function fieldValue(field: EditField, text: string): unknown {
  const t = text.trim();
  if (t === '' && field.optional) return undefined;
  if (field.kind !== 'number') return field.path === 'id' ? t : text;
  if (t === '') return null;
  const n = parseDecimal(t);
  return Number.isFinite(n) ? n : null;
}

/** The field and row of a validator path, for "go to the field" links next to an error. */
export function findField(groups: readonly EditGroup[], path: string): { row: EditRow; field: EditField } | null {
  for (const g of groups) for (const row of g.rows) for (const field of row.fields) if (field.path === path) return { row, field };
  return null;
}

/** A DOM id for a field's input. */
export function fieldDomId(path: string): string {
  return `season-edit-${path.replace(/[^A-Za-z0-9]+/g, '-').replace(/-+$/, '')}`;
}
