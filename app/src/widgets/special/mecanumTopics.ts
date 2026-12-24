// Which topics the Mecanum drive card reads: by ROLE first (the drive the robot
// code sends with Kinetic.drive(...): role wheelPower or wheelVelocity, one topic per meta.wheel in one meta.group),
// and only when that finds nothing, the hardware monitor's HW/<motor>/<power|velocity> topics matched by motor name.
// Pure: runtime imports are relative and .ts-suffixed, so node tests can load this file; DriveWidgets.tsx imports it.
import { listText } from '../../lib/text.ts';
import { DRIVE_TYPES, roleGroups, roleMetaOf, topicsByRole, type DriveType, type TopicInfo } from '../../../shared/protocol.ts';

type TopicMap = Record<string, TopicInfo>;

export type Wheel = 'fl' | 'fr' | 'bl' | 'br';
export const WHEELS: readonly Wheel[] = ['fl', 'fr', 'bl', 'br'];
export type WheelSource = 'power' | 'velocity';

/** The hardware monitor's prefix (robot/hw.ts HW_PREFIX; repeated here so this file stays free of the store). */
const HW = 'HW/';

/** The card's built-in wheel topics: the hardware monitor's names for a robot configured as frontLeft, frontRight, ... */
export function builtInWheelTopics(source: WheelSource): Record<Wheel, string> {
  return { fl: `${HW}frontLeft/${source}`, fr: `${HW}frontRight/${source}`, bl: `${HW}backLeft/${source}`, br: `${HW}backRight/${source}` };
}

/** true while all four wheel keys still hold the built-in names (the card then finds the wheels by itself). */
export function isAutomaticWheels(config: Partial<Record<Wheel, string>>, source: WheelSource): boolean {
  const builtIn = builtInWheelTopics(source);
  return WHEELS.every((w) => config[w] === undefined || config[w] === '' || config[w] === builtIn[w]);
}

/** The role of a wheel topic for each value the card can show. */
export function wheelRole(source: WheelSource): 'wheelPower' | 'wheelVelocity' {
  return source === 'velocity' ? 'wheelVelocity' : 'wheelPower';
}

/** The words of a configuration name in lower case: "leftFrontDrive" and "left_front_drive2" are left, front, and drive. */
function nameWords(dev: string): string[] {
  return dev
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean);
}

/**
 * Which wheel a motor's configuration name means, or null: frontLeft, leftFront, front_left, leftFrontDrive, motorFL,
 * lf, rearRight, back_right, rb...  ("r" alone is never read as "rear", only as "right".)
 */
export function wheelOfDevice(dev: string): Wheel | null {
  const toks = nameWords(dev);
  for (const t of toks) {
    if (t === 'fl' || t === 'lf') return 'fl';
    if (t === 'fr' || t === 'rf') return 'fr';
    if (t === 'bl' || t === 'lb') return 'bl';
    if (t === 'br' || t === 'rb') return 'br';
  }
  const front = toks.includes('front');
  const back = toks.includes('back') || toks.includes('rear');
  const left = toks.includes('left');
  const right = toks.includes('right');
  if (front === back || left === right) return null;
  return front ? (left ? 'fl' : 'fr') : left ? 'bl' : 'br';
}

/** The words a side's motor name may hold besides "left" or "right": a leftIntake or a right_lift is no drive motor. */
const SIDE_WORDS = new Set(['left', 'right', 'drive', 'motor', 'motors', 'wheel', 'wheels', 'side', 'chassis', 'base', 'drivetrain']);
/** With one of these too, the motor is a third drive wheel. */
const THIRD_WORDS = new Set(['front', 'back', 'rear', 'center', 'middle', 'strafe']);

/**
 * The left and right motor of a two-motor tank drive by configuration name (left_drive and right_drive, leftMotor and
 * rightMotor, ...), or null: also when a motor names a corner or a third wheel, or when two motors name one side.
 */
export function hwSides(groups: ReadonlyMap<string, readonly string[]>): { left: string; right: string } | null {
  const left: string[] = [];
  const right: string[] = [];
  for (const [dev, props] of groups) {
    if (!props.includes('power') && !props.includes('velocity')) continue;
    if (wheelOfDevice(dev)) return null;
    const toks = nameWords(dev);
    if (!toks.length || !toks.every((t) => SIDE_WORDS.has(t) || THIRD_WORDS.has(t))) continue;
    if (toks.some((t) => THIRD_WORDS.has(t))) return null;
    if (toks.includes('left') !== toks.includes('right')) (toks.includes('left') ? left : right).push(dev);
  }
  return left.length === 1 && right.length === 1 ? { left: left[0], right: right[0] } : null;
}

/**
 * The drive motors by configuration name that a card with these four wheels from the hardware monitor leaves out, A-Z:
 * leftMid and rightMid of a six-motor tank drive.  Only names made of side and drive words count (a leftIntake is no
 * drive motor), and only when all four `wheels` are HW/ topics that the robot sends.
 */
export function extraDriveMotors(wheels: readonly (string | undefined)[], groups: ReadonlyMap<string, readonly string[]>): string[] {
  const used = new Set(wheels.map((t) => (t?.startsWith(HW) ? t.slice(HW.length, t.lastIndexOf('/')) : '')));
  if (used.size !== 4 || ![...used].every((dev) => groups.has(dev))) return [];
  return [...groups]
    .filter(([dev, props]) => {
      if (used.has(dev) || (!props.includes('power') && !props.includes('velocity'))) return false;
      if (wheelOfDevice(dev)) return true;
      const toks = nameWords(dev);
      return toks.every((t) => t === 'mid' || SIDE_WORDS.has(t) || THIRD_WORDS.has(t)) && toks.some((t) => t === 'left' || t === 'right' || t === 'strafe');
    })
    .map(([dev]) => dev)
    .sort();
}

/** What a card says about extraDriveMotors().  `declare`: also how to say what drive it is, in the code or (`setting`) on the card. */
export function extraMotorsText(extra: readonly string[], declare: boolean, setting = false): string {
  const some = `${extra.length} more ${extra.length === 1 ? 'drive motor is' : 'drive motors are'} not shown: ${listText([...extra])}.`;
  return declare ? `${some} ${setting ? "Set Drive type in the card's settings, or call" : 'To set the drive type, call'} Kinetic.drive(...).type(...).` : some;
}

/** What the robot's drive topics say: four mecanum wheels, a two-sided (tank) drive, or nothing by role. */
export type MecanumRoleResult =
  | { kind: 'mecanum'; group: string | undefined; topics: Record<Wheel, string> }
  | { kind: 'twoSided'; group: string | undefined; left: string; right: string }
  | null;

function sameGroup(a: unknown, b: string): boolean {
  return typeof a === 'string' && a.toLowerCase() === b.toLowerCase();
}

/**
 * The drive wheels found by role.  Each drive group (meta.group of the role's topics, A-Z), then the topics with the
 * role and no group, is read by meta.wheel.  The first group with all four of fl, fr, bl, and br is a mecanum drive.
 * Otherwise the first group with l and r is a two-sided drive (the card draws it as Wheel vectors).  Otherwise null,
 * and the card falls back to the hardware monitor's names.  Within a wheel, read-only topics, then shorter names, then
 * A-Z win (topicsByRole order).
 */
export function mecanumRoleTopics(topics: TopicMap, source: WheelSource): MecanumRoleResult {
  const role = wheelRole(source);
  const all = topicsByRole(topics, role);
  if (!all.length) return null;
  // the drive groups (roleGroups: distinct case-insensitively, sorted), then the topics with the role and no group
  const groups: (string | undefined)[] = [...roleGroups(topics, [role]).filter((g) => g.trim()), undefined];
  const byGroup = groups.map((g) => {
    const wheels = new Map<string, string>();
    for (const name of all) {
      const m = roleMetaOf(topics[name]);
      const inGroup = g === undefined ? !(typeof m.group === 'string' && m.group.trim()) : sameGroup(m.group, g);
      if (!inGroup || typeof m.wheel !== 'string' || wheels.has(m.wheel)) continue;
      wheels.set(m.wheel, name);
    }
    return { group: g, wheels };
  });
  for (const { group, wheels } of byGroup) {
    if (WHEELS.every((w) => wheels.has(w))) {
      return { kind: 'mecanum', group, topics: { fl: wheels.get('fl')!, fr: wheels.get('fr')!, bl: wheels.get('bl')!, br: wheels.get('br')! } };
    }
  }
  for (const { group, wheels } of byGroup) {
    if (wheels.has('l') && wheels.has('r')) return { kind: 'twoSided', group, left: wheels.get('l')!, right: wheels.get('r')! };
  }
  return null;
}

/**
 * The drive type the robot code declares (meta.driveType) for a drive with these wheel topics, or undefined.  The
 * hardware monitor's topics carry no type: they get the one type that the robot's drive topics declare, if any.
 */
export function declaredDriveType(topics: TopicMap, wheels: readonly string[]): DriveType | undefined {
  const typeOf = (name: string) => DRIVE_TYPES.find((d) => d === roleMetaOf(topics[name]).driveType);
  const own = wheels.map(typeOf).find((d) => d);
  if (own || !wheels.every((w) => w.startsWith(HW))) return own;
  const all = new Set(Object.keys(topics).map(typeOf).filter((d) => d));
  return all.size === 1 ? [...all][0] : undefined;
}

/**
 * The wheel topics from the hardware monitor's names (HW/<motor>/<power|velocity>): for each wheel still on its built-in
 * name that the robot does not publish, the one motor whose configuration name means that wheel (only when exactly one
 * does).  `hwNames` are the published HW/ names; `groups` maps each motor to its published properties.
 */
export function hwWheelTopics(
  config: Record<Wheel, string>,
  source: WheelSource,
  hwNames: readonly string[],
  groups: ReadonlyMap<string, readonly string[]>,
): Record<Wheel, string> {
  const builtIn = builtInWheelTopics(source);
  const byWheel = new Map<Wheel, string[]>();
  for (const dev of [...groups.keys()].sort()) {
    const props = groups.get(dev) ?? [];
    if (!props.includes(source)) continue;
    const w = wheelOfDevice(dev);
    if (w) byWheel.set(w, [...(byWheel.get(w) ?? []), dev]);
  }
  const out = {} as Record<Wheel, string>;
  for (const w of WHEELS) {
    const t = config[w];
    const found = byWheel.get(w);
    out[w] = t === builtIn[w] && !hwNames.includes(t) && found?.length === 1 ? `${HW}${found[0]}/${source}` : t;
  }
  return out;
}
