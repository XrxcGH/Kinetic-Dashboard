// Topics: types, metadata, field overlays, and route plans.
import type { MechMeta } from './roles.ts';

// ---------------------------------------------------------------------------------------------------------------
// Topics (NetworkTables-like key/value entries)
// ---------------------------------------------------------------------------------------------------------------

export type TopicType = 'double' | 'boolean' | 'string' | 'double[]' | 'string[]' | 'boolean[]' | 'json';

/** A hint telling the dashboard which widget suits a topic best. */
export type TopicKind =
  | 'value' // plain value (default)
  | 'chooser' // writable string, meta.options = string[] (like SendableChooser)
  | 'button' // writable boolean; dashboard sets true, robot resets to false when it consumes the press
  | 'number' // writable double set from the dashboard (meta.min/max/step optional)
  | 'toggle' // writable boolean set from the dashboard
  | 'text' // writable string set from the dashboard
  /**
   * double[] = [x, y, headingRadians, tags?] (inches); meta.frame = 'pedro' | 'ftc' (see TopicInfo.meta.frame);
   * meta.robot = { w, l } = the robot footprint (in), from Kinetic.setRobotSize (or with front, rear, left, and right
   * from Kinetic.setRobotExtents; see TopicInfo.meta.robot).
   * Optional 4th element tags = number of AprilTags in view that the pose is checked against right now:
   * >= 1 -> confirmed by AprilTags ("Tag fix", the true location); 0 -> odometry only ("Odometry estimate");
   * absent -> unknown (the Field widget falls back to its tagsTopic setting).  Robot API: Kinetic.pose(name, x, y, h, tags).
   */
  | 'pose'
  | 'path' // double[] = [x0, y0, x1, y1, ...] (inches); meta.frame
  | 'field' // json FieldOverlay
  /**
   * json RoutePlan (a planned autonomous route); meta.frame.  The value may arrive as an object or a JSON string.
   * Progress: the NUMBER topic "<route topic name>Step" (route "Field/Auto" -> "Field/AutoStep", kind 'value', type
   * 'double') = index of the step the robot is doing now (0-based); -1 or absent = not running.
   * Robot API: Kinetic.route(name)...send() and Kinetic.routeStep(name, index).
   */
  | 'route'
  | 'telemetry' // auto-published from a telemetry.addData caption (string or number)
  | 'hardware'; // auto-published by the hardware monitor (HW/<device>/<property>)

export type TopicValue = number | boolean | string | number[] | string[] | boolean[] | unknown;

export interface TopicInfo {
  /** "/"-separated path, e.g. "Shooter/Velocity". Telemetry captions appear as "Telemetry/<caption>". */
  name: string;
  type: TopicType;
  /** true = the dashboard may send {t:"set"} for it. */
  writable: boolean;
  kind?: TopicKind;
  meta?: {
    options?: string[]; // chooser
    default?: TopicValue;
    min?: number;
    max?: number;
    step?: number;
    units?: string; // e.g. "in", "ticks/s", "deg"
    /**
     * pose/path/field/route: the frame the robot code named (Kinetic.setFieldFrame); absent = not named, and the Field
     * widget's Frame setting applies.  'pedro' = Pedro Pathing: origin in the red alliance wall / audience corner,
     * +x toward blue, +y away from the audience, 0..144 in.  'ftc' = the official FTC field frame: origin at the field
     * center, +y from the red wall toward blue, +x at right angles (right-handed), -72..72 in.  Headings: radians,
     * counter-clockwise, 0 = +x of the same frame.  pedro = (y_ftc + 72, 72 - x_ftc), h_pedro = h_ftc - pi/2 (with
     * half the field size for 72), like Pedro Pathing's FTCCoordinates.
     */
    frame?: 'pedro' | 'ftc';
    /**
     * pose/path/field/route: robot footprint (in), width side to side and length front to back (Kinetic.setRobotSize),
     * centered on the pose.  With Kinetic.setRobotExtents also front, rear, left, and right: the distances (in, each 0
     * or more) from the pose point (the point the robot turns about) to each side, with w = left + right and
     * l = front + rear.  An app that reads them draws the box off-center around the pose; an older app reads only w
     * and l and draws a centered box of the same size.
     */
    robot?: { w: number; l: number; front?: number; rear?: number; left?: number; right?: number };
    color?: string; // pose/path drawing color
    description?: string;
    /** A mechanism's Setpoint topic: what the mechanism is (MechMeta, KineticMechanism.describe and geometry). */
    mech?: MechMeta;
    [k: string]: unknown;
  };
}

/** Field overlay drawn by the Field widget (topic kind 'field', type 'json'). Units: inches, radians. */
export interface FieldOverlay {
  frame?: 'pedro' | 'ftc' | null; // default (absent or null): the topic's meta.frame, else the widget's frame
  ops: FieldOp[];
  /**
   * FTC Dashboard canvas ops mirrored by KineticAdapters.ftcDashboardPacket (topic
   * "Field/<prefix or Dash>/Overlay", role 'fieldOverlay'), drawn in order after `ops`.  When it is present, `ops` may be
   * empty and `frame` defaults to 'ftc'.
   */
  canvas?: DashCanvasOp[];
}
/**
 * One FTC Dashboard canvas op, keyed by `type` with FTC Dashboard's JSON field names.  Units are
 * FTC Dashboard's: inches and radians.  State ops (stroke, fill, strokeWidth, alpha, translate, rotation, scale) change
 * how the ops after them draw.  Points are number arrays.  A `stroke` boolean on a shape means outline (true) or fill
 * (false).  `usePageFrame` true = page (screen) coordinates instead of field coordinates.
 */
export type DashCanvasOp =
  | { type: 'circle'; x: number; y: number; radius: number; stroke: boolean }
  | { type: 'polygon'; xPoints: number[]; yPoints: number[]; stroke: boolean }
  | { type: 'polyline'; xPoints: number[]; yPoints: number[] }
  | { type: 'stroke'; color: string }
  | { type: 'fill'; color: string }
  | { type: 'strokeWidth'; width: number }
  | { type: 'alpha'; alpha: number }
  | { type: 'translate'; x: number; y: number }
  | { type: 'rotation'; rotation: number }
  | { type: 'scale'; scaleX: number; scaleY: number }
  | { type: 'text'; text: string; x: number; y: number; font: string; theta: number; stroke: boolean; usePageFrame: boolean }
  | {
      type: 'image'; path: string; x: number; y: number; width: number; height: number; theta: number; pivotX: number;
      pivotY: number; usePageFrame: boolean;
    }
  | {
      type: 'grid'; x: number; y: number; width: number; height: number; numTicksX: number; numTicksY: number; theta: number;
      pivotX: number; pivotY: number; usePageFrame: boolean;
    }
  | {
      type: 'spline'; ax: number; bx: number; cx: number; dx: number; ex: number; fx: number; ay: number; by: number;
      cy: number; dy: number; ey: number; fy: number;
    };
export type FieldOp =
  | { op: 'circle'; x: number; y: number; r: number; color?: string; fill?: string; width?: number }
  | { op: 'line'; pts: number[]; color?: string; width?: number; dash?: boolean } // polyline [x0,y0,x1,y1,...]
  | { op: 'poly'; pts: number[]; color?: string; fill?: string; width?: number } // closed polygon
  | { op: 'rect'; x: number; y: number; w: number; h: number; color?: string; fill?: string; width?: number } // x,y = min corner
  | { op: 'text'; x: number; y: number; text: string; color?: string; size?: number }
  | { op: 'robot'; x: number; y: number; h: number; w?: number; l?: number; color?: string }; // h = heading rad

/** A planned autonomous route (topic kind 'route', type 'json'), drawn by the Field widget. Inches, radians. */
export interface RoutePlan {
  name?: string;                 // title, e.g. "Shoot and park"
  id?: string;                   // machine id, e.g. "shoot_and_park"
  frame?: 'pedro' | 'ftc' | null; // default (absent or null): the topic's meta.frame, else the widget's frame
  alliance?: 'red' | 'blue';     // path ink defaults to the alliance color
  color?: string;                // path ink override
  robot?: { w: number; l: number }; // footprint (in) of the route's shapes; also the field's robot size when nothing closer sets one
  totalSec?: number;             // planned duration
  steps: RouteStep[];
}
export type RouteStepKind = 'start' | 'drive' | 'intake' | 'score' | 'wait' | 'park' | 'end' | 'marker';
/**
 * One step of a RoutePlan.  Which fields each kind sets (Kinetic's RoutePlan builder):
 *   start / park / end: pose.  drive: path (+ label).  intake / score: pose (stance), target, count (+ label).
 *   wait: pose, seconds.  marker: pose = [x, y, 0] (heading unused) + label.
 * Any step may add t0/t1, nominal, error, and note.  Without an 'end' step the route ends at the last pose of the last step.
 */
export interface RouteStep {
  kind: RouteStepKind;
  label?: string;                // short text for the badge tooltip / list: "Intake FLOWER 2 (+3)", "Shoot 3 at UP cell"
  pose?: [number, number, number]; // robot pose during the step (start, intake stance, score stance, wait spot, park, end)
  path?: number[];               // drive (and implicit approach moves): sampled polyline [x0, y0, x1, y1, ...]
  target?: [number, number];     // intake: what is picked up; score: the aim point
  count?: number;                // game pieces taken (intake) or launched (score)
  seconds?: number;              // wait: how long
  t0?: number;                   // planned start, s from the start of autonomous
  t1?: number;                   // planned end
  nominal?: boolean;             // pose is approximate (decided at run time), drawn dashed
  error?: boolean;               // the robot code's own checker flagged this step
  note?: string;
}
