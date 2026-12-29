// The words behind the default tabs' empty states and the "Show me how" dialog: for
// each kind of data a card finds by itself (a BIND_CATALOG entry in roleBind.ts) and each card that lists what the
// robot sends (buttons, sliders, choices, cameras, the drive, tunables), a label, a not-found title, a one-sentence
// hint, a Java snippet that uses only the Kinetic library's real API, and a docs link.  SLOT_HELP says which of these
// each default-tab slot (defaultTabDefs.ts) shows.
//
// Pure data (no React, no store, no DOM), so tests/slotHelp.test.mjs runs it in node: keep the imports type-only.
// Copy rules: American English, the Oxford comma, sentence case, and no team's names.
import type { BindId } from './roleBind.ts';

/**
 * true because the robot library has `Kinetic.loop()`: the loop-time help shows it as the snippet.
 * The library also times `telemetry.update()` by itself, so the card fills without it (docs/robot-api.md#default-tabs-loop-time).
 */
export const KINETIC_LOOP_SHIPPED = true;

/**
 * Cards that list what the robot sends (no role binds), keyed for their help; megaTag is the Vision page's MegaTag card,
 * and pinnedTopic is any card that names its topic itself (the words are the same for every topic).
 */
export type CardHelpId = 'pinnedTopic' | 'robotButtons' | 'commands' | 'setpoints' | 'autoChoices' | 'camera' | 'drive' | 'driveMode' | 'tunables' | 'megaTag';
export type HelpId = BindId | CardHelpId;

export interface SlotHelpEntry {
  id: HelpId;
  /** What the card needs, lowercase, for the middle of a sentence: "Connect to the robot to see {label}." */
  label: string;
  /** true when `label` is plural ("your mechanisms"), so a sentence says "aren't" instead of "isn't". */
  plural?: boolean;
  /** The empty-state title once an OpMode has run and nothing was found. */
  notFound: string;
  /** One sentence: how the robot code sends it. */
  hint: string;
  /** One sentence for the help dialog: why the card needs it. */
  why: string;
  /** Java for the help dialog's mono box, one statement per line (absent: `note` only). */
  snippet?: string;
  /** Import lines shown above the snippet (the Kinetic class itself needs none beyond com.kinetic.Kinetic). */
  imports?: readonly string[];
  /** A short note under the snippet (or in its place). */
  note?: string;
  /** Docs page under docs/ and the heading anchor on it (for openDoc). */
  doc: { page: string; anchor: string };
}

const KINETIC_IMPORT = 'import com.kinetic.Kinetic;';

const LOOP_NOTE =
  "The Kinetic library times your OpMode's telemetry.update() by itself. For the exact loop time, call Kinetic.loop() once per loop; with an older library, the guide shows how to send it yourself.";

/** Help for each kind of data the default tabs find by role. */
export const BIND_HELP: Readonly<Record<BindId, SlotHelpEntry>> = {
  battery: {
    id: 'battery',
    label: 'the battery voltage',
    notFound: 'No battery voltage from the robot yet',
    hint: 'If it stays empty, update the Kinetic library, or send it yourself.',
    why: 'The battery cards warn you before a low battery costs you a match.',
    snippet: 'Kinetic.battery(voltageSensor.getVoltage());',
    imports: [KINETIC_IMPORT],
    doc: { page: 'robot-api.md', anchor: 'default-tabs-battery' },
  },
  loopTime: {
    id: 'loopTime',
    label: 'the loop time',
    notFound: 'No loop time from the robot yet',
    hint: 'If it stays empty, update the Kinetic library, or send it yourself.',
    why: 'A slow loop makes the robot feel laggy, and the loop time shows it.',
    ...(KINETIC_LOOP_SHIPPED ? { snippet: 'Kinetic.loop();', imports: [KINETIC_IMPORT] } : {}),
    note: LOOP_NOTE,
    doc: { page: 'robot-api.md', anchor: 'default-tabs-loop-time' },
  },
  status: {
    id: 'status',
    label: 'the status line',
    notFound: 'No status line from the robot yet',
    hint: 'A short line like “Ready” or “Arm not homed” from your code.',
    why: 'The status line tells the drive team, in words, whether the robot is ready.',
    snippet: 'Kinetic.status("ok", "Ready to run");',
    imports: [KINETIC_IMPORT],
    doc: { page: 'robot-api.md', anchor: 'default-tabs-status' },
  },
  heading: {
    id: 'heading',
    label: 'the heading',
    notFound: 'No heading from the robot yet',
    hint: "Send your robot's pose or its IMU heading.",
    why: 'The heading dial shows which way the robot faces on the field.',
    snippet: 'Kinetic.odometry("Drive").pose(x, y, headingRad).send();',
    imports: [KINETIC_IMPORT],
    doc: { page: 'robot-api.md', anchor: 'default-tabs-heading' },
  },
  speed: {
    id: 'speed',
    label: "the robot's speed",
    notFound: 'No speed from the robot yet',
    hint: 'Send a pose, and Kinetic works out the speed.',
    why: 'The speed gauge shows how fast the robot drives and turns.',
    snippet: 'Kinetic.odometry("Drive").pose(x, y, h).velocity(vx, vy, omega).send();',
    imports: [KINETIC_IMPORT],
    doc: { page: 'robot-api.md', anchor: 'default-tabs-speed' },
  },
  gamePiece: {
    id: 'gamePiece',
    label: 'the game-piece sensor',
    notFound: 'No game-piece sensor from the robot yet',
    hint: 'Send true while the robot holds a game piece.',
    why: 'The game-piece card shows at a glance whether the robot is loaded.',
    snippet: 'Kinetic.topic("Intake/HasPiece").role(KineticRoles.GAME_PIECE).put(hasPiece);',
    imports: [KINETIC_IMPORT, 'import com.kinetic.KineticRoles;'],
    doc: { page: 'robot-api.md', anchor: 'default-tabs-game-piece' },
  },
  vision: {
    id: 'vision',
    label: 'the camera target',
    notFound: 'No camera target from the robot yet',
    hint: 'Send whether your camera sees a target.',
    why: 'The target card shows whether the camera sees a target right now.',
    snippet: 'KineticAdapters.limelight(limelight, "Front");\n// or, from your own vision code:\nKinetic.vision("Front").valid(seen).target(tx, ty, ta).send();',
    imports: [KINETIC_IMPORT, 'import com.kinetic.adapt.KineticAdapters;'],
    doc: { page: 'robot-api.md', anchor: 'default-tabs-vision' },
  },
  tagCount: {
    id: 'tagCount',
    label: 'the AprilTags in view',
    plural: true,
    notFound: 'No tag count from the robot yet',
    hint: 'Vision adapters send how many AprilTags they see.',
    why: "The tag count shows whether the camera can check the robot's position.",
    snippet: 'Kinetic.vision("Front").tagCount(n).send();',
    imports: [KINETIC_IMPORT],
    doc: { page: 'robot-api.md', anchor: 'default-tabs-vision' },
  },
  position: {
    id: 'position',
    label: "the robot's position",
    notFound: 'No position from the robot yet',
    hint: "Send your robot's pose from your odometry or path follower.",
    why: 'The field and the position readout show where the robot thinks it is.',
    snippet: 'Kinetic.odometry("Drive").pose(x, y, heading).send();',
    imports: [KINETIC_IMPORT],
    doc: { page: 'robot-api.md', anchor: 'default-tabs-position' },
  },
  mechanism: {
    id: 'mechanism',
    label: 'your mechanisms',
    plural: true,
    notFound: 'No mechanisms from the robot yet',
    hint: "Send each mechanism's target and measured value.",
    why: 'The mechanism cards show whether each mechanism reaches its target.',
    snippet: 'Kinetic.mechanism("Arm").setpoint(target).measured(arm.getCurrentPosition()).send();',
    imports: [KINETIC_IMPORT],
    doc: { page: 'robot-api.md', anchor: 'default-tabs-mechanisms' },
  },
};

const BUTTON_SNIPPET = 'if (Kinetic.button("Reset heading")) imu.resetYaw();';

/** Help for the cards that list what the robot sends (second table). */
export const CARD_HELP: Readonly<Record<CardHelpId, SlotHelpEntry>> = {
  robotButtons: {
    id: 'robotButtons',
    label: 'robot buttons',
    plural: true,
    notFound: 'No buttons from the robot yet',
    hint: 'Each Kinetic.button in your code becomes a button here.',
    why: 'Buttons run robot actions from the laptop, like resetting the heading.',
    snippet: BUTTON_SNIPPET,
    imports: [KINETIC_IMPORT],
    doc: { page: 'robot-api.md', anchor: 'get-input-from-the-laptop' },
  },
  commands: {
    id: 'commands',
    label: 'robot buttons',
    plural: true,
    notFound: 'No buttons from the robot yet',
    hint: 'Each Kinetic.button in your code becomes a command here.',
    why: 'Commands run robot actions from the laptop while you test.',
    snippet: BUTTON_SNIPPET,
    imports: [KINETIC_IMPORT],
    doc: { page: 'robot-api.md', anchor: 'get-input-from-the-laptop' },
  },
  setpoints: {
    id: 'setpoints',
    label: 'sliders',
    plural: true,
    notFound: 'No sliders from the robot yet',
    hint: "Send a number with a range, or set a tunable's limits.",
    why: 'Sliders change a target on the robot while it runs.',
    snippet: 'double target = Kinetic.number("Arm/Target", 0, 0, 90, 1);',
    imports: [KINETIC_IMPORT],
    note: 'Or put @KineticTunable(min = 0, max = 90) on a constant.',
    doc: { page: 'robot-api.md', anchor: 'get-input-from-the-laptop' },
  },
  autoChoices: {
    id: 'autoChoices',
    label: 'auto choices',
    plural: true,
    notFound: 'No auto choices from the robot yet',
    hint: 'Each Kinetic.chooser in your code becomes a choice here.',
    why: 'Auto choices pick the route and options before autonomous starts.',
    snippet: 'String route = Kinetic.chooser("Auto/Route", new String[]{"Left", "Right"}, "Left");',
    imports: [KINETIC_IMPORT],
    doc: { page: 'robot-api.md', anchor: 'get-input-from-the-laptop' },
  },
  camera: {
    id: 'camera',
    label: 'a camera stream',
    notFound: 'No camera from the robot yet',
    hint: "A Limelight 3A shows by itself; send any other camera's stream address.",
    why: 'The camera card shows what the robot sees.',
    snippet: 'Kinetic.camera("Front", url);',
    imports: [KINETIC_IMPORT],
    note: 'A VisionPortal webcam has no stream yet.',
    doc: { page: 'robot-api.md', anchor: 'cameras' },
  },
  drive: {
    id: 'drive',
    label: 'the drive motors',
    plural: true,
    notFound: 'No drive motors from the robot yet',
    hint: 'Send the four wheel powers.',
    why: 'The drive card shows what each wheel is told to do.',
    snippet: 'Kinetic.drive("Drive").wheels(fl, fr, bl, br).send();',
    imports: [KINETIC_IMPORT],
    doc: { page: 'robot-api.md', anchor: 'drivetrain' },
  },
  driveMode: {
    id: 'driveMode',
    label: 'the drive mode',
    notFound: 'No drive mode from the robot yet',
    hint: 'Call Kinetic.driveMode() in your TeleOp loop and drive the way it returns.',
    why: 'The Drive mode card switches between field-centric and robot-centric driving and resets the heading.',
    snippet: 'double h = Kinetic.driveHeading(yawRadians);\nif (Kinetic.driveMode() == Kinetic.DriveMode.FIELD) { /* turn the stick by -h */ }',
    imports: [KINETIC_IMPORT],
    note: 'Forward is away from your alliance wall until you reset the heading.',
    doc: { page: 'robot-api.md', anchor: 'drive-mode' },
  },
  tunables: {
    id: 'tunables',
    label: 'tunables',
    plural: true,
    notFound: 'No tunables from the robot yet',
    hint: 'Put @KineticTunable on a constant to change it here.',
    why: 'Tunables let you change constants without a new deploy.',
    snippet: '@KineticTunable(min = 0, max = 1)\npublic static double ARM_KP = 0.02;',
    imports: ['import com.kinetic.KineticTunable;'],
    doc: { page: 'tuning.md', anchor: 'tunables-page' },
  },
  pinnedTopic: {
    id: 'pinnedTopic',
    label: "this card's topic",
    notFound: 'No data from the robot yet',
    hint: 'Send it under this name, or choose another topic for the card.',
    why: 'This card shows one topic by its exact name, and the robot sends no topic with that name.',
    snippet: 'Kinetic.topic("Arm/Angle").put(angle);',
    imports: [KINETIC_IMPORT],
    note: 'Use the name the card shows in place of Arm/Angle.',
    doc: { page: 'robot-api.md', anchor: 'send-values' },
  },
  megaTag: {
    id: 'megaTag',
    label: "the camera's field pose",
    notFound: 'No MegaTag pose from the robot yet',
    hint: 'Send a camera pose with the Limelight adapter or KineticVision.',
    why: 'The MegaTag card draws where the camera puts the robot on the field and compares it with odometry.',
    snippet:
      '// MegaTag 2 needs the robot heading every loop. This call never waits for the camera:\nKineticAdapters.limelightHeading(limelight, headingDeg);\nKineticAdapters.limelight(limelight, "Limelight", true);\n// or, from your own vision code:\nKinetic.vision("Limelight").robotPose(x, y, heading).send();',
    imports: [KINETIC_IMPORT, 'import com.kinetic.adapt.KineticAdapters;'],
    note: 'limelightHeading needs robot library 1.9.36 or newer: update the library on Code & Deploy. The adapter sends the pose only while the camera sees AprilTags. Pass false instead of true for MegaTag 1, which needs no heading.',
    doc: { page: 'vision.md', anchor: 'megatag-1-and-megatag-2' },
  },
};

/**
 * The help each default-tab slot shows, in the card's row order.  An empty list means the card needs nothing from the
 * robot code (OpMode, Match time, Alerts, Telemetry, and the log work with any Kinetic robot).
 */
export const SLOT_HELP: Readonly<Record<string, readonly HelpId[]>> = {
  // Setup
  'setup.status': ['status', 'loopTime'],
  'setup.battery': ['battery'],
  'setup.alerts': [],
  'setup.opMode': [],
  'setup.actions': ['robotButtons'],
  'setup.choices': ['autoChoices'],
  'setup.readouts': ['heading', 'position', 'tagCount', 'gamePiece', 'vision'],
  'setup.loopTime': ['loopTime'],
  'setup.camera': ['camera'],
  'setup.log': [],
  // Autonomous
  'auto.field': ['position'],
  'auto.timer': [],
  'auto.gamePiece': ['gamePiece'],
  'auto.vision': ['vision'],
  'auto.heading': ['heading'],
  'auto.speed': ['speed'],
  'auto.camera': ['camera'],
  'auto.telemetry': [],
  // TeleOp
  'teleop.gamePiece': ['gamePiece'],
  'teleop.vision': ['vision'],
  'teleop.field': ['position'],
  'teleop.timer': [],
  'teleop.driveMode': ['driveMode'],
  'teleop.drive': ['drive'],
  'teleop.heading': ['heading'],
  'teleop.battery': ['battery'],
  'teleop.mechanisms': ['mechanism'],
  // Testing
  'testing.opMode': [],
  'testing.commands': ['commands'],
  'testing.sliders': ['setpoints'],
  'testing.tunables': ['tunables'],
  'testing.graph': ['mechanism'],
  'testing.telemetry': [],
  'testing.log': [],
};

function isBindHelpId(id: HelpId): id is BindId {
  return Object.prototype.hasOwnProperty.call(BIND_HELP, id);
}

/** The help for one bind or card. */
export function helpFor(id: HelpId): SlotHelpEntry {
  return isBindHelpId(id) ? BIND_HELP[id] : CARD_HELP[id];
}

/** The help a slot shows ([] for a card that needs nothing, or a slot this app version does not know). */
export function slotHelp(slot: string | null | undefined): SlotHelpEntry[] {
  const ids = slot && Object.prototype.hasOwnProperty.call(SLOT_HELP, slot) ? SLOT_HELP[slot] : [];
  return ids.map(helpFor);
}

/** The label at the start of a sentence: "the battery voltage" becomes "The battery voltage". */
export function labelStart(label: string): string {
  return label ? label.charAt(0).toUpperCase() + label.slice(1) : label;
}

/** The help dialog's title: "Send the game-piece sensor". */
export function helpTitle(entry: SlotHelpEntry): string {
  return `Send ${entry.label}`;
}

/** The empty-state title before any OpMode has run: "The loop time isn't sent yet", "Your mechanisms aren't sent yet". */
export function notSentTitle(entry: SlotHelpEntry): string {
  return `${labelStart(entry.label)} ${entry.plural ? "aren't" : "isn't"} sent yet`;
}

/** The snippet as shown, with its import lines first, ready for Copy. */
export function snippetText(entry: SlotHelpEntry): string {
  if (!entry.snippet) return '';
  return entry.imports && entry.imports.length ? `${entry.imports.join('\n')}\n\n${entry.snippet}` : entry.snippet;
}
