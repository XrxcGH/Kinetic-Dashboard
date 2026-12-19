// Where each configured device is connected, in words, for the Hardware page's device list and the Hubs card: the
// device's hub with its port or I2C bus ("Control Hub, I2C bus 1"), a network device on USB (a Limelight 3A), a USB
// device, and each hub's own link
// ("Built into the Control Hub", "Through Control Hub (RS485)", or its serial).  Newer libraries send hubName, bus,
// link, and the hub's embedded and via fields; for older ones the same answers come from the SDK's connection text
// ("USB (embedded); module 173; bus 1; addr7=0x31", "eth0:172.29.0.1") and its "(embedded)" serial.  Also drops the
// SDK's own "Control Hub Portal" entry (a hub's USB connection, not a device anyone's code uses).  Pure: the only
// runtime import is robot/hubs.ts (with its .ts suffix, so node tests can load this file).
import type { DeviceInfo } from '../../shared/protocol.ts';
import { deviceHub } from './hubs.ts';

const PORTAL_CLASSES = new Set(['LynxUsbDevice', 'LynxUsbDeviceImpl', 'LynxUsbDeviceDelegate']);

/** The SDK's own entry for a hub's USB connection ("Control Hub Portal", "Expansion Hub Portal 1"). */
export function isSdkPortal(d: Pick<DeviceInfo, 'className'>): boolean {
  const cls = d.className ?? '';
  return PORTAL_CLASSES.has(cls.slice(cls.lastIndexOf('.') + 1));
}

/** The devices a team configured: the list without the SDK's portal entries (older libraries list them). */
export function userDevices(devices: readonly DeviceInfo[]): DeviceInfo[] {
  return devices.filter((d) => !isSdkPortal(d));
}

/** The SDK's serial of the Control Hub's built-in hub module. */
export function isEmbeddedSerial(serial: string | null | undefined): boolean {
  const s = (serial ?? '').trim().toLowerCase();
  return s === '(embedded)' || s === 'embedded';
}

// ------------------------------------------------------------------------------------------------ connection text

/** The hub module address in an SDK connection text ("...; module 173; ..."), or null. */
export function moduleOf(connection: string | null | undefined): number | null {
  const m = /\bmodule\s*[:#=]?\s*(\d{1,3})\b/i.exec(connection ?? '');
  return m ? Number(m[1]) : null;
}

/** The I2C bus in a connection text ("...; bus 1; addr7=0x31" or "I2C bus 1"), or null. */
export function i2cBusOf(connection: string | null | undefined): number | null {
  const m = /\b(?:i2c\s*)?bus\s*[:#=]?\s*(\d{1,2})\b/i.exec(connection ?? '');
  return m ? Number(m[1]) : null;
}

/** The first IPv4 address in a connection text ("eth0:172.29.0.1"), or null. */
export function ipAddressOf(connection: string | null | undefined): string | null {
  for (const m of (connection ?? '').matchAll(/(?<![\d.])(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?![\d.])/g)) {
    if (m.slice(1, 5).every((p) => Number(p) <= 255)) return m[0];
  }
  return null;
}

/**
 * How a network device is connected, from its link or its SDK text: 'ethernet' only when the text says Ethernet and not
 * USB, else 'usb-network'.  A Limelight 3A plugs into a USB port and acts as a network adapter over it (its text is
 * "eth0:172.29.0.1" or "usb0:..."), and a Control Hub has no Ethernet port.
 */
export function networkLinkOf(d: Pick<DeviceInfo, 'link' | 'connection'>): 'ethernet' | 'usb-network' {
  if (d.link === 'ethernet' || d.link === 'usb-network') return d.link;
  const conn = d.connection ?? '';
  return /\bethernet\b/i.test(conn) && !/\busb\b/i.test(conn) ? 'ethernet' : 'usb-network';
}

/** "port 0", "servo port 2", "digital port 3": the device's port in words, or null. */
function portText(d: DeviceInfo): string | null {
  if (d.port != null && Number.isFinite(d.port)) return d.type === 'Servo' || d.type === 'CRServo' ? `servo port ${d.port}` : `port ${d.port}`;
  const m = /\b(?:(digital|analog|servo|motor|pwm)\s+)?port\s*[:#=]?\s*(\d{1,2})\b/i.exec(d.connection ?? '');
  if (!m) return null;
  return m[1] ? `${m[1].toLowerCase()} port ${m[2]}` : `port ${m[2]}`;
}

/**
 * Where a device is connected, in words: "Control Hub, port 0", "Expansion Hub 2, servo port 1", "Control Hub, I2C
 * bus 1", "USB (network), 172.29.0.1", or "USB"; for a hub, how it is connected (hubLinkText).  The SDK's text as is
 * when none of these can be read from it, and "" when there is none.
 */
export function connectionText(d: DeviceInfo, devices: readonly DeviceInfo[]): string {
  if (d.type === 'LynxModule') {
    const rows = hubLinkRows(devices);
    const link = hubLinkText(rows.find((r) => r.name === d.name) ?? hubLinkRow(d), rows);
    return link ? (link.kind === 'text' ? link.text : `USB, serial ${link.serial}`) : (d.connection ?? '');
  }
  const conn = d.connection ?? '';
  const onModule = moduleOf(conn) != null;
  const hubs = devices.filter((h) => h.type === 'LynxModule');
  const hub = deviceHub(d, hubs);
  const bus = d.bus != null && Number.isFinite(d.bus) ? d.bus : i2cBusOf(conn);
  const place = bus != null ? `I2C bus ${bus}` : portText(d);
  if (hub) return place ? `${hub}, ${place}` : hub;
  if (onModule && place) return place.charAt(0).toUpperCase() + place.slice(1);
  const ip = ipAddressOf(conn);
  if (d.link === 'ethernet' || d.link === 'usb-network' || (!onModule && ip)) {
    const label = networkLinkOf(d) === 'ethernet' ? 'Ethernet' : 'USB (network)';
    return ip ? `${label}, ${ip}` : label;
  }
  if (d.link === 'usb' || (!onModule && /\busb\b/i.test(conn))) return 'USB';
  if (place) return place.charAt(0).toUpperCase() + place.slice(1);
  return conn;
}

// ------------------------------------------------------------------------------------------------ hub link

/** The identity fields of a hub row that say how it is connected. */
export interface HubLinkRow {
  name: string;
  parent: boolean | null;
  serial: string | null;
  embedded?: boolean;
  via?: string | null;
}

/** A hub's link fields from its device entry. */
export function hubLinkRow(d: DeviceInfo): HubLinkRow {
  return { name: d.name, parent: d.hub ? !!d.hub.parent : null, serial: d.hub?.serial ?? null, embedded: !!d.hub?.embedded, via: d.hub?.via ?? null };
}

/** The link fields of every hub in a device list. */
export function hubLinkRows(devices: readonly DeviceInfo[]): HubLinkRow[] {
  return devices.filter((d) => d.type === 'LynxModule').map(hubLinkRow);
}

export type HubLink = { kind: 'serial'; serial: string } | { kind: 'text'; text: string };

/**
 * How a hub is connected, for the Firmware column: a child on RS485 says "Through <parent> (RS485)" (it reports its
 * parent's serial, so the serial says nothing about it), the Control Hub's built-in module says "Built into the Control
 * Hub" (its serial is "(embedded)"), and a hub on USB shows its serial.  Null when nothing is known.
 */
export function hubLinkText(row: HubLinkRow, rows: readonly HubLinkRow[]): HubLink | null {
  if (row.parent === false) {
    const parents = rows.filter((r) => r !== row && r.parent === true);
    const parent =
      row.via ||
      (row.serial != null ? parents.find((p) => p.serial === row.serial || (isEmbeddedSerial(row.serial) && p.embedded))?.name : undefined) ||
      (parents.length === 1 ? parents[0].name : null);
    return { kind: 'text', text: parent ? `Through ${parent} (RS485)` : 'Through its parent hub (RS485)' };
  }
  if (row.embedded || isEmbeddedSerial(row.serial)) return { kind: 'text', text: 'Built into the Control Hub' };
  if (row.serial) return { kind: 'serial', serial: row.serial };
  return null;
}
