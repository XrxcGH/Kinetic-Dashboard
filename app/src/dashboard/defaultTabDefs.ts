// The content of the generated Setup, Autonomous, TeleOp, and Testing tabs as data (DEFAULT-TABS-SPEC §4), for
// packTab() in layoutPack.ts.  Each card is a slot with a stable id (saved as `config.slot`).  A card that reads
// topics saves its keys empty and carries role binds (`roles`), so it finds its data on any team's robot by what the
// data means; kind- and store-based cards (OpMode, Alerts, Camera, Robot inputs, and so on) need no binds.
//
// Pure (no React, no store, no DOM), so tests/layoutPack.test.mjs runs it in node: keep the imports relative, with
// the .ts suffix, and type-only.  It cannot import the widget registry, so CARD_MIN repeats each widget's minSize.
import type { ColumnDef, SlotDef, SlotRoleBind, TabDef } from './layoutPack.ts';

/**
 * The minimum size (w x h, 64 px units) of every widget type the default tabs use: equal to that definition's
 * `minSize`.  Every slot's `minH` and its column's `minW` are at least these (tests/layoutPack.test.mjs).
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
};

/**
 * Battery thresholds in volts: the values of BATTERY_WARN and BATTERY_LOW in robot/selectors.ts, which imports the
 * robot store and so cannot be imported here.  tests/layoutPack.test.mjs checks that they still match.
 */
export const BATTERY_WARN_V = 12.6;
export const BATTERY_LOW_V = 12;

// ------------------------------------------------------------------------------------------------ shared cards

const bindTopic = (bind: SlotRoleBind['bind']): SlotRoleBind[] => [{ key: 'topic', bind }];

/**
 * The Battery card: the volts with a Good, Low, or Replace word over a 4-13 V bar that turns amber and then red as the
 * battery runs down, and the last 5 minutes as a trend when the card is tall enough (graphs.tsx BATTERY_TREND_MIN_H).
 */
const batteryBar = (slot: string, minH: number, prefH: number, priority: SlotDef['priority'], dropped: SlotDef['dropped']): SlotDef => ({
  slot,
  type: 'battery',
  title: 'Battery',
  config: { topic: '', min: 4, max: 13, units: 'V', precision: 2, warnBelow: BATTERY_WARN_V, errBelow: BATTERY_LOW_V },
  roles: bindTopic('battery'),
  minH,
  prefH,
  priority,
  dropped,
});

const gamePieceBox = (slot: string, priority: SlotDef['priority']): SlotDef => ({
  slot,
  type: 'boolean-box',
  title: 'Game piece',
  config: { topic: '', trueText: 'LOADED', falseText: 'EMPTY' },
  roles: bindTopic('gamePiece'),
  minH: 2,
  prefH: 2,
  priority,
  dropped: 'below',
});

const visionBox = (slot: string, priority: SlotDef['priority']): SlotDef => ({
  slot,
  type: 'boolean-box',
  title: 'Target in view',
  config: { topic: '', trueText: 'TARGET', falseText: 'NO TARGET' },
  roles: bindTopic('vision'),
  minH: 2,
  prefH: 2,
  priority,
  dropped: 'below',
});

const headingDial = (slot: string, priority: SlotDef['priority'], dropped: SlotDef['dropped']): SlotDef => ({
  slot,
  type: 'gyro',
  title: 'Heading',
  config: { topic: '', units: 'deg', ccwPositive: true },
  roles: bindTopic('heading'),
  minH: 3,
  prefH: 4,
  priority,
  dropped,
});

const opModeCard = (slot: string, priority: SlotDef['priority']): SlotDef => ({
  slot,
  type: 'opmode-control',
  title: 'OpMode',
  minH: 3,
  prefH: 3,
  priority,
  dropped: 'below',
});

const fieldCard = (slot: string): SlotDef => ({
  slot,
  type: 'field',
  title: 'Field',
  // The field finds the robot's main pose by itself (VISION V3), so it needs no binds.  The default tabs keep the
  // tools in run mode (1.9.1 audit B1); a new card from the gallery starts as While unlocked (NEW_FIELD_TOOLS).  The
  // slot config is applied over the widget's defaultConfig (defaultLayout.ts build).
  config: { tools: 'always' },
  minH: 4,
  prefH: 9,
  maxH: 'colW+1',
  priority: 0,
  dropped: 'below',
});

const col = (id: string, minW: number, prefW: number, maxW: number, priority: ColumnDef['priority'], slots: SlotDef[], fill?: true): ColumnDef =>
  fill ? { id, minW, prefW, maxW, priority, fill, slots } : { id, minW, prefW, maxW, priority, slots };

// ------------------------------------------------------------------------------------------------ Setup (§4.1)

/** Opens while no OpMode runs: the robot's state, the OpMode and its choices, the sensors, and the log. */
export const SETUP_TAB: TabDef = {
  name: 'Setup',
  mode: 'disabled',
  columns: [
    col('Robot', 4, 5, 5, 1, [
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
        minH: 3,
        prefH: 4,
        fill: true,
        priority: 0,
        dropped: 'below',
      },
      batteryBar('setup.battery', 2, 2, 0, 'below'),
      { slot: 'setup.alerts', type: 'alerts', title: 'Alerts', minH: 2, prefH: 3, priority: 3, dropped: 'below' },
    ]),
    col('Run', 4, 4, 5, 1, [
      opModeCard('setup.opMode', 0),
      {
        slot: 'setup.actions',
        type: 'input-group',
        title: 'Robot buttons',
        config: { kinds: ['button', 'toggle'], topics: null },
        minH: 2,
        prefH: 3,
        priority: 0,
        dropped: 'below',
      },
      {
        slot: 'setup.choices',
        type: 'chooserGroup',
        title: 'Auto choices',
        // Every chooser the robot sends, whatever its name.
        config: { topics: null },
        minH: 2,
        prefH: 3,
        fill: true,
        priority: 2,
        dropped: 'below',
      },
    ]),
    col(
      'Sensors',
      3,
      4,
      6,
      1,
      [
        {
          slot: 'setup.readouts',
          type: 'readouts',
          title: 'Readouts',
          config: {
            items: [
              { label: 'Status', topic: '', format: 'text' },
              { label: 'Heading', topic: '', format: 'number', units: 'deg', precision: 1 },
              { label: 'Position', topic: '', format: 'pose' },
              { label: 'Tags seen', topic: '', format: 'number', precision: 0 },
              { label: 'Game piece', topic: '', format: 'bool', trueText: 'Loaded', falseText: 'Empty' },
              { label: 'Target in view', topic: '', format: 'bool', trueText: 'Yes', falseText: 'No' },
            ],
          },
          roles: [
            { key: 'items.0.topic', bind: 'status', role: 'status', optional: true },
            { key: 'items.1.topic', bind: 'heading', optional: true },
            { key: 'items.2.topic', bind: 'position', optional: true },
            { key: 'items.3.topic', bind: 'tagCount', optional: true },
            { key: 'items.4.topic', bind: 'gamePiece', optional: true },
            { key: 'items.5.topic', bind: 'vision', optional: true },
          ],
          minH: 2,
          prefH: 4,
          priority: 0,
          dropped: 'below',
        },
        {
          slot: 'setup.loopTime',
          type: 'gauge',
          title: 'Loop time',
          // No good or bad colors: a loop time depends on the robot (DIAGNOSTICS G10).
          config: { topic: '', min: 0, max: 50, units: 'ms', precision: 1, scale: 'nice' },
          roles: bindTopic('loopTime'),
          minH: 2,
          prefH: 3,
          priority: 0,
          dropped: 'below',
        },
        // The camera card lists the robot's cameras (hello.cameras) by itself.
        { slot: 'setup.camera', type: 'camera', title: 'Camera', minH: 3, prefH: 5, fill: true, priority: 0, dropped: 'below' },
      ],
      true,
    ),
    col('Log', 3, 4, 6, 3, [{ slot: 'setup.log', type: 'log', title: 'Robot log', minH: 2, prefH: 4, fill: true, priority: 3, dropped: 'omit' }]),
  ],
};

// ------------------------------------------------------------------------------------------------ Autonomous (§4.2)

/** Opens when autonomous starts: the field, the match, how the robot moves, and the run. */
export const AUTO_TAB: TabDef = {
  name: 'Autonomous',
  mode: 'auto',
  columns: [
    col('Field', 4, 6, 9, 1, [
      fieldCard('auto.field'),
      { slot: 'auto.alerts', type: 'alerts', title: 'Alerts', minH: 2, prefH: 2, fill: true, priority: 3, dropped: 'omit' },
    ]),
    col('Match', 3, 4, 4, 1, [
      { slot: 'auto.timer', type: 'match-timer', title: 'Match time', minH: 2, prefH: 3, fill: true, priority: 1, dropped: 'below' },
      gamePieceBox('auto.gamePiece', 0),
      visionBox('auto.vision', 0),
      batteryBar('auto.battery', 2, 2, 3, 'omit'),
    ]),
    col('Motion', 3, 3, 4, 1, [
      headingDial('auto.heading', 0, 'below'),
      {
        slot: 'auto.speed',
        type: 'robot-speed',
        title: 'Speed',
        config: { topic: '' },
        roles: bindTopic('speed'),
        minH: 3,
        prefH: 4,
        fill: true,
        priority: 0,
        dropped: 'below',
      },
      {
        slot: 'auto.readouts',
        type: 'readouts',
        title: 'Position',
        config: {
          items: [
            { label: 'Position', topic: '', format: 'pose' },
            { label: 'Tags seen', topic: '', format: 'number', precision: 0 },
          ],
        },
        roles: [
          { key: 'items.0.topic', bind: 'position', optional: true },
          { key: 'items.1.topic', bind: 'tagCount', optional: true },
        ],
        minH: 3,
        prefH: 3,
        priority: 3,
        dropped: 'omit',
      },
    ]),
    col(
      'Run',
      4,
      5,
      6,
      2,
      [
        opModeCard('auto.opMode', 1),
        { slot: 'auto.camera', type: 'camera', title: 'Camera', minH: 3, prefH: 4, priority: 2, dropped: 'below' },
        { slot: 'auto.telemetry', type: 'telemetry', title: 'Telemetry', minH: 2, prefH: 4, fill: true, priority: 3, dropped: 'below' },
      ],
      true,
    ),
  ],
};

// ------------------------------------------------------------------------------------------------ TeleOp (§4.3)

/** Opens when TeleOp starts: quick checks, the field, the drive, and tick-scale gauges. */
export const TELEOP_TAB: TabDef = {
  name: 'TeleOp',
  mode: 'teleop',
  columns: [
    col('Checks', 3, 4, 4, 2, [
      gamePieceBox('teleop.gamePiece', 1),
      visionBox('teleop.vision', 2),
      { slot: 'teleop.alerts', type: 'alerts', title: 'Alerts', minH: 2, prefH: 3, fill: true, priority: 3, dropped: 'omit' },
    ]),
    col('Field', 4, 6, 8, 1, [
      fieldCard('teleop.field'),
      { slot: 'teleop.timer', type: 'match-timer', title: 'Match time', minH: 2, prefH: 2, fill: true, priority: 1, dropped: 'below' },
    ]),
    col('Drive', 3, 4, 5, 1, [
      // The drive card finds the wheels by role (wheelPower and meta.wheel), then by device names (§6.9).
      { slot: 'teleop.drive', type: 'mecanum', title: 'Drive', minH: 3, prefH: 5, fill: true, priority: 0, dropped: 'below' },
      headingDial('teleop.heading', 3, 'omit'),
    ]),
    col(
      'Gauges',
      3,
      4,
      5,
      1,
      [
        // The same Battery card as the other tabs; 3 rows or more, so it shows the trend under the bar.
        batteryBar('teleop.battery', 3, 4, 0, 'below'),
        {
          slot: 'teleop.mechanisms',
          type: 'mechanisms',
          title: 'Mechanisms',
          // Every mechanism group the robot sends.
          config: { groups: null, scale: 'nice' },
          minH: 3,
          prefH: 4,
          fill: true,
          priority: 0,
          dropped: 'below',
        },
      ],
      true,
    ),
  ],
};

// ------------------------------------------------------------------------------------------------ Testing (§4.4)

/** Opens in test OpModes: run the robot, change tunables, and watch a mechanism follow its target. */
export const TESTING_TAB: TabDef = {
  name: 'Testing',
  mode: 'testing',
  columns: [
    col('Run', 4, 4, 5, 1, [
      opModeCard('testing.opMode', 1),
      {
        slot: 'testing.commands',
        type: 'input-group',
        title: 'Commands',
        config: { kinds: ['button'], topics: null },
        minH: 2,
        prefH: 3,
        priority: 0,
        dropped: 'below',
      },
      {
        slot: 'testing.sliders',
        type: 'input-group',
        title: 'Setpoints',
        config: { kinds: ['number'], topics: null, tunableRoles: ['setpoint'] },
        minH: 2,
        prefH: 3,
        fill: true,
        priority: 0,
        dropped: 'below',
      },
    ]),
    col(
      'Tunables',
      4,
      5,
      7,
      1,
      [{ slot: 'testing.tunables', type: 'tunableList', title: 'Tunables', minH: 3, prefH: 99, fill: true, priority: 0, dropped: 'below' }],
      true,
    ),
    col('Watch', 3, 5, 8, 1, [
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
        minH: 3,
        prefH: 5,
        fill: true,
        priority: 0,
        dropped: 'below',
      },
      { slot: 'testing.telemetry', type: 'telemetry', title: 'Telemetry', minH: 2, prefH: 3, priority: 2, dropped: 'below' },
      batteryBar('testing.battery', 2, 2, 3, 'omit'),
      { slot: 'testing.log', type: 'log', title: 'Robot log', minH: 2, prefH: 3, priority: 3, dropped: 'omit' },
    ]),
  ],
};

/** The packed default tabs, in tab-bar order.  Tuning stays feature-driven in defaultLayout.ts (§4.5). */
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
