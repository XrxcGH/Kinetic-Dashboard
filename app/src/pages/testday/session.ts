// One test session per checklist file: item results, notes, fill-in blanks, and captured robot values.
// Saved in localStorage so a crash or restart never loses the morning's results; exported as a markdown report.
import type { Checklist, ChecklistItem } from './parse';

export type ItemStatus = 'todo' | 'pass' | 'fail' | 'skip';

export interface Capture {
  at: string; // ISO time
  text: string; // what was captured (telemetry lines, values)
}

export interface ItemResult {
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
  return { status: 'todo', notes: '', blanks: new Array(item.blanks).fill(''), captures: [] };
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
  for (const item of list.items) {
    const r = s.results[item.id];
    if (!r) s.results[item.id] = emptyResult(item);
    else if (r.blanks.length < item.blanks) r.blanks = [...r.blanks, ...new Array(item.blanks - r.blanks.length).fill('')];
  }
  return s;
}

export function saveSession(s: Session) {
  try {
    localStorage.setItem(KEY + s.file, JSON.stringify(s));
  } catch {
    /* storage full or blocked: the in-memory session still works */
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
  const text = line.replace(/_{3,}/g, () => {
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
  let lastSection = '';
  for (const block of list.blocks) {
    if (block.kind === 'heading') {
      lastSection = block.id;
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
  void lastSection;
  out.push('');
  return out.join('\n');
}
