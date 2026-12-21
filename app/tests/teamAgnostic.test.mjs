// Kinetic must work for any FTC team, so the repo carries no one team's data. Team 38063 appears only in the worked
// example docs/examples/team-38063.md (and in neutral links to it, and in guard tests that forbid its data). This test
// reads every tracked and untracked (not ignored) text file in the repo and fails on team numbers, the team repo and
// branch, team class, OpMode, group, route, and device names, and the team's measured numbers. The 2026-27 season
// (BIOBUZZ: field, tags, FLOWER/HIVE/GARDEN, season presets) is generic and is not flagged.
// Run: npm test   (or: node --test tests/teamAgnostic.test.mjs from app/)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('../..', import.meta.url));

// Files skipped whole: the worked example itself, this test (its samples name team data on purpose), and the starter
// template's target map, copied verbatim by template:pack (its Intake.servoLeft and Intake.servoRight targets are the
// template's own generic names).
const ALLOW_FILES = [
  'docs/examples/team-38063.md',
  'app/tests/teamAgnostic.test.mjs',
  'robot/sim/assets/template/kinetic/kinetic.template.json',
];

// Guard tests that name team data to forbid it. Only their guard lines are skipped, so team data added anywhere
// else in them is still caught.
const GUARD_FILES = [
  'app/tests/mechanisms/codegenNames.test.mjs',
  'app/tests/roles.test.mjs',
  'app/tests/slotHelp.test.mjs',
  'app/tests/diag/healthWiring.test.mjs',
  'app/tests/diag/testerCard.test.mjs',
  'app/tests/hardwareChecks.test.mjs',
  'app/tests/hardwareQuickWins.test.mjs',
  'app/tests/servoRange.test.mjs',
];
const GUARD_LINE = /doesNotMatch|assert\.ok\(\s*!|TEAM_TOKENS|hits\.push\(/;

// Spans removed from each line before matching, in any file, so links to the worked example stay legal.
const ALLOW_SPANS = [
  /\[Example: team 38063's robot\]\([^)\s]*team-38063\.md(?:#[^)\s]*)?\)/g,
  /(?:\.\.?\/)?(?:docs\/)?examples\/team-38063\.md/g,
];

// The team's measured numbers (robot extents, footprint, camera mount, start pose, launcher, and intake).
const NUMBERS = [
  '9.744', '8.031', '8.892', '8.229', '8.996', '3.655', '3.605', '17.62', '17.625', '17.784', '17.785', '17.775',
  '9.77', '5.975', '4.363', '14.15', '5.381', '2.657', '6.142', '2.795',
];
const NUMBER_RE = new RegExp(`(?<![\\d.])(?:${NUMBERS.map((n) => n.replace('.', '\\.')).join('|')})(?!\\d)`);

// Generated or recorded data, where these numbers turn up by chance; the measurement check skips them.
const NUMBER_SKIP = [
  /^app\/tests\/fixtures\/(?:characterize|drive|logs)\//,
  /^robot\/test\/fixtures\/(?:auto|vision)\//,
  /(?:^|\/)package-lock\.json$/,
];

const PATTERNS = [
  ['team number', /\b(?:38063|18233)\b/],
  ['team repo or branch', /FTC_2026_2027_Team\d+|better-positioning|limelight-field-centric/],
  ['team network name', /Brianjd/i],
  [
    'team class',
    /\b(?:BioBuzzConstants|BioBuzzRobot|AutoRoutePicker|PedroDrive|DashboardHooks|DashboardSetup|RouteMenuNames|ShooterTuner|RobotCheckOpMode|ManualTeleOp|LimelightDiagnostic|PinpointLive|SelfTipRoutes|PartnerTipRoutes|StartShortcuts|AutoAimSettings|KineticVersionTest|CHECKED_KINETIC_VERSION)\b/,
  ],
  [
    'team OpMode',
    /Auto Route Picker|Pinpoint Live|Pedro Pose Live|Shooter Tuner|Limelight Diagnostic|Manual TeleOp|00 Robot Check|Gate Servo Setup|PedroPathingAuto_(?:Forward|Strafe)/,
  ],
  ['team OpMode group', /["'](?:0 Competition|1 Start here|2 Autonomous|3 Backup|AutoShoot)["']/],
  ['team route id', /\b(?:self|partner)_[a-z]+(?:_[a-z0-9]+)+\b/],
  ['team route title', /\bSelf anchor\b/i],
  ['team device name', /\b(?:servoLeft|servoRight|intakeMotor)\b/],
  ['team measurement', NUMBER_RE],
];

const BINARY_EXT =
  /\.(?:png|jpe?g|gif|ico|icns|webp|glb|stl|step|stp|jar|class|zip|gz|ttf|otf|woff2?|pdf|wav|mp3|ogg|mp4)$/i;

const SKIP_DIRS = /^(?:node_modules|\.git|app\/dist[^/]*|app\/release|robot\/[^/]+\/out|robot\/sim\/data)$|(?:^|\/)(?:node_modules|kinetic-sim-data)$/;

function walk(dir, rel, out) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) {
      if (!SKIP_DIRS.test(r)) walk(join(dir, e.name), r, out);
    } else if (e.isFile()) {
      out.push(r);
    }
  }
  return out;
}

// Tracked files plus untracked files that are not ignored, so a new file in a lane counts too.
function repoFiles() {
  const r = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd: REPO,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  if (r.status === 0 && r.stdout) return [...new Set(r.stdout.split('\0').filter(Boolean))];
  return walk(REPO, '', []);
}

function stripAllowed(line) {
  let s = line;
  for (const re of ALLOW_SPANS) s = s.replace(re, '');
  return s;
}

function lineHits(line) {
  const s = stripAllowed(line);
  return PATTERNS.filter(([, re]) => re.test(s)).map(([label]) => label);
}

function scan() {
  const hits = [];
  for (const path of repoFiles()) {
    if (ALLOW_FILES.includes(path) || BINARY_EXT.test(path)) continue;
    const full = join(REPO, path);
    if (!existsSync(full)) continue; // deleted in the working tree but still in the index
    let buf;
    try {
      buf = readFileSync(full);
    } catch {
      continue;
    }
    if (buf.includes(0)) continue;
    const skipNumbers = NUMBER_SKIP.some((re) => re.test(path));
    const guardFile = GUARD_FILES.includes(path);
    const lines = buf.toString('utf8').split(/\r?\n/);
    lines.forEach((line, i) => {
      if (guardFile && GUARD_LINE.test(line)) return;
      const s = stripAllowed(line);
      for (const [label, re] of PATTERNS) {
        if (label === 'team measurement' && skipNumbers) continue;
        if (re.test(s)) hits.push(`${path}:${i + 1} [${label}] ${line.trim().slice(0, 120)}`);
      }
    });
  }
  return hits;
}

test('no team-specific data outside the worked example', () => {
  const hits = scan();
  assert.deepEqual(hits, []);
});

test('the allow-list stays honest', () => {
  for (const f of [...ALLOW_FILES, ...GUARD_FILES]) assert.ok(existsSync(join(REPO, f)), `${f} exists`);
  for (const f of GUARD_FILES) {
    assert.match(readFileSync(join(REPO, f), 'utf8'), GUARD_LINE, `${f} is a guard test`);
  }
  // A guard file's other lines are still scanned.
  assert.ok(!GUARD_LINE.test('const ROUTE = "self_anchor_shoot_park";'));
});

test('the patterns catch and pass the right samples', () => {
  for (const s of [
    'new OpModeInfo("Manual TeleOp", "0 Competition"',
    'new OpModeInfo("Gate Servo Setup", "3 Backup"',
    '"intakeMotor"',
    'HW/intakeMotor/current',
    'CAMERA_FORWARD_IN = -3.655;',
    'CAMERA_HEIGHT_IN = 14.15;',
    'LAUNCH_X_IN = 5.381;',
    'INTAKE_IN = 2.795;',
    '"self_leave_park"',
    'self_rear_bank_hide',
    'partner_safe_rear_wall_b6',
    'Route Self anchor, shoot, park',
  ]) {
    assert.ok(lineHits(s).length > 0, `flags ${s}`);
  }
  for (const s of [
    "[Example: team 38063's robot](examples/team-38063.md)",
    '84.91344438063156',
    '"feeder"',
    'ftc-2026-biobuzz',
    'shoot_and_park',
    'self_test',
    '214.15',
  ]) {
    assert.deepEqual(lineHits(s), [], `passes ${s}`);
  }
});
