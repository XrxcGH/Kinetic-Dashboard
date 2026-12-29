// Which saved Test Day result belongs to which step after the checklist file changed.  The rules, in this order:
//   1. Same section and words, once in both lists: the step keeps its result, wherever it is now.  The indented lines
//      tell steps apart that are otherwise equal.
//   2. Equal steps (also their indented lines) keep theirs when none came, went, or moved past another step.
//   3. Same words, once in both lists, under another heading: the step keeps its notes and is to do again.
//   4. Reworded: a step between the same neighbors whose words are alike keeps its notes and is to do again.
//   5. Everything else is not clear: the result goes to `gone` (shown at the end of the page), the step it may belong to
//      is to do again without any of it.  The result comes back by itself only when the steps with its words are as they
//      were, after one of them went or a copy was added, and nothing was marked for these words since.
// A fill-in value stays only with the words around its blank.  `again` always comes with `mixed` or `before`.
// Nothing written is ever dropped here.
import { countBlanks, type Checklist, type ChecklistItem } from './parse';
import type { EarlierResult, GoneResult, ItemResult } from './session';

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

/** The indented lines of a step, which are saved with its result. */
export const linesOf = (item: ChecklistItem) => [...item.body, ...item.callouts].join('\n');

export function emptyResult(item: ChecklistItem): ItemResult {
  return { step: item.text, lines: linesOf(item), status: 'todo', notes: '', blanks: new Array(item.blanks).fill(''), captures: [] };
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
  lines?: string; // missing in results from before 1.9.33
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

type Words = Pick<Place, 'text' | 'section' | 'lines'>;
const sameWords = (a: Words, b: Words) => a.section === b.section && a.text === b.text;
const sameStep = (a: Words, b: Words) => sameWords(a, b) && (a.lines === undefined || b.lines === undefined || a.lines === b.lines);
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
/** The time of the last mark for these words, or words like them, among all results, also of marks from before a step changed. */
function lastMark(all: ItemResult[], text = ''): string {
  let last = '';
  for (const r of all) {
    const own = [r, ...(r.before ?? [])];
    if (own.some((b) => alike(b.step ?? '', text))) for (const b of own) if (b.doneAt && b.doneAt > last) last = b.doneAt;
  }
  return last;
}

export function matchResults(saved: [string, ItemResult][], keptGone: GoneResult[], list: Checklist): { results: Record<string, ItemResult>; gone: GoneResult[] } {
  const sections = stepSections(list);
  const news: New[] = places(list.items.map((item) => ({ id: item.id, text: item.text, section: sections.get(item.id) ?? '', lines: linesOf(item), item })));
  const gone = [...keptGone];
  const again = new Set<New>();
  const all = [...saved.map(([, r]) => r), ...keptGone];
  /** Keeps a result that no step gets.  Without `copy` or `amid`, it is not clear whose it is, and it never comes back by itself. */
  const lose = (id: string, r: ItemResult, more: Pick<GoneResult, 'copy' | 'amid' | 'near'> = {}) => {
    if (!isWritten(r)) return;
    // 1.9.30 could copy a result to a second step: the same content of the same moment is one result.
    if (r.doneAt && gone.some((g) => g.step === r.step && contentOf(g) === contentOf(r))) return;
    gone.push({ ...r, id, ...more, ...(more.copy || more.amid ? { mark: lastMark(all, r.step) } : {}) });
  };

  const known: (Words & { id: string; r: ItemResult })[] = [];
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
      // Only Kinetic 1.9.29 to 1.9.32 writes this, also when it is used after this version, maybe with another step's notes.
      lose(id, r);
      known.push({ id, text: r.step, section: r.section, r: { step: r.step, section: r.section, lines: r.lines, status: 'todo', notes: '', blanks: [], captures: [], again: true, mixed: true } });
    } else known.push({ id, text: r.step, section: r.section, lines: r.lines, r });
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
  const freeOld = () => olds.filter((o) => !used.has(o));
  const freeNew = () => news.filter((n) => !from.has(n));

  // 1. Once in both lists, with the indented lines or without them.
  for (const same of [sameStep, sameWords]) {
    for (const n of freeNew()) {
      const os = olds.filter((o) => same(o, n));
      if (os.length === 1 && !used.has(os[0]) && news.filter((x) => same(x, n)).length === 1) pair(n, os[0], true);
    }
  }
  const fixed = inOrder([...from].map(([n, { old }]) => [old.index, n.index]));
  for (const o of olds) o.gap = fixed.filter(([i]) => i < o.index).length;
  for (const n of news) n.gap = fixed.filter(([, i]) => i < n.index).length;

  // 2. Equal steps, as many as before, each between the same sure steps, where no equal steps changed their order.
  const order = (all: Place[], other: Place[], gap: number) => {
    const [a, b] = [all, other].map((l) => l.filter((x) => x.gap === gap));
    const n = (l: Place[], x: Place) => l.filter((y) => sameWords(x, y)).length;
    return JSON.stringify(a.filter((x) => n(a, x) === n(b, x)).map((x) => [x.section, x.text]));
  };
  const steady = new Set(news.map((n) => n.gap).filter((gap, i, all) => all.indexOf(gap) === i && order(olds, news, gap) === order(news, olds, gap)));
  for (const first of news) {
    if (from.has(first)) continue;
    const os = olds.filter((o) => sameWords(o, first));
    const ns = news.filter((n) => sameWords(n, first));
    if (os.length === ns.length && ns.every((n, i) => !from.has(n) && !used.has(os[i]) && sameStep(os[i], n) && n.gap === os[i].gap && steady.has(n.gap) && movedAlong(os[i], n))) ns.forEach((n, i) => pair(n, os[i], true));
  }

  // 3. The same words under another heading.
  for (const n of freeNew()) {
    const os = olds.filter((o) => o.text === n.text);
    if (os.length === 1 && !used.has(os[0]) && news.filter((x) => x.text === n.text).length === 1 && sameNumbers(os[0].section, n.section)) pair(n, os[0], false);
  }

  // 4. Other words, between the same sure steps: all of them in place, or each the only one that is alike.
  const has = (all: Place[], section: string) => all.some((x) => x.section === section);
  /** The same heading, or it became this one: a step that moved to another heading is not a reworded one. */
  const under = (o: Old, n: New) => o.section === n.section || (!has(news, o.section) && !has(olds, n.section) && sameNumbers(o.section, n.section));
  /** Fewer steps with these words in `b` than in `a`. */
  const fewer = (text: string, a: Place[], b: Place[]) => b.filter((x) => x.text === text).length < a.filter((x) => x.text === text).length;
  const reworded = (o: Old, n: New) => o.text === n.text || (alike(o.text, n.text) && fewer(o.text, olds, news) && fewer(n.text, news, olds));
  const could = (o: Old, n: New) => o.gap === n.gap && under(o, n) && reworded(o, n);
  const oldRuns = groups(freeOld(), (o) => String(o.gap));
  for (const [gap, ns] of groups(freeNew(), (n) => String(n.gap))) {
    const os = oldRuns.get(gap) ?? [];
    if (os.length === ns.length && ns.every((n, i) => could(os[i], n) && sameNumber(os[i], n))) ns.forEach((n, i) => pair(n, os[i], sameStep(os[i], n)));
  }
  const openOld = freeOld();
  const openNew = freeNew();
  for (const n of openNew) {
    const os = openOld.filter((o) => could(o, n));
    if (os.length === 1 && openNew.filter((x) => could(os[0], x)).length === 1) pair(n, os[0], false);
  }

  // 5. The rest is not clear.
  for (const o of freeOld()) {
    // It was the step that went only when there are fewer of them now.  With more of them, a copy was added.
    const copies = olds.filter((x) => sameStep(x, o));
    const now = news.filter((n) => sameStep(o, n)).length;
    const place = [copies.indexOf(o) + 1, copies.length] as const;
    const near = neighbors(olds, o.index);
    lose(o.id, o.r, now < copies.length ? { copy: [...place], near } : now > copies.length ? { amid: [...place, olds.filter((x) => x.text === o.text).length], near } : {});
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

  // A step that is in the file again gets its result back, unless something was marked for these words since.
  const left: GoneResult[] = [];
  const everything = [...all, ...gone];
  for (const g of [...gone].reverse()) {
    const same = news.filter((n) => sameStep({ text: g.step ?? '', section: g.section ?? n.section, lines: g.lines }, n));
    const [which, of] = g.copy ?? g.amid ?? [];
    const n = which && same.length === of ? same[which - 1] : undefined;
    const near = n && neighbors(news, n.index);
    // With the same words under another heading, too, a heading may have been given to other steps: the neighbors decide.
    const total = news.filter((x) => x.text === g.step).length;
    const back = n && !isWritten(results[n.id]) && (!g.amid || total === g.amid[2]) && ((total === 1 && !g.amid) || (g.near?.[0] === near![0] && g.near?.[1] === near![1]));
    const { copy: _c, amid: _a, near: _n, mark, ...own } = g;
    if (back && lastMark(everything, g.step) <= (mark ?? '')) {
      const { id: _, ...r } = own;
      results[n.id] = carry(r, n.item, n.section, true);
    } else {
      if (back) results[n.id] = { ...results[n.id], again: true, mixed: true };
      left.unshift(back ? own : g);
    }
  }
  return { results, gone: left };
}

/** The words around the blanks of a step, or null when they were not saved. */
const blankWords = (text: string, lines: string | undefined) => (lines === undefined ? null : [text, ...lines.split('\n').filter((l) => countBlanks(l) > 0)].join('\n'));

/** A result on its step of today.  When the step is not `sure` the same, it is to do again and `before` says what was. */
function carry(r: ItemResult, item: ChecklistItem, section: string, sure: boolean): ItemResult {
  const here = { step: item.text, section, lines: linesOf(item) };
  const none = new Array(item.blanks).fill('');
  /** Values that were filled in between these words fit the step. */
  const fits = (was: Pick<ItemResult, 'step' | 'lines' | 'blanks'>) =>
    was.step === item.text && was.blanks.length === item.blanks && (blankWords(item.text, was.lines) ?? blankWords(item.text, here.lines)) === blankWords(item.text, here.lines);
  const moved = filled(r) && !fits(r);
  if (sure && !moved) return { ...r, ...here, blanks: filled(r) ? r.blanks : none };
  if (!isWritten(r)) return { ...emptyResult(item), ...here, ...(r.again ? { again: true, mixed: true } : {}) };
  const { again, mixed, status, doneAt, before = [], ...rest } = r;
  const last = before[before.length - 1];
  if (again && status === 'todo' && !moved && last?.step === here.step && last.section === section && (!last.blanks || (!filled(r) && fits({ ...last, blanks: last.blanks })))) {
    // The old words or heading are there again, and so is what was: a result, or a step to do again.
    const { step: _s, section: _h, lines: _l, blanks, ...was } = last;
    return { ...rest, ...here, ...was, blanks: blanks ?? (filled(r) ? r.blanks : none), ...(before.length > 1 ? { before: before.slice(0, -1) } : {}) };
  }
  const was: EarlierResult = {
    step: r.step,
    section: r.section,
    lines: r.lines,
    status,
    ...(doneAt ? { doneAt } : {}),
    ...(again ? { again } : {}),
    ...(mixed ? { mixed } : {}),
    ...(moved ? { blanks: r.blanks } : {}),
  };
  return {
    ...rest,
    ...here,
    status: 'todo',
    again: true,
    before: status !== 'todo' || moved || !again || !before.length ? [...before, was] : before,
    blanks: moved || !filled(r) ? none : r.blanks,
  };
}
