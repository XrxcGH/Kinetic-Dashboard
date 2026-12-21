// Device Tester settings snapshot (MECHANISM-TOOLS-SPEC T25; item 11 S47): the robot publishes Tester/Snapshot/<device>
// once on request, a JSON string of TesterSnapshot.  This module reads that value, lists its settings for the card, and
// writes them as Java setter lines for "Copy as Java".  Only what the robot reported is listed or written: a setting it
// left out stays out.  The Java uses the device's own configuration name as the hardwareMap key and invents no class.
// Pure module (node tests load it by type stripping): no store, no clipboard, and nothing kept anywhere.
import type { TesterPidf, TesterSnapshot } from '@shared/protocol';

/** The run modes in the order the card and the Java list their PIDF. */
const PIDF_ORDER = ['RUN_USING_ENCODER', 'RUN_TO_POSITION'];

function finite(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function pidfOf(v: unknown): TesterPidf | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  return finite(o.p) && finite(o.i) && finite(o.d) && finite(o.f) ? { p: o.p, i: o.i, d: o.d, f: o.f } : null;
}

/**
 * The snapshot in a topic value (the JSON string, or an object already parsed), or null when it is not one: a missing
 * or malformed value, or one without a device and a type.  Fields of the wrong kind are dropped.
 */
export function parseTesterSnapshot(raw: unknown): TesterSnapshot | null {
  let o: unknown = raw;
  if (typeof raw === 'string') {
    try {
      o = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const r = o as Record<string, unknown>;
  if (typeof r.device !== 'string' || !r.device || typeof r.type !== 'string' || !r.type) return null;
  const s: TesterSnapshot = { device: r.device, type: r.type, t: finite(r.t) ? r.t : 0 };
  if (typeof r.mode === 'string' && /^[A-Z_]+$/.test(r.mode)) s.mode = r.mode;
  if (r.direction === 'FORWARD' || r.direction === 'REVERSE') s.direction = r.direction;
  if (r.zeroPower === 'BRAKE' || r.zeroPower === 'FLOAT' || r.zeroPower === 'UNKNOWN') s.zeroPower = r.zeroPower;
  if (r.pidf && typeof r.pidf === 'object' && !Array.isArray(r.pidf)) {
    const pidf: Partial<Record<string, TesterPidf>> = {};
    for (const [mode, v] of Object.entries(r.pidf as Record<string, unknown>)) {
      const c = pidfOf(v);
      if (c && /^[A-Z_]+$/.test(mode)) pidf[mode] = c;
    }
    if (Object.keys(pidf).length) s.pidf = pidf;
  }
  if (finite(r.positionTolerance) && r.positionTolerance >= 0) s.positionTolerance = Math.round(r.positionTolerance);
  const pwm = r.pwm as Record<string, unknown> | undefined;
  if (pwm && typeof pwm === 'object' && finite(pwm.low) && finite(pwm.high) && pwm.low < pwm.high) s.pwm = { low: pwm.low, high: pwm.high };
  return s;
}

/** The PIDF run modes of a snapshot: RUN_USING_ENCODER, RUN_TO_POSITION, then any other, by name. */
function pidfModes(s: TesterSnapshot): string[] {
  const modes = Object.keys(s.pidf ?? {}).filter((m) => s.pidf?.[m]);
  return modes.sort((a, b) => {
    const ia = PIDF_ORDER.indexOf(a), ib = PIDF_ORDER.indexOf(b);
    return (ia < 0 ? PIDF_ORDER.length : ia) - (ib < 0 ? PIDF_ORDER.length : ib) || a.localeCompare(b);
  });
}

/** A number as the card and the Java write it: up to 6 decimals, no trailing zeros. */
export function numberText(v: number): string {
  const r = Math.round(v * 1e6) / 1e6;
  return Object.is(r, -0) ? '0' : String(r);
}

/** One reported setting for the card: its label and its value in words. */
export interface SnapshotRow {
  label: string;
  value: string;
}

/** The reported settings in the card's order (only what the robot reported). */
export function snapshotRows(s: TesterSnapshot): SnapshotRow[] {
  const rows: SnapshotRow[] = [];
  if (s.mode) rows.push({ label: 'Run mode', value: s.mode });
  if (s.direction) rows.push({ label: 'Direction', value: s.direction });
  if (s.zeroPower) rows.push({ label: 'Zero power', value: s.zeroPower });
  for (const mode of pidfModes(s)) {
    const c = s.pidf![mode]!;
    rows.push({ label: `PIDF (${mode})`, value: `p ${numberText(c.p)}, i ${numberText(c.i)}, d ${numberText(c.d)}, f ${numberText(c.f)}` });
  }
  if (s.positionTolerance != null) rows.push({ label: 'Position tolerance', value: `${s.positionTolerance} ticks` });
  if (s.pwm) rows.push({ label: 'PWM range', value: `${numberText(s.pwm.low)} to ${numberText(s.pwm.high)} µs` });
  return rows;
}

const JAVA_KEYWORDS = new Set(
  (
    'abstract assert boolean break byte case catch char class const continue default do double else enum extends final ' +
    'finally float for goto if implements import instanceof int interface long native new package private protected ' +
    'public return short static strictfp super switch synchronized this throw throws transient try void volatile while ' +
    'true false null var record yield'
  ).split(' '),
);

/** A Java variable name for a configuration name: camelCase of its letters and digits ("left lift" is leftLift). */
export function javaIdentifier(name: string): string {
  const words = name.split(/[^A-Za-z0-9]+/).filter(Boolean);
  let id = words.map((w, i) => (i === 0 ? w.charAt(0).toLowerCase() + w.slice(1) : w.charAt(0).toUpperCase() + w.slice(1))).join('');
  if (!id) id = 'device';
  if (/^[0-9]/.test(id)) id = `device${id}`;
  if (JAVA_KEYWORDS.has(id)) id = `${id}Device`;
  return id;
}

/** A Java string literal of `s`. */
function javaString(s: string): string {
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t')}"`;
}

/** The robot time of a snapshot in words, e.g. "robot time 12.3 s". */
export function robotTimeText(t: number): string {
  return `robot time ${(Math.max(0, t) / 1000).toFixed(1)} s`;
}

/**
 * The snapshot as Java setter lines for "Copy as Java": a comment naming the source, the hardwareMap lookup by the
 * device's own name, then one setter per reported setting.  A motor is a DcMotorEx when the robot reported PIDF or a
 * position tolerance (DcMotor otherwise); a servo is a ServoImplEx or CRServoImplEx when it reported a PWM range.
 * RUN_TO_POSITION is written as a comment, since the SDK needs a target position before that mode, and its PIDF as
 * setPositionPIDFCoefficients(p), since that mode uses only P.
 */
export function snapshotJava(s: TesterSnapshot): string {
  const v = javaIdentifier(s.device);
  const key = javaString(s.device);
  const lines = [`// "${s.device.replace(/[\r\n]+/g, ' ')}" as the robot reported it (Kinetic Device Tester, ${robotTimeText(s.t)})`];
  lines.push('// Imports: com.qualcomm.robotcore.hardware.*');
  if (s.type === 'DcMotor') {
    const ex = pidfModes(s).length > 0 || s.positionTolerance != null;
    const cls = ex ? 'DcMotorEx' : 'DcMotor';
    lines.push(`${cls} ${v} = hardwareMap.get(${cls}.class, ${key});`);
    if (s.direction) lines.push(`${v}.setDirection(DcMotorSimple.Direction.${s.direction});`);
    if (s.zeroPower && s.zeroPower !== 'UNKNOWN') lines.push(`${v}.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.${s.zeroPower});`);
    if (s.mode === 'RUN_TO_POSITION') {
      lines.push(`// RUN_TO_POSITION: call ${v}.setTargetPosition(...) first, then ${v}.setMode(DcMotor.RunMode.RUN_TO_POSITION);`);
    } else if (s.mode) {
      lines.push(`${v}.setMode(DcMotor.RunMode.${s.mode});`);
    }
    for (const mode of pidfModes(s)) {
      const c = s.pidf![mode]!;
      // RUN_TO_POSITION uses only P, and some hubs refuse a position PIDF with a nonzero I, D, or F
      if (mode === 'RUN_TO_POSITION') lines.push(`${v}.setPositionPIDFCoefficients(${numberText(c.p)});`);
      else lines.push(`${v}.setPIDFCoefficients(DcMotor.RunMode.${mode}, new PIDFCoefficients(${[c.p, c.i, c.d, c.f].map(numberText).join(', ')}));`);
    }
    if (s.positionTolerance != null) lines.push(`${v}.setTargetPositionTolerance(${s.positionTolerance});`);
  } else if (s.type === 'Servo' || s.type === 'CRServo') {
    const cls = s.pwm ? `${s.type}ImplEx` : s.type;
    lines.push(`${cls} ${v} = hardwareMap.get(${cls}.class, ${key});`);
    if (s.direction) lines.push(`${v}.setDirection(${s.type === 'Servo' ? 'Servo' : 'DcMotorSimple'}.Direction.${s.direction});`);
    if (s.pwm) lines.push(`${v}.setPwmRange(new PwmControl.PwmRange(${numberText(s.pwm.low)}, ${numberText(s.pwm.high)}));`);
  } else {
    lines.push(`// ${s.type}: no settings to write`);
  }
  return `${lines.join('\n')}\n`;
}
