// Best-effort scan of a team's TeamCode sources for gamepad uses (CONTROLLERS-SPEC §6.4), behind source.scanControls.
// Every hit is a guess the user confirms on the Controllers page.  Node-only (no electron import), so `node --test` can
// load it (tests/controlScan.test.mjs).
//
// What it reads (Java and Kotlin, comments and string contents ignored):
//   - SDK fields on gamepad1/gamepad2 (and a local `Gamepad g = gamepad1` alias): gamepad1.a, gamepad2.left_trigger,
//     PlayStation names (cross, circle, square, triangle, share, options, ps), camelCase names (leftBumper, dpadUp).
//   - Edge methods: gamepad1.aWasPressed(), driver.dpadUpWasReleased() → press.
//   - NextFTC-style calls: gamepad1.a() → press.
//   - FTCLib / SolversLib: GamepadKeys.Button.X and GamepadKeys.Trigger.X; the pad is known when the receiver was
//     assigned from new GamepadEx(gamepad1|2) in the same file.
// OpMode: the @TeleOp / @Autonomous name of the enclosing class, else that class's name, else the outermost class.
// Mode: WasPressed, whenPressed, wasJustPressed, whenBecomesTrue → press; "toggle" in the code or action → toggle;
// a bare boolean in an if/while or a ternary → hold; sticks and triggers → axis (a trigger compared with a number →
// press); otherwise other.  Action: the variable assigned on the line, else the first call or assignment in the
// guarded block, else the first call after the control in the statement, else the enclosing call, in words.
// Skipped: com/kinetic (the Kinetic library itself), build folders, files over 1 MB, and files after the first 2,000.
// Limits: at most 2,000 hits (per file and in all), and each hit reads at most SPAN_MAX characters around it.
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { ControlScanHit } from '../../shared/ipc';
import { LIB, TEAMCODE_JAVA_PATH, TEAMCODE_KOTLIN_PATH } from '../../shared/names.ts';
import { CONTROL_IDS } from '../../shared/protocol.ts';

export const SCAN_MAX_FILES = 2000;
export const SCAN_MAX_FILE_BYTES = 1024 * 1024;
/** Hits returned at most (the IPC result stays small). */
export const SCAN_MAX_HITS = 2000;
const SNIPPET_MAX = 160;
const ACTION_MAX = 60;
/**
 * A statement, condition, or guarded block is read at most this many characters from its hit, so one huge statement
 * (a generated table, a long listOf(...)) cannot stall the main process: the work per hit stays bounded.
 */
const SPAN_MAX = 4000;

type Mode = ControlScanHit['mode'];

const CONTROLS = new Set<string>(CONTROL_IDS);
const ALIASES: Record<string, string> = {
  cross: 'a',
  circle: 'b',
  square: 'x',
  triangle: 'y',
  share: 'back',
  create: 'back',
  options: 'start',
  ps: 'guide',
};
const ANALOG = new Set(['left_trigger', 'right_trigger', 'left_stick', 'right_stick', 'left_stick_x', 'left_stick_y', 'right_stick_x', 'right_stick_y']);
const TRIGGERS = new Set(['left_trigger', 'right_trigger']);

const PRESS_RE = /(?:was|when|just)_?pressed|whenbecomestrue|(?:was|when|just)_?released|risingedge|onpress|pressedcommand/i;
const HOLD_RE = /whileheld|whenheld|\bgetbutton\b|isdown|whileactive|whiletrue|heldcommand|whilepressed/i;
/** Binding plumbing, never the action itself. */
const BIND_METHODS = new Set(
  [
    'whenPressed', 'whenReleased', 'whileHeld', 'whenHeld', 'toggleWhenPressed', 'toggleWhenActive', 'whenActive',
    'whileActiveContinuous', 'whileActiveOnce', 'whenInactive', 'whenBecomesTrue', 'whenBecomesFalse', 'whenTrue',
    'whenFalse', 'whileTrue', 'whileFalse', 'onTrue', 'onFalse', 'getGamepadButton', 'getButton', 'wasJustPressed',
    'wasJustReleased', 'isDown', 'getTrigger', 'readButtons', 'readValue', 'stateJustChanged', 'and', 'or', 'negate',
    'not', 'schedule', 'get', 'invoke',
  ].map((s) => s.toLowerCase()),
);
const SKIP_CALL_ROOTS = new Set(
  [
    'if', 'while', 'for', 'switch', 'catch', 'synchronized', 'return', 'super', 'this', 'telemetry', 'gamepad1',
    'gamepad2', 'Math', 'Range', 'System', 'Log', 'Thread', 'String', 'Double', 'Integer', 'Boolean', 'Float', 'Long',
    'Arrays', 'Objects', 'sleep', 'idle', 'opModeIsActive', 'isStopRequested', 'opModeInInit', 'abs', 'max', 'min',
    'clip', 'pow', 'sqrt', 'signum', 'hypot', 'atan2', 'cos', 'sin', 'println', 'print', 'format', 'require', 'check',
    'listOf', 'arrayOf', 'when', 'it',
  ].map((s) => s.toLowerCase()),
);
const SKIP_DIRS = new Set(['build', '.git', 'node_modules', '.gradle', '.idea', 'out']);

// ---------------------------------------------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------------------------------------------

/** A source name (SDK field, camelCase, FTCLib constant, or PlayStation alias) → ControlId, or null. */
export function controlFor(name: string): string | null {
  const k = name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
  return CONTROLS.has(k) ? k : ALIASES[k] ?? null;
}

/** An identifier path in words, sentence case: "intake.reverse" → "Intake reverse", "mClawServo" → "Claw servo". */
export function toWords(ident: string): string {
  const words = ident
    .split(/\s*\.\s*/)
    .filter((p) => p && p !== 'this' && p !== 'it')
    .map((p) => (/^m[A-Z]/.test(p) ? p.slice(1) : p))
    .flatMap((p) =>
      p
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
        .split(/[_\s]+/),
    )
    .filter(Boolean)
    .map((w) => w.toLowerCase());
  const s = words.join(' ');
  return (s.charAt(0).toUpperCase() + s.slice(1)).slice(0, ACTION_MAX).trim();
}

// ---------------------------------------------------------------------------------------------------------------
// Source text helpers
// ---------------------------------------------------------------------------------------------------------------

/**
 * The source with comments and string/char contents replaced by spaces (line breaks and offsets kept), so the
 * patterns never match inside them.  Quotes stay, so `"..."` still reads as one token.
 */
export function maskSource(src: string): string {
  const out = src.split('');
  const n = src.length;
  const blank = (a: number, b: number) => {
    for (let k = a; k < b && k < n; k++) if (out[k] !== '\n' && out[k] !== '\r') out[k] = ' ';
  };
  let i = 0;
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === '/' && d === '/') {
      let j = src.indexOf('\n', i);
      if (j < 0) j = n;
      blank(i, j);
      i = j;
    } else if (c === '/' && d === '*') {
      let j = src.indexOf('*/', i + 2);
      j = j < 0 ? n : j + 2;
      blank(i, j);
      i = j;
    } else if (c === '"' && src.startsWith('"""', i)) {
      const j = src.indexOf('"""', i + 3);
      blank(i + 3, j < 0 ? n : j);
      i = j < 0 ? n : j + 3;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
      blank(i + 1, Math.min(j, n));
      i = j + 1;
    } else i++;
  }
  return out.join('');
}

function lineStarts(src: string): number[] {
  const starts = [0];
  for (let i = 0; i < src.length; i++) if (src[i] === '\n') starts.push(i + 1);
  return starts;
}

/** 1-based line of an offset. */
function lineAt(starts: number[], off: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= off) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

/** Index of the bracket that closes the one at `open` (same kind), or `limit` (default: the text end). */
function matchClose(m: string, open: number, limit = m.length): number {
  const o = m[open];
  const c = o === '{' ? '}' : o === '(' ? ')' : ']';
  const end = Math.min(limit, m.length);
  let depth = 0;
  for (let i = open; i < end; i++) {
    if (m[i] === o) depth++;
    else if (m[i] === c && --depth === 0) return i;
  }
  return end;
}

/** For every '{' in the masked source, the index of its '}' (or the text end), found in one pass. */
function braceCloses(m: string): Map<number, number> {
  const out = new Map<number, number>();
  const open: number[] = [];
  for (let i = 0; i < m.length; i++) {
    if (m[i] === '{') open.push(i);
    else if (m[i] === '}' && open.length) out.set(open.pop()!, i);
  }
  for (const i of open) out.set(i, m.length);
  return out;
}

/** Kotlin: does the statement go on past the line break at `nl`? (operator at the end, or `.`/`?.`/`&&` next). */
function kotlinContinues(m: string, nl: number): boolean {
  const before = m.slice(Math.max(0, nl - 200), nl).trimEnd();
  if (/(?:[=(,.+\-*/?:]|&&|\|\|)$/.test(before) && !/(?:\+\+|--)$/.test(before)) return true;
  const after = m.slice(nl + 1, nl + 200).trimStart();
  return /^(?:\.|\?\.|&&|\|\||\?:|:)/.test(after);
}

/**
 * [start, end) of the statement around `off`; `end` is at the `;`, `{`, `}`, or (Kotlin) line break that ends it.
 * Both ends stay within SPAN_MAX of `off`.
 */
function statementRange(m: string, off: number, kotlin: boolean): [number, number] {
  const first = Math.max(0, off - SPAN_MAX);
  let s = first;
  let depth = 0;
  for (let i = off - 1; i >= first; i--) {
    const c = m[i];
    if (c === ')' || c === ']') depth++;
    else if (c === '(' || c === '[') depth--;
    else if ((c === ';' || c === '{' || c === '}') && depth <= 0) {
      s = i + 1;
      break;
    } else if (kotlin && c === '\n' && depth <= 0 && !kotlinContinues(m, i)) {
      s = i + 1;
      break;
    }
  }
  const last = Math.min(m.length, off + SPAN_MAX);
  let e = last;
  let pd = 0;
  let bd = 0;
  for (let i = off; i < last; i++) {
    const c = m[i];
    if (c === '(' || c === '[') pd++;
    else if (c === ')' || c === ']') pd--;
    else if (c === '{') {
      if (pd > 0) bd++;
      else {
        e = i;
        break;
      }
    } else if (c === '}') {
      if (bd > 0) bd--;
      else {
        e = i;
        break;
      }
    } else if (c === ';' && bd === 0 && pd <= 0) {
      e = i;
      break;
    } else if (kotlin && c === '\n' && bd === 0 && pd <= 0 && !kotlinContinues(m, i)) {
      e = i;
      break;
    }
  }
  return [s, e];
}

/** The if/while condition (open paren, close paren) around `off` inside the statement, or null. */
function conditionAround(m: string, s: number, off: number): [number, number] | null {
  const re = /\b(?:if|while)\s*\(/g;
  const text = m.slice(s, off);
  let best: [number, number] | null = null;
  for (let r = re.exec(text); r; r = re.exec(text)) {
    const open = s + r.index + r[0].length - 1;
    const close = matchClose(m, open, open + SPAN_MAX);
    if (close >= off) best = [open, close];
  }
  return best;
}

// ---------------------------------------------------------------------------------------------------------------
// Classes and OpMode names
// ---------------------------------------------------------------------------------------------------------------

/** A Kotlin line that starts a new declaration (so the class before it has no body). */
const KOTLIN_DECL_RE =
  /^\s*(?:@|(?:(?:public|private|internal|protected|open|abstract|data|sealed|final|enum|annotation|inner|override)\s+)*(?:class|fun|val|var|object|interface)\b)/;

interface ClassInfo {
  name: string;
  start: number;
  end: number;
  opName: string | null; // @TeleOp/@Autonomous name, '' when annotated without one; null when not an OpMode
}

function unescapeJava(s: string): string {
  return s.replace(/\\(.)/g, (_, c: string) => (c === 'n' ? ' ' : c === 't' ? ' ' : c));
}

function findClasses(src: string, m: string, kotlin: boolean, closes: Map<number, number>): ClassInfo[] {
  const out: ClassInfo[] = [];
  const re = /\b(?:class|interface|enum|record|object)\s+([A-Za-z_]\w*)/g;
  for (let r = re.exec(m); r; r = re.exec(m)) {
    if (r.index > 0 && m[r.index - 1] === '.') continue; // Foo.class
    let open = -1;
    let depth = 0;
    for (let j = r.index + r[0].length; j < m.length && j < r.index + 4000; j++) {
      const c = m[j];
      if (c === '(' || c === '<') depth++;
      else if (c === ')' || c === '>') depth--;
      else if (depth <= 0 && c === '{') {
        open = j;
        break;
      } else if (depth <= 0 && (c === ';' || c === '}' || (kotlin && c === '='))) break;
      else if (kotlin && depth <= 0 && c === '\n' && KOTLIN_DECL_RE.test(m.slice(j + 1, j + 160))) break; // no body
    }
    if (open < 0) continue;
    const end = closes.get(open) ?? m.length;
    const hs = Math.max(m.lastIndexOf(';', r.index), m.lastIndexOf('{', r.index), m.lastIndexOf('}', r.index)) + 1;
    let opName: string | null = null;
    const ann = /@(?:TeleOp|Autonomous)\b\s*(\()?/.exec(m.slice(hs, r.index));
    if (ann) {
      opName = '';
      if (ann[1]) {
        const po = hs + ann.index + ann[0].length - 1;
        const args = src.slice(po + 1, matchClose(m, po, po + SPAN_MAX));
        const named = /\bname\s*=\s*"((?:[^"\\]|\\.)*)"/.exec(args) ?? /^\s*"((?:[^"\\]|\\.)*)"\s*(?:,|$)/.exec(args);
        if (named) opName = unescapeJava(named[1]).trim();
      }
    }
    out.push({ name: r[1], start: r.index, end, opName });
  }
  return out;
}

function opModeAt(classes: ClassInfo[], off: number, fallback: string): string {
  const around = classes.filter((c) => c.start <= off && off <= c.end);
  const annotated = around.filter((c) => c.opName !== null).sort((a, b) => b.start - a.start)[0];
  if (annotated) return annotated.opName || annotated.name;
  const outer = around.sort((a, b) => a.start - b.start)[0];
  return outer ? outer.name : fallback;
}

// ---------------------------------------------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------------------------------------------

const CALL_RE = /([A-Za-z_]\w*(?:\s*(?:\?|!!)?\.\s*[A-Za-z_]\w*)*)\s*\(/g;
const ASSIGN_RE = /([A-Za-z_]\w*(?:\s*\.\s*[A-Za-z_]\w*)*)\s*(?:\[[^\]]*\]\s*)?[+\-*/%]?=(?!=)/g;

function usableCall(ident: string, m: string, at: number): boolean {
  if (/\bnew\s+$/.test(m.slice(Math.max(0, at - 8), at))) return false; // a constructor
  let parts = ident.split(/\s*(?:\?|!!)?\.\s*/);
  if (parts[0] === 'this' && parts.length > 1) parts = parts.slice(1);
  if (SKIP_CALL_ROOTS.has(parts[0].toLowerCase())) return false; // includes gamepad1/gamepad2: a control, not an action
  const last = parts[parts.length - 1];
  return !BIND_METHODS.has(last.toLowerCase()) && !/(?:WasPressed|WasReleased)$/.test(last);
}

/** The first call or assignment target in m[a, b), in words, or ''. */
function firstAction(m: string, a: number, b: number): string {
  const text = m.slice(a, b);
  let best: { at: number; ident: string } | null = null;
  CALL_RE.lastIndex = 0;
  for (let r = CALL_RE.exec(text); r; r = CALL_RE.exec(text)) {
    if (usableCall(r[1], m, a + r.index)) {
      best = { at: r.index, ident: r[1] };
      break;
    }
  }
  ASSIGN_RE.lastIndex = 0;
  for (let r = ASSIGN_RE.exec(text); r; r = ASSIGN_RE.exec(text)) {
    if (best && r.index > best.at) break;
    const prev = text[r.index + r[0].length - 2];
    if (prev === '!' || prev === '<' || prev === '>') continue;
    if (/^(?:val|var|final|double|int|boolean|float|long)$/.test(r[1])) continue;
    best = { at: r.index, ident: r[1] };
    break;
  }
  return best ? toWords(best.ident) : '';
}

/** The variable assigned before `off` in the statement ("double drive = -gamepad1.left_stick_y" → "Drive"). */
function assignedBefore(m: string, s: number, off: number): string {
  const text = m.slice(s, off);
  let last: string | null = null;
  let depth = 0; // parenthesis depth at `eq`, counted forward once
  let counted = 0;
  ASSIGN_RE.lastIndex = 0;
  for (let r = ASSIGN_RE.exec(text); r; r = ASSIGN_RE.exec(text)) {
    const eq = r.index + r[0].length - 1;
    for (; counted < eq; counted++) {
      if (text[counted] === '(') depth++;
      else if (text[counted] === ')') depth--;
    }
    const prev = text[eq - 1];
    if (depth !== 0 || prev === '!' || prev === '<' || prev === '>') continue;
    last = r[1];
  }
  return last ? toWords(last) : '';
}

/** The call whose parentheses hold `off` (skipping Math/Range helpers and if/while), in words, or ''. */
function enclosingCall(m: string, s: number, off: number): string {
  let depth = 0;
  for (let i = off - 1; i >= s; i--) {
    const c = m[i];
    if (c === ')') depth++;
    else if (c === '(') {
      if (depth > 0) {
        depth--;
        continue;
      }
      const from = Math.max(s, i - 200); // a call name (with its receivers) is far shorter than this
      const r = /([A-Za-z_]\w*(?:\s*(?:\?|!!)?\.\s*[A-Za-z_]\w*)*)\s*$/.exec(m.slice(from, i));
      if (!r) continue;
      const root = r[1].split(/\s*(?:\?|!!)?\.\s*/)[0].toLowerCase();
      if (root === 'if' || root === 'while') return '';
      if (usableCall(r[1], m, from + r.index)) return toWords(r[1]);
    }
  }
  return '';
}

/** The lone variable passed to a binding method after `off` ("whenPressed(shootCommand)" → "Shoot command"). */
function boundVariable(m: string, off: number, e: number): string {
  const re = /\b([A-Za-z_]\w*)\s*\(\s*([A-Za-z_][\w.]*)\s*\)/g;
  const text = m.slice(off, e);
  for (let r = re.exec(text); r; r = re.exec(text)) {
    if (BIND_METHODS.has(r[1].toLowerCase()) && !controlFor(r[2]) && !/^GamepadKeys\b/.test(r[2])) return toWords(r[2]);
  }
  return '';
}

// ---------------------------------------------------------------------------------------------------------------
// One file
// ---------------------------------------------------------------------------------------------------------------

interface RawHit {
  at: number; // offset of the receiver (or GamepadKeys)
  end: number; // offset just after the matched control text
  pad: 1 | 2 | null;
  control: string;
  explicit: Mode | null;
}

function padOf(v: string): 1 | 2 | null {
  return v === 'gamepad1' ? 1 : v === 'gamepad2' ? 2 : null;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Gamepad hits in one source file.  `file` is copied into each hit (the caller passes a project-relative path). */
export function scanSource(src: string, file: string): ControlScanHit[] {
  const kotlin = /\.kt$/i.test(file);
  const m = maskSource(src);
  const starts = lineStarts(src);
  const closes = braceCloses(m);
  /** The guarded block after the `{` at `open`, cut at SPAN_MAX. */
  const blockEnd = (open: number) => Math.min(closes.get(open) ?? m.length, open + 1 + SPAN_MAX);
  const classes = findClasses(src, m, kotlin, closes);
  const fallback = path.basename(file).replace(/\.(java|kt)$/i, '');

  // Local names for the pads: `Gamepad driver = gamepad1` and `GamepadEx driver = new GamepadEx(gamepad1)`.
  const aliases = new Map<string, 1 | 2>();
  const exPads = new Map<string, 1 | 2>();
  for (const r of m.matchAll(/\b([A-Za-z_]\w*)\s*(?::\s*[\w.]*Gamepad\??\s*)?=\s*(?:[\w.]*\.)?(gamepad[12])\b(?!\s*[.(\w])/g)) {
    if (!padOf(r[1])) aliases.set(r[1], padOf(r[2])!);
  }
  for (const r of m.matchAll(/\b([A-Za-z_]\w*)\s*(?::\s*[\w.]*GamepadEx\??\s*)?=\s*(?:new\s+)?[\w.]*GamepadEx\s*\(\s*(?:[\w.]*\.)?(gamepad[12])\s*\)/g)) {
    exPads.set(r[1], padOf(r[2])!);
  }

  const raw: RawHit[] = [];
  const receivers = ['gamepad1', 'gamepad2', ...aliases.keys()];
  const fieldRe = new RegExp(`\\b(${receivers.map(escapeRe).join('|')})\\s*(?:\\?|!!)?\\.\\s*([A-Za-z_]\\w*)(\\s*\\(\\s*\\))?`, 'g');
  for (const r of m.matchAll(fieldRe)) {
    const pad = padOf(r[1]) ?? aliases.get(r[1]) ?? null;
    const name = r[2];
    const edge = /^([a-z]\w*?)(?:WasPressed|WasReleased)$/.exec(name);
    if (edge) {
      if (!r[3]) continue;
      const control = controlFor(edge[1]);
      if (control) raw.push({ at: r.index!, end: r.index! + r[0].length, pad, control, explicit: 'press' });
      continue;
    }
    const control = controlFor(name);
    if (!control) continue;
    const called = Boolean(r[3]);
    if (!called && /^\s*\(/.test(m.slice(r.index! + r[0].length, r.index! + r[0].length + 4))) continue; // gamepad1.x(...) with arguments
    raw.push({ at: r.index!, end: r.index! + r[0].length, pad, control, explicit: called ? 'press' : null });
  }

  // Edge methods on other receivers (a wrapper object, or a GamepadEx-like helper).
  const known = new Set(receivers);
  for (const r of m.matchAll(/\b([A-Za-z_]\w*)\s*(?:\?|!!)?\.\s*([a-z]\w*?)(?:WasPressed|WasReleased)\s*\(\s*\)/g)) {
    if (known.has(r[1])) continue;
    const control = controlFor(r[2]);
    if (control) raw.push({ at: r.index!, end: r.index! + r[0].length, pad: exPads.get(r[1]) ?? null, control, explicit: 'press' });
  }

  // FTCLib / SolversLib: GamepadKeys.Button.A, GamepadKeys.Trigger.LEFT_TRIGGER (bare Button.A only with an import).
  if (m.includes('GamepadKeys')) {
    const bare = /import\s+[\w.]*GamepadKeys\s*\.\s*(?:Button|Trigger|\*)/.test(m);
    const re = bare ? /\b(?:GamepadKeys\s*\.\s*)?(?:Button|Trigger)\s*\.\s*([A-Z][A-Z0-9_]*)\b/g : /\bGamepadKeys\s*\.\s*(?:Button|Trigger)\s*\.\s*([A-Z][A-Z0-9_]*)\b/g;
    for (const r of m.matchAll(re)) {
      if (/\bimport\s+[\w.\s]*$/.test(m.slice(Math.max(0, r.index! - 120), r.index!))) continue;
      const control = controlFor(r[1]);
      if (!control) continue;
      const [s] = statementRange(m, r.index!, kotlin);
      const before = m.slice(s, r.index!);
      const recv =
        /new\s+[\w.]*(?:GamepadButton|TriggerReader|ButtonReader|ToggleButtonReader|KeyReader|TriggerHandler)\s*\(\s*([A-Za-z_]\w*)\s*,\s*$/.exec(before)?.[1] ??
        /([A-Za-z_]\w*)\s*(?:\?|!!)?\.\s*[A-Za-z_]\w*\s*\(\s*$/.exec(before)?.[1] ??
        '';
      raw.push({ at: r.index!, end: r.index! + r[0].length, pad: padOf(recv) ?? exPads.get(recv) ?? aliases.get(recv) ?? null, control, explicit: null });
    }
  }

  // Resolve mode, action, and combos.
  interface Resolved extends RawHit {
    mode: Mode;
    action: string;
    cond: [number, number] | null;
    negated: boolean;
  }
  const resolved: Resolved[] = [];
  // At most SCAN_MAX_HITS per file (the project result is capped there too).
  for (const h of raw.sort((a, b) => a.at - b.at).slice(0, SCAN_MAX_HITS)) {
    const [s, e] = statementRange(m, h.at, kotlin);
    const cond = conditionAround(m, s, h.at);
    const after = m.slice(h.end, h.end + 40);
    const ternary = /^[\s)]*\?(?![.:?])/.test(after);
    const negated = /!\s*$/.test(m.slice(Math.max(0, h.at - 8), h.at));

    let action = assignedBefore(m, s, h.at);
    if (!action && cond) {
      const tail = m.slice(cond[1] + 1, e).trim();
      action = tail ? firstAction(m, cond[1] + 1, e) : m[e] === '{' ? firstAction(m, e + 1, blockEnd(e)) : '';
    }
    if (!action && m[e] === '{') action = firstAction(m, e + 1, blockEnd(e));
    if (!action) action = firstAction(m, h.end, e) || boundVariable(m, h.end, e);
    if (!action) action = enclosingCall(m, s, h.at);

    const ctx = m.slice(s, e);
    let mode: Mode;
    if (ANALOG.has(h.control)) {
      const threshold = /^[\s)]*(?:>=?|<=?)\s*-?\s*\d*\.?\d/.test(after) || /\d\s*(?:<=?|>=?)\s*$/.test(m.slice(s, h.at));
      mode = TRIGGERS.has(h.control) && threshold ? 'press' : 'axis';
    } else if (/toggle/i.test(ctx) || /toggle/i.test(action)) mode = 'toggle';
    else if (h.explicit) mode = h.explicit;
    else if (PRESS_RE.test(ctx)) mode = 'press';
    else if (HOLD_RE.test(ctx)) mode = 'hold';
    else if (cond || ternary) mode = 'hold';
    else mode = 'other';
    resolved.push({ ...h, mode, action, cond, negated });
  }

  // Combos: "if (gamepad1.left_bumper && gamepad1.a)" → a with left_bumper (same pad, && only, nothing negated).
  const dropped = new Set<Resolved>();
  const withOf = new Map<Resolved, string[]>();
  const groups = new Map<string, Resolved[]>();
  for (const h of resolved) {
    if (!h.cond || h.pad === null || ANALOG.has(h.control)) continue;
    const key = `${h.cond[0]}:${h.pad}`;
    groups.set(key, [...(groups.get(key) ?? []), h]);
  }
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const condText = m.slice(list[0].cond![0], list[0].cond![1]);
    if (!condText.includes('&&') || condText.includes('||') || list.some((h) => h.negated)) continue;
    const primary = list[list.length - 1];
    const mods = [...new Set(list.slice(0, -1).map((h) => h.control))].filter((c) => c !== primary.control);
    if (!mods.length) continue;
    withOf.set(primary, mods);
    for (const h of list.slice(0, -1)) dropped.add(h);
  }

  const out: ControlScanHit[] = [];
  const seen = new Set<string>();
  for (const h of resolved) {
    if (dropped.has(h)) continue;
    const line = lineAt(starts, h.at);
    const w = withOf.get(h);
    const key = `${line}|${h.pad}|${h.control}|${h.mode}|${w?.join('+') ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const lineText = src.slice(starts[line - 1], starts[line] ?? src.length).replace(/\s+/g, ' ').trim();
    const hit: ControlScanHit = {
      opMode: opModeAt(classes, h.at, fallback),
      file,
      line,
      snippet: lineText.length > SNIPPET_MAX ? `${lineText.slice(0, SNIPPET_MAX - 1)}…` : lineText,
      pad: h.pad,
      control: h.control,
      mode: h.mode,
      action: h.action,
    };
    if (w) hit.with = w;
    out.push(hit);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// The project
// ---------------------------------------------------------------------------------------------------------------

export interface ScanLimits {
  maxFiles?: number;
  maxFileBytes?: number;
  maxHits?: number;
}
export interface ProjectScan {
  hits: ControlScanHit[];
  /** Files read. */
  files: number;
  /** Project-relative files left out because they are too large. */
  skipped: string[];
  /** true when the file or hit limit cut the scan short. */
  truncated: boolean;
}

/** *.java and *.kt under `root`, sorted, without build folders and without <root>/com/kinetic; at most `max`. */
async function sourceFiles(root: string, max: number): Promise<{ files: string[]; truncated: boolean }> {
  const files: string[] = [];
  let truncated = false;
  async function walk(dir: string, rel: string[], depth: number): Promise<void> {
    if (depth > 24 || truncated) return;
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const d of entries) {
      if (truncated) return;
      if (d.isDirectory()) {
        if (SKIP_DIRS.has(d.name)) continue;
        if (rel.length === 1 && rel[0].toLowerCase() === 'com' && d.name.toLowerCase() === LIB) continue; // the Kinetic library
        await walk(path.join(dir, d.name), [...rel, d.name], depth + 1);
      } else if (d.isFile() && /\.(java|kt)$/i.test(d.name)) {
        if (files.length >= max) {
          truncated = true;
          return;
        }
        files.push(path.join(dir, d.name));
      }
    }
  }
  await walk(root, [], 0);
  return { files, truncated };
}

/**
 * Scans <projectDir>/TeamCode/src/main/java and TeamCode/src/main/kotlin.  Hit files are project-relative with '/' separators
 * ("TeamCode/src/main/java/org/firstinspires/ftc/teamcode/MainTeleOp.java").  Unreadable files are skipped.
 */
export async function scanProjectControls(projectDir: string, limits: ScanLimits = {}): Promise<ProjectScan> {
  const maxFiles = limits.maxFiles ?? SCAN_MAX_FILES;
  const maxBytes = limits.maxFileBytes ?? SCAN_MAX_FILE_BYTES;
  const maxHits = limits.maxHits ?? SCAN_MAX_HITS;
  // src/main/java (Java, and Kotlin kept there) and src/main/kotlin (the Gradle Kotlin source set), one file budget
  const files: string[] = [];
  let tooMany = false;
  for (const rel of [TEAMCODE_JAVA_PATH, TEAMCODE_KOTLIN_PATH]) {
    const found = await sourceFiles(path.join(projectDir, ...rel.split('/')), maxFiles - files.length);
    files.push(...found.files);
    tooMany = tooMany || found.truncated;
    if (tooMany) break;
  }
  const hits: ControlScanHit[] = [];
  const skipped: string[] = [];
  let read = 0;
  let truncated = tooMany;
  for (const f of files) {
    const rel = path.relative(projectDir, f).split(path.sep).join('/');
    let text: string;
    try {
      const st = await fsp.stat(f);
      if (st.size > maxBytes) {
        skipped.push(rel);
        continue;
      }
      text = await fsp.readFile(f, 'utf8');
    } catch {
      continue;
    }
    read++;
    hits.push(...scanSource(text, rel));
    if (hits.length >= maxHits) {
      truncated = truncated || hits.length > maxHits;
      hits.length = Math.min(hits.length, maxHits);
      if (read < files.length) truncated = true;
      break;
    }
  }
  return { hits, files: read, skipped, truncated };
}
