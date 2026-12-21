// The 2027 Elastic layout fixture (owed to Fieldside, HANDOFF 2026-12-20): the robot template's
// `src/main/deploy/elastic-layout.json` after its WPILib 2027 re-key (0000-XXXX-Robot-Template branch wpilib-2027,
// commits 33ba24c and 9bc4471; topics in TEMPLATE-2027-PORT-NOTES section 6.1). The Elastic importer (FRC-SPEC 3.6,
// plan S9) imports this file once it lands; until then this test pins the file's format and the six re-keyed widgets.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { FIELD_FRAME_MARKERS, robotFieldFrame } = await import('../../shared/frame.ts');

const layout = JSON.parse(readFileSync(new URL('./fixtures/elastic-layout-2027.json', import.meta.url), 'utf8'));
const widgets = layout.tabs.flatMap((tab) => tab.grid_layout.containers.map((c) => ({ tab: tab.name, ...c })));
const onTopic = (topic) => widgets.filter((w) => w.properties.topic === topic);

// The 2027 topic and Elastic widget type of each re-keyed widget, with the 2026 topic it replaced.
const REKEYED = [
  { title: 'Alerts', topic: '/AdvantageKit/RealOutputs/Alerts', type: 'Alerts', tabs: ['Setup', 'Autonomous'], was: '/SmartDashboard/Alerts' },
  { title: 'Field', topic: '/Telemetry/Field', type: 'Field', tabs: ['Autonomous', 'Teleop'], was: '/SmartDashboard/Field' },
  { title: 'Command Scheduler', topic: '/Tunables/Command Scheduler', type: 'Scheduler', tabs: ['Testing'], was: '/SmartDashboard/Command Scheduler' },
  { title: 'Swerve Drive', topic: '/Telemetry/Swerve Drive', type: 'SwerveDrive', tabs: ['Teleop'], was: '/SmartDashboard/Swerve Drive' },
  { title: 'Auto Mode', topic: '/Auto Mode', type: 'Dropdown Chooser', tabs: ['Autonomous'], was: '/SmartDashboard/Auto Mode' },
  { title: 'FMSInfo', topic: '/DriverStation', type: 'DSInfo', tabs: ['Setup'], was: '/FMSInfo' },
];

test('the 2027 fixture is an Elastic 1.0 layout on a 128-pixel grid', () => {
  assert.equal(layout.version, 1.0);
  assert.equal(layout.grid_size, 128);
  assert.deepEqual(layout.tabs.map((t) => t.name), ['Setup', 'Autonomous', 'Teleop', 'Testing']);
  for (const w of widgets) {
    assert.equal(typeof w.properties.topic, 'string', `${w.tab} / ${w.title}: a topic`);
    for (const k of ['x', 'y', 'width', 'height']) assert.equal(w[k] % layout.grid_size, 0, `${w.tab} / ${w.title}: ${k} is on the grid`);
  }
});

test('the six re-keyed widgets sit on their 2027 topics with the 2027 Elastic types', () => {
  for (const r of REKEYED) {
    const found = onTopic(r.topic);
    assert.deepEqual(found.map((w) => w.tab), r.tabs, `${r.title}: tabs`);
    for (const w of found) {
      assert.equal(w.type, r.type, `${w.tab} / ${r.title}: type`);
      assert.equal(w.title, r.title, `${w.tab} / ${r.topic}: title`);
    }
    assert.deepEqual(onTopic(r.was), [], `${r.title}: nothing is left on ${r.was}`);
  }
  // Every Alerts widget names the one topic AdvantageKit's AlertLogger publishes to, and Setup (the tab the robot
  // selects while disabled) has one, so the "WILL NOT RUN" and tuning safety alerts stay in view.
  assert.deepEqual(widgets.filter((w) => w.type === 'Alerts').map((w) => w.properties.topic), ['/AdvantageKit/RealOutputs/Alerts', '/AdvantageKit/RealOutputs/Alerts']);
  assert.equal(layout.tabs[0].name, 'Setup');
  // The template publishes no desired swerve states, so the widget does not draw them.
  assert.equal(onTopic('/Telemetry/Swerve Drive')[0].properties.show_desired_states, false);
});

test('the Field widgets draw in the frame the robot declares on /Kinetic/FieldFrame', () => {
  // Elastic's coordinate_system "wall_blue" is the WPILib blue-corner frame; the template declares wpilib-blue-corner,
  // so a 2027 robot running it is drawn in Kinetic's `wpilib-blue` frame, not the 2027 center default.
  const fields = onTopic('/Telemetry/Field');
  assert.equal(fields.length, 2);
  for (const f of fields) assert.equal(f.properties.coordinate_system, 'wall_blue', `${f.tab}: coordinate_system`);
  assert.equal(FIELD_FRAME_MARKERS['wpilib-blue-corner'], 'wpilib-blue');
  assert.deepEqual(robotFieldFrame('wpilib-blue-corner', 2027), { frame: 'wpilib-blue', from: 'marker' });
});

test.todo('S9: the Elastic importer maps each re-keyed widget to a Kinetic widget on the same topic');
