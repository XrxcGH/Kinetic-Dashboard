// Unit tests for src/pages/integrations/coexist.ts (INTEROP-SPEC T4, the "Running alongside" card on Robot Web Apps):
// ids grouped into one row per tool, the NextFTC port rule (5810 only with its telemetry server), Ivy on its own row,
// unknown ids, the robot's notes, and the card's three states.  Plus source checks that the page renders the card
// between "On the robot" and "Tools and docs", that it links to the docs' "Before an event", and that it stays live only.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { COEXIST_TOOLS, coexistState, joinWords, rowsFor } from '../src/pages/integrations/coexist.ts';
import { COEXIST_IDS } from '../shared/protocol.ts';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const ids = (...list) => list.map((id) => ({ id }));

test('every protocol id belongs to exactly one known tool', () => {
  const owners = new Map();
  for (const t of COEXIST_TOOLS) for (const id of t.ids) owners.set(id, (owners.get(id) ?? 0) + 1);
  for (const id of COEXIST_IDS) assert.equal(owners.get(id), 1, id);
  assert.equal(owners.size, COEXIST_IDS.length, 'no id outside COEXIST_IDS');
  const rows = rowsFor(ids(...COEXIST_IDS));
  assert.deepEqual(
    rows.map((r) => r.key),
    ['ftcDashboard', 'panels', 'nextFtc', 'ivy', 'ftclib', 'solverslib', 'pedroAutoTune'],
  );
  assert.ok(rows.every((r) => !r.unknown));
});

test('ids of one tool share a row, in the tool order whatever the robot order', () => {
  const rows = rowsFor(ids('panelsLimelight', 'ftcDashboardLimelight', 'panels', 'ftcDashboard'));
  assert.deepEqual(
    rows.map((r) => [r.key, r.ids]),
    [
      ['ftcDashboard', ['ftcDashboardLimelight', 'ftcDashboard']],
      ['panels', ['panelsLimelight', 'panels']],
    ],
  );
  const [dash, panels] = rows;
  assert.equal(dash.name, 'FTC Dashboard');
  assert.equal(dash.found, 'Limelight proxy');
  assert.match(dash.ports, /^8000, plus its page at :8080\/dash\. Its Limelight proxy uses 5800, 5801, 5805, and 5807\.$/);
  assert.match(dash.kinetic, /Whichever tool starts first serves the Limelight UI/);
  assert.match(dash.advice, /Use one Limelight UI address\. Turn FTC Dashboard off before an event\./);
  assert.equal(panels.found, 'LimelightProxy plugin');
  assert.match(panels.ports, /^8001 and 8002\. Its LimelightProxy plugin uses 5800, 5801, 5805, and 5807\.$/);
  assert.equal(panels.kinetic, 'Leaves 5800 and 5801 to Panels while the LimelightProxy plugin is enabled.');
  assert.equal(panels.advice, 'Turn Panels off before an event.');
});

test('a tool without its Limelight proxy shares no ports', () => {
  const [dash, panels] = rowsFor(ids('ftcDashboard', 'panels'));
  assert.equal(dash.found, '');
  assert.equal(dash.ports, '8000, plus its page at :8080/dash.');
  assert.doesNotMatch(dash.kinetic + dash.advice, /Limelight/);
  assert.equal(panels.ports, '8001 and 8002.');
  assert.doesNotMatch(panels.kinetic, /5800/);
});

test('NextFTC shows port 5810 only when its telemetry server is detected', () => {
  const [cmds] = rowsFor(ids('nextFtcCore', 'nextControl'));
  assert.equal(cmds.key, 'nextFtc');
  assert.equal(cmds.ports, 'None');
  assert.equal(cmds.kinetic, 'Lists it.');
  assert.equal(cmds.found, 'commands and NextControl');
  const [all] = rowsFor(ids('nextFtcV2OpMode', 'nextFtc', 'nextFtcCore', 'nextControl'));
  assert.equal(all.ports, '5810');
  assert.equal(all.found, 'OpMode base class, telemetry server, commands, and NextControl');
  assert.equal(all.kinetic, "Starts on 5812 instead, so NextFTC's telemetry server gets 5810.");
  assert.equal(all.advice, 'Nothing.');
});

test('the NextFTC row follows the port the robot reports', () => {
  const tel = ids('nextFtc');
  const moved = rowsFor(tel, { serverPort: { port: 6000, reason: 'fallback-nextftc' } })[0];
  assert.equal(moved.kinetic, "Starts on 6000 instead, so NextFTC's telemetry server gets 5810.");
  const configured = rowsFor(tel, { serverPort: { port: 7000, reason: 'configured' } })[0];
  assert.equal(configured.kinetic, "Uses 7000, so NextFTC's telemetry server gets 5810.");
  const keep = { port: 5810, reason: 'configured', config: { port: 5810, fallbackPort: 5812, nextFtc: 'keep' } };
  const kept = rowsFor(tel, { serverPort: keep })[0];
  assert.match(kept.kinetic, /^Stays on 5810, as the robot's server settings say/);
  assert.match(kept.advice, /Settings > Network > Robot server port/);
  // With "yield", a busy fallback port leaves the robot on 5810 (ServerConfig.portOrder): never "Starts on 5812".
  const busy = { port: 5810, reason: 'fallback-busy', config: { port: 5810, fallbackPort: 5812, nextFtc: 'yield' } };
  const stuck = rowsFor(tel, { serverPort: busy })[0];
  assert.equal(stuck.kinetic, "Is on 5810, because 5812 was in use when the robot app started, so NextFTC's telemetry server cannot start there.");
  assert.match(stuck.advice, /restart the robot app/);
  assert.match(rowsFor(tel, { serverPort: { port: 5810, reason: 'fallback-busy' } })[0].kinetic, /because its other port was in use/);
  // Without the telemetry server the port settings say nothing about NextFTC.
  assert.equal(rowsFor(ids('nextFtcCore'), { serverPort: keep })[0].kinetic, 'Lists it.');
});

test('Ivy is Pedro Pathing’s command library, on its own row', () => {
  const rows = rowsFor(ids('ivy', 'nextFtcCore'));
  assert.deepEqual(
    rows.map((r) => r.key),
    ['nextFtc', 'ivy'],
  );
  assert.equal(rows[1].name, 'Ivy (Pedro Pathing commands)');
  assert.equal(rows[1].ports, 'None');
});

test('FTCLib, SolversLib, and Pedro AutoTune rows', () => {
  const [ftclib, solvers, pedro] = rowsFor(ids('pedroAutoTune', 'solverslib', 'ftclib'));
  assert.equal(ftclib.name, 'FTCLib');
  assert.equal(solvers.name, 'SolversLib');
  for (const r of [ftclib, solvers]) {
    assert.equal(r.ports, 'None');
    assert.match(r.kinetic, /Kinetic\.motor/);
  }
  assert.equal(pedro.ports, '10158 and 12649, while the Robot Controller app runs.');
});

test('an unknown id gets a generic row, after the known tools', () => {
  const rows = rowsFor([{ id: 'futureTool', version: '2.1', ports: [9000, 9001, 9000, 'x'], note: 'serves its own UI' }, { id: 'ftclib' }, { id: 'bare' }]);
  assert.deepEqual(
    rows.map((r) => r.key),
    ['ftclib', 'other:futureTool', 'other:bare'],
  );
  const [, future, bare] = rows;
  assert.equal(future.unknown, true);
  assert.equal(future.name, 'futureTool');
  assert.equal(future.found, 'version 2.1');
  assert.equal(future.ports, '9000 and 9001');
  assert.deepEqual(future.notes, ['Serves its own UI.']);
  assert.match(future.kinetic, /^Lists it\./);
  assert.equal(bare.ports, 'Not reported');
  assert.deepEqual(bare.notes, []);
});

test('the robot notes go on their tool’s row, named by part', () => {
  const javaSrc = read('../../robot/src/com/kinetic/adapt/KineticCoexist.java');
  const robotNotes = [...javaSrc.matchAll(/return "([^"]+)";/g)].map((m) => m[1]);
  assert.ok(robotNotes.length >= 3, 'KineticCoexist.panelsLimelightNote has three notes');
  for (const note of robotNotes) {
    const [row] = rowsFor([{ id: 'panels' }, { id: 'panelsLimelight', note }]);
    assert.deepEqual(row.notes, [`LimelightProxy plugin: ${note}.`]);
  }
  // A note on the tool itself starts with a capital letter; a trailing full stop is not doubled.
  const [dash] = rowsFor([{ id: 'ftcDashboard', note: 'running.', version: '0.6.0' }]);
  assert.deepEqual(dash.notes, ['Running.']);
  assert.deepEqual(rowsFor([{ id: 'nextFtcCore', note: 'loaded' }])[0].notes, ['Commands: loaded.']);
  assert.equal(dash.found, 'version 0.6.0');
});

test('malformed and repeated entries are skipped', () => {
  const rows = rowsFor([null, 7, {}, { id: '' }, { id: '  ' }, { id: 42 }, { id: 'ftclib' }, { id: 'ftclib', note: 'second' }]);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].notes, []);
  assert.deepEqual(rowsFor(undefined), []);
  assert.deepEqual(rowsFor('nope'), []);
});

test('the card states: not reported, nothing found, and rows', () => {
  assert.deepEqual(coexistState(undefined), { kind: 'unreported' });
  assert.deepEqual(coexistState(null), { kind: 'unreported' });
  assert.deepEqual(coexistState([]), { kind: 'none' });
  assert.deepEqual(coexistState([{ id: '' }]), { kind: 'none' });
  const s = coexistState(ids('ivy'));
  assert.equal(s.kind, 'rows');
  assert.equal(s.rows[0].key, 'ivy');
});

test('joinWords uses the Oxford comma', () => {
  assert.equal(joinWords([]), '');
  assert.equal(joinWords(['a']), 'a');
  assert.equal(joinWords(['a', 'b']), 'a and b');
  assert.equal(joinWords(['a', 'b', 'c']), 'a, b, and c');
});

test('the texts are plain team-facing words', () => {
  const rows = rowsFor(ids(...COEXIST_IDS));
  for (const r of rows) {
    for (const text of [r.ports, r.kinetic, r.advice]) {
      assert.match(text, /\.$|^None$|^\d+$/, `${r.key}: ${text}`);
      assert.doesNotMatch(text, /ftclib\.org|gitbook|colour|behaviour/i);
    }
  }
});

test('Robot Web Apps renders the card between "On the robot" and "Tools and docs"', () => {
  const page = read('../src/pages/IntegrationsPage.tsx');
  assert.match(page, /import \{ RunningAlongside \} from '\.\/integrations\/RunningAlongside';/);
  assert.match(page, /<\/section>\s*<RunningAlongside \/>\s*<ToolsSection libs=\{libs\} \/>/);
  assert.match(page, /\(AutoTune\), served on ports 10158 and 12649 from when the Robot Controller app starts/);
  assert.match(page, /or by Panels’ or FTC Dashboard’s Limelight proxy when those run/);
  // Item 7 owns these: untouched here.
  assert.match(page, /const LIB_PATTERNS: \[Exclude<Lib, 'limelight'>, RegExp\]\[\] = \[/);
});

test('the card is live only, reads /api/info, and links to "Before an event"', () => {
  const src = read('../src/pages/integrations/RunningAlongside.tsx');
  assert.match(src, /if \(!live\) return null;/, 'hidden during a replay');
  assert.match(src, /robotHttpUrl\(HTTP_ENDPOINTS\.info\)/);
  assert.match(src, /AbortSignal\.timeout\(INFO_TIMEOUT_MS\)/);
  assert.match(src, /robotRequestsBlocked\(st\)/, 'no request in competition mode');
  assert.match(src, /openDoc\('integrations\.md', 'before-an-event'\)/);
  assert.match(src, /portReasonText\(serverPort, DEFAULT_PORT\)/);
  // The Refresh button's accessible name starts with its visible text (WCAG 2.5.3, label in name).
  assert.match(src, /aria-label=\{`Refresh /);
  for (const text of [
    'Connect to the robot to see which tools run next to',
    'library is older and does not report this. Update it.',
    'No other dashboard or command library found in this robot&rsquo;s code.',
  ]) {
    assert.ok(src.includes(text), text);
  }
  // The anchor and the card's name in the docs.
  const doc = read('../../docs/integrations.md');
  assert.match(doc, /^## Before an event$/m);
  assert.match(doc, /the \*\*Running alongside\*\* card on \*\*Robot Web Apps\*\* lists the tools it found/);
  // Stacks below the narrow breakpoint, with the column names as labels.
  const css = read('../src/pages/integrations/integrations.css');
  assert.match(css, /\.ra-card \{\s*container: ra \/ inline-size;/);
  assert.match(css, /@container ra \(width < \d+px\)/);
  assert.match(css, /content: attr\(data-label\)/);
});

test('1.9.13: an absent report says "older" only below 1.5.0; a current library or the simulator gets its own words', () => {
  assert.deepEqual(coexistState(undefined, { server: 'kinetic-robot/1.9.11' }), { kind: 'unchecked', sim: false });
  assert.deepEqual(coexistState(undefined, { server: 'kinetic-robot/1.9.11', sim: true }), { kind: 'unchecked', sim: true });
  assert.deepEqual(coexistState(null, { server: 'kinetic-robot/1.5.0' }), { kind: 'unchecked', sim: false });
  assert.deepEqual(coexistState(undefined, { server: 'kinetic-robot/1.4.0' }), { kind: 'unreported' });
  assert.deepEqual(coexistState(undefined, { server: 'kinetic-robot/1.5.0-beta.1' }), { kind: 'unreported' });
  assert.deepEqual(coexistState(undefined, { server: 'kinetic-robot' }), { kind: 'unreported' }, 'no version: older');
  assert.deepEqual(coexistState([], { server: 'kinetic-robot/1.9.11' }), { kind: 'none' });
  const card = read('../src/pages/integrations/RunningAlongside.tsx');
  assert.match(card, /server: hello\?\.server, sim: !!hello\?\.robot\.sim/);
  assert.match(card, /The simulator does not check for other tools \(start it with <span className="mono">--coexist<\/span> to try this card\)\./);
  assert.match(card, /This robot did not report other tools\./);
});
