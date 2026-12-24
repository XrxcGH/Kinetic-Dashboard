// Wiring and I2C suggestions for the active configuration: rules over the
// configured devices and their hubs, each worded as a suggestion with the documentation page it comes from.  The rules:
// a dead-wheel encoder on motor port 1 or 2 (ports 0 and 3 count encoder pulses in hardware), two servos on one power
// pair while another pair on that hub is free, I2C devices on bus 0 with the IMU, a REV Color Sensor V3 and a REV 2m
// Distance Sensor on one I2C bus, and two devices on one port.  A rule whose input the robot library or the app does not
// report (an older library without the I2C bus, a hub that cannot be told, no dead-wheel names) stays silent and is
// listed in `unchecked` instead of guessing.  Not yet hub-tested (DIAG T10 confirms the connection format).
// Pure: the only runtime imports are robot/hubs.ts, robot/deviceLinks.ts, and lib/text.ts (with their .ts suffix, so node
// tests can load this file); robot/hubs.ts is read, never changed.
import type { DeviceInfo } from '../../shared/protocol.ts';
import { deviceHub, hubDevices } from './hubs.ts';
import { i2cBusOf, userDevices } from './deviceLinks.ts';
import { listText } from '../lib/text.ts';

// ------------------------------------------------------------------------------------------------ sources

/** A documentation page a hint links to: its site and title, and the address. */
export interface WiringLink {
  label: string;
  url: string;
}

/** ftc-docs' Hub tips tech tip: encoder ports 0 and 3 count in hardware, 1 and 2 in software. */
export const HUB_TIPS_LINK: WiringLink = {
  label: 'FTC Docs: Hub tips',
  url: 'https://ftc-docs.firstinspires.org/tech_tips/tech-tips/tech-tip-hub-tips/tech-tip-hub-tips.html',
};
/** REV's Control Hub basics: the port limits (servo ports share 2 A per pair). */
export const REV_BASICS_LINK: WiringLink = {
  label: 'REV: Control Hub basics',
  url: 'https://docs.revrobotics.com/duo-control/control-system-overview/control-hub-basics',
};
/** REV's I2C page: one bus per I2C port, the IMU on bus 0, and sensors that share an address. */
export const REV_I2C_LINK: WiringLink = {
  label: 'REV: I2C sensors',
  url: 'https://docs.revrobotics.com/duo-control/sensors/i2c',
};

/** The card's note until DIAG T10 confirms the connection format on a hub. */
export const WIRING_NOT_HUB_TESTED = 'New: these rules come from REV’s documentation and FTC Docs, and have not been tried on a real robot yet. Check each result yourself.';

// ------------------------------------------------------------------------------------------------ results

export type WiringRule = 'encoderPort' | 'servoPair' | 'i2cImuBus' | 'colorDistanceBus' | 'duplicatePort';
/** The rules listed as not checked when their input is missing (the duplicate-port rule compares only reported ports). */
export type CheckableRule = Exclude<WiringRule, 'duplicatePort'>;

/** One suggestion: the hub it is on, the devices it names, a short title, the reason and the suggestion, and the page. */
export interface WiringHint {
  /** Stable key: the rule, the hub, and the devices. */
  id: string;
  rule: WiringRule;
  hub: string;
  devices: string[];
  title: string;
  text: string;
  link: WiringLink;
}

export interface WiringInput {
  /** The configuration's devices, as the `devices` message lists them (hubs included). */
  devices: readonly DeviceInfo[] | null | undefined;
  /**
   * The motor ports whose encoder input reads a dead wheel (Drive Tuning's Setup: the two-wheel or three-wheel
   * localizer's encoder names), or null when nothing names them (the encoder rule stays silent).
   */
  deadWheels?: readonly string[] | null;
}

export interface WiringResult {
  hints: WiringHint[];
  /** Rules this configuration needs but cannot be checked with what was reported (see UNCHECKED_TEXT). */
  unchecked: CheckableRule[];
}

/** Why a rule was not checked, for the card's "Not checked" line. */
export const UNCHECKED_TEXT: Record<CheckableRule, string> = {
  encoderPort: "dead-wheel encoder ports (Drive Tuning's Setup names them)",
  servoPair: 'servo power pairs (the robot did not report the servo ports)',
  i2cImuBus: 'I2C bus 0 (the robot did not report the I2C buses)',
  colorDistanceBus: 'color and distance sensors on one bus (the robot did not report the I2C buses)',
};

// ------------------------------------------------------------------------------------------------ device facts

type PortKind = 'motor' | 'servo' | 'digital' | 'analog';

const isServo = (d: DeviceInfo) => d.type === 'Servo' || d.type === 'CRServo';
const finite = (n: number | null | undefined): n is number => n != null && Number.isFinite(n);

/** The I2C bus of a device (DeviceInfo.bus, else its connection text), or null; never for motors, servos, or hubs. */
export function busOf(d: DeviceInfo): number | null {
  if (d.type === 'DcMotor' || isServo(d) || d.type === 'LynxModule' || d.type === 'VoltageSensor') return null;
  if (finite(d.bus)) return d.bus;
  return i2cBusOf(d.connection);
}

/** A digital or analog port named in a connection text ("Control Hub, digital port 1"), or null. */
function channelOf(d: DeviceInfo): { kind: 'digital' | 'analog'; port: number } | null {
  const m = /\b(digital|analog)\s+port\s*[:#=]?\s*(\d{1,2})\b/i.exec(d.connection ?? '');
  return m ? { kind: m[1].toLowerCase() as 'digital' | 'analog', port: Number(m[2]) } : null;
}

/** The port kind and number of a device (a motor or servo port, or a digital or analog port by its text), or null. */
export function portOf(d: DeviceInfo): { kind: PortKind; port: number } | null {
  if (d.type === 'DcMotor' || isServo(d)) {
    const kind: PortKind = d.type === 'DcMotor' ? 'motor' : 'servo';
    if (finite(d.port)) return { kind, port: d.port };
    const m = /\bport\s*[:#=]?\s*(\d{1,2})\b/i.exec(d.connection ?? '');
    return m ? { kind, port: Number(m[1]) } : null;
  }
  return channelOf(d);
}

/** The simple class name ("RevColorSensorV3"). */
function simpleClass(d: DeviceInfo): string {
  const cls = d.className ?? '';
  return cls.slice(cls.lastIndexOf('.') + 1);
}

/** A REV Color Sensor V3 or a REV 2m Distance Sensor, by its SDK driver class; else null. */
export function revSensorOf(d: DeviceInfo): 'colorV3' | 'distance2m' | null {
  const cls = simpleClass(d);
  if (/^RevColorSensorV3$/i.test(cls)) return 'colorV3';
  if (/^Rev2mDistanceSensor$/i.test(cls)) return 'distance2m';
  return null;
}

/** Devices that usually sit on an I2C bus, by type (a distance sensor on an analog port is not one). */
function i2cCandidate(d: DeviceInfo): boolean {
  if (channelOf(d)) return false;
  return d.type === 'IMU' || d.type === 'ColorSensor' || d.type === 'DistanceSensor' || d.type === 'Pinpoint';
}

const PORT_WORD: Record<PortKind, string> = { motor: 'motor port', servo: 'servo port', digital: 'digital port', analog: 'analog port' };

function quoted(names: readonly string[]): string {
  return listText(names.map((n) => `"${n}"`));
}

// ------------------------------------------------------------------------------------------------ rules

interface Placed {
  d: DeviceInfo;
  hub: string | null;
}

function encoderRule(placed: Placed[], hubNames: readonly string[], deadWheels: readonly string[], out: WiringHint[]): void {
  const wheels: { name: string; hub: string; port: number }[] = [];
  for (const name of new Set(deadWheels.map((n) => n.trim()).filter(Boolean))) {
    const p = placed.find((x) => x.d.name === name && x.d.type === 'DcMotor');
    const port = p ? portOf(p.d) : null;
    if (p?.hub && port) wheels.push({ name, hub: p.hub, port: port.port });
  }
  // the hardware-counted ports (0 and 3) on a hub that another dead wheel does not already use
  const freeOn = (hub: string, except: string) => {
    const taken = new Set(wheels.filter((w) => w.hub === hub && w.name !== except).map((w) => w.port));
    return [0, 3].filter((p) => !taken.has(p));
  };
  for (const w of wheels) {
    if (w.port !== 1 && w.port !== 2) continue;
    const here = freeOn(w.hub, w.name);
    let where: string;
    if (here.length) where = `motor port ${here.join(' or ')}`;
    else if (hubNames.some((h) => h !== w.hub && freeOn(h, w.name).length)) where = 'motor port 0 or 3 on another hub';
    else continue; // ports 0 and 3 of every hub already read dead wheels: nothing better to suggest
    out.push({
      id: `encoderPort:${w.hub}:${w.name}`,
      rule: 'encoderPort',
      hub: w.hub,
      devices: [w.name],
      title: `Dead-wheel encoder on motor port ${w.port}`,
      text:
        `Drive Tuning's Setup names "${w.name}" on motor port ${w.port} as a dead-wheel encoder. Ports 0 and 3 count encoder ` +
        'pulses in hardware; ports 1 and 2 count them in software and can miss pulses from a fast, high-resolution encoder. ' +
        `Consider moving the encoder cable to ${where}, then use the motor name configured on that port for this encoder ` +
        "in your code and in Drive Tuning's Setup.",
      link: HUB_TIPS_LINK,
    });
  }
}

function servoPairRule(placed: Placed[], out: WiringHint[]): void {
  const byHub = new Map<string, Map<number, string[]>>();
  for (const { d, hub } of placed) {
    const port = isServo(d) ? portOf(d) : null;
    if (!hub || !port || port.port < 0 || port.port > 5) continue;
    const pairs = byHub.get(hub) ?? new Map<number, string[]>();
    const pair = Math.floor(port.port / 2);
    const names = pairs.get(pair) ?? [];
    if (!names.includes(d.name)) names.push(d.name);
    pairs.set(pair, names);
    byHub.set(hub, pairs);
  }
  for (const [hub, pairs] of byHub) {
    const free = [0, 1, 2].find((p) => !pairs.has(p));
    if (free == null) continue; // every pair is in use: moving a servo would only share another pair
    for (const [pair, names] of [...pairs.entries()].sort((a, b) => a[0] - b[0])) {
      if (names.length < 2) continue;
      const a = pair * 2;
      out.push({
        id: `servoPair:${hub}:${names.join('|')}`,
        rule: 'servoPair',
        hub,
        devices: names,
        title: `Servos sharing power on servo ports ${a} and ${a + 1}`,
        text:
          `${quoted(names)} share one 2 A supply on servo ports ${a} and ${a + 1}. If they are high-torque or ` +
          `continuous rotation servos that work at the same time, consider moving one to servo port ${free * 2} or ` +
          `${free * 2 + 1}, which are free on this hub.`,
        link: REV_BASICS_LINK,
      });
    }
  }
}

function imuBusRule(placed: Placed[], out: WiringHint[]): void {
  const imus = placed.filter(({ d, hub }) => d.type === 'IMU' && hub != null && busOf(d) === 0);
  const seen = new Set<string>();
  for (const imu of imus) {
    if (seen.has(imu.hub!)) continue;
    seen.add(imu.hub!);
    const others = placed
      .filter(({ d, hub }) => hub === imu.hub && d.type !== 'IMU' && busOf(d) === 0)
      .map(({ d }) => d.name)
      .filter((n, i, all) => all.indexOf(n) === i);
    if (!others.length) continue;
    const one = others.length === 1;
    out.push({
      id: `i2cImuBus:${imu.hub}:${others.join('|')}`,
      rule: 'i2cImuBus',
      hub: imu.hub!,
      devices: [...others, imu.d.name],
      title: 'Sharing I2C bus 0 with the IMU',
      text:
        `${quoted(others)} ${one ? 'is' : 'are'} on I2C bus 0 with the IMU "${imu.d.name}". Devices on one bus take turns, ` +
        `so a slow or unplugged sensor there can also hold up heading reads. Consider moving ${one ? 'it' : 'them'} to ` +
        'I2C port 1, 2, or 3.',
      link: REV_I2C_LINK,
    });
  }
}

function colorDistanceRule(placed: Placed[], out: WiringHint[]): void {
  const groups = new Map<string, { hub: string; bus: number; color: string[]; distance: string[] }>();
  for (const { d, hub } of placed) {
    const kind = revSensorOf(d);
    const bus = busOf(d);
    if (!kind || !hub || bus == null) continue;
    const key = `${hub}\u0000${bus}`;
    const g = groups.get(key) ?? { hub, bus, color: [], distance: [] };
    const list = kind === 'colorV3' ? g.color : g.distance;
    if (!list.includes(d.name)) list.push(d.name);
    groups.set(key, g);
  }
  for (const g of groups.values()) {
    if (!g.color.length || !g.distance.length) continue;
    const devices = [...g.color, ...g.distance];
    out.push({
      id: `colorDistanceBus:${g.hub}:${devices.join('|')}`,
      rule: 'colorDistanceBus',
      hub: g.hub,
      devices,
      title: `Color and distance sensors on I2C bus ${g.bus}`,
      text:
        `${quoted(g.color)} (REV Color Sensor V3) and ${quoted(g.distance)} (REV 2m Distance Sensor) are on I2C bus ` +
        `${g.bus}. REV's I2C notes say these two sensors share an address, so they need separate buses. Consider moving ` +
        'one to another I2C port.',
      link: REV_I2C_LINK,
    });
  }
}

function duplicatePortRule(placed: Placed[], out: WiringHint[]): void {
  const groups = new Map<string, { hub: string; kind: PortKind; port: number; names: string[] }>();
  for (const { d, hub } of placed) {
    const port = portOf(d);
    if (!hub || !port) continue;
    const key = `${hub}\u0000${port.kind}\u0000${port.port}`;
    const g = groups.get(key) ?? { hub, kind: port.kind, port: port.port, names: [] };
    if (!g.names.includes(d.name)) g.names.push(d.name);
    groups.set(key, g);
  }
  for (const g of groups.values()) {
    if (g.names.length < 2) continue;
    out.push({
      id: `duplicatePort:${g.hub}:${g.kind}:${g.port}`,
      rule: 'duplicatePort',
      hub: g.hub,
      devices: g.names,
      title: `${g.names.length} devices on ${PORT_WORD[g.kind]} ${g.port}`,
      text:
        `${quoted(g.names)} are ${g.names.length === 2 ? 'both' : 'all'} configured on ${PORT_WORD[g.kind]} ${g.port}. One port drives one device, so the ` +
        'configuration probably lists one of them on the wrong port. Consider checking the configuration on the Driver Station.',
      link: REV_BASICS_LINK,
    });
  }
}

// ------------------------------------------------------------------------------------------------ entry points

/** Every suggestion for a configuration, in rule order, without duplicates, and the rules that could not be checked. */
export function wiringHints(input: WiringInput): WiringResult {
  const all = input.devices ?? [];
  const hubs = hubDevices(all);
  const placed: Placed[] = userDevices(all)
    .filter((d) => d.type !== 'LynxModule')
    .map((d) => ({ d, hub: deviceHub(d, hubs) }));
  const out: WiringHint[] = [];
  const unchecked: CheckableRule[] = [];

  const deadWheels = input.deadWheels;
  const hubNames = [...new Set([...hubs.map((h) => h.name), ...placed.flatMap(({ hub }) => (hub ? [hub] : []))])];
  if (deadWheels && deadWheels.length) encoderRule(placed, hubNames, deadWheels, out);
  else if (deadWheels == null && placed.some(({ d }) => d.type === 'DcMotor') && !placed.some(({ d }) => d.type === 'Pinpoint')) {
    unchecked.push('encoderPort');
  }

  const servos = placed.filter(({ d }) => isServo(d));
  if (servos.length > 1 && !servos.some(({ d, hub }) => hub && portOf(d))) unchecked.push('servoPair');
  servoPairRule(placed, out);

  const i2c = placed.filter(({ d }) => i2cCandidate(d));
  const unknownBus = i2c.some(({ d, hub }) => !hub || busOf(d) == null);
  if (i2c.some(({ d }) => d.type === 'IMU') && unknownBus) unchecked.push('i2cImuBus');
  imuBusRule(placed, out);

  const revSensors = placed.filter(({ d }) => revSensorOf(d) != null);
  const kinds = new Set(revSensors.map(({ d }) => revSensorOf(d)));
  if (kinds.size === 2 && revSensors.some(({ d, hub }) => !hub || busOf(d) == null)) unchecked.push('colorDistanceBus');
  colorDistanceRule(placed, out);

  duplicatePortRule(placed, out);

  const seen = new Set<string>();
  const hints = out.filter((h) => (seen.has(h.id) ? false : (seen.add(h.id), true)));
  return { hints, unchecked };
}

/** The hints grouped by hub, in the Hubs card's order (parents first, then by address), other hub names last. */
export function hintsByHub(hints: readonly WiringHint[], devices: readonly DeviceInfo[] | null | undefined): { hub: string; hints: WiringHint[] }[] {
  const order = hubDevices(devices).map((h) => h.name);
  const rank = (h: string) => (order.includes(h) ? order.indexOf(h) : order.length);
  const groups = new Map<string, WiringHint[]>();
  for (const h of hints) groups.set(h.hub, [...(groups.get(h.hub) ?? []), h]);
  return [...groups.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([hub, list]) => ({ hub, hints: list }));
}

/** The card's "Not checked" sentence, or null when every rule could be checked. */
export function uncheckedText(unchecked: readonly CheckableRule[]): string | null {
  if (!unchecked.length) return null;
  return `Not checked: ${listText(unchecked.map((r) => UNCHECKED_TEXT[r]))}.`;
}
