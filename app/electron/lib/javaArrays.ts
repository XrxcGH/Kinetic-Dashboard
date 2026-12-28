// Array initializers in Java source: reads them, and edits only the items that changed.
import { plural } from '../../shared/plural.ts';
import { type Tok, matchBracket, indentAt, firstOnLine, lineOf } from './javaTokens.ts';
import { type Base, formatScalar, parseJavaNumber } from './javaLiterals.ts';

export interface ArrItem {
  s: number; // offset of the item's first char
  e: number; // offset after the item's last char
  firstTok: number;
  lastTok: number;
  node?: ArrNode; // nested {...}
}
export interface ArrNode {
  openTok: number;
  closeTok: number;
  open: number; // offset of '{'
  close: number; // offset of '}'
  items: ArrItem[];
  trailingComma: boolean;
  comments: number[]; // token indexes of comments directly inside this node (not in nested nodes)
}

/** Parses an array initializer starting at the '{' token. */
export function parseArray(toks: Tok[], openTok: number): ArrNode {
  const closeTok = matchBracket(toks, openTok);
  const node: ArrNode = {
    openTok,
    closeTok,
    open: toks[openTok].s,
    close: toks[closeTok].s,
    items: [],
    trailingComma: false,
    comments: [],
  };
  let itemStart = -1;
  let itemLast = -1;
  let depth = 0;
  let nested: ArrNode | undefined;
  const flush = () => {
    if (itemStart >= 0) node.items.push({ s: toks[itemStart].s, e: toks[itemLast].e, firstTok: itemStart, lastTok: itemLast, node: nested });
    itemStart = -1;
    itemLast = -1;
    nested = undefined;
  };
  for (let i = openTok + 1; i < closeTok; i++) {
    const t = toks[i];
    if (t.k === 'com') {
      if (depth === 0) node.comments.push(i);
      continue;
    }
    if (depth === 0 && t.v === ',') {
      if (itemStart < 0) continue;
      flush();
      node.trailingComma = true;
      continue;
    }
    if (depth === 0) node.trailingComma = false;
    if (itemStart < 0) itemStart = i;
    if (t.k === 'op' && t.v === '{' && depth === 0) {
      const child = parseArray(toks, i);
      if (!nested) nested = child;
      i = child.closeTok;
      itemLast = i;
      continue;
    }
    if (t.k === 'op' && (t.v === '(' || t.v === '[' || t.v === '{')) depth++;
    else if (t.k === 'op' && (t.v === ')' || t.v === ']' || t.v === '}')) depth--;
    itemLast = i;
  }
  flush();
  if (node.items.length === 0) node.trailingComma = false;
  return node;
}

export interface Repl {
  s: number;
  e: number;
  text: string;
}

export function asArray(v: unknown, what: string): unknown[] {
  if (!Array.isArray(v)) throw new Error(`${what}: expected an array, got ${JSON.stringify(v)}`);
  return v;
}

/** Separator style between items of a single-line node: ", " (default) or ",". */
function sepStyle(src: string, node: ArrNode): string {
  if (node.items.length >= 2) {
    const between = src.slice(node.items[0].e, node.items[1].s);
    if (/^,\S/.test(between.replace(/\/\*.*?\*\//g, ''))) return ',';
  }
  return ', ';
}
function innerPad(src: string, node: ArrNode): [string, string] {
  if (!node.items.length) return ['', ''];
  const leading = src.slice(node.open + 1, node.items[0].s);
  const trailing = src.slice(node.items[node.items.length - 1].e, node.close).replace(/^,/, '');
  return [/^ +$/.test(leading) ? ' ' : '', /^ +$/.test(trailing) ? ' ' : ''];
}

/** One-line `{a, b, c}` in the style of `like` (when given). */
function rebuildFlat(src: string, items: string[], like?: ArrNode): string {
  const sep = like ? sepStyle(src, like) : ', ';
  const [l, r] = like ? innerPad(src, like) : ['', ''];
  return items.length ? `{${l}${items.join(sep)}${r}}` : '{}';
}

function itemText(src: string, it: ArrItem | undefined): string | undefined {
  return it ? src.slice(it.s, it.e) : undefined;
}

/** 1-D array edit: in place when the length is unchanged, else rebuilt (multi-line kept multi-line). */
export function edit1D(
  src: string, node: ArrNode, values: unknown[], base: Base, typeName: string, eol: string,
  repl: Repl[], warnings: string[],
) {
  if (values.length === node.items.length) {
    values.forEach((v, i) => {
      const it = node.items[i];
      const orig = itemText(src, it)!;
      const text = formatScalar(base, v, it.node ? undefined : orig, typeName);
      if (text !== orig) repl.push({ s: it.s, e: it.e, text });
    });
    return;
  }
  const texts = values.map((v, i) => {
    const it = node.items[i];
    return formatScalar(base, v, it && !it.node ? itemText(src, it) : undefined, typeName);
  });
  if (node.comments.length) warnings.push(`${plural(node.comments.length, 'comment')} inside the array ${node.comments.length === 1 ? 'was' : 'were'} dropped because its length changed`);
  const multiLine = node.items.length > 0 && src.slice(node.open, node.items[0].s).includes('\n');
  if (!multiLine) {
    repl.push({ s: node.open, e: node.close + 1, text: rebuildFlat(src, texts, node) });
    return;
  }
  const indent = indentAt(src, node.items[0].s);
  const closeOwnLine = firstOnLine(src, node.close);
  const closeIndent = indentAt(src, node.close);
  let text = '{' + texts.map((t) => eol + indent + t).join(',');
  if (node.trailingComma) text += ',';
  text += closeOwnLine ? eol + closeIndent + '}' : '}';
  repl.push({ s: node.open, e: node.close + 1, text });
}

/** 2-D array edit.  Same row count: rows edited in place (comments and line breaks kept).  Else rebuilt one row per line. */
export function edit2D(
  src: string, toks: Tok[], node: ArrNode, values: unknown[], base: Base, typeName: string, eol: string,
  repl: Repl[], warnings: string[],
) {
  const rows = values.map((r, i) => asArray(r, `row ${i}`));
  const rowText = (row: unknown[], old: ArrItem | undefined): string => {
    const oldNode = old?.node;
    const items = row.map((v, j) => {
      const oi = oldNode?.items[j];
      return formatScalar(base, v, oi && !oi.node ? itemText(src, oi) : undefined, typeName);
    });
    return rebuildFlat(src, items, oldNode);
  };

  if (rows.length === node.items.length) {
    rows.forEach((row, i) => {
      const it = node.items[i];
      if (it.node && it.node.items.length === row.length) {
        edit1D(src, it.node, row, base, typeName, eol, repl, warnings);
      } else {
        const text = rowText(row, it);
        if (text !== itemText(src, it)) repl.push({ s: it.s, e: it.e, text });
      }
    });
    return;
  }

  // Row count changed: rebuild, one row per line.  Comments travel with the row they belong to, matched by the
  // first column (the key of a lookup table such as {distance, velocity}), else by position.
  const leading: string[][] = node.items.map(() => []);
  const trailing: (string | null)[] = node.items.map(() => null);
  const endComments: string[] = [];
  for (const ci of node.comments) {
    const c = toks[ci];
    const prevIdx = node.items.findIndex((it, k) => it.e <= c.s && (k === node.items.length - 1 || node.items[k + 1].s > c.s));
    const prev = prevIdx >= 0 ? node.items[prevIdx] : undefined;
    const nextIdx = node.items.findIndex((it) => it.s >= c.e);
    if (prev && lineOf(src, prev.e) === lineOf(src, c.s)) {
      trailing[prevIdx] = trailing[prevIdx] ? trailing[prevIdx] + ' ' + c.v : c.v;
    } else if (nextIdx >= 0) leading[nextIdx].push(c.v);
    else endComments.push(c.v);
  }
  const key = (it: ArrItem | undefined) => {
    const first = it?.node?.items[0];
    return first ? parseJavaNumber(itemText(src, first)!) : NaN;
  };
  const used = new Set<number>();
  const match: (number | -1)[] = rows.map((row) => {
    const k = Number(row[0]);
    const idx = node.items.findIndex((it, j) => !used.has(j) && key(it) === k);
    if (idx >= 0) used.add(idx);
    return idx;
  });
  match.forEach((m, i) => {
    if (m < 0 && i < node.items.length && !used.has(i)) {
      match[i] = i;
      used.add(i);
    }
  });
  let dropped = 0;
  node.items.forEach((_, j) => {
    if (!used.has(j)) dropped += leading[j].length + (trailing[j] ? 1 : 0);
  });
  if (dropped) warnings.push(`${plural(dropped, 'comment')} between rows ${dropped === 1 ? 'was' : 'were'} dropped (their rows were removed)`);

  const multiLine = node.items.length > 0 ? src.slice(node.open, node.items[0].s).includes('\n') || node.comments.length > 0 : rows.length > 1;
  if (!multiLine) {
    const texts = rows.map((row, i) => rowText(row, match[i] >= 0 ? node.items[match[i]] : undefined));
    repl.push({ s: node.open, e: node.close + 1, text: rebuildFlat(src, texts, node) });
    return;
  }
  const declIndent = indentAt(src, node.open);
  const indent = node.items.length ? indentAt(src, node.items[0].s) || declIndent + '        ' : declIndent + '        ';
  const closeOwnLine = node.items.length ? firstOnLine(src, node.close) : false;
  const closeIndent = indentAt(src, node.close);
  let text = '{';
  rows.forEach((row, i) => {
    const old = match[i] >= 0 ? node.items[match[i]] : undefined;
    for (const c of old ? leading[match[i]] : []) text += eol + indent + c;
    text += eol + indent + rowText(row, old);
    const isLast = i === rows.length - 1;
    if (!isLast || node.trailingComma) text += ',';
    const tc = old ? trailing[match[i]] : null;
    if (tc) text += ' ' + tc;
  });
  for (const c of endComments) text += eol + indent + c;
  const lastOld = rows.length ? match[rows.length - 1] : -1;
  const lastHasLineComment = (lastOld >= 0 && !!trailing[lastOld]?.includes('//')) || endComments.some((c) => c.startsWith('//'));
  text += closeOwnLine || lastHasLineComment || endComments.length ? eol + (closeOwnLine ? closeIndent : declIndent) + '}' : '}';
  repl.push({ s: node.open, e: node.close + 1, text });
}
