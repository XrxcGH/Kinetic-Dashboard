// One test session per checklist file: item results, notes, fill-in blanks, and captured robot values.
// Saved in localStorage so a crash or restart never loses the morning's results; exported as a markdown report.
import { BLANK, type Checklist, type ChecklistItem } from './parse';

export type ItemStatus = 'todo' | 'pass' | 'fail' | 'skip';

export interface Capture {
  at: string; // ISO time
  text: string; // what was captured (telemetry lines, values)
}

export interface ItemResult {
  step?: string; // the text of the step this belongs to; step numbers can change (missing in sessions before 1.9.29)
  section?: string; // the headings above that step (missing in sessions before 1.9.31)
  again?: true; // it was done before the checklist changed, and is to do again
  status: ItemStatus;
  notes: string;
  blanks: string[];
  captures: Capture[];
  doneAt?: string;
}

export interface Session {
  file: string;
  title: string;
  startedAt: string;
  robot?: { build?: string; batteryStart?: number; batteryEnd?: number };
  results: Record<string, ItemResult>;
}

const KEY = 'kinetic.testday.session.';

/** The headings above each step, by step id, without the title and without numbers that only count ("2.1 Drive"). */
function stepSections(list: Checklist): Map<string, string> {
  const out = new Map<string, string>();
  const path: { level: number; text: string }[] = [];
  let title = false;
  for (const block of list.blocks) {
    if (block.kind === 'heading') {
      while (path.length && path[path.length - 1].level >= block.level) path.pop();
      if (block.level === 1 && !title) title = true;
      else path.push(block);
    } else if (block.kind === 'item') {
      const words = path.map(({ text }) => {
        const n = /^(\d+(?:\.\d+)*)([.)]?)\s+(?=\S)/.exec(text);
        return n && (n[2] || block.num?.startsWith(`${n[1]}.`)) ? text.slice(n[0].length) : text;
      });
      out.set(block.id, words.join(' / '));
    }
  }
  return out;
}

/** A key per step id that stays the same when the numbers change: its section, its text, and which of equal ones it is. */
export function stepKeys(list: Checklist): Map<string, string> {
  const sections = stepSections(list);
  const seen = new Map<string, number>();
  return new Map(
    list.items.map((item) => {
      const key = JSON.stringify([sections.get(item.id), item.text]);
      const n = (seen.get(key) ?? 0) + 1;
      seen.set(key, n);
      return [item.id, `${key}${n}`];
    }),
  );
}

export function emptyResult(item: ChecklistItem): ItemResult {
  return { step: item.text, status: 'todo', notes: '', blanks: new Array(item.blanks).fill(''), captures: [] };
}

export function loadSession(file: string, list: Checklist): Session {
  let s: Session | null = null;
  try {
    s = JSON.parse(localStorage.getItem(KEY + file) || 'null');
  } catch {
    s = null;
  }
  if (!s || typeof s !== 'object' || !s.results || typeof s.results !== 'object') {
    s = { file, title: list.title, startedAt: new Date().toISOString(), results: {} };
  }
  s.results = resultsByStep(s.results, list);
  for (const item of list.items) {
    const r = s.results[item.id];
    if (r.blanks.length < item.blanks) r.blanks = [...r.blanks, ...new Array(item.blanks - r.blanks.length).fill('')];
  }
  return s;
}

/** A saved result with every field it needs, or null when it is damaged. */
function readResult(r: unknown): ItemResult | null {
  if (!r || typeof r !== 'object') return null;
  const x = r as ItemResult;
  return {
    ...x,
    status: x.status === 'pass' || x.status === 'fail' || x.status === 'skip' ? x.status : 'todo',
    notes: typeof x.notes === 'string' ? x.notes : '',
    blanks: Array.isArray(x.blanks) ? x.blanks : [],
    captures: Array.isArray(x.captures) ? x.captures : [],
  };
}

/**
 * The saved results under the step ids the checklist has now.  A result follows its step's section and text when the
 * file was renumbered.  When it is not clear which step it belongs to (the text changed, equal steps came or went, or it
 * has no text), the step is to do again, and keeps the notes, blanks, and captures.
 */
function resultsByStep(saved: Record<string, ItemResult>, list: Checklist): Record<string, ItemResult> {
  const sections = stepSections(list);
  const out: Record<string, ItemResult> = {};
  const left = new Map<string, ItemResult>();
  for (const [id, v] of Object.entries(saved)) {
    const r = readResult(v);
    if (r) left.set(id, r);
  }
  const all = [...left];
  const put = (item: ChecklistItem, r: ItemResult) => (out[item.id] = { ...r, step: item.text, section: sections.get(item.id) });
  const redo = (item: ChecklistItem, r: ItemResult) => {
    const { again, doneAt: _, ...rest } = r;
    put(item, again || r.status !== 'todo' ? { ...rest, status: 'todo', again: true } : { ...rest, status: 'todo' });
  };
  const open: ChecklistItem[] = [];
  for (const item of list.items) {
    const section = sections.get(item.id);
    const found = all.filter(([, r]) => r.step === item.text && (r.section === undefined || r.section === section));
    const anywhere = found.some(([, r]) => r.section === undefined);
    const equal = list.items.filter((i) => i.text === item.text && (anywhere || sections.get(i.id) === section));
    const same = !anywhere && found.length === equal.length && equal.every((i) => found.some(([id]) => id === i.id));
    const own = same ? found.find(([id]) => id === item.id) : found.length === 1 && equal.length === 1 ? found[0] : undefined;
    if (own) put(item, own[1]);
    else if (found.length) redo(item, found[equal.indexOf(item)]?.[1] ?? { ...emptyResult(item), again: found.some(([, r]) => r.again || r.status !== 'todo') ? true : undefined });
    else open.push(item);
    for (const [id] of found) left.delete(id);
  }
  for (const item of open) {
    const r = left.get(item.id);
    left.delete(item.id);
    if (!r) put(item, emptyResult(item));
    else if (r.step === undefined && r.status === 'todo') put(item, r);
    else redo(item, r);
  }
  // A step that is not in the file now keeps its result for when it comes back.
  for (const [id, r] of left) {
    let key = id;
    while (out[key]) key += '~';
    out[key] = r;
  }
  // In the order of the list, which tells equal steps apart the next time.
  return { ...Object.fromEntries(list.items.map((i) => [i.id, out[i.id]])), ...out };
}

export function saveSession(s: Session) {
  try {
    localStorage.setItem(KEY + s.file, JSON.stringify(s));
  } catch {
    /* storage full or blocked: the in-memory session still works */
  }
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
    s = JSON.parse(localStorage.getItem(KEY + file) || 'null');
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
  s.results = { ...s.results, [itemId]: r };
  try {
    localStorage.setItem(KEY + file, JSON.stringify(s));
    return true;
  } catch {
    return false;
  }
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
    s.results = { ...s.results, [itemId]: { ...r, status, doneAt: at, again: undefined } };
    localStorage.setItem(KEY + file, JSON.stringify(s));
    return true;
  } catch {
    return false;
  }
}

export function clearSession(file: string) {
  try {
    localStorage.removeItem(KEY + file);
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
    if (r.again) out.push('  *The checklist changed after this step was done, so it is to do again.*');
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
  out.push('');
  return out.join('\n');
}
