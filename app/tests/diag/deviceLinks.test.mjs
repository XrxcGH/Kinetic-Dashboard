// robot/deviceLinks.ts: where each device is connected, in words, from what newer libraries send (hubName, bus, link,
// and the hub's embedded and via fields) and, for older libraries, from the SDK's own texts (the formats of FTC SDK 8 to
// 12): "USB (embedded); module 173; port 0", "USB (embedded); module 173; bus 1; addr7=0x31", "eth0:172.29.0.1", and
// the "(embedded)" serial that a Control Hub and every RS485 child behind it report.  Also the SDK's "Control Hub
// Portal" entry, which is not a device.  Generic device names only.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  connectionText,
  hubLinkRows,
  hubLinkText,
  i2cBusOf,
  ipAddressOf,
  isEmbeddedSerial,
  isSdkPortal,
  moduleOf,
  networkLinkOf,
  userDevices,
} from '../../src/robot/deviceLinks.ts';
import { hubRows } from '../../src/robot/hubs.ts';

const LYNX = 'com.qualcomm.hardware.lynx.LynxModule';
const hub = (name, address, parent, serial, extra = {}) => ({
  name,
  type: 'LynxModule',
  className: LYNX,
  connection: `USB ${serial ?? '(embedded)'}; module ${address}`,
  hub: { address, parent, firmware: '1.8.2', serial, ...extra },
});

// what a 1.8.2 library sends for a Control Hub with an Expansion Hub on RS485
const OLD = [
  hub('Control Hub', 173, true, '(embedded)'),
  hub('Expansion Hub 2', 2, false, '(embedded)'),
  { name: 'Control Hub Portal', type: 'Other', className: 'com.qualcomm.hardware.lynx.LynxUsbDeviceDelegate', connection: 'USB (embedded)' },
  { name: 'leftFront', type: 'DcMotor', className: 'com.qualcomm.robotcore.hardware.DcMotorImplEx', connection: 'USB (embedded); module 173; port 0', port: 0, hubName: 'Control Hub' },
  { name: 'claw', type: 'Servo', className: 'com.qualcomm.robotcore.hardware.ServoImplEx', connection: 'USB (embedded); module 2; port 3', port: 3, hubName: 'Expansion Hub 2' },
  { name: 'imu', type: 'IMU', className: 'com.qualcomm.hardware.rev.Rev9AxisImu', connection: 'USB (embedded); module 173; bus 0; addr7=0x28' },
  { name: 'odometry', type: 'Pinpoint', className: 'com.qualcomm.hardware.gobilda.GoBildaPinpointDriver', connection: 'USB (embedded); module 2; bus 1; addr7=0x31' },
  { name: 'camera', type: 'Limelight', className: 'com.qualcomm.hardware.limelightvision.Limelight3A', connection: 'eth0:172.29.0.1' },
  { name: 'touch', type: 'TouchSensor', className: 'com.qualcomm.robotcore.hardware.DigitalChannelImpl', connection: 'USB (embedded); module 173; digital port 1' },
  { name: 'webcam', type: 'Webcam', className: 'org.firstinspires.ftc.robotcore.internal.camera.names.WebcamNameImpl', connection: 'USB (VendorProduct:vid=0x46d,pid=0x825|SN1)' },
];
const by = (list, name) => list.find((d) => d.name === name);

test('the SDK texts are read defensively', () => {
  assert.equal(moduleOf('USB (embedded); module 173; port 0'), 173);
  assert.equal(moduleOf('eth0:172.29.0.1'), null);
  assert.equal(moduleOf(undefined), null);
  assert.equal(moduleOf('modules'), null);
  assert.equal(i2cBusOf('USB DQ2ABCDE; module 2; bus 3; addr7=0x52'), 3);
  assert.equal(i2cBusOf('Control Hub, I2C bus 1, address 0x31'), 1);
  assert.equal(i2cBusOf('busy'), null);
  assert.equal(i2cBusOf(null), null);
  assert.equal(ipAddressOf('eth0:172.29.0.1'), '172.29.0.1');
  assert.equal(ipAddressOf('eth0:300.1.2.3'), null);
  assert.equal(ipAddressOf('firmware 1.8.2'), null);
  assert.equal(isEmbeddedSerial('(embedded)'), true);
  assert.equal(isEmbeddedSerial('DQ2ABCDE'), false);
  assert.equal(isEmbeddedSerial(null), false);
});

test("the SDK's Control Hub Portal entry is not listed", () => {
  assert.equal(isSdkPortal(by(OLD, 'Control Hub Portal')), true);
  assert.equal(isSdkPortal({ className: 'com.qualcomm.hardware.lynx.LynxUsbDeviceImpl' }), true);
  assert.equal(isSdkPortal(by(OLD, 'Control Hub')), false);
  const list = userDevices(OLD);
  assert.equal(list.length, OLD.length - 1);
  assert.ok(!list.some((d) => d.name === 'Control Hub Portal'));
});

test('an older library: hub, port, and I2C bus from the connection text; network and USB devices say so', () => {
  assert.equal(connectionText(by(OLD, 'leftFront'), OLD), 'Control Hub, port 0');
  assert.equal(connectionText(by(OLD, 'claw'), OLD), 'Expansion Hub 2, servo port 3');
  assert.equal(connectionText(by(OLD, 'imu'), OLD), 'Control Hub, I2C bus 0');
  assert.equal(connectionText(by(OLD, 'odometry'), OLD), 'Expansion Hub 2, I2C bus 1');
  assert.equal(connectionText(by(OLD, 'camera'), OLD), 'USB (network), 172.29.0.1', 'a Limelight 3A is a network adapter on USB');
  assert.equal(connectionText(by(OLD, 'touch'), OLD), 'Control Hub, digital port 1');
  assert.equal(connectionText(by(OLD, 'webcam'), OLD), 'USB');
  // an unknown module: the bus or port alone; nothing readable: the SDK text as is
  assert.equal(connectionText({ name: 'x', type: 'IMU', className: 'X', connection: 'USB X; module 9; bus 2' }, OLD), 'I2C bus 2');
  assert.equal(connectionText({ name: 'y', type: 'Other', className: 'Y', connection: 'something else' }, OLD), 'something else');
  assert.equal(connectionText({ name: 'z', type: 'Other', className: 'Z' }, OLD), '');
});

test('a newer library: hubName, bus, and link win over the text', () => {
  const devices = [
    hub('Control Hub', 173, true, null, { embedded: true }),
    { name: 'imu', type: 'IMU', className: 'X', connection: 'USB (embedded); module 173; bus 0; addr7=0x28', hubName: 'Control Hub', bus: 0 },
    { name: 'camera', type: 'Limelight', className: 'X', connection: 'usb0:172.29.0.1', link: 'usb-network' },
    { name: 'cam2', type: 'Webcam', className: 'X', link: 'usb' },
    // the simulator's friendly texts
    { name: 'arm', type: 'DcMotor', className: 'X', connection: 'Control Hub, port 2', port: 2 },
  ];
  assert.equal(connectionText(devices[1], devices), 'Control Hub, I2C bus 0');
  assert.equal(connectionText(devices[2], devices), 'USB (network), 172.29.0.1');
  assert.equal(connectionText(devices[3], devices), 'USB');
  assert.equal(connectionText(devices[4], devices), 'Control Hub, port 2');
  assert.equal(connectionText(devices[0], devices), 'Built into the Control Hub');
});

test('a network device is on USB (a Limelight 3A is a network adapter there); Ethernet only when the SDK says so', () => {
  assert.equal(networkLinkOf({ connection: 'eth0:172.29.0.1' }), 'usb-network', 'the interface name eth0 is not an Ethernet port');
  assert.equal(networkLinkOf({ connection: 'usb0:172.29.0.1' }), 'usb-network');
  assert.equal(networkLinkOf({ connection: 'Ethernet over USB, 172.29.0.1' }), 'usb-network');
  assert.equal(networkLinkOf({ connection: 'Ethernet, 10.0.0.5' }), 'ethernet');
  assert.equal(networkLinkOf({ connection: 'eth0:172.29.0.1', link: 'ethernet' }), 'ethernet', "the library's link wins");
  const devices = [
    { name: 'll', type: 'Limelight', className: 'X', connection: 'Ethernet over USB, 172.29.0.1', link: 'usb-network' },
    { name: 'wired', type: 'Other', className: 'X', connection: 'Ethernet, 10.0.0.5', link: 'ethernet' },
    { name: 'old', type: 'Other', className: 'X', connection: 'Ethernet, 10.0.0.6' },
    { name: 'noip', type: 'Limelight', className: 'X', link: 'usb-network' },
  ];
  assert.equal(connectionText(devices[0], devices), 'USB (network), 172.29.0.1');
  assert.equal(connectionText(devices[1], devices), 'Ethernet, 10.0.0.5');
  assert.equal(connectionText(devices[2], devices), 'Ethernet, 10.0.0.6');
  assert.equal(connectionText(devices[3], devices), 'USB (network)');
});

test('hub links: built in, through the parent on RS485, or the serial of a hub on USB', () => {
  // a 1.8.2 library: both hubs report "(embedded)"
  const old = hubLinkRows(OLD);
  assert.deepEqual(hubLinkText(old[0], old), { kind: 'text', text: 'Built into the Control Hub' });
  assert.deepEqual(hubLinkText(old[1], old), { kind: 'text', text: 'Through Control Hub (RS485)' });
  assert.equal(connectionText(by(OLD, 'Expansion Hub 2'), OLD), 'Through Control Hub (RS485)');

  // a newer library: embedded and via, no serials
  const now = [hub('Control Hub', 173, true, null, { embedded: true }), hub('Expansion Hub 2', 2, false, null, { via: 'Control Hub' })];
  const rows = hubRows(now, {});
  assert.equal(rows[0].embedded, true);
  assert.equal(rows[1].via, 'Control Hub');
  assert.deepEqual(hubLinkText(rows[0], rows), { kind: 'text', text: 'Built into the Control Hub' });
  assert.deepEqual(hubLinkText(rows[1], rows), { kind: 'text', text: 'Through Control Hub (RS485)' });

  // a Control Hub plus an Expansion Hub on USB with its own RS485 child: the child matches its parent by serial
  const usb = [
    hub('Control Hub', 173, true, '(embedded)'),
    hub('Expansion Hub 1', 1, true, 'DQ2ABCDE'),
    hub('Expansion Hub 3', 3, false, 'DQ2ABCDE'),
  ];
  const u = hubLinkRows(usb);
  assert.deepEqual(hubLinkText(u[1], u), { kind: 'serial', serial: 'DQ2ABCDE' });
  assert.deepEqual(hubLinkText(u[2], u), { kind: 'text', text: 'Through Expansion Hub 1 (RS485)' });
  assert.equal(connectionText(usb[1], usb), 'USB, serial DQ2ABCDE');

  // nothing known: no line; a child whose parent is unknown says so plainly
  assert.equal(hubLinkText({ name: 'H', parent: null, serial: null }, []), null);
  assert.deepEqual(hubLinkText({ name: 'H', parent: false, serial: 'X' }, []), { kind: 'text', text: 'Through its parent hub (RS485)' });
});
