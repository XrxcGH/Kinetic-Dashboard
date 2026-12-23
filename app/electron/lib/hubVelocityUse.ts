// Finds code that runs a motor with the hub's own velocity control.  A Kinetic flywheel or roller class runs the motor in
// RUN_WITHOUT_ENCODER with volts gains, so a robot whose code already uses the hub's velocity loop on that motor would have
// two controllers fighting: the Mechanisms Save step warns about each call found here.  Pure: the renderer reads the files.
import { lineOf, matchBracket, tokenize } from './javaSource.ts';
import type { Tok } from './javaSource.ts';
import { matchBracketBack, splitArgs } from './javaPatternTokens.ts';

/** The calls that mean the hub's velocity control runs the motor. */
export type HubVelocityCall = 'setVelocity' | 'setVelocityPIDFCoefficients' | 'setPIDFCoefficients' | 'setMode';

/** One call on a mechanism motor that uses the hub's velocity control. */
export interface HubVelocityUse {
  /** The motor's configuration name (one of the names asked for). */
  motor: string;
  call: HubVelocityCall;
  /** 1-based line of the call. */
  line: number;
  /** The variable the call is on, or null for a call on a `hardwareMap.get(...)` result. */
  receiver: string | null;
  /**
   * How the call was tied to the motor: `name` (the variable has the motor's name, or the call is on a
   * `hardwareMap.get(..., "name")` result), `field` (the variable is assigned from `hardwareMap.get(..., "name")` in this
   * file), or `file` (the variable could not be resolved, and the motor's name is in this file).
   */
  how: 'name' | 'field' | 'file';
  /** The call as written, on one line (at most 120 characters). */
  text: string;
}

const HUB_VELOCITY_CALLS: ReadonlySet<string> = new Set(['setVelocity', 'setVelocityPIDFCoefficients', 'setPIDFCoefficients', 'setMode']);

/** The value of a Java string literal token ("a\"b" → a"b); simple escapes only. */
function stringLiteralValue(v: string): string {
  return v.slice(1, -1).replace(/\\(.)/g, (_m, c: string) => (c === 'n' ? '\n' : c === 't' ? '\t' : c));
}

/** The top-level arguments of the call whose `(` is toks[open], as token index ranges [start, end). */
const callArgs = (toks: Tok[], open: number): [number, number][] =>
  splitArgs(toks, open, matchBracket(toks, open)).map(([a, b]): [number, number] => [a, b + 1]);

/**
 * The calls in one source file that run one of `motorNames` with the hub's velocity control:
 * `setVelocity(...)` (DcMotorEx), `setVelocityPIDFCoefficients(...)`, `setPIDFCoefficients(RunMode.RUN_USING_ENCODER, ...)`,
 * and `setMode(RunMode.RUN_USING_ENCODER)`.  A call is tied to a motor by its variable: a variable assigned from
 * `<map>.get(<Type>.class, "<name>")` or `<map>.dcMotor.get("<name>")` in this file (a `static final String` constant
 * for the name counts), a variable named like the motor, or a call straight on such a `get(...)`.  A call whose variable
 * cannot be resolved (a constructor parameter, another class's field) counts for every motor whose name is a string in
 * this file; a variable bound to another device never counts.  Comments are ignored.  Sorted by line.
 */
export function findHubVelocityUse(src: string, motorNames: readonly string[]): HubVelocityUse[] {
  const wanted = new Set(motorNames.filter((n) => typeof n === 'string' && n.length > 0));
  if (wanted.size === 0) return [];
  const toks = tokenize(src).filter((t) => t.k !== 'com');
  // String constants: NAME = "text";
  const consts = new Map<string, string>();
  for (let i = 0; i + 3 < toks.length; i++) {
    if (toks[i].k === 'id' && toks[i + 1].v === '=' && toks[i + 2].k === 'str' && (toks[i + 3].v === ';' || toks[i + 3].v === ',')) {
      consts.set(toks[i].v, stringLiteralValue(toks[i + 2].v));
    }
  }
  const valueOf = (a: number, b: number): string | null => {
    if (b - a !== 1) return null;
    const t = toks[a];
    if (t.k === 'str') return stringLiteralValue(t.v);
    if (t.k === 'id') return consts.get(t.v) ?? null;
    return null;
  };
  // The device name of a `get(...)` call whose `(` is toks[open]: its last argument, as a string.
  const getName = (open: number): string | null => {
    const args = callArgs(toks, open);
    const last = args[args.length - 1];
    return last ? valueOf(last[0], last[1]) : null;
  };
  const namesInFile = new Set<string>();
  for (const t of toks) {
    if (t.k === 'str') {
      const v = stringLiteralValue(t.v);
      if (wanted.has(v)) namesInFile.add(v);
    }
  }
  for (const v of consts.values()) if (wanted.has(v)) namesInFile.add(v);

  // Bindings: variable = (Cast) map.get(Type.class, "name")
  const bindings = new Map<string, Set<string>>();
  for (let i = 1; i + 1 < toks.length; i++) {
    if (toks[i].k !== 'id' || toks[i].v !== 'get' || toks[i - 1].v !== '.' || toks[i + 1].v !== '(') continue;
    const name = getName(i + 1);
    if (name == null) continue;
    let depth = 0;
    for (let j = i - 1; j >= 0; j--) {
      const t = toks[j];
      if (t.k === 'op' && (t.v === ')' || t.v === ']')) depth++;
      else if (t.k === 'op' && (t.v === '(' || t.v === '[')) {
        if (depth === 0) break; // the get(...) is an argument of something else
        depth--;
      } else if (depth === 0 && t.k === 'op' && (t.v === ';' || t.v === '{' || t.v === '}' || t.v === ',')) break;
      else if (depth === 0 && t.k === 'op' && t.v === '=') {
        const target = toks[j - 1];
        if (target && target.k === 'id') {
          const set = bindings.get(target.v) ?? new Set<string>();
          set.add(name);
          bindings.set(target.v, set);
        }
        break;
      }
    }
  }

  const out: HubVelocityUse[] = [];
  const seen = new Set<string>();
  const add = (u: HubVelocityUse) => {
    const key = `${u.motor}|${u.line}|${u.call}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(u);
  };
  for (let i = 2; i + 1 < toks.length; i++) {
    const t = toks[i];
    if (t.k !== 'id' || !HUB_VELOCITY_CALLS.has(t.v) || toks[i - 1].v !== '.' || toks[i + 1].v !== '(') continue;
    const call = t.v as HubVelocityCall;
    const args = callArgs(toks, i + 1);
    const close = matchBracket(toks, i + 1);
    const usesEncoderMode = (a: [number, number] | undefined) => !!a && toks.slice(a[0], a[1]).some((x) => x.k === 'id' && x.v === 'RUN_USING_ENCODER');
    if (call === 'setPIDFCoefficients' && !usesEncoderMode(args[0])) continue;
    if (call === 'setMode' && !usesEncoderMode(args[0])) continue;
    if (call === 'setVelocity' && args.length === 0) continue;
    // The receiver: the token before the dot.
    const r = toks[i - 2];
    let receiver: string | null = null;
    let direct: string | null = null;
    let start = i - 2;
    if (r.k === 'id') receiver = r.v;
    else if (r.k === 'op' && r.v === ')') {
      const open = matchBracketBack(toks, i - 2);
      start = open;
      const before = toks[open - 1];
      if (before && before.k === 'id' && before.v === 'get' && toks[open - 2]?.v === '.') {
        direct = getName(open);
        start = open - 1;
      } else {
        // ((DcMotorEx) shooter).setVelocity(...): the last name inside the parentheses
        for (let j = i - 3; j > open; j--) {
          if (toks[j].k === 'id') {
            receiver = toks[j].v;
            break;
          }
          if (toks[j].k === 'op' && toks[j].v !== ')') break;
        }
      }
    } else continue;
    // walk back over a dotted chain (this.shooter, robot.shooter, hardwareMap.get) for the text
    while (start >= 2 && toks[start - 1].v === '.' && toks[start - 2].k === 'id') start -= 2;
    const raw = src.slice(toks[start].s, toks[close].e).replace(/\s+/g, ' ').trim();
    const text = raw.length > 120 ? `${raw.slice(0, 117)}...` : raw;
    const line = lineOf(src, t.s);
    if (direct != null) {
      if (wanted.has(direct)) add({ motor: direct, call, line, receiver: null, how: 'name', text });
      continue;
    }
    if (receiver == null) continue;
    const bound = bindings.get(receiver);
    if (bound && bound.size) {
      for (const n of bound) if (wanted.has(n)) add({ motor: n, call, line, receiver, how: 'field', text });
      continue;
    }
    if (wanted.has(receiver)) {
      add({ motor: receiver, call, line, receiver, how: 'name', text });
      continue;
    }
    for (const n of namesInFile) add({ motor: n, call, line, receiver, how: 'file', text });
  }
  return out.sort((a, b) => a.line - b.line || a.motor.localeCompare(b.motor));
}
