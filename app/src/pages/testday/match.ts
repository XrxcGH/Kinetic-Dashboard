// Which saved Test Day result belongs to which step after the checklist file changed.  The rules, in this order:
//   1. Same section and words, once in both lists: the step keeps its result, wherever it is now.
//   2. Equal steps (same section and words, several times) keep theirs when none came, went, or moved past another step.
//   3. Same words, once in both lists, under another heading: the step keeps its notes and is to do again.
//   4. Reworded: a step between the same neighbors whose words are alike keeps its notes and is to do again.
//   5. Everything else is not clear: the result goes to `gone` (shown at the end of the page), the step it may belong to
//      is to do again without any of it, and the result comes back by itself when its step does.
// Nothing written is ever dropped here.
import { countBlanks, type Checklist, type ChecklistItem } from './parse';
import type { GoneResult, ItemResult } from './session';

/** The headings above each step, by step id, without the title and without numbers that only count ("2.1 Drive"). */
export function stepSections(list: Checklist): Map<string, string> {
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

export function emptyResult(item: ChecklistItem): ItemResult {
  return { step: item.text, status: 'todo', notes: '', blanks: new Array(item.blanks).fill(''), captures: [] };
}

const filled = (r: Pick<ItemResult, 'blanks'>) => r.blanks.some((b) => typeof b === 'string' && b.trim() !== '');

/** true when a person or a check put anything into this result. */
export function isWritten(r: ItemResult): boolean {
  return r.status !== 'todo' || r.notes.trim() !== '' || filled(r) || r.captures.length > 0 || !!r.before?.length;
}

/** The step number in a step id ("i-4.2" is "4.2"), or null for a step without one. */
export const stepNumber = (id: string): string | null => /^i-(\d+(?:\.\d+)*[a-z]?)$/.exec(id)?.[1] ?? null;

/** The same content, for a copy that an older version made or lost. */
export const contentOf = (r: ItemResult) => JSON.stringify([r.status, r.doneAt, r.notes, r.blanks, r.captures]);

const words = (s: string) => s.toLowerCase().replace(/_{3,}/g, '_').replace(/[*`]/g, '').replace(/\s+/g, ' ').trim();

/** Two texts that share at least 70 percent of their letter pairs: a corrected word, not another step. */
export function alike(a: string, b: string): boolean {
  const [x, y] = [words(a), words(b)];
  if (x === y) return true;
  const pairs = new Map<string, number>();
  for (let i = 1; i < x.length; i++) pairs.set(x.slice(i - 1, i + 1), (pairs.get(x.slice(i - 1, i + 1)) ?? 0) + 1);
  let both = 0;
  for (let i = 1; i < y.length; i++) {
    const n = pairs.get(y.slice(i - 1, i + 1)) ?? 0;
    if (n > 0) both++;
    pairs.set(y.slice(i - 1, i + 1), n - 1);
  }
  return (2 * both) / Math.max(1, x.length + y.length - 2) >= 0.7;
}

/** Another heading may be the same one corrected, but never with other numbers: "Match 30" is not "Match 12". */
const sameNumbers = (a: string, b: string) => (a.match(/\d+/g) ?? []).join() === (b.match(/\d+/g) ?? []).join();

function groups<T>(all: T[], key: (x: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const x of all) out.set(key(x), [...(out.get(key(x)) ?? []), x]);
  return out;
}

/** The longest run of pairs that stand in the same order in both lists, as indexes into `pairs`. */
function inOrder(pairs: [number, number][]): [number, number][] {
  const sorted = [...pairs].sort((a, b) => a[1] - b[1]);
  const best: [number, number][][] = [];
  for (const p of sorted) {
    let run: [number, number][] = [];
    for (const r of best) if (r[r.length - 1][0] < p[0] && r.length > run.length) run = r;
    best.push([...run, p]);
  }
  return best.reduce((a, b) => (b.length > a.length ? b : a), []);
}

/** A step of either list. `place` counts within its section; `gap` counts the sure steps above it. */
interface Place {
  id: string;
  text: string;
  section: string;
  index: number;
  place: number;
  gap: number;
}
type Old = Place & { r: ItemResult };
type New = Place & { item: ChecklistItem };

function places<T extends { id: string; text: string; section: string }>(all: T[]): (T & Place)[] {
  const seen = new Map<string, number>();
  return all.map((x, index) => {
    const place = seen.get(x.section) ?? 0;
    seen.set(x.section, place + 1);
    return { ...x, index, place, gap: 0 };
  });
}

const keyOf = (x: { section: string; text: string }) => JSON.stringify([x.section, x.text]);
/** The words of the steps above and below, which tell equal steps apart. */
const neighbors = (all: Place[], i: number): [string, string] => [all[i - 1]?.text ?? '', all[i + 1]?.text ?? ''];
const sameNumber = (a: Place, b: Place) => {
  const [x, y] = [stepNumber(a.id), stepNumber(b.id)];
  return x === null || y === null || x === y;
};
/** The numbers moved along with the steps: a step was added or removed above, and no equal step took another's place. */
const movedAlong = (a: Place, b: Place) => {
  const last = (p: Place) => Number(/(\d+)[a-z]?$/.exec(stepNumber(p.id) ?? '')?.[1]) - p.place;
  return sameNumber(a, b) || last(a) === last(b);
};

/**
 * The saved results under the step ids the checklist has now, in the order of the list, and the results whose step is
 * gone.  `saved` holds the results in the order of the list they were given in.
 */
export function matchResults(saved: [string, ItemResult][], keptGone: GoneResult[], list: Checklist): { results: Record<string, ItemResult>; gone: GoneResult[] } {
  const sections = stepSections(list);
  const news: New[] = places(list.items.map((item) => ({ id: item.id, text: item.text, section: sections.get(item.id) ?? '', item })));
  const gone = [...keptGone];
  const again = new Set<New>();
  /** Keeps a result that no step gets.  Without `copy`, nobody knows which step it came from, so it never comes back alone. */
  const lose = (id: string, r: ItemResult, more: Pick<GoneResult, 'copy' | 'near'> = {}) => {
    if (!isWritten(r)) return;
    // 1.9.30 could copy a result to a second step: the same content of the same moment is one result.
    if (r.doneAt && gone.some((g) => g.step === r.step && contentOf(g) === contentOf(r))) return;
    gone.push({ ...r, id, ...more });
  };

  const known: { id: string; text: string; section: string; r: ItemResult }[] = [];
  const wordsOnly: [string, ItemResult][] = [];
  const captured: [string, ItemResult][] = [];
  for (const [id, r] of saved) {
    if (r.step === undefined) {
      // appendCapture made it for a step of a list that was never opened; or it is from 1.9.28, which saved no words.
      if (r.status === 'todo' && !r.notes.trim() && !filled(r)) captured.push([id, r]);
      else {
        lose(id, r);
        for (const n of news) if (n.id === id) again.add(n);
      }
    } else if (r.section === undefined) wordsOnly.push([id, r]);
    else if (r.again && !r.before?.length && !r.mixed && isWritten(r)) {
      // Kinetic 1.9.29 to 1.9.32 may have put another step's notes here.
      lose(id, r);
      known.push({ id, text: r.step, section: r.section, r: { step: r.step, section: r.section, status: 'todo', notes: '', blanks: [], captures: [], again: true, mixed: true } });
    } else known.push({ id, text: r.step, section: r.section, r });
  }
  // Results of 1.9.29 and 1.9.30 have no section: they are clear only when their words are there once.
  const texts = (t: string) => known.filter((o) => o.text === t).length + wordsOnly.filter(([, r]) => r.step === t).length;
  for (const [id, r] of wordsOnly) {
    const same = news.filter((n) => n.text === r.step);
    if (texts(r.step!) === 1 && same.length === 1) known.push({ id, text: r.step!, section: same[0].section, r });
    else {
      lose(id, r, texts(r.step!) === 1 ? { copy: [1, 1] } : {});
      if (isWritten(r)) for (const n of same) again.add(n);
    }
  }

  const olds: Old[] = places(known);
  const from = new Map<New, { old: Old; sure: boolean }>();
  const used = new Set<Old>();
  const pair = (n: New, old: Old, sure: boolean) => {
    from.set(n, { old, sure });
    used.add(old);
  };
  const oldBy = groups(olds, keyOf);
  const newBy = groups(news, keyOf);

  // 1. Once in both lists.
  for (const [key, [n, ...more]] of newBy) {
    const o = oldBy.get(key);
    if (o?.length === 1 && !more.length) pair(n, o[0], true);
  }
  const fixed = inOrder([...from].map(([n, { old }]) => [old.index, n.index]));
  for (const o of olds) o.gap = fixed.filter(([i]) => i < o.index).length;
  for (const n of news) n.gap = fixed.filter(([, i]) => i < n.index).length;

  // 2. Equal steps, as many as before, each between the same sure steps.
  for (const [key, ns] of newBy) {
    const os = oldBy.get(key) ?? [];
    if (ns.length > 1 && os.length === ns.length && ns.every((n, i) => n.gap === os[i].gap && movedAlong(os[i], n))) ns.forEach((n, i) => pair(n, os[i], true));
  }

  // 3. The same words under another heading.
  const freeOld = () => olds.filter((o) => !used.has(o));
  const freeNew = () => news.filter((n) => !from.has(n));
  for (const n of freeNew()) {
    const os = olds.filter((o) => o.text === n.text);
    if (os.length === 1 && !used.has(os[0]) && news.filter((x) => x.text === n.text).length === 1 && sameNumbers(os[0].section, n.section)) pair(n, os[0], false);
  }

  // 4. Other words, between the same sure steps: all of them in place, or each the only one that is alike.
  const could = (o: Old, n: New) => o.gap === n.gap && sameNumbers(o.section, n.section) && alike(o.text, n.text);
  const oldRuns = groups(freeOld(), (o) => String(o.gap));
  for (const [gap, ns] of groups(freeNew(), (n) => String(n.gap))) {
    const os = oldRuns.get(gap) ?? [];
    if (os.length === ns.length && ns.every((n, i) => could(os[i], n) && sameNumber(os[i], n))) ns.forEach((n, i) => pair(n, os[i], keyOf(os[i]) === keyOf(n)));
  }
  const openOld = freeOld();
  const openNew = freeNew();
  for (const n of openNew) {
    const os = openOld.filter((o) => could(o, n));
    if (os.length === 1 && openNew.filter((x) => could(os[0], x)).length === 1) pair(n, os[0], false);
  }

  // 5. The rest is not clear.
  for (const o of freeOld()) {
    const copies = oldBy.get(keyOf(o))!;
    lose(o.id, o.r, { copy: [copies.indexOf(o) + 1, copies.length], near: neighbors(olds, o.index) });
    if (isWritten(o.r) || o.r.again) for (const n of freeNew()) if (o.text === n.text || could(o, n)) again.add(n);
  }

  const results: Record<string, ItemResult> = {};
  for (const n of news) {
    const m = from.get(n);
    const r = m ? carry(m.old.r, n.item, n.section, m.sure) : { ...emptyResult(n.item), section: n.section };
    results[n.id] = again.has(n) && !isWritten(r) ? { ...r, again: true, mixed: true } : r;
  }
  for (const [id, r] of captured) {
    const now = results[id];
    if (now && !isWritten(now)) results[id] = { ...now, captures: r.captures };
    else lose(id, r);
  }

  // A step that is in the file again gets its result back; the newest one first.
  const left: GoneResult[] = [];
  for (const g of [...gone].reverse()) {
    const same = news.filter((n) => n.text === g.step && (g.section === undefined || n.section === g.section));
    const n = g.copy && same.length === g.copy[1] ? same[g.copy[0] - 1] : undefined;
    const near = n && neighbors(news, n.index);
    if (n && !isWritten(results[n.id]) && (same.length === 1 || (g.near?.[0] === near![0] && g.near?.[1] === near![1]))) {
      const { id: _, copy: _c, near: _n, ...r } = g;
      results[n.id] = carry(r, n.item, n.section, true);
    } else left.unshift(g);
  }
  return { results, gone: left };
}

/** A result on its step of today.  When the step is not `sure` the same, it is to do again and `before` says what was. */
function carry(r: ItemResult, item: ChecklistItem, section: string, sure: boolean): ItemResult {
  const here = { step: item.text, section };
  const none = new Array(item.blanks).fill('');
  // With another number of blanks, nobody knows which value belongs where.
  const moved = filled(r) && (r.blanks.length !== item.blanks || countBlanks(r.step ?? item.text) !== countBlanks(item.text));
  if (sure && !moved) return { ...r, ...here, blanks: filled(r) ? r.blanks : none };
  if (!isWritten(r)) return { ...emptyResult(item), ...here, ...(r.again ? { again: true, mixed: true } : {}) };
  const { mixed: _, doneAt, before = [], ...rest } = r;
  const last = before[before.length - 1];
  if (r.again && r.status === 'todo' && last?.step === here.step && last.section === section && (!last.blanks || (!filled(r) && last.blanks.length === item.blanks))) {
    // The old words or heading are there again, and so is the result.
    const { again: _a, ...own } = rest;
    const older = before.slice(0, -1);
    const back = { ...own, ...here, status: last.status, blanks: last.blanks ?? (filled(r) ? r.blanks : none) };
    return {
      ...back,
      ...(last.doneAt ? { doneAt: last.doneAt } : {}),
      ...(older.length ? { before: older } : {}),
      ...(last.status === 'todo' && last.again ? { again: true } : {}),
    };
  }
  const was = { step: r.step, section: r.section, status: r.status, ...(doneAt ? { doneAt } : {}), ...(r.again ? { again: true as const } : {}), ...(moved ? { blanks: r.blanks } : {}) };
  return {
    ...rest,
    ...here,
    status: 'todo',
    again: true,
    before: r.status !== 'todo' || moved || !r.again || !before.length ? [...before, was] : before,
    blanks: moved || !filled(r) ? none : r.blanks,
  };
}
