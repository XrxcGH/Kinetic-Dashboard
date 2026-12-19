// The DIAG Phase 3 guides (DIAGNOSTICS-SPEC §6; item 11 S21): docs/test-day.md, docs/hardware.md, docs/protocol.md,
// docs/troubleshooting.md, and docs/changelog.md describe what the app and the robot library ship: every check id and
// the self-check's file in Test Day, the version warnings, the RHC2 hand-off, the wiring hints, the Robot check and the
// match-safe over-current note in Hardware, the sensor watch and its topics in the protocol, an entry for each new check
// in Troubleshooting, and an Unreleased changelog section.  Also the wording the self-check rows share with the UI: the
// "Robot check" casing of the card title, "RC app", and the full "REV Hardware Client 2" (never "RHC2" in user text).
// Reads files only.  Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import '../practice/seasonHooks.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DOCS = path.join(APP, '..', 'docs');
const doc = (name) => fs.readFileSync(path.join(DOCS, name), 'utf8');

const { AUTO_CHECK_IDS, CHECK_LABEL } = await import('../../src/pages/testday/autoChecks.ts');
const { selfCheckChecklist } = await import('../../src/pages/testday/selfCheck.ts');
const { starterFile } = await import('../../src/pages/testday/starter.ts');
const { TESTER_WATCH_MAX, TESTER_WATCH_RESEND_MS, TESTER_WATCH_TTL_MS, TESTER_SENSOR_UNITS } = await import('../../shared/protocol.ts');
const { HUB_FIRMWARE_FLOOR, HUB_GAP_V } = await import('../../src/robot/powerLimits.ts');

/** The Help page's heading anchors (GitHub-style): lowercase, punctuation dropped, spaces to dashes. */
const slug = (t) =>
  t
    .trim()
    .toLowerCase()
    .replace(/[`*]/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s/g, '-');
const headings = (md) => [...md.matchAll(/^#{1,6}\s+(.+?)\s*$/gm)].map((m) => slug(m[1]));

const hardware = doc('hardware.md');
const testDay = doc('test-day.md');
const protocol = doc('protocol.md');
const trouble = doc('troubleshooting.md');
const changelog = doc('changelog.md');

test('Test Day: the self-check file, its sections, and every check id with its limits', () => {
  assert.equal(starterFile('selfCheck'), 'PRE_MATCH_SELF_CHECK.md');
  assert.ok(testDay.includes('docs/PRE_MATCH_SELF_CHECK.md'));
  assert.ok(headings(testDay).includes('pre-match-self-check') && headings(testDay).includes('step-suggestions'));
  for (const id of AUTO_CHECK_IDS) assert.ok(testDay.includes(`\`${id}\``), `the check table names ${id}`);
  assert.ok(testDay.includes('<!-- kinetic-check: battery-rest -->'), 'the comment syntax is shown');
  assert.ok(testDay.includes(`${HUB_GAP_V} V`) && testDay.includes(HUB_FIRMWARE_FLOOR), 'the hub limits match powerLimits.ts');
  for (const word of ['Accept all suggestions', 'Read now', 'Open competition mode', 'Kinetic suggestion']) assert.ok(testDay.includes(word), word);
});

test('Hardware: versions, the REV Hardware Client 2 hand-off, wiring hints, the Robot check, and the match-safe current check', () => {
  const h = headings(hardware);
  for (const id of ['version-warnings', 'update-with-rev-hardware-client-2', 'wiring-hints', 'robot-check', 'match-safe-over-current-check', 'firmware-and-rev-hardware-client', 'bulk-caching']) {
    assert.ok(h.includes(id), `heading ${id}`);
  }
  // R06: the amps read costs a hub command in every mode; the over-current flag is free only with AUTO or MANUAL caching
  // (key tokens only, so a copy pass can reword the sentences around them)
  assert.ok(hardware.includes('`getCurrent`') && hardware.includes('not in the bulk data'));
  assert.ok(!hardware.includes('Motor current and I2C devices are not in the bulk data'));
  assert.ok(hardware.includes('`DcMotorEx.isOverCurrent()`'));
  for (const token of ['`AUTO`', '`MANUAL`', '`OFF`']) assert.ok(hardware.includes(token), token);
  // the Robot check's limits match the app
  assert.ok(hardware.includes(`**up to ${TESTER_WATCH_MAX}**`));
  for (const word of ['IMU sign', 'IMU drift at rest', 'Switch', 'Distance', 'Color', 'Save to Test Day', 'Not yet hub-tested']) assert.ok(hardware.includes(word), word);
  // the rule rows are plain text (the card's titles carry the port or bus number); only the exact title is bold
  for (const rule of ['Dead-wheel encoder on motor port 1 or 2', 'Servos sharing power', 'Sharing I2C bus 0 with the IMU', 'Color and distance sensors on one I2C bus', 'Two devices on one port']) {
    assert.ok(hardware.includes(`| ${rule} |`) || hardware.includes(`| **${rule}** |`), rule);
  }
});

test('Protocol: the watch prop, its limits, and every Tester/Sensor field with its unit', () => {
  assert.ok(headings(protocol).includes('sensor-watch'));
  assert.ok(!protocol.includes('`watch` too, for now'), 'watch is no longer refused as unknown');
  assert.ok(protocol.includes('`TESTER_WATCH_MAX`'));
  assert.ok(protocol.includes(`${TESTER_WATCH_RESEND_MS} ms`) && protocol.includes(`${TESTER_WATCH_TTL_MS / 1000} s`));
  assert.ok(protocol.includes(`At most ${TESTER_WATCH_MAX} sensors`));
  for (const field of Object.keys(TESTER_SENSOR_UNITS)) assert.ok(protocol.includes(`/${field}\``) || protocol.includes(`\`${field}\``), `the ${field} field`);
  assert.ok(protocol.includes('Tester/Sensor/<name>/<field>'));
  for (const unit of ['degrees per second', 'mm']) assert.ok(protocol.includes(unit), unit);
});

test('Troubleshooting: an entry for the version warnings, the wiring hints, Test Day suggestions, and the Robot check, all linked', () => {
  const h = headings(trouble);
  for (const id of ['a-firmware-or-version-warning-shows', 'a-wiring-hint-suggests-moving-a-cable', 'test-day-says-kinetic-cannot-check-a-step', 'robot-check-fails-or-shows-no-reading']) {
    assert.ok(h.includes(id), `heading ${id}`);
  }
  assert.ok(hardware.includes('troubleshooting.md#robot-check-fails-or-shows-no-reading'));
  assert.ok(trouble.includes('hardware.md#version-warnings') && trouble.includes('hardware.md#wiring-hints') && trouble.includes('test-day.md#step-suggestions'));
  assert.ok(hardware.includes('test-day.md#step-suggestions'));
});

test('Changelog: the section that holds the new features (Unreleased, or its version once released) names each one', () => {
  // version-set.mjs renames "## Unreleased" to the version at release, and a later release opens a new section above it,
  // so take the section that holds the Wiring hints bullet, not the first one
  const at = changelog.indexOf('**Wiring hints**');
  assert.ok(at > 0, 'the changelog names the Wiring hints card');
  const start = changelog.lastIndexOf('\n## ', at);
  const end = changelog.indexOf('\n## ', at);
  const section = changelog.slice(start, end < 0 ? undefined : end);
  for (const word of ['Accept', 'pre-match self-check', 'Update with REV Hardware Client 2', 'Wiring hints', 'Robot check', '`watch`', 'over-current']) {
    assert.ok(section.includes(word), word);
  }
});

test('wording: "Robot check" casing, "RC app", and the full REV Hardware Client 2 name, in the guides and the self-check rows', () => {
  for (const [name, text] of [['hardware.md', hardware], ['test-day.md', testDay], ['protocol.md', protocol], ['troubleshooting.md', trouble]]) {
    assert.ok(!/RHC2/.test(text), `${name} spells out REV Hardware Client 2`);
    // the one exception quotes the robot library's own log line, which says "Robot Check:" (a library string)
    assert.ok(!/Robot Check\b/.test(text.replaceAll('`Robot Check: <name>', '')), `${name} uses "Robot check", as the card title does`);
  }
  assert.ok(!/RHC2/.test(changelog.slice(0, changelog.search(/\n## 1\.8\.3/))));
  const md = selfCheckChecklist();
  assert.equal(CHECK_LABEL['robot-check'], 'Robot check');
  assert.ok(md.includes('The Robot check on the Hardware page passed this session'));
  assert.ok(!md.includes('Robot Check'));
  assert.ok(md.includes('The SDK and Robot Controller (RC) app versions are known'));
  assert.ok(!md.includes('season rules'), 'the pack is called the season pack, as the Hubs card does');
  assert.ok(md.includes('(update with REV Hardware Client 2)'));
});
