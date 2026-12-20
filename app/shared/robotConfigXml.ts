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

// As strict as the Java twin's XML reader (the JDK's, with DOCTYPEs refused): a file one side rejects, the other does
// too.  Names follow XML 1.0; entities are the five predefined ones and character references to characters XML allows.

const NAME_START = ':A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD\\u{10000}-\\u{EFFFF}';
const NAME_RE = new RegExp(`[${NAME_START}][${NAME_START}\\-.0-9\\u00B7\\u0300-\\u036F\\u203F-\\u2040]*`, 'uy');
const SPACE_RE = /[ \t\r\n]*/y;
const NOT_XML_CHAR = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u;
const PREDEFINED: Readonly<Record<string, string>> = Object.freeze({ lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" });

const isXmlChar = (code: number): boolean =>
  code === 0x9 || code === 0xa || code === 0xd || (code >= 0x20 && code <= 0xd7ff) || (code >= 0xe000 && code <= 0xfffd) || (code >= 0x10000 && code <= 0x10ffff);

/** Decodes the references in text or an attribute value; null when one is not well formed or not allowed. */
function unescapeXml(s: string): string | null {
  let ok = true;
  const out = s.replace(/&([^;&<]*);?/g, (all, e: string) => {
    if (!all.endsWith(';')) ok = false;
    else if (Object.prototype.hasOwnProperty.call(PREDEFINED, e)) return PREDEFINED[e];
    else if (/^#[0-9]+$/.test(e) || /^#x[0-9a-fA-F]+$/.test(e)) {
      const code = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      if (isXmlChar(code)) return String.fromCodePoint(code);
      ok = false;
    } else ok = false;
    return all;
  });
  return ok ? out : null;
}

/** Defines an own property, so a name such as "__proto__" is a plain key and never the object's prototype. */
function setOwn(o: Record<string, string>, k: string, v: string): void {
  Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
}

/** The element tree, or a reason the text is not well-formed XML. */
function parseXml(xml: string): { root: Node } | { error: string } {
  // line ends become \n, as an XML reader sees them
  const text = xml.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const badChar = NOT_XML_CHAR.exec(text);
  if (badChar) {
    return { error: `it has the character U+${(badChar[0].codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}, which XML does not allow` };
  }
  const stack: Node[] = [];
  let root: Node | null = null;
  let i = 0;
  const name = (): string | null => {
    NAME_RE.lastIndex = i;
    const m = NAME_RE.exec(text);
    if (!m) return null;
    i = NAME_RE.lastIndex;
    return m[0];
  };
  const space = (): boolean => {
    SPACE_RE.lastIndex = i;
    SPACE_RE.exec(text);
    const moved = SPACE_RE.lastIndex > i;
    i = SPACE_RE.lastIndex;
    return moved;
  };
  if (/^<\?xml[ \t\n?]/.test(text)) {
    const end = text.indexOf('?>');
    if (end < 0) return { error: 'the XML declaration is not closed' };
    if (!/^<\?xml[ \t\n]+version[ \t\n]*=[ \t\n]*(["'])1\.[0-9]+\1/.test(text)) {
      return { error: 'the XML declaration does not start with its version' };
    }
    i = end + 2;
  }
  while (i < text.length) {
    const lt = text.indexOf('<', i);
    const chars = text.slice(i, lt < 0 ? text.length : lt);
    if (chars !== '') {
      if (stack.length === 0 && /[^ \t\n]/.test(chars)) return { error: 'it has text outside the root element' };
      if (chars.includes(']]>')) return { error: 'its text has "]]>" outside a CDATA section' };
      if (unescapeXml(chars) === null) return { error: 'its text has an "&" that does not start a known entity' };
    }
    if (lt < 0) break;
    i = lt;
    if (text.startsWith('<!--', i)) {
      const end = text.indexOf('-->', i + 4);
      if (end < 0) return { error: 'a comment is not closed' };
      const body = text.slice(i + 4, end);
      if (body.includes('--') || body.endsWith('-')) return { error: 'a comment has "--" inside it' };
      i = end + 3;
      continue;
    }
    if (text.startsWith('<?', i)) {
      i += 2;
      const target = name();
      if (target === null) return { error: 'a processing instruction has no name' };
      if (target.toLowerCase() === 'xml') return { error: 'the XML declaration is not at the very start' };
      const end = text.indexOf('?>', i);
      if (end < 0) return { error: 'a processing instruction is not closed' };
      i = end + 2;
      continue;
    }
    if (text.startsWith('<![CDATA[', i)) {
      if (stack.length === 0) return { error: 'it has a CDATA section outside the root element' };
      const end = text.indexOf(']]>', i + 9);
      if (end < 0) return { error: 'a CDATA section is not closed' };
      i = end + 3;
      continue;
    }
    if (text.startsWith('<!DOCTYPE', i)) return { error: 'it has a DOCTYPE, which a configuration never has' };
    if (text.startsWith('</', i)) {
      i += 2;
      const close = name();
      space();
      if (close === null || text[i] !== '>') return { error: 'an end tag is not well formed' };
      i++;
      const top = stack.pop();
      if (!top || top.name !== close) return { error: `</${close}> does not match ${top ? `<${top.name}>` : 'any open tag'}` };
      continue;
    }
    i++;
    const tag = name();
    if (tag === null) return { error: 'a tag is not closed' };
    const attrs: Record<string, string> = {};
    let selfClose = false;
    for (;;) {
      const spaced = space();
      if (text.startsWith('/>', i)) {
        selfClose = true;
        i += 2;
        break;
      }
      if (text[i] === '>') {
        i++;
        break;
      }
      if (i >= text.length) return { error: `<${tag}> is not closed` };
      const a = spaced ? name() : null;
      if (a === null) return { error: `the attributes of <${tag}> are not well formed` };
      space();
      if (text[i] !== '=') return { error: `the attributes of <${tag}> are not well formed` };
      i++;
      space();
      const quote = text[i];
      if (quote !== '"' && quote !== "'") return { error: `the attributes of <${tag}> are not well formed` };
      const end = text.indexOf(quote, i + 1);
      if (end < 0) return { error: `<${tag}> is not closed` };
      const raw = text.slice(i + 1, end);
      i = end + 1;
      if (raw.includes('<')) return { error: `the attribute ${a} of <${tag}> has a "<" in its value` };
      // tab and line ends in a value become spaces before references are decoded, as XML normalizes them
      const value = unescapeXml(raw.replace(/[\t\n]/g, ' '));
      if (value === null) return { error: `the attribute ${a} of <${tag}> has an "&" that does not start a known entity` };
      if (Object.prototype.hasOwnProperty.call(attrs, a)) return { error: `<${tag}> has the attribute ${a} twice` };
      setOwn(attrs, a, value);
    }
    const node: Node = { name: tag, attrs, children: [] };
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
  kindOf: (tag: string) => SimDeviceKind | undefined = (t) =>
    Object.prototype.hasOwnProperty.call(SDK_DEVICE_TAGS, t) ? SDK_DEVICE_TAGS[t] : undefined,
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
