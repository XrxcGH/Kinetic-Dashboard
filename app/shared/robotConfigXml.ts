// The robot configuration XML the Robot Controller saves (/sdcard/FIRST/<name>.xml), read for the simulator's
// first-run form (FTC-SIM-SPEC §4.2 and FS3).  The Java twin the simulator host runs is
// robot/desktop/config/src/com/kinetic/desktop/config/RobotConfigXml.java: both follow the SDK's ReadXMLFileHandler
// (other children of <Robot> are ignored; in a Control Hub, serialNumber "(embedded)", the module whose port equals
// parentModuleAddress is the built-in hub at address 173; an I2C device with no bus uses its port), both report the same
// warnings, and SDK_DEVICE_TAGS here must match SdkDeviceTags.java (tests/sim/robotConfigXml.test.mjs checks it).
// Pure and erasable TypeScript (node runs it by type stripping; no DOMParser in Node, so a small tag scanner reads it).

/** What a configured device is to the simulator (Java: DeviceKind). */
export type SimDeviceKind = 'motor' | 'servo' | 'crServo' | 'digital' | 'analog' | 'i2c' | 'webcam' | 'ethernet' | 'unknown';

/** Lowercase words for messages (Java: DeviceKind.label()). */
export const DEVICE_KIND_LABELS: Readonly<Record<SimDeviceKind, string>> = {
  motor: 'motor',
  servo: 'servo',
  crServo: 'continuous rotation servo',
  digital: 'digital device',
  analog: 'analog input',
  i2c: 'I2C device',
  webcam: 'webcam',
  ethernet: 'network device',
  unknown: 'device',
};

const MOTOR_TAGS = [
  'Motor', 'goBILDA5201SeriesMotor', 'goBILDA5202SeriesMotor', 'Matrix12vMotor', 'NeveRest20Gearmotor',
  'NeveRest3.7v1Gearmotor', 'NeveRest40Gearmotor', 'NeveRest60Gearmotor', 'RevRobotics20HDHexMotor',
  'RevRobotics40HDHexMotor', 'RevRoboticsCoreHexMotor', 'RevRoboticsUltraplanetaryHDHexMotor', 'StudicaMaverick',
  'TetrixMotor',
];
const I2C_TAGS = [
  'ControlHubImuBHI260AP', 'LynxEmbeddedIMU', 'AdafruitBNO055IMU', 'AndyMarkIMU', 'RevExternalImu', 'KauaiLabsNavxMicro',
  'goBILDAPinpoint', 'SparkFunOTOS', 'OctoQuadFTC', 'RevColorSensorV3', 'LynxColorSensor', 'AdafruitColorSensor',
  'ColorSensor', 'AndyMarkColor', 'REV_VL53L0X_RANGE_SENSOR', 'AndyMarkTOF', 'MaxSonarI2CXL',
  'ModernRoboticsI2cRangeSensor', 'ModernRoboticsI2cCompassSensor', 'Gyro', 'IrSeekerV3',
  'HuskyLens', 'QWIIC_LED_STICK',
];

/**
 * The device tags of FTC SDK 12.0 (FIRST's @DeviceProperties annotations and built-in configuration types) and their
 * kinds.  Java twin: SdkDeviceTags.SDK_12_0.
 */
export const SDK_DEVICE_TAGS: Readonly<Record<string, SimDeviceKind>> = Object.freeze({
  ...Object.fromEntries(MOTOR_TAGS.map((t) => [t, 'motor' as const])),
  Servo: 'servo',
  ServoFullRange: 'servo',
  RevBlinkinLedDriver: 'servo',
  ContinuousRotationServo: 'crServo',
  RevSPARKMini: 'crServo',
  DigitalDevice: 'digital',
  RevTouchSensor: 'digital',
  Led: 'digital',
  AnalogInput: 'analog',
  ModernRoboticsAnalogTouchSensor: 'analog',
  OpticalDistanceSensor: 'analog',
  ...Object.fromEntries(I2C_TAGS.map((t) => [t, 'i2c' as const])),
  Webcam: 'webcam',
  EthernetDevice: 'ethernet',
});

/** I2C tags by what the simulator does with them (the form binds them; everything else I2C is inert until FS7). */
export const IMU_TAGS: readonly string[] = ['ControlHubImuBHI260AP', 'LynxEmbeddedIMU', 'AdafruitBNO055IMU', 'AndyMarkIMU', 'RevExternalImu', 'KauaiLabsNavxMicro'];
export const PINPOINT_TAG = 'goBILDAPinpoint';
export const OTOS_TAG = 'SparkFunOTOS';
export const OCTOQUAD_TAG = 'OctoQuadFTC';

/** The Robot element's type in a saved file, and in FIRST's sample configurations. */
export const SAVED_CONFIG_TYPE = 'FirstInspires-FTC';
export const TEMPLATE_CONFIG_TYPE = 'FirstInspires-FTC-template';
/** The serial number of the USB device inside a Control Hub, and the SDK's address of its built-in hub. */
export const EMBEDDED_SERIAL = '(embedded)';
export const CONTROL_HUB_ADDRESS = 173;
/** Where the Robot Controller keeps its configuration files. */
export const ROBOT_CONFIG_DIR = '/sdcard/FIRST/';

/** One hub: a LynxModule (Control Hub or Expansion Hub) or a Servo Hub. */
export interface ConfigHub {
  name: string;
  tag: string;
  /** The module address (173 for the hub inside a Control Hub). */
  address: number;
  /** The hub built into a Control Hub. */
  embedded: boolean;
  /** The hub the USB connection reaches directly. */
  parent: boolean;
  usbName: string;
  usbSerial: string;
}

/** One configured device. */
export interface ConfigDevice {
  name: string;
  /** The SDK device type, as the XML names it. */
  tag: string;
  kind: SimDeviceKind;
  /** Its hub's name, or null for a webcam or a network device. */
  hub: string | null;
  /** Port on its hub (for I2C, the position on the bus); -1 for none. */
  port: number;
  /** I2C bus, or -1. */
  bus: number;
  attrs: Record<string, string>;
}

export interface RobotConfiguration {
  /** The Robot element's name, else the file name without .xml ("" when neither is known). */
  name: string;
  type: string;
  hubs: ConfigHub[];
  devices: ConfigDevice[];
  /** Problems the Robot Controller tolerates; never fatal. */
  warnings: string[];
}

export type ParseConfigResult = { ok: true; config: RobotConfiguration } | { ok: false; error: string };

// ------------------------------------------------------------------------------------------------ XML scanning

interface Node {
  name: string;
  attrs: Record<string, string>;
  children: Node[];
}

function unescapeXml(s: string): string {
  return s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (all, e: string) => {
    const k = e.toLowerCase();
    if (k === 'lt') return '<';
    if (k === 'gt') return '>';
    if (k === 'amp') return '&';
    if (k === 'quot') return '"';
    if (k === 'apos') return "'";
    const code = k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
    return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
}

function attributes(src: string): Record<string, string> | null {
  const out: Record<string, string> = {};
  const re = /\s*([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/gy;
  let i = 0;
  for (let m = re.exec(src); m; m = re.exec(src)) {
    out[m[1]] = unescapeXml(m[2] ?? m[3] ?? '');
    i = re.lastIndex;
  }
  return src.slice(i).trim() === '' ? out : null;
}

/** The element tree, or a reason the text is not well-formed XML. */
function parseXml(xml: string): { root: Node } | { error: string } {
  const text = xml.replace(/^\uFEFF/, '');
  if (/<!DOCTYPE/i.test(text)) return { error: 'it has a DOCTYPE, which a configuration never has' };
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<(\/?)([A-Za-z_][\w:.-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|<|([^<]+)/g;
  const stack: Node[] = [];
  let root: Node | null = null;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const all = m[0];
    if (all.startsWith('<!--') || all.startsWith('<?') || all.startsWith('<![CDATA[')) continue;
    if (m[5] !== undefined) {
      if (m[5].trim() !== '' && stack.length === 0) return { error: 'it has text outside the root element' };
      continue;
    }
    if (all === '<') return { error: 'a tag is not closed' };
    const [, close, name, rest, selfClose] = m;
    if (close) {
      const top = stack.pop();
      if (!top || top.name !== name) return { error: `</${name}> does not match ${top ? `<${top.name}>` : 'any open tag'}` };
      continue;
    }
    const attrs = attributes(rest);
    if (!attrs) return { error: `the attributes of <${name}> are not well formed` };
    const node: Node = { name, attrs, children: [] };
    if (stack.length) stack[stack.length - 1].children.push(node);
    else if (root) return { error: 'it has more than one root element' };
    else root = node;
    if (!selfClose) stack.push(node);
  }
  if (stack.length) return { error: `<${stack[stack.length - 1].name}> is never closed` };
  if (!root) return { error: 'it has no elements' };
  return { root };
}

// ------------------------------------------------------------------------------------------------ parse

const has = (n: Node, a: string): boolean => Object.prototype.hasOwnProperty.call(n.attrs, a);
const attr = (n: Node, a: string): string => (has(n, a) ? n.attrs[a] : '');
const describeName = (n: Node): string => (attr(n, 'name') ? ` name="${attr(n, 'name')}"` : '');

/** "Control Hub, motor port 0", "Expansion Hub 2, I2C bus 1", or "USB" (Java: ConfiguredDevice.where()). */
export function deviceWhere(d: Pick<ConfigDevice, 'hub' | 'kind' | 'port' | 'bus'>): string {
  if (d.hub == null) return 'USB';
  switch (d.kind) {
    case 'motor':
      return `${d.hub}, motor port ${d.port}`;
    case 'servo':
    case 'crServo':
      return `${d.hub}, servo port ${d.port}`;
    case 'digital':
      return `${d.hub}, digital port ${d.port}`;
    case 'analog':
      return `${d.hub}, analog port ${d.port}`;
    case 'i2c':
      return `${d.hub}, I2C bus ${d.bus}`;
    default:
      return d.port >= 0 ? `${d.hub}, port ${d.port}` : d.hub;
  }
}

/** The configuration name a file path implies: its base name without .xml. */
export function configNameFromPath(path: string): string {
  const base = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
  return base.replace(/\.xml$/i, '');
}

/**
 * Reads configuration text.  Never throws: a file that is not a configuration comes back as { ok: false, error } with
 * the sentence to show; everything the Robot Controller tolerates is a warning.  `kindOf` replaces the SDK 12.0 table.
 */
export function parseRobotConfigXml(
  xml: string,
  fallbackName?: string | null,
  kindOf: (tag: string) => SimDeviceKind | undefined = (t) => SDK_DEVICE_TAGS[t],
): ParseConfigResult {
  const doc = parseXml(xml);
  if ('error' in doc) return { ok: false, error: `This file is not a robot configuration (it is not valid XML: ${doc.error}).` };
  const root = doc.root;
  if (root.name !== 'Robot') {
    return { ok: false, error: `This file is not a robot configuration: its first element is <${root.name}>, not <Robot>.` };
  }
  const warnings: string[] = [];
  const hubs: ConfigHub[] = [];
  const devices: ConfigDevice[] = [];
  // Each device's own hub (by identity, as Java's ConfiguredDevice.hub(): two hubs may share a name).
  const hubOf = new Map<ConfigDevice, ConfigHub>();

  const intAttr = (n: Node, a: string, who: string): number => {
    if (!has(n, a)) return -1;
    const v = n.attrs[a].trim();
    if (!/^[+-]?\d+$/.test(v) || !Number.isSafeInteger(Number(v)) || Math.abs(Number(v)) > 2147483647) {
      warnings.push(`"${who}" has ${a} "${v}", which is not a whole number.`);
      return -1;
    }
    return Number(v);
  };

  const type = attr(root, 'type');
  if (type !== SAVED_CONFIG_TYPE && type !== TEMPLATE_CONFIG_TYPE) {
    warnings.push(`The configuration's type is "${type}", not "${SAVED_CONFIG_TYPE}". Kinetic reads it anyway.`);
  }
  const name = attr(root, 'name') || fallbackName || '';

  const readDevice = (hub: ConfigHub, d: Node) => {
    const tag = d.name;
    if (tag === 'Nothing') return;
    const n = attr(d, 'name');
    const port = intAttr(d, 'port', n || tag);
    if (!n) {
      warnings.push(`A <${tag}> on ${hub.name} port ${port} has no name, so the code cannot ask for it.`);
      return;
    }
    const hasBus = has(d, 'bus');
    let kind = kindOf(tag);
    if (!kind) {
      kind = hasBus ? 'i2c' : 'unknown';
      warnings.push(
        `"${n}" has the device type ${tag}, which the simulator does not know${
          hasBus ? ' (a team-written or library I2C driver). It becomes an inert I2C device' : '. It becomes an inert device'
        } that reads zeros.`,
      );
    }
    const bus = kind === 'i2c' ? (hasBus ? intAttr(d, 'bus', n) : port) : -1;
    const dev: ConfigDevice = { name: n, tag, kind, hub: hub.name, port, bus, attrs: { ...d.attrs } };
    devices.push(dev);
    hubOf.set(dev, hub);
  };

  for (const e of root.children) {
    if (e.name === 'LynxUsbDevice') {
      const usbName = attr(e, 'name');
      const serial = attr(e, 'serialNumber');
      const embedded = serial === EMBEDDED_SERIAL;
      const parentAddress = intAttr(e, 'parentModuleAddress', usbName);
      for (const m of e.children) {
        if (m.name !== 'LynxModule' && m.name !== 'ServoHub') {
          warnings.push(`<${m.name}${describeName(m)}> inside "${usbName}" is not a hub. The Robot Controller ignores it, and so does the simulator.`);
          continue;
        }
        const hubName = attr(m, 'name');
        let address = intAttr(m, 'port', hubName);
        const parent = address === parentAddress;
        const builtIn = embedded && parent && m.name === 'LynxModule';
        if (builtIn) address = CONTROL_HUB_ADDRESS;
        for (const h of hubs) {
          if (h.address === address && h.usbSerial === serial) {
            warnings.push(`"${hubName}" and "${h.name}" both have address ${address}. Each hub on one USB connection needs its own address.`);
          }
        }
        const hub: ConfigHub = { name: hubName, tag: m.name, address, embedded: builtIn, parent, usbName, usbSerial: serial };
        hubs.push(hub);
        for (const d of m.children) readDevice(hub, d);
      }
    } else if (e.name === 'Webcam' || e.name === 'EthernetDevice') {
      const n = attr(e, 'name');
      if (!n) {
        warnings.push(`A <${e.name}> has no name, so the code cannot ask for it.`);
        continue;
      }
      const kind: SimDeviceKind = e.name === 'Webcam' ? 'webcam' : 'ethernet';
      devices.push({ name: n, tag: e.name, kind, hub: null, port: intAttr(e, 'port', n), bus: -1, attrs: { ...e.attrs } });
    } else {
      warnings.push(`<${e.name}${describeName(e)}> is not a hub, a webcam, or a network device. The Robot Controller ignores it, and so does the simulator.`);
    }
  }

  // names (Java: checkNames)
  const hubNames = new Set<string>();
  for (const h of hubs) {
    if (hubNames.has(h.name)) warnings.push(`Two hubs are named "${h.name}". Rename one in the configuration.`);
    hubNames.add(h.name);
  }
  const seen = new Map<string, ConfigDevice>();
  for (const d of devices) {
    const first = seen.get(d.name);
    if (!first) seen.set(d.name, d);
    else {
      warnings.push(
        `Two devices are named "${d.name}" (${deviceWhere(first)}, and ${deviceWhere(d)}). The code gets only one of them; rename one in the configuration.`,
      );
    }
  }

  // ports (Java: checkPorts)
  const used = new Map<string, ConfigDevice>();
  const families: Partial<Record<SimDeviceKind, [string, number]>> = {
    motor: ['motor port', 3],
    servo: ['servo port', 5],
    crServo: ['servo port', 5],
    digital: ['digital port', 7],
    analog: ['analog port', 3],
    i2c: ['I2C bus', 3],
  };
  for (const d of devices) {
    const hub = hubOf.get(d);
    if (!hub) continue;
    const fam = families[d.kind];
    if (!fam) continue;
    const [family, max] = fam;
    const p = d.kind === 'i2c' ? d.bus : d.port;
    if (p < 0 || p > max) {
      warnings.push(`"${d.name}" is on ${family} ${p}, but a hub has ${family}s 0 to ${max}.`);
      continue;
    }
    if (hub.tag === 'ServoHub' && family !== 'servo port') {
      warnings.push(`"${d.name}" is on ${hub.name}, a Servo Hub, which has only servo ports.`);
      continue;
    }
    if (d.kind === 'i2c') continue;
    const key = `${hub.name}\u0000${hub.address}\u0000${family}\u0000${p}`;
    const first = used.get(key);
    if (!first) used.set(key, d);
    else warnings.push(`"${first.name}" and "${d.name}" are both on ${hub.name} ${family} ${p}.`);
  }

  return { ok: true, config: { name, type, hubs, devices, warnings } };
}
