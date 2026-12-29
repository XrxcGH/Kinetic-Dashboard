// Parses a markdown checklist (like docs/TEST_DAY.md) into sections, check items, STOP callouts, and free text.
// Works for any team's checklist: "- [ ] text" lines are items, "## / ###" are sections, indented lines after an item
// belong to it, indented "> ..." lines are callouts (STOP boxes), and indented "<!-- kinetic-check: <id> -->" lines name
// the item's auto-checks (the ids live in autoChecks.ts, and an unknown id is kept for the page
// to flag).  A check line is invisible in other Markdown viewers and never lands in the item's body.

export interface ChecklistItem {
  kind: 'item';
  id: string; // the bold number ("2.1.1") when present, else a generated id
  num: string | null;
  text: string; // first line (markdown)
  body: string[]; // continuation lines (markdown), e.g. "You should see: ..."
  callouts: string[]; // indented "> ..." lines (markdown), e.g. "**STOP** if ..."
  section: string; // id of the enclosing heading
  blanks: number; // number of "____" fill-in blanks in text + body
  checks: string[]; // ids from indented "<!-- kinetic-check: <id> -->" lines, in order, each once ([] for none)
}
export interface ChecklistHeading {
  kind: 'heading';
  id: string;
  level: number;
  text: string;
}
export interface ChecklistText {
  kind: 'text';
  id: string;
  markdown: string;
}
export type ChecklistBlock = ChecklistItem | ChecklistHeading | ChecklistText;

export interface Checklist {
  title: string;
  blocks: ChecklistBlock[];
  items: ChecklistItem[];
}

/**
 * An auto-check line (trimmed): "<!-- kinetic-check: battery-rest -->".  The id is one word of letters, digits, dots,
 * underscores, or hyphens; any other comment stays a body line as before.
 */
export const CHECK_LINE = /^<!--\s*kinetic-check:\s*([A-Za-z0-9][\w.-]*)\s*-->$/i;

/** A fill-in blank: three or more underscores (global; use with match or replace only). */
export const BLANK = /_{3,}/g;

export function countBlanks(s: string): number {
  return (s.match(BLANK) || []).length;
}

/** The text of a checklist file, without its byte order mark.  Throws for a file that is not UTF-8 text. */
export function checklistText(text: string): string {
  if (/^(ÿþ|þÿ)|\0/.test(text.slice(0, 2000))) throw new Error('It is not saved as UTF-8. Save it as UTF-8 in your editor, then open it again.');
  return text.replace(/^\uFEFF/, '');
}

function slug(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
}

export function parseChecklist(markdown: string): Checklist {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const blocks: ChecklistBlock[] = [];
  const items: ChecklistItem[] = [];
  let title = 'Checklist';
  let section = 'top';
  let current: ChecklistItem | null = null;
  let text: string[] = [];
  let generated = 0;
  const usedIds = new Set<string>();

  const flushText = () => {
    const md = text.join('\n').trim();
    if (md) blocks.push({ kind: 'text', id: `t${blocks.length}`, markdown: md });
    text = [];
  };
  const uniqueId = (base: string) => {
    let id = base;
    let n = 2;
    while (usedIds.has(id)) id = `${base}-${n++}`;
    usedIds.add(id);
    return id;
  };

  for (const raw of lines) {
    const heading = /^(#{1,6})\s+(.*)$/.exec(raw);
    const item = /^\s*[-*]\s+\[( |x|X)\]\s+(.*)$/.exec(raw);
    if (heading) {
      current = null;
      flushText();
      const level = heading[1].length;
      const htext = heading[2].trim();
      if (level === 1 && title === 'Checklist') title = htext.replace(/[*_`]/g, '');
      section = uniqueId(`h-${slug(htext) || blocks.length}`);
      blocks.push({ kind: 'heading', id: section, level, text: htext });
      continue;
    }
    if (item) {
      flushText();
      const rest = item[2].trim();
      const numMatch = /^\*\*([0-9]+(?:\.[0-9]+)*[a-z]?)\*\*\s*(.*)$/.exec(rest);
      const num = numMatch ? numMatch[1] : null;
      const itemText = numMatch ? numMatch[2] : rest;
      const id = uniqueId(num ? `i-${num}` : `i-${section}-${++generated}`);
      current = { kind: 'item', id, num, text: itemText, body: [], callouts: [], section, blanks: countBlanks(itemText), checks: [] };
      blocks.push(current);
      items.push(current);
      continue;
    }
    if (current && /^\s{2,}\S/.test(raw)) {
      const t = raw.trim();
      const check = CHECK_LINE.exec(t);
      if (check) {
        if (!current.checks.includes(check[1])) current.checks.push(check[1]);
      } else if (t.startsWith('>')) current.callouts.push(t.replace(/^>\s?/, ''));
      else {
        current.body.push(t);
        current.blanks += countBlanks(t);
      }
      continue;
    }
    if (raw.trim() === '') {
      current = null;
      text.push('');
      continue;
    }
    current = null;
    text.push(raw);
  }
  flushText();
  return { title, blocks, items };
}

/** Strings inside double quotes or bold markers, e.g. "Driver TeleOp" or **Odometry Live**, used to link items to OpModes and telemetry. */
export function quotedPhrases(s: string): string[] {
  const out = new Set<string>();
  for (const m of s.matchAll(/["“]([^"”]{2,80})["”]/g)) out.add(m[1].trim());
  for (const m of s.matchAll(/\*\*([^*]{2,80})\*\*/g)) out.add(m[1].replace(/["“”]/g, '').trim());
  for (const m of s.matchAll(/`([^`]{2,80})`/g)) out.add(m[1].trim());
  return Array.from(out);
}
