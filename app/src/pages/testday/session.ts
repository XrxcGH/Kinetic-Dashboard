// One test session per checklist file: item results, notes, fill-in blanks, and captured robot values.
// Saved in localStorage so a crash or restart never loses the morning's results; exported as a markdown report.
import { contentOf, isWritten, linesOf, matchResults, stepNumber, stepSections } from './match';
import { BLANK, countBlanks, type Checklist, type ChecklistItem } from './parse';
import { plural } from '../../lib/text';

export { emptyResult } from './match';

export type ItemStatus = 'todo' | 'pass' | 'fail' | 'skip';

export interface Capture {
  at: string; // ISO time
  text: string; // what was captured (telemetry lines, values)
}

export interface ItemResult {
  step?: string; // the text of the step this belongs to; step numbers can change (missing in sessions before 1.9.29)
  section?: string; // the headings above that step (missing in sessions before 1.9.31)
  lines?: string; // its indented lines (missing in sessions before 1.9.33)
  again?: true; // it was done before the checklist changed, and is to do again
  mixed?: true; // with `again`: it is not clear which result belongs here, so none is shown
  before?: EarlierResult[]; // what this step was before its words, heading, or blanks changed, the newest last
  status: ItemStatus;
  notes: string;
  blanks: string[];
  captures: Capture[];
  doneAt?: string;
  clearedAt?: string; // when its mark was taken back (missing in sessions before 1.9.40)
}

/** What a step was before it changed.  `blanks` are the values that no longer fit it. */
export interface EarlierResult {
  step?: string;
  section?: string;
  lines?: string;
  status: ItemStatus;
  doneAt?: string;
  again?: true;
  mixed?: true;
  blanks?: string[];
}

/** A result whose step is not in the checklist now, or that may belong to more than one step. */
export interface GoneResult extends ItemResult {
  id: string; // the id its step had
  copy?: [number, number]; // it was this one of so many equal steps, and one of them went
  amid?: [number, number, number]; // the same after a copy was added, and how many steps had these words in the whole list
  near?: [string, string]; // the words of the steps above and below
  mark?: string; // the time of the last mark for its words then: after a newer one it does not come back by itself
}

export interface Session {
  file: string;
  title: string;
  startedAt: string;
  robot?: { build?: string; batteryStart?: number; batteryEnd?: number };
  results: Record<string, ItemResult>;
  /** Not in `results`: versions before 1.9.33 keep what they do not know, and could delete a result there. */
  gone?: GoneResult[];
  format?: 2; // since 1.9.33
}

const KEY = 'kinetic.testday.session.';
/** Versions 1.9.33 to 1.9.35 kept a copy of older results here, which nobody could open. */
const OLDER_KEY = 'kinetic.testday.before1933.';

/** A key per step id that stays the same when the numbers change: its section, its words, and which of equal ones it is. */
export function stepKeys(list: Checklist): Map<string, string> {
  const sections = stepSections(list);
  const seen = new Map<string, number>();
  return new Map(
    list.items.map((item) => {
      const key = JSON.stringify([sections.get(item.id), item.text, linesOf(item)]);
      const n = (seen.get(key) ?? 0) + 1;
      seen.set(key, n);
      return [item.id, `${key}${n}`];
    }),
  );
}

/** A saved result with every field it needs, or null when it is damaged. */
function readResult(r: unknown): ItemResult | null {
  if (!r || typeof r !== 'object') return null;
  const x = r as ItemResult;
  // Kinetic 1.9.30 and older can mark a step that is to do again, and leave `again` on it.
  const done = x.status !== 'todo' && (x.mixed || x.before?.length);
  return {
    ...x,
    ...(done ? { again: undefined, mixed: undefined } : {}),
    before: Array.isArray(x.before) && x.before.length ? x.before : undefined,
    status: x.status === 'pass' || x.status === 'fail' || x.status === 'skip' ? x.status : 'todo',
    notes: typeof x.notes === 'string' ? x.notes : '',
    blanks: Array.isArray(x.blanks) ? x.blanks : [],
    captures: Array.isArray(x.captures) ? x.captures : [],
  };
}

/** The results of steps that share their words with another step, which versions before 1.9.33 could delete. */
interface SavedCopy {
  id: string;
  of: number; // how many steps had these words
  r: ItemResult;
}
const sameStep = (a: ItemResult, b: ItemResult) => a.step === b.step && a.section === b.section;
function copiesOf(s: Session): SavedCopy[] | undefined {
  const all = Object.entries(s.results);
  const out = all.map(([id, r]) => ({ id, of: all.filter(([, x]) => sameStep(x, r)).length, r })).filter((c) => c.of > 1 && isWritten(c.r));
  return out.length ? out : undefined;
}

/**
 * Goes with every stored session: the `id` of this save, and the saves whose results are in it.  Versions before 1.9.37
 * write back the stamp that they read, however old it is.
 */
interface Stamp {
  id: string;
  /** The last saves.  Versions 1.9.37 and 1.9.38 know only these. */
  seen: string[];
  /**
   * The last save known of each window.  An id is "window.number", the number is a time, and a window knows its own
   * earlier saves.  The save of a 1.9.37 or 1.9.38 window counts as a window of its own, with the time it was read.
   */
  last: Record<string, number>;
  /** Windows left out of `last` made their last save by then: every save up to it is known. */
  cut: number;
}
const MAX_SEEN = 40;
const MAX_WINDOWS = 50;
/** From when to when the window that saved could not save: its marks from that time were seen by no other window. */
type Late = [number, number];
type StoredSession = Session & { copies?: SavedCopy[]; stamp?: Partial<Stamp> & { late?: Late } };
/** Per file, for this window.  The end is missing while the storage is full. */
const late = new Map<string, [number, number?]>();

/** This window: another one at each start of the page. */
const WINDOW = Math.random().toString(36).slice(2, 10);
let lastNumber = 0;
const newId = () => `${WINDOW}.${(lastNumber = Math.max(lastNumber + 1, Date.now()))}`;
const splitId = (id: string): [string, number] | null => {
  const m = /^(.+)\.(\d+)$/.exec(id);
  return m && [m[1], Number(m[2])];
};

function stampOf(s: StoredSession | null): Stamp {
  const { id, seen, last, cut } = s?.stamp ?? {};
  const out: Stamp = { id: String(id ?? ''), seen: Array.isArray(seen) ? seen.map(String) : [], last: {}, cut: typeof cut === 'number' ? cut : 0 };
  if (last && typeof last === 'object') for (const [w, n] of Object.entries(last)) if (typeof n === 'number') out.last[w] = n;
  // A 1.9.37 or 1.9.38 window writes no `last`.
  for (const x of [...out.seen, out.id]) if (x) note(out, x);
  return out;
}
/** The save `id` is known. */
function note(stamp: Stamp, id: string) {
  const [w, n] = splitId(id) ?? [id, stamp.last[id] ?? Date.now()];
  stamp.last[w] = Math.max(stamp.last[w] ?? 0, n);
}
const knows = (stamp: Stamp, id: string, time = 0): boolean => {
  const [w, n] = splitId(id) ?? [id, time];
  return stamp.last[w] >= n || stamp.seen.includes(id) || stamp.id === id || (n > 0 && n <= stamp.cut);
};
/** What either one knows, with the id of `a`. */
function both(a: Stamp, b: Stamp): Stamp {
  const last = { ...a.last };
  for (const [w, n] of Object.entries(b.last)) last[w] = Math.max(last[w] ?? 0, n);
  return { id: a.id, seen: [...new Set([...b.seen, b.id, ...a.seen, a.id])].filter(Boolean), last, cut: Math.max(a.cut, b.cut) };
}
/** The stamp of a new save on top of what `from` knows. */
function nextStamp(from: Stamp): Stamp {
  const stamp: Stamp = { id: newId(), seen: [...new Set([...from.seen, from.id])].filter(Boolean).slice(-MAX_SEEN), last: { ...from.last }, cut: from.cut };
  note(stamp, stamp.id);
  const newest = Object.entries(stamp.last).sort((a, b) => b[1] - a[1]);
  stamp.last = Object.fromEntries(newest.slice(0, MAX_WINDOWS));
  stamp.cut = Math.max(stamp.cut, newest[MAX_WINDOWS]?.[1] ?? 0);
  return stamp;
}
/** An id for a text that an older version wrote: every window that reads it gets the same one. */
function idOf(raw: string): string {
  let h = 0;
  for (let i = 0; i < raw.length; i++) h = (h * 31 + raw.charCodeAt(i)) | 0;
  return `old${h}`;
}

/**
 * The stored text that this window last read or wrote (at `at`), by file, its stamp with all the saves this window
 * knows, and the session it stands for: another text is from another window.
 */
const synced = new Map<string, { raw: string | null; s: Session; stamp: Stamp; at: number }>();

/** The sessions that the storage could not take, by file.  They stay while the app is open, on every page. */
const unstored = new Map<string, Session>();
export const isUnstored = (file: string): boolean => unstored.has(file);
export const anyUnstored = (): boolean => unstored.size > 0;
let onUnstored = (_any: boolean) => {};
/** `tell`: called when the first session is only in memory, and when none is any more. */
export const watchUnstored = (tell: (any: boolean) => void) => void (onUnstored = tell);
function setUnstored(file: string, s: Session | null) {
  const was = anyUnstored();
  if (s) unstored.set(file, s);
  else unstored.delete(file);
  if (anyUnstored() !== was) onUnstored(!was);
}

/**
 * The session of a checklist, with every result matched to the steps the list has now (match.ts).  `open` is the
 * session that the storage could not take; null reads what is stored.
 */
export function loadSession(file: string, list: Checklist, open: Session | null | undefined = unstored.get(file)): Session {
  let s: StoredSession | null = open ?? null;
  let raw: string | null = null;
  if (!s) {
    try {
      raw = localStorage.getItem(KEY + file);
      s = JSON.parse(raw || 'null');
    } catch {
      s = null;
    }
  }
  if (!s || typeof s !== 'object' || !s.results || typeof s.results !== 'object') {
    s = { file, title: list.title, startedAt: new Date().toISOString(), results: {} };
  }
  const out = onList(s, list);
  const last = synced.get(file);
  // Nothing stored any more: that was on purpose, so the next save counts for the windows that have the old results.
  if (!open) synced.set(file, { raw, s: out, stamp: raw === null && last ? last.stamp : stampOf(s), at: Date.now() });
  else if (last) synced.set(file, { ...last, s: onList(last.s, list) });
  return out;
}

/** A session with its results on the steps of list. */
function onList(s: StoredSession, list: Checklist): Session {
  const { copies, stamp: _s, gone: savedGone, ...rest } = s;
  const saved = Object.entries(s.results).flatMap(([id, v]): [string, ItemResult][] => {
    const r = readResult(v);
    return r ? [[id, r]] : [];
  });
  const kept = (Array.isArray(savedGone) ? savedGone : []).flatMap((g): GoneResult[] => {
    const r = readResult(g);
    return r ? [{ ...r, id: String(g.id) }] : [];
  });
  // An older version was used in between, and it deleted one of several equal steps' results.
  for (const c of Array.isArray(copies) ? copies : []) {
    const r = readResult(c?.r);
    if (!r || saved.filter(([, x]) => sameStep(x, r)).length >= c.of) continue;
    if (![...saved.map(([, x]) => x), ...kept].some((x) => contentOf(x) === contentOf(r))) kept.push({ ...r, id: String(c.id) });
  }
  const { results, gone } = matchResults(saved, kept, list);
  return { ...rest, format: 2, results, ...(gone.length ? { gone } : {}) };
}

/** Writes a session with a new stamp.  Throws when the storage is full. */
function store(file: string, s: StoredSession): { raw: string; stamp: Stamp } {
  // A session as it was stored brings its own stamp.  The open one is of this window.
  const stamp = nextStamp(s.stamp ? stampOf(s) : (synced.get(file)?.stamp ?? stampOf(null)));
  const [from, to = Date.now()] = late.get(file) ?? [];
  const raw = JSON.stringify({ ...s, stamp: from === undefined ? stamp : { ...stamp, late: [from, to] } });
  localStorage.setItem(KEY + file, raw);
  if (from !== undefined) late.set(file, [from, to]);
  return { raw, stamp };
}

/** Returns false when the storage could not be written: the session then stays while the app is open. */
export function saveSession(s: Session): boolean {
  try {
    synced.set(s.file, { ...store(s.file, { ...s, copies: copiesOf(s) }), s, at: Date.now() });
    setUnstored(s.file, null);
    return true;
  } catch {
    const was = late.get(s.file);
    if (!was || was[1] !== undefined) late.set(s.file, [Date.now()]);
    setUnstored(s.file, s);
    return false;
  }
}

/**
 * The open session together with what another browser window saved since this one last read or wrote it; `s` itself when
 * there is nothing new.  Call it before every saveSession of an open session, which writes all of it.
 */
export function withOthers(s: Session, list: Checklist): Session {
  const last = synced.get(s.file);
  if (!last) return s;
  let stamp: Stamp;
  let raw: string | null;
  let theirLate: unknown;
  try {
    raw = localStorage.getItem(KEY + s.file);
    // Nothing there, or a damaged text: this window has the results.
    if (raw === null || raw === last.raw) return s;
    const stored: StoredSession = JSON.parse(raw);
    if (!stored?.results) return s;
    stamp = stampOf(stored);
    theirLate = stored.stamp?.late;
  } catch {
    return s;
  }
  const theirs = loadSession(s.file, list, null);
  const mine = last.stamp;
  // An older version wrote it: it has the stamp that it once read, or none.
  const older = !stamp.id || knows(mine, stamp.id);
  // A 1.9.37 or 1.9.38 window wrote it, and its list is full of later saves: the last one of this window was in it.
  const forgot = !older && !splitId(stamp.id) && stamp.seen.length >= MAX_SEEN && !stamp.seen.some((x) => mine.seen.includes(x));
  const now = synced.get(s.file);
  if (now) {
    now.stamp = both(stamp, mine);
    if (older) note(now.stamp, (now.stamp.id = idOf(raw)));
    // It knew what was stored before it: so does what this window saves on top of it.
    if (forgot) now.stamp.cut = Date.now();
  }
  const knewLast = !!mine.id && (forgot || knows(stamp, mine.id, mine.last[mine.id]));
  // A new session was started after this one: only what is not saved here yet goes with it.
  const isNew = Date.parse(theirs.startedAt) > Date.parse(s.startedAt);
  return knewLast || isNew ? mergeSessions(s, last.s, theirs) : keepBoth(s, last.s, theirs, last.at, Array.isArray(theirLate) ? (theirLate as Late) : undefined);
}

/** The storage holds exactly this session, as this window last read or wrote it. */
export const isStored = (s: Session): boolean => same(synced.get(s.file)?.s, s);

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The changes from `base` to `mine` made to `theirs`, too.  All three are on the steps of the same list. */
export function mergeSessions(mine: Session, base: Session, theirs: Session): Session {
  if (same(mine, base)) return theirs;
  const results = { ...theirs.results };
  for (const [id, r] of Object.entries(mine.results)) {
    results[id] = base.results[id] && theirs.results[id] ? mergeResult(r, base.results[id], theirs.results[id]) : r;
  }
  const { gone: _g, ...rest } = theirs;
  const gone = mergeLists(mine.gone, base.gone, theirs.gone);
  return { ...rest, robot: same(mine.robot, base.robot) ? theirs.robot : { ...theirs.robot, ...mine.robot }, results, ...(gone.length ? { gone } : {}) };
}

function mergeLists<T>(mine: T[] = [], base: T[] = [], theirs: T[] = []): T[] {
  const [m, b, t] = [mine, base, theirs].map((l) => new Set(l.map((x) => JSON.stringify(x))));
  const kept = theirs.filter((x) => m.has(JSON.stringify(x)) || !b.has(JSON.stringify(x)));
  return [...kept, ...mine.filter((x) => !b.has(JSON.stringify(x)) && !t.has(JSON.stringify(x)))];
}

/** Both notes when both windows changed it.  What one of them only added goes to the other's, so common words stay once. */
function mergeNotes(m: string, b: string, t: string): string {
  if (m === b) return t;
  if (t === b) return m;
  /** The words that `x` has after those of the common note. */
  const added = (x: string) => (b.trim() && x.startsWith(b) && /^\s/.test(x.slice(b.length)) ? x.slice(b.length).trim() : '');
  // One added words, and the other one took some away or changed them.
  if (added(m) && !t.startsWith(b)) return `${t}\n${added(m)}`.trim();
  if (added(t) && !m.startsWith(b)) return `${m}\n${added(t)}`.trim();
  if (m.includes(t)) return m;
  if (t.includes(m)) return t;
  return `${t}\n${added(m) || m}`;
}

/**
 * One step: what only one window changed stays.  Of two marks the newer one counts, and of two notes both stay.  Of two
 * values in one blank this window's counts, and the other one goes to `before`.
 */
function mergeResult(mine: ItemResult, base: ItemResult, theirs: ItemResult): ItemResult {
  if (same(mine, base)) return theirs;
  if (same(theirs, base)) return mine;
  const mark = (r: ItemResult) => [r.status, r.doneAt, r.again, r.mixed, r.before, r.clearedAt];
  // A cleared mark has a time too: one made before the other window's newer mark does not take that back.
  const when = (r: ItemResult) => r.doneAt ?? r.clearedAt;
  const [m, b, t] = [mine.notes, base.notes, theirs.notes];
  const own = !same(mark(mine), mark(base)) && (same(mark(theirs), mark(base)) || !when(mine) || when(mine)! >= (when(theirs) ?? ''));
  const lost = mine.blanks.map((v, i) => (v !== base.blanks[i] && theirs.blanks[i] !== base.blanks[i] && theirs.blanks[i] !== v ? theirs.blanks[i] ?? '' : ''));
  const { before: was = [], ...rest } = own ? mine : theirs;
  // First: the last one says why a step is to do again.
  const before: EarlierResult[] = lost.some((v) => v.trim()) && !was.some((x) => same(x.blanks, lost)) ? [{ step: mine.step, section: mine.section, lines: mine.lines, status: 'todo', blanks: lost }, ...was] : was;
  return {
    ...rest,
    ...(before.length ? { before } : {}),
    notes: mergeNotes(m, b, t),
    blanks: mine.blanks.map((v, i) => (v === base.blanks[i] ? theirs.blanks[i] ?? v : v)),
    captures: mergeLists(mine.captures, base.captures, theirs.captures),
  };
}

/**
 * The open session with that of a window that did not know its last results, such as a tab that still has an older
 * version: what is missing there was not removed there, so nothing here goes.  A mark that was in
 * `base`, or is from before `at`, when this window last looked, is not new.  One from `theirLate` was stored only at its end.
 */
function keepBoth(mine: Session, base: Session, theirs: Session, at: number, theirLate?: Late): Session {
  const storedAt = (doneAt: string) => {
    const t = Date.parse(doneAt);
    return theirLate && t >= theirLate[0] - 2000 && t <= theirLate[1] ? theirLate[1] : t;
  };
  const results = { ...theirs.results };
  for (const [id, m] of Object.entries(mine.results)) {
    const t = results[id];
    if (!t || !isWritten(t) || same(m, t)) results[id] = m;
    else {
      const isNew = !!t.doneAt && t.doneAt > (m.doneAt ?? m.clearedAt ?? '') && t.doneAt !== base.results[id]?.doneAt && storedAt(t.doneAt) > at - 2000;
      // Undone here, or never seen: the mark does not count, and the notes keep it.
      const was = !isNew && t.status !== 'todo' && t.doneAt && !m.doneAt ? `Earlier result: ${resultText(t)}.` : '';
      const none = { ...m, notes: '', blanks: m.blanks.map(() => ''), captures: [] };
      const r = mergeResult(m, none, { ...t, notes: !was || m.notes.includes(was) ? t.notes : [t.notes, was].filter((x) => x.trim()).join('\n') });
      const { status, doneAt, clearedAt, again, mixed } = isNew ? t : m;
      // Last what belongs to the mark: it says why a step is to do again.
      const last = (isNew ? t : m).before ?? [];
      const before = [...[...(r.before ?? []), ...((isNew ? m : t).before ?? [])].filter((x, i, all) => ![...last, ...all.slice(0, i)].some((y) => same(x, y))), ...last];
      results[id] = { ...r, status, doneAt, clearedAt, again, mixed, before: before.length ? before : undefined };
    }
  }
  const here = new Set([...Object.values(mine.results), ...(mine.gone ?? [])].map(contentOf));
  const gone = [...(mine.gone ?? []), ...(theirs.gone ?? []).filter((g) => !here.has(contentOf(g)))];
  const { gone: _g, ...rest } = mine;
  return { ...rest, robot: mine.robot || theirs.robot ? { ...theirs.robot, ...mine.robot } : undefined, results, ...(gone.length ? { gone } : {}) };
}

/** The results without a step, less one.  By content: another window's save makes new objects. */
export const withoutGone = (gone: GoneResult[] = [], g: GoneResult): GoneResult[] => {
  const at = gone.findIndex((x) => same(x, g));
  return at < 0 ? gone : gone.filter((_, i) => i !== at);
};

/**
 * The session of an unsaved checklist (`from`, its title) for the file it is written to.  Results that are already
 * stored for that file stay: where a step has two, the unsaved one goes to the results without a step.
 */
export function moveSession(from: string, to: string, list: Checklist): Session {
  const s = loadSession(from, list);
  if (localStorage.getItem(KEY + to) === null && !unstored.has(to)) return { ...s, file: to };
  const own = loadSession(to, list);
  const gone = [...(own.gone ?? []), ...(s.gone ?? [])];
  for (const [id, r] of Object.entries(s.results)) {
    if (!isWritten(r)) continue;
    if (!isWritten(own.results[id])) own.results[id] = r;
    else if (contentOf(own.results[id]) !== contentOf(r)) gone.push({ ...r, id });
  }
  return { ...own, file: to, ...(gone.length ? { gone } : {}) };
}

/** The person puts a result whose step is gone on a step.  Nothing on that step is replaced: the notes say what was. */
export function putOnStep(now: ItemResult, g: GoneResult, item: ChecklistItem): ItemResult {
  // It stays to do again, and says why, when the result brings no Pass, Fail, or Skip.
  const { again, mixed, ...own } = now;
  const still = g.status === 'todo' ? { ...(again ? { again } : {}), ...(mixed ? { mixed } : {}) } : {};
  const fits = g.blanks.length === item.blanks && !own.blanks.some((b) => b?.trim());
  const values = g.blanks.filter((b) => b?.trim());
  const done = g.status !== 'todo' ? g : lastDone(g);
  const first = own.status === 'todo' && g.status !== 'todo';
  const was = first ? lastDone(now) : undefined;
  const lost = [
    was ? `Earlier result: ${resultText(was)}.` : '',
    !first && done ? `Earlier result: ${resultText(done)}.` : '',
    !fits && values.length ? `Filled in before: ${values.join(', ')}.` : '',
  ].filter(Boolean);
  // Last what this step was: it says why it is to do again.
  const before = [...(g.before ?? []), ...(own.before ?? [])];
  return {
    ...own,
    ...still,
    ...(first ? { status: g.status, doneAt: g.doneAt } : {}),
    notes: [own.notes, g.notes, lost.join(' ')].filter((n) => n.trim()).join('\n'),
    blanks: fits && values.length ? g.blanks : own.blanks,
    captures: [...own.captures, ...g.captures],
    ...(before.length ? { before } : {}),
  };
}
/**
 * Adds a capture to one step of a saved session, without the checklist (the Practice Match
 * page attaches a match summary to the Test Day step that opened it).  `file` is the session key Test Day uses (the
 * checklist path, or its title when it has no file).  A missing session or step is created; Test Day fills in the
 * rest when it opens the checklist again.  Returns false when the browser storage could not be written.
 */
export function appendCapture(file: string, itemId: string, text: string, at: string = new Date().toISOString(), title = ''): boolean {
  let s: Session | null = null;
  try {
    s = unstored.get(file) ?? JSON.parse(localStorage.getItem(KEY + file) || 'null');
  } catch {
    s = null;
  }
  if (!s || typeof s !== 'object' || !s.results || typeof s.results !== 'object') {
    s = { file, title, startedAt: at, results: {} };
  }
  const prev = s.results[itemId];
  const r: ItemResult =
    prev && typeof prev === 'object'
      ? { ...prev, captures: Array.isArray(prev.captures) ? prev.captures : [], blanks: Array.isArray(prev.blanks) ? prev.blanks : [] }
      : { status: 'todo', notes: '', blanks: [], captures: [] };
  r.captures = [...r.captures, { at, text }];
  s = { ...s, results: { ...s.results, [itemId]: r } };
  try {
    store(file, s);
    setUnstored(file, null);
    return true;
  } catch {
    return false;
  }
}

/** appendCapture for a list read from the file just now: the saved results first move to the steps this list has. */
export function captureOnStep(file: string, list: Checklist, itemId: string, text: string): boolean {
  return saveSession(loadSession(file, list)) && appendCapture(file, itemId, text, undefined, list.title);
}

/** The first line of the capture Accept saves. */
export const SUGGESTION_CAPTURE_TITLE = 'Kinetic suggestion';

/** The capture Accept saves: "Kinetic suggestion: Pass" (or Fail), then the checks' evidence lines. */
export function suggestionCaptureText(status: 'pass' | 'fail', evidence: string): string {
  const head = `${SUGGESTION_CAPTURE_TITLE}: ${status === 'pass' ? 'Pass' : 'Fail'}`;
  return evidence.trim() ? `${head}\n${evidence.trim()}` : head;
}

/**
 * Accepts a Test Day suggestion (only ever after a click): sets the step's status in the
 * saved session (with its done time) and adds the evidence through appendCapture, under the title "Kinetic
 * suggestion".  `file` and `title` are appendCapture's.  Returns false when the browser storage could not be written
 * (the page then keeps the result in its open session only).
 */
export function acceptSuggestion(
  file: string,
  itemId: string,
  status: 'pass' | 'fail',
  evidence: string,
  at: string = new Date().toISOString(),
  title = '',
): boolean {
  if (!appendCapture(file, itemId, suggestionCaptureText(status, evidence), at, title)) return false;
  try {
    const s = JSON.parse(localStorage.getItem(KEY + file) || 'null') as Session | null;
    const r = s?.results?.[itemId];
    if (!s || !r) return false;
    s.results = { ...s.results, [itemId]: { ...r, status, doneAt: at, clearedAt: undefined, again: undefined, mixed: undefined } };
    store(file, s);
    return true;
  } catch {
    return false;
  }
}

/** A session stored under a name, for the question which one a checklist belongs to. */
export interface SavedSession {
  key: string;
  title: string;
  startedAt: string;
  results: number;
}

/** The keys in use for a name: the name, "name (2)", and so on. */
function keysOf(name: string): string[] {
  const all = new Set(unstored.keys());
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(KEY)) all.add(k.slice(KEY.length));
    }
  } catch {
    /* no storage */
  }
  return [...all].filter((k) => k.startsWith(name) && /^( \(\d+\))?$/.test(k.slice(name.length)));
}

/**
 * The stored sessions of the checklists with a name, the newest first.  A browser tells only the name of a file, and an
 * unsaved checklist has only its title: the checklist of another robot can have the same one.
 */
export function savedSessions(name: string): SavedSession[] {
  return keysOf(name)
    .flatMap((key): SavedSession[] => {
      try {
        const s = unstored.get(key) ?? (JSON.parse(localStorage.getItem(KEY + key) || 'null') as Session | null);
        if (!s?.results || typeof s.results !== 'object') return [];
        const written = [...Object.values(s.results), ...(Array.isArray(s.gone) ? s.gone : [])].flatMap((r) => readResult(r) ?? []).filter(isWritten);
        return [{ key, title: String(s.title || name), startedAt: String(s.startedAt ?? ''), results: written.length }];
      } catch {
        return [];
      }
    })
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

/** Deleted here: another window can still have one open, and stores it again, so its name is not used for another one. */
const deleted = new Set<string>();
export function deleteSaved(key: string) {
  deleted.add(key);
  clearSession(key);
}

/**
 * A key for a name that no stored session has, stored at once so that no other window takes it, too.  With a full
 * storage no window can see it: it then gets a random number, and two robots never share one.
 */
export function newKey(name: string, title: string): string {
  const used = [...keysOf(name), ...deleted];
  for (let n = 1; ; n++) {
    const key = n === 1 ? name : `${name} (${n})`;
    if (used.includes(key)) continue;
    try {
      store(key, { file: key, title, startedAt: new Date().toISOString(), format: 2, results: {} });
      return key;
    } catch {
      return `${name} (${1000 + Math.floor(Math.random() * 999_000)})`;
    }
  }
}

/** Whether another window deleted this session, or cleared the storage. */
export function isRemoved(file: string): boolean {
  try {
    return !unstored.has(file) && localStorage.getItem(KEY + file) === null;
  } catch {
    return false;
  }
}

/**
 * New session: stores the checklist without results.  It counts for every window, also for one whose last save this
 * window has not heard of yet.
 */
export function resetSession(file: string, list: Checklist): Session {
  let raw: string | null = null;
  let there = stampOf(null);
  try {
    raw = localStorage.getItem(KEY + file);
    there = stampOf(JSON.parse(raw || 'null'));
  } catch {
    /* damaged, or no storage */
  }
  const own = synced.get(file)?.stamp ?? stampOf(null);
  const s = onList({ file, title: list.title, startedAt: new Date().toISOString(), results: {} }, list);
  const stamp = there.id ? both(there, own) : { ...own };
  if (raw !== null) note(stamp, idOf(raw));
  synced.set(file, { raw, s, at: Date.now(), stamp });
  if (!saveSession(s)) {
    clearSession(file); // room for the empty one
    saveSession(s);
  }
  return s;
}

export function clearSession(file: string) {
  setUnstored(file, null);
  try {
    localStorage.removeItem(KEY + file);
    localStorage.removeItem(OLDER_KEY + file);
  } catch {
    /* ignore */
  }
}

const STATUS_WORD: Record<ItemStatus, string> = { todo: '[ ] not done', pass: '[x] PASS', fail: '[!] FAIL', skip: '[-] skipped' };

/** Fills the "____" blanks of a line with the typed values (empty blanks stay "____"). */
export function fillBlanks(line: string, values: string[], start: number): { text: string; used: number } {
  let i = 0;
  const text = line.replace(BLANK, () => {
    const v = values[start + i++];
    return v && v.trim() ? `**${v.trim()}**` : '____';
  });
  return { text, used: i };
}

/** The title of the results without a step, on the page and in the report. */
export const GONE_TITLE = 'Results whose step is gone';
/** For a result of 1.9.28 or older. */
export const NO_WORDS = 'A step from an older version of Kinetic, which did not save its words';

const RESULT_WORD: Record<ItemStatus, string> = { todo: 'Not done', pass: 'Passed', fail: 'Failed', skip: 'Skipped' };
/** "Failed, Dec 27, 10:02 AM" */
export function resultText(r: Pick<ItemResult, 'status' | 'doneAt'>): string {
  const at = r.doneAt ? new Date(r.doneAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
  return RESULT_WORD[r.status] + (at ? `, ${at}` : '');
}

/** The last result before the step changed, when it got none since. */
const lastDone = (r: ItemResult) => (r.status === 'todo' && r.again ? [...(r.before ?? [])].reverse().find((b) => b.status !== 'todo') : undefined);

/** What a result without a step had before its step changed. */
export function goneText(g: GoneResult): string {
  const done = lastDone(g);
  const values = [...g.blanks.slice(countBlanks(g.step ?? '')), ...(g.before ?? []).flatMap((b) => b.blanks ?? [])].filter((b) => b?.trim());
  return [done ? `Earlier result: ${resultText(done)}.` : '', values.length ? `Filled in: ${values.join(', ')}.` : ''].filter(Boolean).join(' ');
}

/** Why a step is to do again, and the values that no longer fit it.  Empty when there is nothing to say. */
export function changeText(r: ItemResult): string {
  const out: string[] = [];
  const last = r.before?.[r.before.length - 1];
  if (r.again && r.mixed) out.push(`It is not clear which earlier result belongs to this step: the checklist changed, or the result is from an older version of Kinetic. Do it again. Earlier results are under "${GONE_TITLE}" at the end.`);
  else if (r.again && last) {
    const wording = last.step !== r.step;
    const heading = last.section !== r.section;
    const done = lastDone(r);
    const what = wording && heading ? 'The words and the heading of this step changed' : wording ? 'The words of this step changed' : heading ? 'The heading above this step changed' : last.blanks?.length ? 'The blanks of this step changed' : last.lines !== undefined && last.lines !== r.lines ? 'The lines under this step changed' : null;
    if (what) out.push(`${what}${done ? ` after its last result (${resultText(done)})` : ''}. Do it again.`);
    else out.push(`A step with the same words was added, removed, or moved, so it is not certain that ${done ? `the last result (${resultText(done)})` : 'what is here'} belongs to this step. Do it again.`);
    if (wording && last.step) out.push(`It was: "${fillBlanks(last.step, last.blanks ?? r.blanks, 0).text.replace(/[*`]/g, '')}".`);
    if (heading && last.section) out.push(`It was under "${last.section}".`);
  } else if (r.again) out.push('The checklist changed after this step was done, or the result is from an older version of Kinetic. Do it again.');
  const values = (r.before ?? []).flatMap((b) => b.blanks ?? []).filter((b) => b?.trim());
  if (values.length) out.push(`Filled in before: ${values.join(', ')}.`);
  return out.join(' ');
}

/** The time, the notes, and the captures of a result, as lines of the report. */
function pushDetails(out: string[], r: ItemResult, change: string) {
  if (change) out.push(`  *${change}*`);
  if (r.doneAt) out.push(`  *Checked ${new Date(r.doneAt).toLocaleTimeString()}.*`);
  if (r.notes.trim()) out.push(`  Notes: ${r.notes.trim().replace(/\n/g, ' ')}`);
  for (const c of r.captures) {
    out.push(`  Captured at ${new Date(c.at).toLocaleTimeString()}:`);
    out.push('');
    out.push('  ```');
    for (const l of c.text.split('\n')) out.push(`  ${l}`);
    out.push('  ```');
  }
}

/** A markdown report of the session: summary table, every item with its result, notes, blanks, and captures. */
export function reportMarkdown(s: Session, list: Checklist): string {
  const counts = { pass: 0, fail: 0, skip: 0, todo: 0 };
  for (const item of list.items) counts[s.results[item.id]?.status ?? 'todo']++;
  const out: string[] = [];
  out.push(`# ${list.title}: results`);
  out.push('');
  out.push(`Started ${new Date(s.startedAt).toLocaleString()}, report written ${new Date().toLocaleString()}.`);
  if (s.robot?.build) out.push(`Code on the robot: \`${s.robot.build}\`.`);
  if (s.robot?.batteryStart != null || s.robot?.batteryEnd != null) {
    out.push(`Battery: ${s.robot?.batteryStart?.toFixed(2) ?? '?'} V at the start, ${s.robot?.batteryEnd?.toFixed(2) ?? '?'} V at the end.`);
  }
  out.push('');
  out.push('| Passed | Failed | Skipped | Not done |');
  out.push('|---:|---:|---:|---:|');
  out.push(`| ${counts.pass} | ${counts.fail} | ${counts.skip} | ${counts.todo} |`);
  out.push('');
  if (s.gone?.length) {
    out.push(`Not counted here: ${plural(s.gone.length, 'result')} whose step is gone (at the end).`);
    out.push('');
  }
  for (const block of list.blocks) {
    if (block.kind === 'heading') {
      out.push(`${'#'.repeat(Math.min(block.level + 1, 6))} ${block.text}`);
      out.push('');
      continue;
    }
    if (block.kind !== 'item') continue;
    const r = s.results[block.id];
    if (!r) continue;
    let used = 0;
    const first = fillBlanks(block.text, r.blanks, used);
    used += first.used;
    out.push(`- ${STATUS_WORD[r.status]} ${block.num ? `**${block.num}** ` : ''}${first.text}`);
    for (const line of block.body) {
      const f = fillBlanks(line, r.blanks, used);
      used += f.used;
      if (/_{3,}|\*\*/.test(line) || f.used > 0) out.push(`  ${f.text}`);
    }
    pushDetails(out, r, changeText(r));
  }
  if (s.gone?.length) {
    out.push('');
    out.push(`## ${GONE_TITLE}`);
    out.push('');
    for (const g of s.gone) {
      const num = stepNumber(g.id);
      out.push(`- ${STATUS_WORD[g.status]} ${num ? `**${num}** ` : ''}${g.step === undefined ? NO_WORDS : fillBlanks(g.step, g.blanks, 0).text}${g.section ? ` (${g.section})` : ''}`);
      pushDetails(out, g, goneText(g));
    }
  }
  out.push('');
  return out.join('\n');
}
