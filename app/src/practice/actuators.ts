/**
 * Actuator heads-up (item 11 S26, PRACTICE-MATCH-SPEC T23): the active configuration's motors, servos, and Expansion
 * Hubs counted against the season pack's `actuators` rule (R503 in BIOBUZZ), for one line in the Hubs card header
 * (DIAGNOSTICS-SPEC §4.2 slot, plan C10). The line states counts only ("Motors 6 of 8, servos 9 of 8 (R503)") and never
 * says "legal": the configuration lists what the Robot Controller was told about, so unconfigured hardware is not seen.
 *
 * Counting: `DcMotor` entries are motors; `Servo` and `CRServo` entries are servos. Expansion Hubs are the LynxModule
 * entries other than the Control Hub's built-in module, so they are counted only when that module is identified (a
 * phone Robot Controller or an older report leaves the count unknown, and the hub part is left out). The hub part shows
 * only when the count is over the rule's limit, so the usual line stays the short one the spec gives.
 *
 * Pure and node-importable (node --test): type-only imports from @shared, runtime imports with the .ts extension.
 */
import type { DeviceInfo } from '@shared/protocol';
import type { Rule, RuleCheck, SeasonPack } from '@shared/season';
import { isEmbeddedSerial } from '../robot/deviceLinks.ts';

export type ActuatorCheck = Extract<RuleCheck, { kind: 'actuators' }>;

/** The pack's first rule with an `actuators` check, or null (no pack, or a pack without one). */
export function actuatorRule(pack: SeasonPack | null | undefined): { rule: Rule; check: ActuatorCheck } | null {
  for (const rule of pack?.rules ?? []) {
    const checks: RuleCheck[] = Array.isArray(rule.check) ? rule.check : rule.check ? [rule.check] : [];
    const check = checks.find((c): c is ActuatorCheck => c.kind === 'actuators');
    if (check) return { rule, check };
  }
  return null;
}

export interface ActuatorCounts {
  motors: number;
  servos: number;
  /** null when the Control Hub's built-in module is not identified (see the file comment). */
  expansionHubs: number | null;
}

/** The Control Hub's built-in module: `hub.embedded` (libraries after 1.8.2) or the SDK's "(embedded)" serial. */
function isBuiltInHub(d: DeviceInfo): boolean {
  return !!d.hub?.embedded || isEmbeddedSerial(d.hub?.serial);
}

/** Motors, servos, and Expansion Hubs in a device list (each configured name once per kind). */
export function countActuators(devices: readonly DeviceInfo[] | null | undefined): ActuatorCounts {
  const motors = new Set<string>();
  const servos = new Set<string>();
  const hubs: DeviceInfo[] = [];
  for (const d of devices ?? []) {
    if (d.type === 'DcMotor') motors.add(d.name);
    else if (d.type === 'Servo' || d.type === 'CRServo') servos.add(d.name);
    else if (d.type === 'LynxModule') hubs.push(d);
  }
  const builtIn = hubs.filter(isBuiltInHub).length;
  return { motors: motors.size, servos: servos.size, expansionHubs: builtIn > 0 ? hubs.length - builtIn : null };
}

export interface ActuatorPart {
  kind: 'motors' | 'servos' | 'expansionHubs';
  count: number;
  limit: number;
  over: boolean;
}

export interface ActuatorHeadsUp {
  ruleId: string;
  /** The pack's own short headline for the rule (Kinetic's words), for a tooltip. */
  headline: string;
  parts: ActuatorPart[];
  /** true when any count is above its limit. */
  over: boolean;
  /** "Motors 6 of 8, servos 9 of 8 (R503)". */
  text: string;
}

const PART_WORD: Record<ActuatorPart['kind'], string> = { motors: 'motors', servos: 'servos', expansionHubs: 'Expansion Hubs' };

/**
 * The heads-up for a pack and a device list, or null when the pack has no `actuators` rule or the configuration is
 * not known (no device list). Motors and servos show when the rule limits them; Expansion Hubs only when counted and
 * over the limit.
 */
export function actuatorHeadsUp(
  pack: SeasonPack | null | undefined,
  devices: readonly DeviceInfo[] | null | undefined,
): ActuatorHeadsUp | null {
  const found = actuatorRule(pack);
  if (!found || !devices) return null;
  const { rule, check } = found;
  const counts = countActuators(devices);
  const parts: ActuatorPart[] = [];
  const add = (kind: ActuatorPart['kind'], count: number | null, limit: number | undefined, onlyOver: boolean) => {
    if (count == null || limit == null) return;
    const over = count > limit;
    if (onlyOver && !over) return;
    parts.push({ kind, count, limit, over });
  };
  add('motors', counts.motors, check.motors, false);
  add('servos', counts.servos, check.servos, false);
  add('expansionHubs', counts.expansionHubs, check.expansionHubs, true);
  if (!parts.length) return null;
  const words = parts.map((p, i) => {
    const word = PART_WORD[p.kind];
    const lead = i === 0 ? word.charAt(0).toUpperCase() + word.slice(1) : word;
    return `${lead} ${p.count} of ${p.limit}`;
  });
  return {
    ruleId: rule.id,
    headline: rule.headline,
    parts,
    over: parts.some((p) => p.over),
    text: `${words.join(', ')} (${rule.id})`,
  };
}

/** The note beside the line: the counts come from the configuration, so hardware it leaves out is not seen. */
export const ACTUATOR_NOTE = 'Counts the configuration only, so unconfigured hardware is not seen.';
