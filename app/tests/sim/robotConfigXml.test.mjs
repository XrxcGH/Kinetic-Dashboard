// Tests for app/shared/robotConfigXml.ts, the app's reader of the robot configuration XML (FTC-SIM-SPEC FS3).  The
// fixtures are shared with the Java twin's JUnit tests (robot/desktop/fixtures/config); the warnings asserted here are
// the same sentences RobotConfigXmlTest.java asserts.  Generic names; no team data.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  SDK_DEVICE_TAGS,
  configNameFromPath,
  deviceWhere,
  parseRobotConfigXml,
} from '../../shared/robotConfigXml.ts';

const REPO = new URL('../../../', import.meta.url);
const fixture = (name) => readFileSync(fileURLToPath(new URL(`robot/desktop/fixtures/config/${name}`, REPO)), 'utf8');
const parse = (name) => {
  const r = parseRobotConfigXml(fixture(name), configNameFromPath(name));
  assert.equal(r.ok, true, r.error);
  return r.config;
};

test('a Control Hub alone', () => {
  const c = parse('control-hub.xml');
  assert.equal(c.name, 'Control Hub Only');
  assert.equal(c.type, 'FirstInspires-FTC');
  assert.deepEqual(c.warnings, []);
  assert.deepEqual(c.hubs, [
    { name: 'Control Hub', tag: 'LynxModule', address: 173, embedded: true, parent: true, usbName: 'Control Hub Portal', usbSerial: '(embedded)' },
  ]);
  assert.equal(c.devices.length, 11);
  assert.deepEqual(
    c.devices.filter((d) => d.kind === 'motor').map((d) => d.name),
    ['left_front_drive', 'left_back_drive', 'right_front_drive', 'right_back_drive'],
  );
  const by = Object.fromEntries(c.devices.map((d) => [d.name, d]));
  assert.equal(deviceWhere(by.right_back_drive), 'Control Hub, motor port 3');
  assert.equal(by.claw.kind, 'servo');
  assert.equal(by.intake_roller.kind, 'crServo');
  assert.equal(deviceWhere(by.intake_roller), 'Control Hub, servo port 1');
  assert.equal(by.lift_bottom.kind, 'digital');
  assert.equal(by.arm_pot.kind, 'analog');
  assert.equal(by.imu.kind, 'i2c');
  assert.equal(by.imu.bus, 0);
  assert.equal(deviceWhere(by.pinpoint), 'Control Hub, I2C bus 1');
  assert.equal(by['Webcam 1'].kind, 'webcam');
  assert.equal(by['Webcam 1'].hub, null);
  assert.equal(deviceWhere(by['Webcam 1']), 'USB');
  assert.equal(by['Webcam 1'].attrs.autoOpen, 'false');
});

test('a Control Hub plus an Expansion Hub', () => {
  const c = parse('control-hub-expansion-hub.xml');
  assert.equal(c.name, 'Two Hubs');
  assert.deepEqual(c.warnings, []);
  assert.deepEqual(c.hubs.map((h) => [h.name, h.address, h.embedded, h.parent]), [
    ['Expansion Hub 2', 2, false, false],
    ['Control Hub', 173, true, true],
  ]);
  assert.equal(c.devices.length, 16);
  assert.equal(c.devices.filter((d) => d.kind === 'motor').length, 8);
  assert.equal(c.devices.filter((d) => d.hub === 'Control Hub').length, 6);
  assert.equal(c.devices.filter((d) => d.hub === 'Expansion Hub 2').length, 9);
  const by = Object.fromEntries(c.devices.map((d) => [d.name, d]));
  assert.equal(deviceWhere(by.lift_left), 'Expansion Hub 2, motor port 0');
  assert.equal(by.arm.tag, 'RevRoboticsCoreHexMotor');
  assert.equal(by.front_distance.bus, 2);
  assert.equal(by.limelight.kind, 'ethernet');
  assert.equal(by.limelight.attrs.ipAddress, '172.29.0.1');
  assert.equal(by.limelight.port, -1);
});

test('the SDK rules: an old Control Hub address, a hub over USB, and an I2C device with no bus', () => {
  const old = parseRobotConfigXml(
    '<Robot type="FirstInspires-FTC"><LynxUsbDevice name="Portal" serialNumber="(embedded)" parentModuleAddress="1">' +
      '<LynxModule name="Control Hub" port="1"><Motor name="m" port="0" /></LynxModule><LynxModule name="Expansion Hub 2" port="2" />' +
      '</LynxUsbDevice></Robot>',
    'x',
  );
  assert.deepEqual(old.config.hubs.map((h) => [h.name, h.address, h.embedded]), [
    ['Control Hub', 173, true],
    ['Expansion Hub 2', 2, false],
  ]);
  const usb = parseRobotConfigXml(
    '<Robot type="FirstInspires-FTC"><LynxUsbDevice name="Expansion Hub Portal 1" serialNumber="DQ12345" parentModuleAddress="2">' +
      '<LynxModule name="Expansion Hub 2" port="2"><RevRoboticsUltraplanetaryHDHexMotor name="m" port="1" /></LynxModule></LynxUsbDevice></Robot>',
    'x',
  );
  assert.deepEqual(usb.config.hubs[0], {
    name: 'Expansion Hub 2', tag: 'LynxModule', address: 2, embedded: false, parent: true, usbName: 'Expansion Hub Portal 1', usbSerial: 'DQ12345',
  });
  const i2c = parseRobotConfigXml(
    '<Robot type="FirstInspires-FTC"><LynxUsbDevice name="P" serialNumber="(embedded)" parentModuleAddress="173">' +
      '<LynxModule name="Control Hub" port="173"><RevColorSensorV3 name="c" port="2" /></LynxModule></LynxUsbDevice></Robot>',
    'x',
  );
  assert.equal(i2c.config.devices[0].bus, 2);
});

test('the name falls back to the file name', () => {
  const xml = '<Robot type="FirstInspires-FTC" />';
  assert.equal(parseRobotConfigXml(xml, 'Practice Bot').config.name, 'Practice Bot');
  assert.equal(parseRobotConfigXml(xml).config.name, '');
  assert.equal(configNameFromPath('C:\\robot\\Practice Bot.xml'), 'Practice Bot');
  assert.equal(configNameFromPath('/sdcard/FIRST/Comp.XML'), 'Comp');
});

test('problems are warnings, with the same sentences as the Java twin', () => {
  const c = parse('problems.xml');
  assert.deepEqual([...c.warnings].sort(), [
    'A <Servo> on Control Hub port 2 has no name, so the code cannot ask for it.',
    '"custom_i2c" has the device type TeamMadeSensor, which the simulator does not know (a team-written or library I2C driver). It becomes an inert I2C device that reads zeros.',
    '"mystery" has the device type MysteryThing, which the simulator does not know. It becomes an inert device that reads zeros.',
    '<MotorController name="Old Motor Controller"> is not a hub, a webcam, or a network device. The Robot Controller ignores it, and so does the simulator.',
    'Two devices are named "drive" (Control Hub, motor port 0, and Control Hub, motor port 1). The code gets only one of them; rename one in the configuration.',
    '"drive" and "spare" are both on Control Hub motor port 0.',
    '"too_far" is on motor port 4, but a hub has motor ports 0 to 3.',
  ].sort());
  const by = Object.fromEntries(c.devices.map((d) => [d.name, d]));
  assert.equal(by.custom_i2c.kind, 'i2c');
  assert.equal(by.custom_i2c.bus, 3);
  assert.equal(by.mystery.kind, 'unknown');
  assert.equal(c.devices.filter((d) => d.name === 'drive').length, 2);
});

test('a file that is not a configuration fails with one sentence', () => {
  assert.deepEqual(parseRobotConfigXml(fixture('not-a-robot.xml')), {
    ok: false,
    error: 'This file is not a robot configuration: its first element is <preferences>, not <Robot>.',
  });
  for (const bad of ['this is not xml', '<Robot><a></Robot>', '<Robot type="x"', '', '<Robot/><Robot/>']) {
    const r = parseRobotConfigXml(bad);
    assert.equal(r.ok, false, bad);
    assert.match(r.error, /^This file is not a robot configuration \(it is not valid XML: /, bad);
  }
  const doctype = parseRobotConfigXml('<?xml version="1.0"?><!DOCTYPE Robot [<!ENTITY x SYSTEM "file:///etc/hosts">]><Robot type="FirstInspires-FTC">&x;</Robot>');
  assert.equal(doctype.ok, false);
});

test('the XML reader is as strict as the Java twin (the JDK reader)', () => {
  const robot = (inner, attrs = 'type="FirstInspires-FTC"') => `<Robot ${attrs}>${inner}</Robot>`;
  const bad = {
    'a duplicate attribute': '<Robot type="FirstInspires-FTC" type="x" />',
    'no space between attributes': '<Robot type="FirstInspires-FTC"name="x" />',
    'an unknown entity': robot('<Servo name="a&nbsp;b" port="0" />'),
    'an entity in the wrong case': robot('<Servo name="a&LT;b" port="0" />'),
    'a bare ampersand in a value': robot('<Servo name="a & b" port="0" />'),
    'an entity with no semicolon': robot('<Servo name="a&amp b" port="0" />'),
    'a character reference XML does not allow': robot('<Servo name="a&#0;" port="0" />'),
    'an uppercase X in a character reference': robot('<Servo name="&#X41;" port="0" />'),
    'a < in a value': robot('<Servo name="a<b" port="0" />'),
    'a bare ampersand in text': robot('a & b'),
    ']]> in text': robot('a ]]> b'),
    'an end tag with an attribute': '<Robot type="FirstInspires-FTC"></Robot name="x">',
    '-- in a comment': robot('<!-- a -- b -->'),
    'a comment ending in ---': robot('<!-- a --->'),
    'an XML declaration that is not first': ' <?xml version="1.0"?><Robot type="FirstInspires-FTC" />',
    'an XML declaration inside': robot('<?xml version="1.0"?>'),
    'an XML declaration with no version': '<?xml encoding="UTF-8"?><Robot type="FirstInspires-FTC" />',
    'CDATA outside the root': '<![CDATA[x]]><Robot type="FirstInspires-FTC" />',
    'a control character': robot('\u0001'),
    'a no-break space outside the root': '\u00A0<Robot type="FirstInspires-FTC" />',
    'a value with no quotes': '<Robot type=FirstInspires-FTC />',
    'an unclosed comment': robot('<!-- a'),
  };
  for (const [what, xml] of Object.entries(bad)) {
    const r = parseRobotConfigXml(xml);
    assert.equal(r.ok, false, what);
    assert.match(r.error, /^This file is not a robot configuration \(it is not valid XML: /, what);
  }
  const good = parseRobotConfigXml(
    "\uFEFF<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>\r\n<!-- saved by the robot -->\r\n<?other x?>" +
      "<Robot type='FirstInspires-FTC' name = \"A&#x41;&#66;\">" +
      '<LynxUsbDevice name="P" serialNumber="(embedded)" parentModuleAddress="173"><LynxModule name="Control Hub" port="173">' +
      '<Servo name="tab\there\nand&#10;ref" port="0" /><![CDATA[ & < ]]>' +
      '</LynxModule ></LynxUsbDevice></Robot>\r\n',
  );
  assert.equal(good.ok, true, good.error);
  assert.equal(good.config.name, 'AAB');
  // a literal tab or line end in a value becomes a space; a character reference keeps its character
  assert.equal(good.config.devices[0].name, 'tab here and\nref');
});

test('a device or attribute named "__proto__" or "constructor" is only a name', () => {
  const r = parseRobotConfigXml(
    '<Robot type="FirstInspires-FTC"><LynxUsbDevice name="P" serialNumber="(embedded)" parentModuleAddress="173">' +
      '<LynxModule name="Control Hub" port="173"><goBILDA5202SeriesMotor name="__proto__" port="0" __proto__="x" />' +
      '<constructor name="c" port="1" /><toString name="t" port="2" /></LynxModule></LynxUsbDevice></Robot>',
    'x',
  );
  assert.equal(r.ok, true, r.error);
  const [proto, c, t] = r.config.devices;
  assert.equal(proto.name, '__proto__');
  assert.equal(proto.kind, 'motor');
  assert.equal(Object.getPrototypeOf(proto.attrs), Object.prototype);
  assert.ok(Object.prototype.hasOwnProperty.call(proto.attrs, '__proto__'));
  assert.equal(proto.attrs.__proto__, 'x');
  // tags that are Object.prototype's own names are unknown device types, not functions
  assert.equal(c.kind, 'unknown');
  assert.equal(t.kind, 'unknown');
});

test('template and other configuration types', () => {
  assert.deepEqual(parseRobotConfigXml('<Robot name="Sample" type="FirstInspires-FTC-template" />').config.warnings, []);
  assert.deepEqual(parseRobotConfigXml('<Robot type="Other" />').config.warnings, [
    'The configuration\'s type is "Other", not "FirstInspires-FTC". Kinetic reads it anyway.',
  ]);
});

test('a Servo Hub has only servo ports, and attributes are unescaped', () => {
  const c = parseRobotConfigXml(
    '<Robot type="FirstInspires-FTC"><LynxUsbDevice name="P" serialNumber="(embedded)" parentModuleAddress="173">' +
      '<LynxModule name="Control Hub" port="173" /><ServoHub name="Servo Hub 3" port="3"><Servo name="s &amp; t" port="5" />' +
      '<goBILDA5202SeriesMotor name="m" port="0" /></ServoHub></LynxUsbDevice></Robot>',
    'x',
  ).config;
  assert.equal(deviceWhere(c.devices[0]), 'Servo Hub 3, servo port 5');
  assert.equal(c.devices[0].name, 's & t');
  assert.deepEqual(c.warnings, ['"m" is on Servo Hub 3, a Servo Hub, which has only servo ports.']);
});

test('two hubs with one name keep their own ports', () => {
  const c = parseRobotConfigXml(
    '<Robot type="FirstInspires-FTC"><LynxUsbDevice name="P" serialNumber="(embedded)" parentModuleAddress="173">' +
      '<LynxModule name="Hub" port="173"><goBILDA5202SeriesMotor name="a" port="0" /></LynxModule>' +
      '<LynxModule name="Hub" port="2"><goBILDA5202SeriesMotor name="b" port="0" /></LynxModule></LynxUsbDevice></Robot>',
    'x',
  ).config;
  assert.deepEqual(c.warnings, ['Two hubs are named "Hub". Rename one in the configuration.']);
});

test('the tag table matches the Java twin (SdkDeviceTags.java)', () => {
  const java = readFileSync(fileURLToPath(new URL('robot/desktop/config/src/com/kinetic/desktop/config/SdkDeviceTags.java', REPO)), 'utf8');
  const kindOf = { MOTOR: 'motor', SERVO: 'servo', CR_SERVO: 'crServo', DIGITAL: 'digital', ANALOG: 'analog', I2C: 'i2c', WEBCAM: 'webcam', ETHERNET: 'ethernet' };
  const fromJava = {};
  for (const m of java.matchAll(/new String\[\]\{([^}]*)\}\)\s*\{\s*m\.put\(t, DeviceKind\.(\w+)\)/g)) {
    for (const t of m[1].matchAll(/"([^"]+)"/g)) fromJava[t[1]] = kindOf[m[2]];
  }
  for (const m of java.matchAll(/m\.put\("([^"]+)", DeviceKind\.(\w+)\)/g)) fromJava[m[1]] = kindOf[m[2]];
  assert.ok(Object.keys(fromJava).length > 40);
  assert.deepEqual(fromJava, { ...SDK_DEVICE_TAGS });
});
