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
  if (!s || typeof s !== 'object' || !s.results) {
    s = { file, title: list.title, startedAt: new Date().toISOString(), results: {} };
  }
  s.results = resultsByStep(s.results, list);
  for (const item of list.items) {
    const r = s.results[item.id];
    if (r.blanks.length < item.blanks) r.blanks = [...r.blanks, ...new Array(item.blanks - r.blanks.length).fill('')];
  }
  return s;
}

/**
 * The saved results under the step ids the checklist has now.  A result follows its step's text when the file was
 * renumbered.  A step whose text changed is to do again, and keeps its notes, blanks, and captures.
 */
function resultsByStep(saved: Record<string, ItemResult>, list: Checklist): Record<string, ItemResult> {
  const out = { ...saved };
  const left = new Map(Object.entries(saved));
  const open: ChecklistItem[] = [];
  const take = (item: ChecklistItem, id: string, r: ItemResult) => {
    left.delete(id);
    out[item.id] = { ...r, step: item.text };
  };
  for (const item of list.items) {
    const r = saved[item.id];
    if (r && (r.step === undefined || r.step === item.text)) take(item, item.id, r);
    else open.push(item);
  }
  const edited = open.filter((item) => {
    const moved = [...left].find(([, r]) => r.step === item.text);
    if (moved) take(item, moved[0], moved[1]);
    return !moved;
  });
  for (const item of edited) {
    const r = left.get(item.id);
    if (r) take(item, item.id, { ...r, status: 'todo', doneAt: undefined });
    else out[item.id] = emptyResult(item);
  }
  return out;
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
    s.results = { ...s.results, [itemId]: { ...r, status, doneAt: at } };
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
