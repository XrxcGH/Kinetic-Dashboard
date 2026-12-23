// The 2027 Elastic layout fixture (owed to Fieldside, HANDOFF 2026-12-20): the robot template's
// `src/main/deploy/elastic-layout.json` after its WPILib 2027 re-key (0000-XXXX-Robot-Template branch wpilib-2027,
// commits 33ba24c and 9bc4471; topics in TEMPLATE-2027-PORT-NOTES section 6.1). The Elastic importer (FRC-SPEC 3.6,
// plan S9, src/dashboard/elastic.ts) imports it; this test pins the file's format, the six re-keyed widgets, and the
// Kinetic cards each becomes.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { FIELD_FRAME_MARKERS, robotFieldFrame } = await import('../../shared/frame.ts');
const { elasticToKinetic, isElasticLayout, IMPORTED_WIDGET_TYPE } = await import('../../src/dashboard/elastic.ts');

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

// ------------------------------------------------------------------------------------------------ S9 importer

const imp = elasticToKinetic(layout);
const cards = imp.layout.tabs.flatMap((tab) => tab.widgets.map((w) => ({ tab: tab.name, ...w })));
const cardsTitled = (title) => cards.filter((c) => c.title === title);

// The Kinetic card each re-keyed widget becomes, and where its topic lands in the card's config. DSInfo, Scheduler,
// and SwerveDrive have no Kinetic widget yet (Z9-6), so they are placeholders that name the Elastic type.
const KINETIC = {
  Alerts: { type: 'alerts', topicsOf: (c) => [c.config.topic] },
  Field: { type: 'field', topicsOf: (c) => [c.config.topic, ...c.config.poseTopics] },
  'Command Scheduler': { type: IMPORTED_WIDGET_TYPE, topicsOf: (c) => [c.config.topic] },
  'Swerve Drive': { type: IMPORTED_WIDGET_TYPE, topicsOf: (c) => [c.config.topic] },
  'Auto Mode': { type: 'chooser', topicsOf: (c) => [c.config.topic] },
  FMSInfo: { type: IMPORTED_WIDGET_TYPE, topicsOf: (c) => [c.config.topic] },
};

test('S9: the Elastic importer maps each re-keyed widget to a Kinetic widget on the same topic', () => {
  assert.equal(isElasticLayout(layout), true);
  assert.deepEqual(imp.layout.tabs.map((t) => t.name), ['Setup', 'Autonomous', 'Teleop', 'Testing']);
  for (const r of REKEYED) {
    const k = KINETIC[r.title];
    const found = cardsTitled(r.title);
    assert.deepEqual(found.map((c) => c.tab), r.tabs, `${r.title}: tabs`);
    for (const c of found) {
      assert.equal(c.type, k.type, `${c.tab} / ${r.title}: Kinetic type`);
      assert.equal(k.topicsOf(c)[0], r.topic, `${c.tab} / ${r.title}: topic`);
      if (k.type === IMPORTED_WIDGET_TYPE) {
        assert.equal(c.config.sourceApp, 'Elastic');
        assert.equal(c.config.sourceType, r.type, `${r.title}: the placeholder names the Elastic type`);
        assert.equal(c.config.properties.topic, r.topic, `${r.title}: the Elastic settings are kept`);
      }
    }
  }
  // The Field card draws the Field2d table's Robot entry, in the blue-corner frame Elastic's wall_blue names.
  for (const f of cardsTitled('Field')) {
    assert.deepEqual(f.config.poseTopics, ['/Telemetry/Field/Robot']);
    assert.equal(f.config.fieldFrame, 'wpilib-blue');
  }
  // Exactly the three types Kinetic has no widget for are placeholders; every other card is a Kinetic widget.
  assert.deepEqual(imp.placeholders.map((p) => `${p.tab} / ${p.type}`), ['Setup / DSInfo', 'Teleop / SwerveDrive', 'Testing / Scheduler']);
  assert.equal(imp.mapped + imp.placeholders.length, widgets.length);
});

test('S9: the other fixture widgets keep their topics, and the Elastic grid becomes Kinetic cells', () => {
  const byType = (t) => cards.filter((c) => c.type === t);
  assert.deepEqual(byType('voltage').map((c) => [c.config.topic, c.config.min, c.config.max]), [['/SmartDashboard/Battery Voltage', 4, 13]]);
  assert.deepEqual(byType('match-timer').map((c) => c.config.topic), Array(3).fill('/SmartDashboard/Match Time'));
  assert.deepEqual(byType('toggle-switch').map((c) => c.config.binding), [{ kind: 'topic', name: '/Tuning/_Control/Enable' }]);
  assert.equal(byType('boolean-box').length, 3);
  assert.equal(byType('number-bar').length, 3);
  assert.equal(byType('value').length, 8);
  // Elastic saves pixels on a 128-pixel grid; Kinetic cells are 64 pixels, so each Elastic cell is two Kinetic cells.
  for (const w of widgets) {
    const c = cards.find((k) => k.tab === w.tab && k.title === w.title && k.x === w.x / 64 && k.y === w.y / 64);
    assert.ok(c, `${w.tab} / ${w.title}: placed at ${w.x / 64},${w.y / 64}`);
    assert.deepEqual([c.w, c.h], [w.width / 64, w.height / 64], `${w.tab} / ${w.title}: size`);
  }
  // Tabs follow the robot modes their names say; the layout is tagged FRC in meters.
  assert.deepEqual(imp.layout.tabs.map((t) => t.mode), ['disabled', 'auto', 'teleop', 'testing']);
  assert.equal(imp.layout.program, 'frc');
  assert.equal(imp.layout.units, 'm');
});

test('S9: coordinate_system names the frame, list layouts keep their children, and other files are refused', () => {
  const one = (props, type = 'Field') => ({
    version: 1.0,
    grid_size: 128,
    tabs: [{ name: 'Main', grid_layout: { layouts: [], containers: [{ title: 'W', x: 0, y: 0, width: 256, height: 256, type, properties: props }] } }],
  });
  const frameOf = (cs) => elasticToKinetic(one({ topic: '/F', ...(cs === undefined ? {} : { coordinate_system: cs }) })).layout.tabs[0].widgets[0].config.fieldFrame;
  assert.equal(frameOf('wall_blue'), 'wpilib-blue');
  assert.equal(frameOf('center'), 'wpilib-center');
  assert.equal(frameOf('center_rotated'), 'ftc');
  // Elastic's "default" (and no key) leaves the frame to the robot's /Kinetic/FieldFrame marker, else its WPILib year.
  assert.equal(frameOf('default'), undefined);
  assert.equal(frameOf(undefined), undefined);
  assert.deepEqual(robotFieldFrame('wpilib-center', 2026), { frame: 'wpilib-center', from: 'marker' });

  // An unknown type becomes a placeholder that names it.
  const odd = elasticToKinetic(one({ topic: '/Odd' }, 'Fancy Widget'));
  assert.deepEqual(odd.placeholders, [{ tab: 'Main', title: 'W', type: 'Fancy Widget' }]);
  assert.equal(odd.layout.tabs[0].widgets[0].type, IMPORTED_WIDGET_TYPE);
  assert.equal(odd.layout.tabs[0].mode, undefined);

  const listed = elasticToKinetic({
    version: 1.0,
    grid_size: 128,
    tabs: [{ name: 'Test', grid_layout: { containers: [], layouts: [{ title: 'Arm', x: 128, y: 0, width: 256, height: 384, type: 'List Layout', properties: {}, children: [
      { title: 'Angle', x: 0, y: 0, width: 256, height: 128, type: 'Text Display', properties: { topic: '/Arm/Angle' } },
      { title: 'At Goal', x: 0, y: 0, width: 256, height: 128, type: 'Boolean Box', properties: { topic: '/Arm/At Goal' } },
    ] }] } }],
  }).layout.tabs[0].widgets[0];
  assert.equal(listed.type, 'list-layout');
  assert.deepEqual([listed.x, listed.y, listed.w, listed.h], [2, 0, 4, 6]);
  assert.deepEqual(listed.children.map((c) => [c.type, c.config.topic, c.h]), [['value', '/Arm/Angle', 2], ['boolean-box', '/Arm/At Goal', 2]]);

  // A Kinetic layout is not an Elastic one, and the importer refuses it.
  assert.equal(isElasticLayout({ version: 1, tabs: [{ name: 'A', widgets: [] }] }), false);
  assert.equal(isElasticLayout(null), false);
  assert.throws(() => elasticToKinetic({ version: 1, tabs: [] }), /not an Elastic layout/);
});

test('S9: a damaged or hostile Elastic file is refused whole, with a plain message', () => {
  const box = (over = {}) => ({ title: 'W', x: 0, y: 0, width: 128, height: 128, type: 'Boolean Box', properties: { topic: '/A' }, ...over });
  const file = (containers, layouts = []) => ({ version: 1.0, grid_size: 128, tabs: [{ name: 'Main', grid_layout: { layouts, containers } }] });
  let deep = {};
  for (let i = 0; i < 50_000; i++) deep = { a: deep };
  const bad = {
    'a broken second tab': [{ ...file([box()]), tabs: [...file([box()]).tabs, { name: 'Two' }] }, /tab 2 has no grid_layout/],
    'a null grid': [{ tabs: [{ name: 'Main', grid_layout: null }] }, /tab 1 has no grid_layout/],
    'a null tab': [{ tabs: [...file([]).tabs, null] }, /tab 2 has no grid_layout/],
    'widgets that are not a list': [file({ length: 3 }), /widget list of tab "Main" is not a list/],
    'a null widget': [file([box(), null]), /entry that is not a widget/],
    'no type': [file([box({ type: undefined })]), /"W" on tab "Main" has no type/],
    'a type that is not text': [file([box({ type: {} })]), /is not text/],
    'a very long type': [file([box({ type: 'x'.repeat(5000) })]), /longer than/],
    'settings that are a list': [file([box({ properties: [] })]), /settings of widget "W"/],
    'no width': [file([box({ width: undefined })]), /position or size/],
    'a huge position': [file([box({ y: 1e300 })]), /position or size/],
    'a negative position': [file([box({ x: -128 })]), /position or size/],
    'very deep settings': [file([box({ type: 'Odd', properties: deep })]), /too many settings/],
    'too many widgets': [file(Array(2001).fill(box())), /more than 2000 widgets/],
    'too many tabs': [{ tabs: Array(101).fill(file([]).tabs[0]) }, /more than 100 tabs/],
    'a bad list child': [file([], [box({ type: 'List Layout', children: [box(), 7] })]), /entry that is not a widget/],
  };
  for (const [name, [data, message]] of Object.entries(bad)) {
    assert.equal(isElasticLayout(data), true, `${name}: still read as an Elastic file, so it gets this error`);
    assert.throws(() => elasticToKinetic(data), (e) => e.constructor === Error && /^This Elastic layout can't be opened: /.test(e.message) && message.test(e.message), name);
  }
  // Names from Object's prototype are unknown types, not mappings, and settings never reach a prototype.
  const odd = elasticToKinetic(JSON.parse(JSON.stringify(file([box({ type: 'constructor' })])).replace('"topic":"/A"', '"topic":"/A","__proto__":{"polluted":1}')));
  assert.equal(odd.layout.tabs[0].widgets[0].type, IMPORTED_WIDGET_TYPE);
  assert.equal({}.polluted, undefined);
  // Two tabs named for one robot mode: only the first follows it.
  const twice = elasticToKinetic({ tabs: ['Test', 'Tuning'].map((name) => ({ name, grid_layout: { containers: [] } })) });
  assert.deepEqual(twice.layout.tabs.map((t) => t.mode), ['testing', undefined]);
});
