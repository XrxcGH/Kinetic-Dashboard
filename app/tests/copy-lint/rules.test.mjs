// Copy lint rule engine tests (item 6 S0; plan .claude/handoff/plans/item6-copy.md §2.2): every "must catch" and
// "must not flag" cell of the rules table, real strings from the repo both ways (each with the file it came from on
// main at eb87cf9), the rule levels and kinds, the Finding shape, the word lists, purity (no file system access in
// the rules), and speed.
// Run: npm test   (node --test picks up tests/**/*.test.mjs)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkText, RULES, DEFAULT_PROPER_NOUNS, formatFinding } from '../../scripts/copy-lint/rules.mjs';
import { listText } from '../../src/lib/text.ts';

const spelling = JSON.parse(readFileSync(new URL('../../scripts/copy-lint/spelling.json', import.meta.url), 'utf8'));
const terms = JSON.parse(readFileSync(new URL('../../scripts/copy-lint/terms.json', import.meta.url), 'utf8'));

// The nav page labels, read the way lane 6-wire passes them in (ctx.properNouns).
const PAGES = [...readFileSync(new URL('../../src/pages/index.ts', import.meta.url), 'utf8').matchAll(/\blabel: '([^']+)'/g)].map((m) => m[1]);

const check = (text, kind = 'sentence') => checkText(text, { kind, file: 'test', line: 1, properNouns: PAGES });
const rulesOf = (text, kind) => check(text, kind).map((f) => f.rule);
function catches(text, rule, kind = 'sentence') {
  const found = check(text, kind);
  assert.ok(found.some((f) => f.rule === rule), `${rule} should catch ${JSON.stringify(text)} (${kind}); got ${JSON.stringify(found)}`);
  return found.filter((f) => f.rule === rule);
}
function quiet(text, kind = 'sentence', rule = null) {
  const found = check(text, kind).filter((f) => !rule || f.rule === rule);
  assert.deepEqual(found, [], `${rule ?? 'no rule'} should flag ${JSON.stringify(text)} (${kind})`);
}

test('the page labels are read from pages/index.ts', () => {
  for (const l of ['Auto Builder', 'Drive Tuning', 'Shooter & Vision', 'Code & Deploy', 'Practice Match', 'Test Day']) assert.ok(PAGES.includes(l), l);
});

// ------------------------------------------------------------------------------------------------ §2.2 cells

test('us-spelling: catches "The colour of the centre line", and keeps the case of the match', () => {
  const f = catches('The colour of the centre line', 'us-spelling');
  assert.deepEqual(f.map((x) => [x.text, x.suggestion, x.col]), [['colour', 'color', 5], ['centre', 'center', 19]]);
  assert.equal(catches('Colour', 'us-spelling', 'label')[0].suggestion, 'Color');
  assert.equal(catches('GREY', 'us-spelling', 'label')[0].suggestion, 'GRAY');
  assert.equal(catches('Walk towards the goal', 'us-spelling')[0].suggestion, 'toward');
});

test('us-spelling: no aria-labelledby, cancelled variable, Exercise, promise, or noise (no broad -ise regex)', () => {
  for (const t of ['aria-labelledby', '<div aria-labelledby="x">', '`cancelled`', 'if (jobCancelled) stop', 'cancelled_at', 'cancelled()', 'Exercise', 'promise', 'noise', 'Promise and noise and exercise', 'otherwise, rise, raise, advise, surprise', 'analyses of the data']) {
    quiet(t, 'sentence', 'us-spelling');
  }
});

test('oxford-comma: catches "drive, intake and shooter" and "A, B, C or D"', () => {
  const [a] = catches('drive, intake and shooter', 'oxford-comma');
  assert.deepEqual([a.text, a.suggestion, a.col], ['intake and', 'intake, and', 14]);
  const [b] = catches('A, B, C or D', 'oxford-comma');
  assert.deepEqual([b.text, b.suggestion], ['C or', 'C, or']);
  catches('Check the drive, intake and shooter before each match.', 'oxford-comma');
  catches('If it stalls, check the drive, intake and shooter.', 'oxford-comma');
  catches('`a`, `b` and `c`', 'oxford-comma', 'prose');
});

test('oxford-comma: no "If it stalls, stop and check", "When ready, press START and watch", or "red, blue, and green"', () => {
  for (const t of ['If it stalls, stop and check', 'When ready, press START and watch', 'red, blue, and green', 'Red and blue', 'Hours, minutes, and seconds']) quiet(t, 'sentence', 'oxford-comma');
});

test('oxford-comma: listText() from app/src/lib/text.ts never trips the rule', () => {
  for (const n of [1, 2, 3, 4, 6]) {
    const items = ['the drive', 'intake', 'shooter', 'lift', 'arm', 'turret'].slice(0, n);
    quiet(`Check ${listText(items)}.`, 'sentence', 'oxford-comma');
    quiet(`Pick ${listText(items, 'or')}.`, 'sentence', 'oxford-comma');
  }
});

test('sentence-case: catches "Save Layout" and "## Tuning The Flywheel"', () => {
  const [a] = catches('Save Layout', 'sentence-case', 'label');
  assert.deepEqual([a.text, a.suggestion, a.col, a.level], ['Save Layout', 'Save layout', 6, 'error']);
  const [b] = catches('## Tuning The Flywheel', 'sentence-case', 'heading');
  assert.equal(b.suggestion, '## Tuning the flywheel');
  assert.equal(catches('Tuning The Flywheel', 'sentence-case', 'heading')[0].suggestion, 'Tuning the flywheel');
});

test('sentence-case: no "Open Auto Builder", "Connect to the Control Hub", "Send to robot (INIT)", or "PNG export"', () => {
  for (const t of ['Open Auto Builder', 'Connect to the Control Hub', 'Send to robot (INIT)', 'PNG export']) quiet(t, 'label');
  // Page names come from ctx.properNouns: without them, Auto Builder is two ordinary words.
  assert.deepEqual(checkText('Open Auto Builder', { kind: 'label' }).map((f) => f.rule), ['sentence-case']);
  // A new sentence after ". ", ": ", or "? " starts with a capital.
  for (const t of ['Saved. Restart the robot', 'Robot: Connected', 'Ready? Press START']) quiet(t, 'label', 'sentence-case');
  // Only labels and headings: sentences and prose keep their own capitals (names of buttons, for example).
  quiet('Press Save Layout to keep it.', 'sentence', 'sentence-case');
  quiet('Press **Save Layout** to keep it.', 'prose', 'sentence-case');
});

test('no-exclamation: catches "Saved!"; no != or ! in code spans', () => {
  const [f] = catches('Saved!', 'no-exclamation', 'label');
  assert.deepEqual([f.text, f.suggestion, f.col], ['Saved!', 'Saved.', 6]);
  catches('Done! The robot is ready.', 'no-exclamation');
  catches('Press "Go"!', 'no-exclamation');
  for (const t of ['a != b', 'Use `x !== y` here', 'Run `git add -A && echo done!` first', '![Field](field.png)', 'if (!ready) wait']) quiet(t, 'prose', 'no-exclamation');
});

test('terms: catches "Pick an opmode" and "WiFi"; no opMode identifiers or text in backticks or quotes', () => {
  const [a] = catches('Pick an opmode', 'terms');
  assert.deepEqual([a.text, a.suggestion, a.col], ['opmode', 'OpMode', 9]);
  assert.equal(catches('WiFi', 'terms', 'label')[0].suggestion, 'Wi-Fi');
  for (const t of ['opMode', 'call opMode.telemetry.update()', 'Use `opmode` here', 'The log says "teleop started"', "Its [opmode] lines mark each run", 'aprilTag', 'github.com/acmerobotics/road-runner']) quiet(t, 'sentence', 'terms');
});

test('vs-period (warning): catches "tag fix vs odometry"; no variable vs', () => {
  const [f] = catches('tag fix vs odometry', 'vs-period', 'prose');
  assert.equal(f.level, 'warning');
  assert.match(f.suggestion, /^vs\./);
  for (const t of ['`vs`', 'tag fix vs. odometry', 'Open it in VS Code', 'const n = vs.length']) quiet(t, 'prose', 'vs-period');
});

test('double-space and ellipsis (warnings): catch "Clear  layout" and "Clear layout..."; no Markdown line breaks', () => {
  const [d] = catches('Clear  layout', 'double-space', 'label');
  assert.deepEqual([d.level, d.suggestion], ['warning', 'Clear layout']);
  const [e] = catches('Clear layout...', 'ellipsis', 'label');
  assert.deepEqual([e.level, e.suggestion], ['warning', 'layout…']);
  quiet('First line  \nsecond line', 'prose', 'double-space'); // a Markdown hard break
  quiet('Clear layout  ', 'label', 'double-space'); // trailing spaces are not inside the string
  quiet('Clear layout…', 'label', 'ellipsis');
});

test('plain-latin (warning): "e.g." and "i.e." read as "for example" and "that is"; docs tables keep it through an allow entry', () => {
  const [e] = catches('Topic name, e.g. Drive/Heading', 'plain-latin', 'label');
  assert.deepEqual([e.level, e.suggestion], ['warning', 'for example']);
  assert.equal(catches('One loop, i.e., one pass', 'plain-latin')[0].suggestion, 'that is');
  // A warning, not an error: a docs table keeps "e.g." with an allow entry {file, text, rule, reason} (S2).
  assert.equal(catches('e.g. 0.5', 'plain-latin', 'prose')[0].level, 'warning');
});

// ------------------------------------------------------------------------------------------------ real strings

// Real strings from the repo (main at eb87cf9) that a rule catches. `src` is where each came from; text in a code
// comment or Javadoc is checked as kind 'javadoc' or 'prose' (S1 extracts Java Javadoc; the TS ones stand in for it).
const REAL_CATCHES = [
  { src: 'app/src/dashboard/types.ts:23 (JSDoc)', kind: 'javadoc', rule: 'us-spelling', text: 'false while there is no robot data source (not connected and not replaying).  The host also greys the widget.' },
  { src: 'app/src/lib/files.ts:18 (JSDoc)', kind: 'javadoc', rule: 'us-spelling', text: "Returns the path written ('download' in a browser), or null when cancelled." },
  { src: 'app/src/lib/files.ts:36 (JSDoc)', kind: 'javadoc', rule: 'us-spelling', text: 'Lets the user pick a text file and returns its contents (null when cancelled).' },
  { src: 'app/scripts/ui-audit/README.md:98', kind: 'prose', rule: 'us-spelling', text: 'confirmation is checked, then cancelled, and the layout must keep its widgets).' },
  { src: 'app/scripts/ui-audit/audit.mjs:869 (comment)', kind: 'prose', rule: 'us-spelling', text: 'which is checked and cancelled, and the layout keeps its widgets.' },
  { src: 'app/src/mechanisms/codegen.ts:472 (generated Javadoc)', kind: 'javadoc', rule: 'terms', text: '<p>Zero carries over: the encoder is never reset and the zero is kept in a static field, so teleop keeps the zero' },
  { src: 'app/src/mechanisms/codegen.ts:553 (generated comment)', kind: 'javadoc', rule: 'terms', text: 'encoder reading at zero, kept from autonomous into teleop' },
  { src: 'app/src/widgets/basic/robot.tsx:703 (placeholder)', kind: 'label', rule: 'terms', text: 'e.g. telemetry, opmode, dashboard' },
  { src: 'app/src/widgets/basic/robot.tsx:703 (placeholder)', kind: 'label', rule: 'plain-latin', text: 'e.g. telemetry, opmode, dashboard' },
  { src: 'docs/README.md:27', kind: 'prose', rule: 'vs-period', text: 'The 2D field, the planned route and how to read it, tag fix vs odometry, odometry checks, picking and running autos, and exporting routes as PNG images.' },
  { src: 'app/src/widgets/special/fieldConfig.ts:209 (template)', kind: 'sentence', rule: 'vs-period', text: 'X vs X: X in, X°' },
  { src: 'app/src/widgets/special/ShotTableWidget.tsx:338 (JSDoc)', kind: 'prose', rule: 'vs-period', text: "Speed vs distance: rows, the robot's interpolation (flat beyond the ends), live range and speeds." },
  { src: 'docs/robot-api.md:731 (table cell)', kind: 'prose', rule: 'oxford-comma', text: '`number`, `toggle`, `text`, `chooser`, `button`, `KineticPidf` getters and `changed()`' },
  { src: 'app/src/components/pickers.tsx:136 (placeholder)', kind: 'label', rule: 'plain-latin', text: 'Search tunables (e.g. FLYWHEEL P, kP, PIDF)…' },
  { src: 'app/src/widgets/basic/form.tsx:96 (placeholder)', kind: 'label', rule: 'plain-latin', text: 'Topic name, e.g. Drive/Heading' },
  { src: 'app/src/widgets/basic/form.tsx:129 (placeholder)', kind: 'label', rule: 'plain-latin', text: 'Tunable, e.g. Constants.Arm.kP' },
  { src: 'app/src/widgets/basic/graphs.tsx:362 (placeholder)', kind: 'label', rule: 'plain-latin', text: 'e.g. Applied volts' },
  { src: 'app/src/widgets/basic/graphs.tsx:702 (placeholder)', kind: 'label', rule: 'plain-latin', text: 'e.g. ticks/s' },
  { src: 'app/src/widgets/basic/values.tsx:88 (placeholder)', kind: 'label', rule: 'plain-latin', text: 'e.g. in, ticks/s, V' },
  { src: 'app/src/widgets/special/FieldWidget.tsx:1178 (placeholder)', kind: 'label', rule: 'plain-latin', text: 'e.g. start, shot spot 2' },
  { src: 'docs/settings.md:186', kind: 'heading', rule: 'sentence-case', text: '## Shortcuts and About' },
  { src: 'docs/widgets.md:71', kind: 'heading', rule: 'sentence-case', text: '## Field & Vision' },
  { src: 'app/src/dashboard/WidgetGallery.tsx:16 (category)', kind: 'label', rule: 'sentence-case', text: 'Field & Vision' },
  { src: 'app/src/pages/MechanismsPage.tsx:579', kind: 'label', rule: 'sentence-case', text: 'Set in Calibrate' },
  { src: 'app/src/components/tunables/TunableEditor.tsx:247 (title)', kind: 'label', rule: 'double-space', text: '- X  (Shift: x10, Alt: /10)' },
  { src: 'app/src/components/tunables/tunableMeta.ts:164', kind: 'sentence', rule: 'double-space', text: 'X = X   (code X, saved on the robot)' },
  { src: 'app/src/widgets/special/FieldWidget.tsx:911 (canvas text)', kind: 'label', rule: 'double-space', text: 'x X  y X in  X' },
  { src: 'app/src/widgets/special/ShotTableWidget.tsx:278 (title)', kind: 'label', rule: 'ellipsis', text: 'Copy the rows as Java ({30.0, 1150.0}, ...)' },
];

test('real strings from the repo that the rules catch (28)', () => {
  assert.ok(REAL_CATCHES.length >= 20);
  for (const r of REAL_CATCHES) {
    const found = check(r.text, r.kind);
    assert.ok(found.some((f) => f.rule === r.rule), `${r.src}: ${r.rule} should catch ${JSON.stringify(r.text)}; got ${JSON.stringify(found)}`);
  }
});

// Real strings from the repo (main at eb87cf9) that no rule may flag at all. Many are sentences an earlier draft of
// the Oxford comma or sentence-case rule flagged by mistake.
const REAL_CLEAN = [
  { src: 'app/src/pages/index.ts:43 (hint)', kind: 'sentence', text: 'Choose, INIT, START, and STOP OpModes; telemetry; laptop gamepad' },
  { src: 'app/src/pages/index.ts:46 (hint)', kind: 'sentence', text: 'A solo practice match: the match clock, scoring from your season rules, ranking point progress, and an event list' },
  { src: 'app/src/pages/index.ts:49 (hint)', kind: 'sentence', text: 'Set up, check, and tune a lift, arm, turret, flywheel, roller, or servo, step by step' },
  { src: 'app/src/pages/index.ts:62 (hint)', kind: 'sentence', text: 'Get code (GitHub, folder, or robot), build, and deploy over Wi-Fi or USB' },
  { src: 'app/src/pages/index.ts:66 (hint)', kind: 'sentence', text: 'Robot address, appearance and theme colors, layouts, project folder, and shortcuts' },
  { src: 'app/src/pages/drivetuning/ConfirmStep.tsx:322', kind: 'sentence', text: 'Puts back what the robot and your code had before Drive Tuning changed them, live and in code.' },
  { src: 'app/src/pages/drivetuning/testPlan.ts:73', kind: 'sentence', text: 'Spins each wheel briefly, one at a time and then in patterns, and checks which way each motor and encoder turns.' },
  { src: 'app/src/mechanisms/recipes.ts:201', kind: 'sentence', text: 'Move to each position you need and save it with a name, for example OPEN or CLOSED.' },
  { src: 'app/src/mechanisms/validate.ts:346', kind: 'sentence', text: 'Motor count must be a whole number, 1 or more.' },
  { src: 'app/src/dashboard/slotHelp.ts:114', kind: 'sentence', text: 'Send whether your camera sees a target, with KineticVision or the Limelight adapter.' },
  { src: 'app/src/widgets/basic/inputs.tsx:925', kind: 'sentence', text: 'A number, true or false, text, or a JSON array.' },
  { src: 'app/src/widgets/basic/ReadoutsWidget.tsx:628', kind: 'sentence', text: 'A short list of labeled values: numbers, yes or no, text, and positions. Rows can find their data by role on any robot.' },
  { src: 'app/src/widgets/basic/robot.tsx:572', kind: 'sentence', text: 'The Driver Station telemetry screen of the running OpMode, larger and easier to read.' },
  { src: 'app/src/widgets/special/DriveWidgets.tsx:725', kind: 'sentence', text: 'How fast the robot drives and turns, from its velocities or worked out from its pose, on a dial with round numbers.' },
  { src: 'app/src/pages/IntegrationsPage.tsx:52', kind: 'sentence', text: 'Pedro Pathing’s tuning pages. They answer only while its AutoTune OpMode runs, on ports 10158 and 12649.' },
  { src: 'app/src/pages/IntegrationsPage.tsx:53', kind: 'sentence', text: 'Limelight settings and pipelines over the robot Wi-Fi: forwarded by X, or by Panels’ or FTC Dashboard’s Limelight proxy when those run.' },
  { src: 'app/src/pages/IntegrationsPage.tsx:56 (name)', kind: 'label', text: 'Limelight (limelight.local)' },
  { src: 'app/src/pages/logs/RobotLog.tsx:570', kind: 'sentence', text: 'No OpMode runs in this log. Kinetic marks each run with [opmode] lines once its library is on the robot.' },
  { src: 'app/src/autobuilder/panels/ListsPanel.tsx:283', kind: 'sentence', text: 'This path is not holonomic, so point-towards zones are ignored.' },
  { src: 'app/src/autobuilder/Toolbar.tsx:35 (label)', kind: 'label', text: 'Point-towards zone' },
  { src: 'app/src/pages/code/GetCodeCard.tsx:296', kind: 'label', text: '✓ Connected to X' },
  { src: 'app/src/pages/code/GetCodeCard.tsx:296', kind: 'label', text: '✕ Not connected (X)' },
  { src: 'app/src/components/notConnected.tsx:37', kind: 'label', text: 'Settings > Network' },
  { src: 'app/src/controllers/families.ts:81', kind: 'label', text: 'Back (View)' },
  { src: 'app/src/controllers/families.ts:84', kind: 'label', text: 'Xbox One / Series' },
  { src: 'app/src/controllers/families.ts:101', kind: 'label', text: 'Nintendo Switch Pro' },
  { src: 'app/src/robot/selectors.ts:110', kind: 'label', text: 'Phone Robot Controller (Wi-Fi Direct)' },
  { src: 'app/src/widgets/basic/values.tsx:203', kind: 'sentence', text: 'Leave a box empty to skip it. Inside the limits the number is green with a ✓; outside it turns amber (!) or red (✕).' },
  { src: 'docs/hardware.md:32 (table cell)', kind: 'prose', text: "The hub's bulk caching mode: `AUTO`, `MANUAL`, or **! OFF** (see [Bulk caching])." },
  { src: 'docs/auto-builder.md:219', kind: 'prose', text: 'Colliding stretches are drawn dashed in amber with a **!** badge.' },
  { src: 'app/src/pages/settings/ShortcutsTab.tsx:18', kind: 'label', text: 'Open the File menu' },
  { src: 'app/src/pages/logs/recording.ts:403', kind: 'label', text: 'Device Tester stopped: X' },
  { src: 'docs/code-deploy.md:65 (D-D: a feature name in terms.json)', kind: 'heading', text: '## Build & Deploy in one click' },
  { src: 'app/src/pages/code/Console.tsx:165 (D-D)', kind: 'label', text: 'Build & Deploy' },
  { src: 'app/src/pages/DriverPage.tsx (D-D: the SDK OpMode type)', kind: 'label', text: 'Stop Autonomous OpModes after X' },
  { src: 'app/src/pages/PracticePage.tsx (D-D)', kind: 'label', text: 'Start the match when an Autonomous OpMode starts on the robot' },
  { src: 'app/src/tuning/drive/profiles/index.ts:20', kind: 'label', text: 'Pedro Pathing 3 (Foresight)' },
  { src: 'app/src/components/Modal.tsx:136 (title)', kind: 'label', text: 'Close (Esc)' },
  { src: 'app/src/pages/logs/RobotLog.tsx:596 (title)', kind: 'label', text: 'Show lines up to this time, its whole minute or second: HH:MM, HH:MM:SS, or MM-DD HH:MM:SS.mmm' },
  { src: 'app/src/pages/settings/ThemeCard.tsx:96 (title)', kind: 'label', text: 'Back to Iris, the Kinetic purple' },
  { src: 'docs/protocol.md:181', kind: 'heading', text: '## Device Tester' },
  { src: 'docs/robot-api.md:511', kind: 'heading', text: '### The Kinetic Mechanism Tuning OpMode' },
  { src: 'docs/seasons.md:188', kind: 'heading', text: '## Update a pack after a Team Update' },
  { src: 'README.md:7', kind: 'prose', text: 'Kinetic is for any FTC robot. Telemetry, OpMode control, tuning, and the device tester work with any code once the small robot library is in it. Mechanism tools are optional extras for robots that use them: Limelight 3A forwarding, Pedro Pathing\'s tuner, a shooter\'s shot table and flywheel tuner, and planned autonomous routes. Road Runner, FTC Dashboard, and Panels keep working next to it.' },
  { src: 'docs/autos-field.md:56', kind: 'prose', text: 'An amber outline with a "!" is a problem the robot code found in that step (for example, a step its own route checker refuses). Hover it for the step, and read its note in the **Planned route** list for why.' },
  { src: 'app/src/pages/TunablesPage.tsx:306', kind: 'sentence', text: 'Not saved on the robot: set the starting value in Kinetic.pidf(...).' },
  { src: 'robot/src/com/kinetic/adapt/KineticAdapters.java:931 (Javadoc)', kind: 'javadoc', text: 'Publishes a Limelight 3A with MegaTag 1 robot poses. Same as {@code limelight(limelight3A, name, false)}.' },
  { src: 'robot/src/com/kinetic/core/LimelightLink.java:4 (Javadoc)', kind: 'javadoc', text: 'The Limelight 3A camera proxy (/camera/limelight) and the 5800/5801 port forwarders that make the Limelight web UI' },
  { src: 'robot/sim/src/com/kinetic/sim/FakeCamera.java:96 (camera overlay)', kind: 'label', text: 'LIMELIGHT (SIM)' },
  { src: 'robot/sim/src/com/kinetic/sim/FakeCamera.java:97 (camera overlay)', kind: 'sentence', text: 'tags %d  tx %6.2f  ty %6.2f  ta %5.2f' },
  { src: 'robot/sim/src/com/kinetic/sim/KineticSim.java:444 (usage)', kind: 'sentence', text: '  Fault toggles (Sim/Fault/...) and the "X" number can' },
];

test('real strings from the repo that no rule flags (51)', () => {
  assert.ok(REAL_CLEAN.length >= 20);
  for (const r of REAL_CLEAN) {
    const found = check(r.text, r.kind);
    assert.deepEqual(found, [], `${r.src}: ${JSON.stringify(r.text)} should be clean; got ${found.map((f) => formatFinding(f)).join('; ')}`);
  }
});

// ------------------------------------------------------------------------------------------------ engine

test('rule levels and kinds match §2.2 and §2.1', () => {
  const levels = Object.fromEntries(Object.entries(RULES).map(([id, r]) => [id, r.level]));
  assert.deepEqual(levels, {
    'us-spelling': 'error',
    'oxford-comma': 'error',
    'sentence-case': 'error',
    'no-exclamation': 'error',
    terms: 'error',
    'vs-period': 'warning',
    'double-space': 'warning',
    ellipsis: 'warning',
    'plain-latin': 'warning',
  });
  // Javadoc: spelling and terms only.
  const jd = 'Saved! The colour, size and speed of an opmode vs  e.g. Save Layout...';
  assert.deepEqual([...new Set(rulesOf(jd, 'javadoc'))].sort(), ['terms', 'us-spelling']);
  // Sentence case reads labels and headings only; double space and ellipsis read UI strings only.
  assert.ok(rulesOf('Save Layout', 'heading').includes('sentence-case'));
  assert.ok(!rulesOf('Save Layout', 'prose').includes('sentence-case'));
  assert.ok(!rulesOf('Clear  layout...', 'prose').some((r) => r === 'double-space' || r === 'ellipsis'));
  // An unknown kind reads as a sentence.
  assert.deepEqual(checkText('Saved!', { kind: 'tooltip' }).map((f) => f.rule), ['no-exclamation']);
});

test('Finding shape: {rule, level, col, text, suggestion} plus line and index; columns count per line', () => {
  const [f] = checkText('Pick an opmode', { kind: 'sentence', file: 'a.tsx', line: 12 });
  assert.deepEqual(f, { rule: 'terms', level: 'error', col: 9, text: 'opmode', suggestion: 'OpMode', line: 12, index: 8 });
  const [g] = checkText('First line\nthe colour here', { kind: 'prose', line: 40 });
  assert.deepEqual([g.line, g.col, g.index], [41, 5, 15]);
  assert.equal(formatFinding(f, 'a.tsx'), 'a.tsx:12:9 terms opmode → OpMode');
  // Findings come in text order; ctx.rules limits the rules.
  const all = check('Saved! The colour of an opmode');
  assert.deepEqual(all.map((x) => x.rule), ['no-exclamation', 'us-spelling', 'terms']);
  assert.deepEqual(checkText('Saved! The colour', { rules: ['us-spelling'] }).map((x) => x.rule), ['us-spelling']);
  assert.deepEqual(checkText('', {}), []);
  assert.deepEqual(checkText('   ', {}), []);
  assert.deepEqual(checkText(undefined, {}), []);
});

test('masks keep columns right around astral characters and code spans', () => {
  const [f] = check('🚀 `x` the colour', 'sentence');
  assert.equal(f.col, '🚀 `x` the '.length + 1);
  const [g] = check('Use {@code colour()} and <code>grey</code>; the centre', 'javadoc');
  assert.deepEqual([g.text, g.col], ['centre', 'Use {@code colour()} and <code>grey</code>; the '.length + 1]);
});

test('code-like tokens are skipped by spelling and terms: paths, URLs, files, calls, [tags]', () => {
  for (const t of ['See docs/colour.md', 'Open https://github.com/x/opmode', 'Run ./gradlew opmode_list', 'Call limelight(cam, name)', 'Topic Sim/Opmode/Colour', 'Its [teleop] lines', 'Set colour_mode=1']) quiet(t, 'sentence');
  // One slash is text: in/s, Drive/Heading, and/or; robot(s) is text too.
  catches('Pick an opmode(s) list', 'terms');
  catches('the wifi/USB choice', 'terms');
});

test('Markdown links, table cells, ?!, and single common words in third-party names', () => {
  // A link target is masked, so the page name in the link text is still one proper noun.
  quiet('## The [Auto Builder](auto-builder.md#the-canvas) page', 'heading');
  assert.equal(catches('## The [Auto Builder](auto-builder.md) Page', 'sentence-case', 'heading')[0].suggestion, '## The [Auto Builder](auto-builder.md) page');
  // The link text is visible and checked; the target is not.
  assert.deepEqual(catches('See [the colour guide](https://example.com/colour-guide).', 'us-spelling', 'prose').map((f) => f.col), [10]);
  assert.deepEqual(check('See [the guide](docs/colour-guide.md#grey).', 'prose'), []);
  // " | " ends a clause: a table row is not one long list (docs/auto-builder.md:345, read as one line).
  quiet('**Home** | Play or pause | Stop', 'prose', 'oxford-comma');
  quiet('`id` | Title and description, shown in the list', 'prose', 'oxford-comma');
  catches('Ready?!', 'no-exclamation');
  // A single common word is not a third-party name: Kinetic's own labels are checked.
  catches('Edit Config', 'sentence-case', 'label');
  catches('Open Manage Layouts', 'sentence-case', 'label');
  quiet('Add it in Configure Robot', 'label');
});

test('terms: every banned variant of §2.2 is caught, and canonical forms pass', () => {
  const banned = ['opmode', 'op mode', 'teleop', 'tele-op', 'wifi', 'WiFi', 'driver station', 'control hub', 'roadrunner', 'Road runner', 'pedro pathing', 'limelight', 'Apriltag', 'april tag', 'Github', 'android studio', 'FTC dashboard', 'auton'];
  for (const b of banned) catches(`Use the ${b} here`, 'terms');
  const ok = ['OpMode', 'OpModes', 'TeleOp', 'TELEOP', 'Wi-Fi', 'Driver Station', 'Control Hub', 'Expansion Hub', 'Road Runner', 'Pedro Pathing', 'Limelight', 'AprilTag', 'AprilTags', 'GitHub', 'Android Studio', 'FTC Dashboard', 'auto', 'autonomous', 'AUTO', 'Drive Station'];
  for (const o of ok) quiet(`Use the ${o} here`, 'sentence', 'terms');
  assert.equal(catches('Two auton paths', 'terms')[0].suggestion, 'auto (or autonomous)');
  assert.equal(catches('Two autons', 'terms')[0].suggestion, 'autos');
  assert.equal(catches('Both control hubs', 'terms')[0].suggestion, 'Control Hubs');
});

test('word lists: spelling.json maps British to different American words, with no US spellings or -ise false friends', () => {
  const words = spelling.words;
  assert.ok(Object.keys(words).length >= 150);
  for (const [gb, us] of Object.entries(words)) {
    assert.equal(gb, gb.toLowerCase(), gb);
    assert.notEqual(gb, us, gb);
    assert.match(gb, /^[a-z]+$/, gb);
  }
  for (const usWord of ['exercise', 'promise', 'noise', 'analyses', 'practice', 'license', 'program', 'dialog', 'color', 'toward', 'advise', 'revise', 'surprise', 'otherwise']) assert.ok(!(usWord in words), usWord);
  // The plan's list (§2.2) is all present.
  for (const w of 'colour behaviour centre metre litre favour honour labour neighbour grey cancelled cancelling labelled labelling travelled modelling signalled catalogue dialogue analyse organise recognise initialise normalise optimise prioritise minimise maximise customise synchronise licence defence offence practise programme whilst amongst towards judgement aluminium tyre kerb mould plough sceptical artefact fulfil enrol learnt spelt dreamt'.split(' ')) assert.ok(w in words, w);
});

test('word lists: terms.json patterns compile, canonical forms match their own pattern, and proper nouns are unique', () => {
  for (const t of terms.terms) {
    const re = new RegExp(`^(?:${t.pattern})$`, 'i');
    assert.equal(new RegExp(`${t.pattern}|`).exec('').length, 1, `${t.pattern} must have no capture groups`);
    if (t.suggest) continue; // a replacement (auton -> auto), not a spelling of the canonical form
    assert.match(t.canonical, re, t.canonical);
    if (t.plural) assert.match(t.plural, re, t.plural);
  }
  assert.equal(new Set(terms.properNouns).size, terms.properNouns.length);
  assert.ok(DEFAULT_PROPER_NOUNS.includes('Control Hub') && DEFAULT_PROPER_NOUNS.includes('OpMode'));
  assert.ok(!DEFAULT_PROPER_NOUNS.includes('auto'));
});

test('the rules have no file system access and no TypeScript dependency', () => {
  const src = readFileSync(new URL('../../scripts/copy-lint/rules.mjs', import.meta.url), 'utf8');
  for (const banned of ["'node:fs'", "'fs'", 'readFile', 'require(', "from 'typescript'", 'process.']) assert.ok(!src.includes(banned), banned);
});

test('speed: 20,000 checks of mixed text run well under the 5 s lint budget', () => {
  const samples = [...REAL_CATCHES, ...REAL_CLEAN];
  // CPU time of this process, not wall time: npm test runs every test file at once, and on a loaded machine the
  // wall time of this loop grew from 0.8 s to 3.3 s while its CPU time stayed the same.
  const t0 = process.cpuUsage();
  for (let i = 0; i < 20000; i++) {
    const s = samples[i % samples.length];
    check(s.text, s.kind);
  }
  const { user, system } = process.cpuUsage(t0);
  const ms = (user + system) / 1000;
  assert.ok(ms < 4000, `${ms.toFixed(0)} ms of CPU time`);
});
