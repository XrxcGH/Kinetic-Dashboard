// Copy device report (MECHANISM-TOOLS-SPEC §4.8 (c), item 7a A1): the robot's active configuration and its latest
// hardware readings as plain text for the clipboard, to paste into a message to a mentor or a forum post.  Nothing is
// sent anywhere.  The text is stable: the same devices and readings give the same text, in a fixed order (device type,
// then name), whatever order they arrived in, with no clock time in it.  Every reading carries its unit.
// Pure module (node tests load it by type stripping): the page passes the store's values in.  The only runtime import
// is robot/deviceLinks.ts (with its .ts suffix, so node tests can load this file).
import type { DeviceInfo, DeviceType } from '@shared/protocol';
import { hubLinkRow, hubLinkRows, hubLinkText, type HubLinkRow } from '../../robot/deviceLinks.ts';

/** The order the Hardware page lists device types in. */
export const DEVICE_TYPE_ORDER: DeviceType[] = [
  'DcMotor', 'Servo', 'CRServo', 'IMU', 'Pinpoint', 'Limelight', 'Webcam', 'DistanceSensor', 'ColorSensor', 'TouchSensor',
  'AnalogInput', 'DigitalChannel', 'LED', 'VoltageSensor', 'LynxModule', 'Other',
];

/** Section titles (plural), as the Hardware page shows them. */
export const DEVICE_TYPE_LABEL: Partial<Record<DeviceType, string>> = {
  DcMotor: 'Motors', Servo: 'Servos', CRServo: 'Continuous servos', IMU: 'IMU', Pinpoint: 'Odometry (Pinpoint)', Limelight: 'Limelight',
  Webcam: 'Webcams', DistanceSensor: 'Distance sensors', ColorSensor: 'Color sensors', TouchSensor: 'Touch sensors', AnalogInput: 'Analog inputs',
  DigitalChannel: 'Digital channels', LED: 'LEDs', VoltageSensor: 'Voltage sensors', LynxModule: 'Hubs', Other: 'Other',
};

/** One device of a type, and more than one, for the summary line. */
const NOUN: Record<DeviceType, [string, string]> = {
  DcMotor: ['motor', 'motors'], Servo: ['servo', 'servos'], CRServo: ['continuous servo', 'continuous servos'], IMU: ['IMU', 'IMUs'],
  Pinpoint: ['Pinpoint', 'Pinpoints'], Limelight: ['Limelight', 'Limelights'], Webcam: ['webcam', 'webcams'],
  DistanceSensor: ['distance sensor', 'distance sensors'], ColorSensor: ['color sensor', 'color sensors'],
  TouchSensor: ['touch sensor', 'touch sensors'], AnalogInput: ['analog input', 'analog inputs'],
  DigitalChannel: ['digital channel', 'digital channels'], LED: ['LED', 'LEDs'], VoltageSensor: ['voltage sensor', 'voltage sensors'],
  LynxModule: ['hub', 'hubs'], Other: ['other device', 'other devices'],
};

/** What the report says about the robot (all optional: a robot that sent less gets fewer lines). */
export interface DeviceReportRobot {
  /** The active robot configuration's name. */
  configName?: string | null;
  /** The robot library, as hello.server gives it ("kinetic-robot/1.4.0"). */
  library?: string | null;
  sdk?: string | null;
  rcApp?: string | null;
  /** The Kinetic simulator rather than a robot. */
  sim?: boolean;
  /** The Hardware page's Live readings switch. */
  monitorOn?: boolean;
}

const HW = 'HW/';

/** Readings in the order the Hardware page shows them. */
const PROP_ORDER = [
  'power', 'position', 'velocity', 'current', 'voltage', 'distance', 'pressed', 'state', 'heading',
  'inputV', 'minInputV', 'currentA', 'auxV', 'gpioA', 'i2cA', 'tempC', 'notResponding', 'bulkMode',
];

/** Plain words for the hub readings' topic names. */
const PROP_LABEL: Record<string, string> = {
  inputV: 'input', minInputV: 'lowest input', currentA: 'current', auxV: '5 V rail', gpioA: 'GPIO current', i2cA: 'I2C current',
  tempC: 'temperature', notResponding: 'not responding', bulkMode: 'bulk caching',
};

/** Unit and decimals per reading (power has no unit; a servo's position is a 0 to 1 command). */
function formatReading(prop: string, v: unknown, type: DeviceType): string {
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  if (typeof v === 'string') return v;
  if (typeof v !== 'number') return v == null ? 'none' : JSON.stringify(v);
  if (!Number.isFinite(v)) return 'not available';
  const fixed = (d: number) => {
    const t = v.toFixed(d);
    return Number(t) === 0 ? (0).toFixed(d) : t;
  };
  switch (prop) {
    case 'power':
      return fixed(2);
    case 'position':
      return type === 'Servo' ? `${fixed(3)} (commanded)` : `${fixed(0)} ticks`;
    case 'velocity':
      return `${fixed(0)} ticks/s`;
    case 'current':
    case 'currentA':
    case 'gpioA':
    case 'i2cA':
      return `${fixed(2)} A`;
    case 'voltage':
    case 'inputV':
    case 'minInputV':
    case 'auxV':
      return `${fixed(2)} V`;
    case 'tempC':
      return `${fixed(1)} °C`;
    case 'heading':
      return `${fixed(1)}°`;
    default: {
      const t = fixed(3);
      return t.includes('.') ? t.replace(/\.?0+$/, '') : t;
    }
  }
}

/** "a", "a and b", "a, b, and c" (the Oxford comma). */
function joinList(items: string[]): string {
  if (items.length < 3) return items.join(' and ');
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

/** The text after the colon of one device line (who it is, then its readings). */
function deviceLine(d: DeviceInfo, readings: Record<string, unknown>, hubRows: readonly HubLinkRow[]): string {
  const who: string[] = [];
  const cls = d.className ? d.className.split('.').pop() : '';
  if (cls) who.push(cls);
  if (d.hub) {
    who.push(`address ${d.hub.address}`);
    if (d.hub.parent) who.push('parent hub');
    who.push(`firmware ${d.hub.firmware ?? 'unknown'}`);
    // How the hub is connected, as the Hubs card says it: "Built into the Control Hub", "Through <parent> (RS485)",
    // or the serial of a hub on USB.
    const link = hubLinkText(hubRows.find((r) => r.name === d.name) ?? hubLinkRow(d), hubRows);
    // Lowercase inside the comma list ("firmware 1.8.2, built into the Control Hub").
    who.push(link ? (link.kind === 'text' ? link.text.charAt(0).toLowerCase() + link.text.slice(1) : `serial ${link.serial}`) : 'serial unknown');
  }
  const where = d.connection ?? (d.port != null ? `port ${d.port}` : '');
  if (where) who.push(d.hubName && !where.includes(d.hubName) ? `${d.hubName}, ${where}` : where);
  else if (d.hubName) who.push(d.hubName);
  const prefix = `${HW}${d.name}/`;
  const props = Object.keys(readings)
    .filter((k) => k.startsWith(prefix) && !k.slice(prefix.length).includes('/'))
    .map((k) => k.slice(prefix.length))
    .sort((a, b) => {
      const ia = PROP_ORDER.indexOf(a);
      const ib = PROP_ORDER.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
    });
  const read = props.map((p) => `${PROP_LABEL[p] ?? p} ${formatReading(p, readings[prefix + p], d.type)}`);
  return [who.join(', '), read.join(', ')].filter(Boolean).join('; ');
}

/**
 * The device report as plain text (lines end with \n).  `readings` maps topic names to their latest values; only
 * HW/<device>/<prop> entries are used.
 */
export function deviceReportText(devices: DeviceInfo[], readings: Record<string, unknown>, robotInfo: DeviceReportRobot = {}): string {
  const lines: string[] = ['Kinetic device report'];
  const head = (label: string, v: string | null | undefined) => {
    if (v != null && String(v).trim()) lines.push(`${label}: ${String(v).trim()}`);
  };
  head('Configuration', robotInfo.configName);
  head('Robot library', robotInfo.library);
  head('FTC SDK', robotInfo.sdk);
  head('Robot Controller app', robotInfo.rcApp);
  if (robotInfo.sim) lines.push('Running on: the Kinetic simulator');

  const byType = new Map<DeviceType, DeviceInfo[]>();
  for (const d of devices) {
    const t: DeviceType = DEVICE_TYPE_ORDER.includes(d.type) ? d.type : 'Other';
    byType.set(t, [...(byType.get(t) ?? []), d]);
  }
  const types = DEVICE_TYPE_ORDER.filter((t) => byType.has(t));
  const counts = types.map((t) => {
    const n = byType.get(t)!.length;
    return `${n} ${NOUN[t][n === 1 ? 0 : 1]}`;
  });
  lines.push(`Devices: ${devices.length}${counts.length ? ` (${joinList(counts)})` : ''}`);
  const hasReadings = Object.keys(readings).some((k) => k.startsWith(HW));
  lines.push(
    robotInfo.monitorOn
      ? hasReadings
        ? 'Live readings: on (the latest values)'
        : 'Live readings: on (none received yet)'
      : hasReadings
        ? 'Live readings: off (hub readings only; turn on Live readings on the Hardware page for power, position, velocity, and current)'
        : 'Live readings: off (turn on Live readings on the Hardware page for power, position, velocity, and current)',
  );
  if (!devices.length) {
    lines.push('', 'No devices: the robot has not listed its active configuration, or the configuration is empty.');
    return lines.join('\n') + '\n';
  }
  const hubRows = hubLinkRows(devices);
  for (const t of types) {
    const list = [...byType.get(t)!].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    lines.push('', `${DEVICE_TYPE_LABEL[t] ?? t} (${list.length})`);
    for (const d of list) {
      const rest = deviceLine(d, readings, hubRows);
      lines.push(`- ${d.name}${rest ? `: ${rest}` : ''}`);
    }
  }
  return lines.join('\n') + '\n';
}
