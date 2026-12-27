// The content of the generated Setup, Autonomous, TeleOp, and Testing tabs as data (default tabs 2, user 2026-12-18;
// plans/default-tabs-2/layout.json).  Every tab is a fixed arrangement on one 24 x 13 grid of 64 px cells
// (DEFAULT_GRID), designed for the dashboard area of a 1920 x 1080 window; Fit to window scales it to any window.
// Every tab uses the same column lines (x = 0, 10, 17, 24), every column ends on row 13, and a card that is on two
// tabs keeps its rectangle (OpMode on Setup and Testing; Field, Match time, Game piece, Target in view, and Heading on
// Autonomous and TeleOp).  Each card is a slot with a stable id (saved as `config.slot`).  A card that reads topics
// saves its keys empty and carries role binds (`roles`), so it finds its data on any team's robot by what the data
// means; kind- and store-based cards (OpMode, Alerts, Camera, Robot inputs, and so on) need no binds.
//
// Pure (no React, no store, no DOM), so tests/layoutPack.test.mjs runs it in node: keep the imports relative, with
// the .ts suffix, and type-only.  It cannot import the widget registry, so CARD_MIN repeats each widget's minSize.
import type { SlotDef, SlotRoleBind, TabDef } from './layoutPack.ts';

/** The design grid of the default tabs, in 64 px cells: every tab fills it exactly. */
export const DEFAULT_GRID = { cols: 24, rows: 13 } as const;

/**
 * The minimum size (w x h, 64 px units) of every widget type the default tabs use, Tuning included: equal to that
 * definition's `minSize`.  Every default card is at least this large (tests/layoutPack.test.mjs).
 */
export const CARD_MIN: Readonly<Record<string, { readonly w: number; readonly h: number }>> = {
  'opmode-control': { w: 4, h: 2 },
  field: { w: 3, h: 3 },
  mecanum: { w: 3, h: 3 },
  graph: { w: 3, h: 3 },
  alerts: { w: 3, h: 2 },
  log: { w: 3, h: 2 },
  telemetry: { w: 3, h: 2 },
  chooserGroup: { w: 3, h: 2 },
  gauge: { w: 2, h: 2 },
  gyro: { w: 2, h: 2 },
  voltage: { w: 2, h: 2 },
  battery: { w: 2, h: 2 },
  'boolean-box': { w: 2, h: 2 },
  'match-timer': { w: 2, h: 2 },
  camera: { w: 2, h: 2 },
  'robot-status': { w: 3, h: 3 },
  readouts: { w: 3, h: 2 },
  'input-group': { w: 3, h: 2 },
  mechanisms: { w: 3, h: 3 },
  'robot-speed': { w: 3, h: 3 },
  tunableList: { w: 4, h: 3 },
  pidTuner: { w: 4, h: 4 },
  flywheelTuner: { w: 4, h: 4 },
  shotTable: { w: 4, h: 4 },
  limelight: { w: 3, h: 3 },
  driveMode: { w: 3, h: 2 },
};

/**
 * Battery thresholds in volts: the values of BATTERY_WARN and BATTERY_LOW in robot/selectors.ts, which imports the
 * robot store and so cannot be imported here.  tests/layoutPack.test.mjs checks that they still match.
 */
export const BATTERY_WARN_V = 12.6;
export const BATTERY_LOW_V = 12;

type Rect = Pick<SlotDef, 'x' | 'y' | 'w' | 'h'>;
const at = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });

// ------------------------------------------------------------------------------------------------ shared cards

const bindTopic = (bind: SlotRoleBind['bind']): SlotRoleBind[] => [{ key: 'topic', bind }];

/**
 * The Battery card: the volts with a Good, Low, or Replace word over a bar on the widget's own scale that turns amber
 * and then red as the battery runs down, and the last 5 minutes as a trend when the card is tall enough (BatteryWidget.tsx
 * BATTERY_TREND_MIN_H).
 */
const batteryBar = (slot: string, r: Rect): SlotDef => ({
  slot,
  type: 'battery',
  title: 'Battery',
  config: { topic: '', units: 'V', precision: 2, warnBelow: BATTERY_WARN_V, errBelow: BATTERY_LOW_V },
  roles: bindTopic('battery'),
  ...r,
});

const gamePieceBox = (slot: string, r: Rect): SlotDef => ({
  slot,
  type: 'boolean-box',
  title: 'Game piece',
  config: { topic: '', trueText: 'LOADED', falseText: 'EMPTY' },
  roles: bindTopic('gamePiece'),
  ...r,
});

const visionBox = (slot: string, r: Rect): SlotDef => ({
  slot,
  type: 'boolean-box',
  title: 'Target in view',
  config: { topic: '', trueText: 'TARGET', falseText: 'NO TARGET' },
  roles: bindTopic('vision'),
  ...r,
});

const headingDial = (slot: string, r: Rect): SlotDef => ({
  slot,
  type: 'gyro',
  title: 'Heading',
  config: { topic: '', units: 'deg', ccwPositive: true },
  roles: bindTopic('heading'),
  ...r,
});

const opModeCard = (slot: string, r: Rect): SlotDef => ({ slot, type: 'opmode-control', title: 'OpMode', ...r });

const fieldCard = (slot: string, r: Rect): SlotDef => ({
  slot,
  type: 'field',
  title: 'Field',
  // The field finds the robot's main pose by itself, so it needs no binds.  The tools stay
  // behind the card's Edit chip, also in run mode, like a new card's (NEW_FIELD_TOOLS).  The slot config is applied over the widget's defaultConfig (defaultLayout.ts build).
  config: { tools: 'edit' },
  ...r,
});

// ------------------------------------------------------------------------------------------------ Setup

/**
 * Opens while no OpMode runs: the robot's health on the left, the OpMode and its choices in the middle, and the
 * sensors and the log on the right.
 */
export const SETUP_TAB: TabDef = {
  name: 'Setup',
  mode: 'disabled',
  columns: [
    {
      id: 'Robot',
      slots: [
        {
          slot: 'setup.status',
          type: 'robot-status',
          title: 'Robot status',
          config: {
            items: [
              { row: 'status', topic: '' },
              { row: 'statusLevel', topic: '' },
              { row: 'loopTime', topic: '' },
            ],
          },
          roles: [
            { key: 'items.0.topic', bind: 'status', role: 'status', optional: true },
            { key: 'items.1.topic', bind: 'status', role: 'statusLevel', optional: true },
            { key: 'items.2.topic', bind: 'loopTime', optional: true },
          ],
          ...at(0, 0, 10, 5),
        },
        batteryBar('setup.battery', at(0, 5, 5, 4)),
        {
          slot: 'setup.loopTime',
          type: 'gauge',
          title: 'Loop time',
          // No good or bad colors: a loop time depends on the robot (DIAGNOSTICS G10).
          config: { topic: '', min: 0, max: 50, units: 'ms', precision: 1, scale: 'nice' },
          roles: bindTopic('loopTime'),
          ...at(5, 5, 5, 4),
        },
        { slot: 'setup.alerts', type: 'alerts', title: 'Alerts', ...at(0, 9, 10, 4) },
      ],
    },
    {
      id: 'Run',
      slots: [
        opModeCard('setup.opMode', at(10, 0, 7, 3)),
        // Every chooser the robot sends, whatever its name.
        { slot: 'setup.choices', type: 'chooserGroup', title: 'Auto choices', config: { topics: null }, ...at(10, 3, 7, 5) },
        { slot: 'setup.actions', type: 'input-group', title: 'Robot buttons', config: { kinds: ['button', 'toggle'], topics: null }, ...at(10, 8, 7, 5) },
      ],
    },
    {
      id: 'Sensors',
      slots: [
        // The camera card lists the robot's cameras (hello.cameras) by itself.
        { slot: 'setup.camera', type: 'camera', title: 'Camera', ...at(17, 0, 7, 5) },
        {
          slot: 'setup.readouts',
          type: 'readouts',
          title: 'Readouts',
          // No Status row: Robot status shows it.
          config: {
            items: [
              { label: 'Heading', topic: '', format: 'number', units: 'deg', precision: 1 },
              { label: 'Position', topic: '', format: 'pose' },
              { label: 'Tags seen', topic: '', format: 'number', precision: 0 },
              { label: 'Game piece', topic: '', format: 'bool', trueText: 'Loaded', falseText: 'Empty' },
              { label: 'Target in view', topic: '', format: 'bool', trueText: 'Yes', falseText: 'No' },
            ],
          },
          roles: [
            { key: 'items.0.topic', bind: 'heading', optional: true },
            { key: 'items.1.topic', bind: 'position', optional: true },
            { key: 'items.2.topic', bind: 'tagCount', optional: true },
            { key: 'items.3.topic', bind: 'gamePiece', optional: true },
            { key: 'items.4.topic', bind: 'vision', optional: true },
          ],
          ...at(17, 5, 7, 4),
        },
        { slot: 'setup.log', type: 'log', title: 'Robot log', ...at(17, 9, 7, 4) },
      ],
    },
  ],
};

// ------------------------------------------------------------------------------------------------ Autonomous

/**
 * Opens when autonomous starts: the field and the match time on the left, then the quick checks, how the robot moves,
 * the camera, and telemetry.  The connection bar shows the OpMode and Stop, so the tab has no OpMode card.
 */
export const AUTO_TAB: TabDef = {
  name: 'Autonomous',
  mode: 'auto',
  columns: [
    {
      id: 'Field',
      slots: [fieldCard('auto.field', at(0, 0, 10, 11)), { slot: 'auto.timer', type: 'match-timer', title: 'Match time', config: { period: 'auto' }, ...at(0, 11, 10, 2) }],
    },
    {
      id: 'Details',
      slots: [
        gamePieceBox('auto.gamePiece', at(10, 0, 7, 2)),
        visionBox('auto.vision', at(17, 0, 7, 2)),
        headingDial('auto.heading', at(10, 2, 7, 5)),
        { slot: 'auto.speed', type: 'robot-speed', title: 'Speed', config: { topic: '' }, roles: bindTopic('speed'), ...at(17, 2, 7, 5) },
        { slot: 'auto.camera', type: 'camera', title: 'Camera', ...at(10, 7, 7, 6) },
        { slot: 'auto.telemetry', type: 'telemetry', title: 'Telemetry', ...at(17, 7, 7, 6) },
      ],
    },
  ],
};

// ------------------------------------------------------------------------------------------------ TeleOp

/**
 * Opens when TeleOp starts: the field, the match time, and the quick checks where Autonomous has them, then the
 * battery, the drive mode, the drive, and the mechanisms.
 */
export const TELEOP_TAB: TabDef = {
  name: 'TeleOp',
  mode: 'teleop',
  columns: [
    {
      id: 'Field',
      slots: [fieldCard('teleop.field', at(0, 0, 10, 11)), { slot: 'teleop.timer', type: 'match-timer', title: 'Match time', config: { period: 'teleop' }, ...at(0, 11, 10, 2) }],
    },
    {
      id: 'Details',
      slots: [
        gamePieceBox('teleop.gamePiece', at(10, 0, 7, 2)),
        visionBox('teleop.vision', at(17, 0, 7, 2)),
        headingDial('teleop.heading', at(10, 2, 7, 5)),
        // 5 rows: the bar and the 5-minute trend under it.
        batteryBar('teleop.battery', at(17, 2, 7, 5)),
        // Field-centric or robot-centric, and Reset heading (Kinetic.driveMode, found by role driveMode), over the drive.
        { slot: 'teleop.driveMode', type: 'driveMode', title: 'Drive mode', ...at(10, 7, 7, 2) },
        // The drive card finds the wheels by role (wheelPower and meta.wheel), then by device names, and draws a
        // two-sided drive too, so one card fits every robot.
        { slot: 'teleop.drive', type: 'mecanum', title: 'Drive', ...at(10, 9, 7, 4) },
        // Every mechanism group the robot sends.
        { slot: 'teleop.mechanisms', type: 'mechanisms', title: 'Mechanisms', config: { groups: null, scale: 'nice' }, ...at(17, 7, 7, 6) },
      ],
    },
  ],
};

// ------------------------------------------------------------------------------------------------ Testing

/** The Testing tab's graph area (0, 0, 10 x 8): Target vs. actual, or it and one more mechanism group's graph. */
export const TESTING_GRAPH_AREA = at(0, 0, 10, 8);

/** Opens in test OpModes: watch a mechanism follow its target while running commands, setpoints, and tunables. */
export const TESTING_TAB: TabDef = {
  name: 'Testing',
  mode: 'testing',
  columns: [
    {
      id: 'Watch',
      slots: [
        {
          slot: 'testing.graph',
          type: 'graph',
          title: 'Target vs. actual',
          // The setpoint line is dashed and stepped, like the per-mechanism Testing graphs: a cue that is not color
          // alone, and a target that jumps draws as a staircase.
          config: { series: [{ topic: '', dashed: true, stepped: true }, { topic: '' }], windowSec: 10 },
          // The measured line picks the first mechanism group; the target line follows it into the same group and is
          // left out when that group has no setpoint.
          roles: [
            { key: 'series.1.topic', bind: 'mechanism', role: 'measured', group: '$first' },
            { key: 'series.0.topic', bind: 'mechanism', role: 'setpoint', sameGroupAs: 'series.1.topic', optional: true },
          ],
          ...TESTING_GRAPH_AREA,
        },
        { slot: 'testing.telemetry', type: 'telemetry', title: 'Telemetry', ...at(0, 8, 5, 5) },
        { slot: 'testing.log', type: 'log', title: 'Robot log', ...at(5, 8, 5, 5) },
      ],
    },
    {
      id: 'Run',
      slots: [
        opModeCard('testing.opMode', at(10, 0, 7, 3)),
        { slot: 'testing.commands', type: 'input-group', title: 'Commands', config: { kinds: ['button'], topics: null }, ...at(10, 3, 7, 3) },
        {
          slot: 'testing.sliders',
          type: 'input-group',
          title: 'Setpoints',
          config: { kinds: ['number'], topics: null, tunableRoles: ['setpoint'] },
          ...at(10, 6, 7, 7),
        },
      ],
    },
    { id: 'Tune', slots: [{ slot: 'testing.tunables', type: 'tunableList', title: 'Tunables', ...at(17, 0, 7, 13) }] },
  ],
};

/** The slot tabs, in tab-bar order.  Tuning is feature-driven in defaultLayout.ts, on the same grid. */
export const DEFAULT_TAB_DEFS: readonly TabDef[] = [SETUP_TAB, AUTO_TAB, TELEOP_TAB, TESTING_TAB];

/** Every slot of the default tabs by id (for "Use automatic", coverage, and the help copy). */
export function slotDef(slot: string): SlotDef | undefined {
  for (const tab of DEFAULT_TAB_DEFS) for (const c of tab.columns) for (const s of c.slots) if (s.slot === slot) return s;
  return undefined;
}

/** Every slot id of the default tabs, in tab, column, and card order. */
export function allSlotIds(): string[] {
  return DEFAULT_TAB_DEFS.flatMap((t) => t.columns.flatMap((c) => c.slots.map((s) => s.slot)));
}

/**
 * The cards a driver needs without scrolling, the most important one first.  In a window that is too small for the
 * whole tab, Grid.tsx shows them in the first screen (layoutGeometry.showFirst).
 */
export const FIRST_SLOTS: readonly string[] = ['auto.timer', 'teleop.timer', 'teleop.battery', 'setup.opMode', 'setup.battery'];

/** Whether a card is still at the default place and size of its slot, on a grid of `cell` px (as placeSpec maps it). */
export function atSlotPlace(slot: unknown, r: Rect, cell: number): boolean {
  const s = typeof slot === 'string' ? slotDef(slot) : undefined;
  if (!s) return false;
  const c = (n: number) => Math.round((n * 64) / cell);
  return r.x === c(s.x) && r.y === c(s.y) && r.x + r.w === c(s.x + s.w) && r.y + r.h === c(s.y + s.h);
}
