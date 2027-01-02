# Protocol

This page is for people extending Kinetic. The exact message fields are defined in [`app/shared/protocol.ts`](../app/shared/protocol.ts) and the files in `app/shared/protocol/` that it gathers, the source of truth; the Java side mirrors it by hand.

## Transport

The robot library opens **one TCP port, 5810**, on the Robot Controller (the same port number as FRC's NetworkTables 4), or the **fallback port, 5812**, when 5810 is in use or NextFTC's telemetry server (which also uses 5810) is in the robot code. `hello.serverPort` says which port the server is on and why (see [Server port](#server-port)). The paths below are the same on either port:

| Path | What |
|---|---|
| `ws://<robot>:5810/ws` | WebSocket. JSON text frames, one message per frame; every message has a `t` field (its type). |
| `GET /` | A small page that says Kinetic is running. |
| `GET /api/info` | The `hello` message as JSON (with `serverPort` and `coexist`). |
| `GET /api/build` | Build information of the deployed code (commit, branch, uncommitted changes, time, user, computer). An empty `user` or `host` is left out, here and in `hello.build`. |
| `GET /api/source.zip` | The source code packed into the app at build time by `kinetic.gradle`. |
| `GET /api/tunables`, `/api/topics` | Snapshots as JSON (for scripts). `/api/topics` has `topics` (name, type, kind, meta) and `values`. |
| `GET /api/layout` | A dashboard layout stored on the robot. |
| `GET /api/logs/robot` | The end of the Robot Controller log (about the last 512 KB, cut at a line). |
| `GET /api/logs/robot/full` | The whole Robot Controller log, streamed (`hello.features.logsFull`). Capped at 32 MB: a larger file sends its last 32 MB, cut at a line start, with the header `X-Kinetic-Truncated: 1`. An older robot answers 404, and the app then reads `/api/logs/robot` instead. |
| `GET /api/logs/list` | JSON `[{name, size, modified}]` (`hello.features.logsFull`; `size` in bytes, `modified` in ms since 1970): the Robot Controller log; the files in its folder named `robotControllerLog*.txt` or `robotControllerLog.txt.<n>` (by name); then the files directly in the match-log folder (`FIRST/matchlogs`, newest first). Plain files only, each name once. |
| `GET /api/logs/file/<name>` | One file from that list (the name URL-encoded), streamed, with the same cap and header. The name must match a listed name exactly; a name with `/`, `\`, or `..` gets 404. |
| `GET /camera/<name>` | A registered camera's MJPEG stream, passed through (the name in lowercase, spaces as `-`): `/camera/limelight` while a Limelight 3A is configured, or a camera added with `Kinetic.camera`. For the Limelight and a camera added by URL, `?fps=N` limits that viewer to at most N frames a second (whole frames are dropped between sends; `/camera/limelight?fps=10`). Without it, or on an older robot, every frame is sent. |
| `GET` and `POST /limelight/api/<path>` | The Limelight 3A's REST requests on its port 5807, for the paths on a short allow-list. See [Limelight REST proxy](#limelight-rest-proxy). |
| `/api/autos`, `/api/autos/file` | Auto Builder files on the robot: `GET` the list, and `GET`, `PUT`, or `DELETE` one file. See [Robot endpoints](#robot-endpoints). |

The library also forwards TCP ports **5800** and **5801** to the Limelight (`172.29.0.1`), so its web UI opens from the laptop.

Every HTTP answer carries `Access-Control-Allow-Origin: *`, so any page can read. A CORS preflight (`OPTIONS`) allows `PUT`, `DELETE`, and `POST` only for the Kinetic app's own origins: the installed app (`file://`) and a page on this laptop (`http://` or `https://` `localhost`, `127.0.0.1`, or `[::1]`, any port, such as the development server). Every other origin, and a request with no `Origin`, gets `GET` and `HEAD` only, so a web page open on a laptop on the robot's network cannot write or delete the robot's files. The robot also answers `403` to a write (`PUT`, `DELETE`, or `POST`) that carries any other `Origin`. `null` counts as another origin, because any website can send it from a sandboxed frame; a robot library older than 1.9.16 lets `null` write, so update it. A write with no `Origin` passes: the installed app and tools that are not browsers send none.

The WebSocket can start and drive the robot, so it is stricter. An upgrade request with an `Origin` is answered `403` unless it is `file://` (the installed app) or a page on this laptop, as above. `null` is refused, because any website can send it from a sandboxed frame. A request with no `Origin` connects: tools that are not browsers send none.

## Time

`ts` fields are the robot's clock in milliseconds since the Kinetic server started. The app estimates the offset to its own clock, so graphs and the match timer use robot time.

## Field topics

Topics under `Field/` carry a `kind` that tells the Field card how to draw them. Units are inches and radians (counter-clockwise, 0 along the frame's +x). Their `meta` carries only what the robot code set:

- `meta.frame`, after `Kinetic.setFieldFrame(...)`: `pedro` (Pedro Pathing: origin at the corner of the red alliance wall and the audience side, +x toward blue, +y away from the audience, 0 to 144 in) or `ftc` (the FTC field frame of the DECODE season: origin at the field center, +y from the red wall toward blue, +x toward the audience wall, -72 to 72 in; poses from the CENTERSTAGE and INTO THE DEEP seasons are turned 180 degrees from it). The two are turned 90 degrees apart: x<sub>pedro</sub> = y<sub>ftc</sub> + 72, y<sub>pedro</sub> = 72 − x<sub>ftc</sub>, heading<sub>pedro</sub> = heading<sub>ftc</sub> − 90° (with half the field size for 72), like Pedro Pathing's `FTCCoordinates`. Without `meta.frame` the Field card uses its **Frame** setting (**Automatic** = Pedro). See [Field frames](robot-api.md#field-frames).
- `meta.robot`, after `Kinetic.setRobotSize(width, length)`: the robot footprint `{ "w": 18, "l": 18 }` in inches, centered on the pose, which the Field card draws unless the user set a size. After `Kinetic.setRobotExtents(front, rear, left, right)` it also carries the distances from the pose point (the point the robot turns about) to each side: `{ "w": 18, "l": 18, "front": 10.5, "rear": 7.5, "left": 9, "right": 9 }`, with `w` = `left` + `right` and `l` = `front` + `rear`. The Field card then draws the box off-center around the pose; an older app reads only `w` and `l` and draws a centered box of the same size. Libraries after 1.8.2 also publish the size on its own as `Kinetic/RobotSize` (see below), unchanged on these topics.
- `Kinetic/RobotSize` (not a `Field/` topic; libraries after 1.8.2): the same size without a pose, a `double[]` `[w, l, front, rear, left, right]` in inches with `meta.role` = `robotSize` and `meta.units` = `in`. `setRobotSize(w, l)` sends equal halves (`[w, l, l/2, l/2, w/2, w/2]`). It is sent when the size changes and is in every app's first sync, never on every loop, and not in competition mode. The app reads a pose topic's `meta.robot` first, then this topic, then a route's `robot`, the user's settings, and 18 × 18 in.
- `meta.role` = `targetPose` on a `pose` topic, after `Kinetic.targetPose(x, y, heading)` (topic `Field/Target`) or from an adapter (see [Topics from other libraries](#topics-from-other-libraries)): the pose the robot is driving to, drawn as a long-dashed outline labeled Target instead of a robot.

| Kind | Type | Value |
|---|---|---|
| `pose` | `double[]` | `[x, y, heading, tags?]`. The optional 4th number is the count of AprilTags the pose is checked against right now: `1` or more = **tag fix** (the true location), `0` = **odometry only** (an estimate), absent = unknown. |
| `path` | `double[]` | `[x0, y0, x1, y1, ...]`. |
| `field` | `json` | An overlay drawing (`FieldOverlay`): `ops`, Kinetic's own shapes, or a `canvas` list of FTC Dashboard operations (see [Topics from other libraries](#topics-from-other-libraries)). |
| `route` | `json` | A planned autonomous route (`RoutePlan`, below). |

When a pose has no 4th number, the Field card may read the tag count from another topic instead (its **Tags topic** setting; by default `Limelight/tagCount`, else `Limelight/valid`). A number counts as itself, `true`/`false` as 1/0, and an array (tag IDs) as its length.

### Route plans

A `route` topic's value is a `RoutePlan` object, or the same as a JSON string (the app accepts both). Robot API: `Kinetic.route(name)...send()`.

For example, the simulator's shortest route (shoot 4 from the start, no drive):

```json
{
  "name": "Shoot 4 from the start, no drive",
  "id": "shoot_only",
  "frame": "pedro",
  "alliance": "red",
  "robot": { "w": 16, "l": 17.5 },
  "totalSec": 2.6,
  "steps": [
    { "kind": "start", "pose": [57.924, 9.0, -1.5708], "t0": 0, "t1": 0 },
    { "kind": "score", "label": "Shoot 4 at the UP cell", "pose": [57.924, 9.0, -1.5708],
      "target": [57.924, 54.156], "count": 4, "t0": 0, "t1": 2.6 },
    { "kind": "end", "pose": [57.924, 9.0, -1.5708], "t0": 2.6, "t1": 2.6,
      "note": "Stays at the start (no drive)." }
  ]
}
```

While it runs, `Field/AutoStep` counts up through the step indexes (0, 1, ...); before START and after STOP it is `-1`. The robot's pose `Field/Robot` reads, for example, `[57.924, 9.0, -1.5708, 4]`: four tags in view, a tag fix.

| Field | Meaning |
|---|---|
| `name`, `id` | Title and machine id. |
| `frame` | `pedro` or `ftc`; when absent or `null` (the code named no frame): the topic's `meta.frame`, else the card's frame. |
| `alliance` | `red` or `blue`: the path color. |
| `color` | A CSS color that replaces the alliance color. |
| `robot` | Footprint `{ w, l }` in inches of the route's shapes; default: the field's robot size. When neither the field's settings, `meta.robot`, nor `Kinetic/RobotSize` give a size, the field also draws the live robot at this size. |
| `totalSec` | Planned length of the route, in seconds. |
| `steps` | The steps, in order. |

Each step has a `kind`; the shapes are in [The planned route](autos-field.md#the-planned-route).

| Step field | Used by | Meaning |
|---|---|---|
| `kind` | every step | `start`, `drive`, `intake`, `score`, `wait`, `park`, `end`, or `marker`. |
| `pose` | `start`, `intake`, `score`, `wait`, `park`, `end`, `marker` | `[x, y, heading]`: where the robot stands during the step. A marker's pose is `[x, y, 0]`; its heading is not used. |
| `path` | `drive` | `[x0, y0, x1, y1, ...]`, the leg sampled every few inches. |
| `target` | `intake`, `score` | `[x, y]`: what is picked up, or the aim point. |
| `count` | `intake`, `score` | Pieces taken, or pieces launched. |
| `seconds` | `wait` | How long it waits. |
| `label` | any (always for `marker`) | Short text, for example "Intake FLOWER 2 (+3)". |
| `t0`, `t1` | any | Planned start and end, in seconds from the start of autonomous. |
| `nominal` | any | `true`: the pose is decided at run time (drawn dashed). |
| `error` | any | `true`: the robot code's own route checker flagged this step. |
| `note` | any | Free text, shown under the step in the **Planned route** list (and as its tooltip). |

- Without an `end` step, the route ends at the last step with a pose, walking back from the end and **skipping markers** (their heading is a placeholder). A final drive leg ends at its last point, with the heading of the pose before it.
- The app keeps any step it can draw. A step with an unknown kind or a broken `pose`, `path`, or `target` (not finite numbers) is dropped; the other steps keep their original index, so progress still lines up. Optional numbers that are not finite are ignored. Leave out a value rather than sending `null` or `NaN`.
- The app parses a plan once per value, not once per frame, so a large plan costs nothing while it stays the same. Send a new value only when the route changes.

### Route progress

The number topic `<route topic>Step` (route `Field/Auto` → `Field/AutoStep`, kind `value`, type `double`) is the index of the step the robot is doing now, counting from 0 in the order of `steps`. `-1`, or no such topic, means the route is not running. Steps before the index are drawn as finished and the step at the index as current. Robot API: `Kinetic.routeStep(name, index)`.

## Roles and topic meta

A topic's `meta` (in `topics`, `announce`, and `/api/topics`) can carry these keys, all optional. The robot library sets them; the app ignores a key or a role it does not know, so a newer library works with an older app.

| Key | Value |
|---|---|
| `role` | What the value means (below). |
| `group` | Which mechanism, camera, drive, or odometry the value belongs to (`Kinetic.mechanism("Arm")` gives `Arm`). Cards that show one instance match it without regard to case. |
| `units` | Plain words or a short symbol, shown as is (`in`, `ticks/s`, `ms`). |
| `label`, `description` | A short display name and one sentence. |
| `min`, `max`, `step` | The range and step of a number (sliders use them). |
| `wheel` | For `wheelPower` and `wheelVelocity`: `fl`, `fr`, `bl`, `br`, or `l` and `r` for a two-sided drive. |
| `driveType` | On the topics of a drive (`Kinetic.drive`): `mecanum`, `xDrive`, `tank`, or `swerve`, once the robot code declares it with `type(...)`. Absent, or a type the app does not know: the app reads four wheels as a mecanum drive. |
| `gain` | For `gain`: `kP`, `kI`, `kD`, or `kF` (`Kinetic.pidf`); `kS`, `kV`, `kA`, or `kG` (static, velocity, acceleration, and gravity feedforward); or `kCos` (an arm's name for `kG`, whose gravity term follows the cosine of the angle). |
| `kind` | On a `mechanismView` topic: `mechanism2d`, the drawing's format. |
| `mech` | On a mechanism's `Setpoint` topic: an object `{type, units, min, max}` (`type` is `lift`, `arm`, `turret`, `flywheel`, `roller`, or `servo`; `min` and `max` are the soft limits in `units`), plus `len`, `px`, and `py` (arm or slide length and pivot position from the frame center, in inches) when the code gives them. The app ignores a `type` it does not know. On a `mechanismView` topic, `mech` instead holds the drawing (see [Mechanism views](#mechanism-views)). |
| `relative` | For `chassisSpeeds` and `chassisCommand`: `field` or `robot`. |
| `frame`, `robot` | On `Field/` topics: see [Field topics](#field-topics). |
| `achievement` | A season pack achievement id. Required on a `scoreCount` topic. On a number topic with no role, it makes the topic a gauge: a count right now whose last value fills that achievement's at-rest count when a practice match is reviewed. |
| `element` | A season pack element id, on a `heldCount` or `launchCount` topic. |
| `default` | On a `matchAlliance` topic: `true` while nobody picked the alliance (an OpMode's default, or none). |
| `pick` | On a `matchAlliance` topic, from library 1.9.29: which pick it is, a text that changes with every pick and every restart of the robot app; empty while nobody picked. Then a dashboard writes `Red` or `Blue` for a person's pick. |
| `inUse` | On a `matchAlliance` topic: `red` or `blue`, the alliance of the OpMode in INIT or running, when it is fixed to another one than the pick. |
| `fixed` | On a `matchAlliance` topic, from library 1.9.32: `red` or `blue`, the alliance that the OpMode in INIT or running is fixed to, also when it is the pick or nobody picked. |
| `alliance` | On a `scoreCount` topic: `red` or `blue`, the alliance the count is for (absent: the team's own). |

**Roles** (`TOPIC_ROLES` in `protocol.ts`, `KineticRoles` in the library):

| Group | Roles |
|---|---|
| Mechanism (`Kinetic.mechanism`, `motor`, `pidf`) | `setpoint`, `measured`, `output`, `atTarget`, `error`, `position`, `velocity`, `current`, `gain`, `appliedVolts` (the volts the controller applies, V), `goal` (the final target of a profiled move; equals the setpoint without a profile), `mechanismView` (a `double[]` of live values for a mechanism drawing; see [Mechanism views](#mechanism-views)) |
| Drive and odometry (`Kinetic.drive`, `odometry`) | `wheelPower`, `wheelVelocity`, `chassisSpeeds`, `chassisCommand`, `heading`, `poseSource`, `robotSize` (`Kinetic/RobotSize`, the robot's size without a pose) |
| Vision (`Kinetic.vision`) | `visionValid`, `tx`, `ty`, `ta`, `tagIds`, `tagCount`, `tagId`, `targetRange`, `bearing`, `tagYaw`, `latencyMs`, `fps`, `visionStatus`, `visionPose` (a `pose` topic), and the optional details `visionStdDevs` (`[x, y, heading]`), `visionCaptureAge` (ms), `pipelineIndex`, and `visionPoseAlt` (a second `pose` topic) |
| Pose estimator (`KineticPoseEstimator`) | `fusedPose` (a `pose` topic, with `meta.frame`: the fused robot pose) and `visionDecision` (text: `accepted`, or the reason the estimator refused the latest vision frame) |
| Path following, drawings, and commands (the adapters for other FTC libraries) | `targetPose` (a `pose` topic: the pose a follower drives to), `poseError` (`[x, y, heading]`, the target relative to the robot), `fieldOverlay` (a `field` topic with a `canvas` list), `commandsRunning` (a list of text), `commandEvent` (text such as `start ScoreHigh`) |
| Power and status (`Kinetic.battery`, `status`) | `batteryVolts`, `status`, `statusLevel`, `loopTime` (one OpMode loop, ms), `hubWarnings` (the hubs' current warnings, a list of text) |
| Game pieces | `gamePiece` (true while the robot holds one) |
| Game counts (the [Practice Match](practice-match.md) page scores them with the [season pack](seasons.md)) | `heldCount` (pieces held now), `launchCount` and `scoreCount` (start at 0 and never go down during an OpMode; the app ignores a decrease) |
| Gamepads (gamepad monitor, `Kinetic.controls`) | `gamepad`, `gamepadType`, `controlMap` |

What each role means, and which call sends it, is in [Roles](robot-api.md#roles).

**How the app finds a topic.** For each value a card needs and the user has not chosen: the topics with the role, within the card's `group` when it has one (read-only topics before writable ones except for `gain`, then shorter names, then A to Z); then the older names in `ROLE_FALLBACK_NAMES` (`Robot/Battery`, `Robot/LoopMs`, `Robot/Status`, `Robot/StatusLevel`, `Drive/HeadingDeg`, `Field/Vision`, the `Shooter/` names `TargetTps`, `VelocityTps`, `AtSpeed`, and `RangeIn`, `Shooter/Shots` for `launchCount`, `Kinetic/RobotSize` for `robotSize`, and the `Limelight/` leaves `valid`, `tx`, `ty`, `ta`, `tags`, `tagCount`, `tagId`, `rangeIn`, `fps`, `ageMs` for `latencyMs`, and `status`); then, for a few cards, a name pattern or the main pose. A user's choice always wins. See [How cards find your data](robot-api.md#how-cards-find-your-data).

## Topics from other libraries

The adapters in `com.kinetic.adapt` (and `KineticTelemetry`) publish these topics from other FTC libraries. Names in angle brackets are chosen by the robot code; the roles are in [Roles and topic meta](#roles-and-topic-meta).

| Topic | Kind, type, and role | Sent by |
|---|---|---|
| `Telemetry/<name>` | number | A bare `addLine("name: number")` line (`KineticTelemetry`, on by default, at most 64 names per OpMode), and a NextFTC telemetry key (`KineticNextFtc.telemetry()`: the leading `/` dropped, numbers, booleans, number arrays, and text kept as such). A `/` inside a name is sent as a division slash (`∕`). A caption, a number line, and a NextFTC key with the same name share one topic, and the last write wins. |
| `<prefix>/<key>` | number, boolean, or text | `KineticAdapters.ftcDashboardPacket(packet, prefix)`: each key of an FTC Dashboard packet (no prefix: the bare key). |
| `Field/<prefix>/Overlay` (`Field/Dash/Overlay` with no prefix) | kind `field`, type `json`, role `fieldOverlay`, `meta.group` = the prefix | `ftcDashboardPacket`: a `FieldOverlay` with a `canvas` list of FTC Dashboard's operations (circle, polygon, polyline, stroke, fill, strokeWidth, alpha, translate, rotation, scale, text, grid, spline; images are skipped). The units are inches and radians, and the frame is `ftc` unless the call said `pedro`. At most 2,000 operations. The app draws one layer per `group`. |
| `Field/<group>/Pose` | kind `pose`, `meta.frame` `ftc` | `KineticAdapters.roadRunnerPacket(packet, group)` (`Dash` when no group is given). |
| `<group>/Error` | `double[]` `[x, y, heading]`, role `poseError`, `meta.relative` `robot` | `roadRunnerPacket`: the target relative to the robot, in inches, inches, and radians. |
| `Field/<group>/Target` | kind `pose`, role `targetPose`, `meta.frame` `ftc` | `roadRunnerPacket`: the trajectory's target pose. |
| `Field/<poseName>Target` | kind `pose`, role `targetPose`, `meta.frame` `pedro`, `meta.group` = the pose name | `KineticAdapters.pedro(follower)`, while the follower has a path. |
| `Commands/Running` | `string[]`, role `commandsRunning` | `KineticFtcLib.commandScheduler(scheduler)`: the names of the commands running now. |
| `Commands/Event` | string, role `commandEvent` | `commandScheduler`: the latest event, `start <Name>`, `finish <Name>`, or `interrupt <Name>`. When several happen in one loop, the last is published. |
| `<name>/Setpoint`, `Measured`, `Error`, `AtTarget`, `Goal`, `kP`, `kI`, `kD`, `kF`, and for motors `kS`, `kV`, `kA`, and `Position/kP` | numbers and a boolean with their mechanism roles; the gains are writable with `meta.gain` | `KineticFtcLib.ftclibMotor` and `pidController`. |
| `Field/<poseName>`, `<poseName>/HeadingDeg` | kind `pose` in the code's frame; role `heading` | `KineticFtcLib.ftclib(odometry, poseName, units)`. |
| `Kinetic/Auto/CommandSources` | `string[]` | The auto runner (see [Runtime topics](#runtime-topics)). |

## Vision topics

`Kinetic.vision(name)` and the vision adapters (`limelight`, `aprilTags`, `colorBlobs`) publish these topics. `<name>` is the camera's name (`Limelight`, `AprilTags`, or `ColorBlobs` by default), and every leaf has `meta.group` = `<name>`, except the arrays below. The roles are in [Roles and topic meta](#roles-and-topic-meta), and the calls are in [Vision](robot-api.md#vision).

| Topic | Kind, type, and role | Value |
|---|---|---|
| `<name>/valid`, `tx`, `ty`, `ta`, `tags`, `tagCount`, `tagId`, `rangeIn`, `bearingDeg`, `yawDeg`, `latencyMs`, `fps`, `status` | The older vision roles | The target, the nearest tag, and the camera's health. |
| `Field/<name>` | kind `pose`, role `visionPose`, `meta.frame` `ftc` from the adapters | The robot pose the camera measured, in inches and radians. |
| `Field/<name> MT1` (or `MT2`) | kind `pose`, role `visionPoseAlt`, `meta.frame` `ftc` | A second pose from the same camera: the Limelight's other MegaTag pose. |
| `<name>/stdDevs` | `double[]`, role `visionStdDevs` | `[x, y, heading]` in inches, inches, and radians. |
| `<name>/captureAgeMs` | number, role `visionCaptureAge`, ms | The age of the camera frame when it was published. |
| `<name>/pipeline` | number, role `pipelineIndex` | The active pipeline. |
| `<name>/cluster`, `<name>/clusterPct` | text and number (%), no role | A tag cluster: its name and the share of its tags that were found. |
| `<name>/imageW`, `<name>/imageH` | numbers (px), no role | The camera image size. |
| `<name>/det/id`, `x`, `y`, `z`, `yaw`, `pitch`, `roll`, `margin`, `rx`, `ry`, `rh` | `double[]`, no role, `meta.group` `<name>/detections` | One entry per detection, the same index in every array, at most 16. `id` is -1 for a cluster. `x`, `y`, `z` are inches in the camera frame the sender chose (the adapter sends the SDK's `rawPose`: x right, y down, z forward; the simulator sends x right, y forward, z up). `yaw`, `pitch`, and `roll` are degrees. `rx`, `ry` (inches) and `rh` (degrees) are that detection's own robot pose, NaN when it has none, with `meta.frame` when the sender set one. |
| `<name>/box/cx`, `cy`, `w`, `h`, `angle` | `double[]`, no role, `meta.group` `<name>/detections` | One entry per 2D target (a color blob), at most 16: pixels in the camera image, and degrees. |

**Pose estimator topics.** `KineticPoseEstimator("<name>").send()` publishes these. `<name>` is the estimator's name (`Fused` by default), which must differ from every camera's name. In competition mode nothing is published.

| Topic | Kind, type, and role | Value |
|---|---|---|
| `Field/<name>` | kind `pose`, role `fusedPose`, `meta.frame` the estimator's frame | The fused robot pose, in inches and radians. |
| `<name>/decision` | text, role `visionDecision` | `accepted`, or the reason the latest vision frame was refused: `noTags`, `stale`, `tooOldForBuffer`, `outOfOrder`, `jump`, `spinning`, `moving`, `lowArea`, `tagNotAllowed`, `highStdDev`, `outOfField`, `rateLimit`, or `disabled`. |
| `<name>/counts` | `double[14]`, no role | Frames per decision, in the order above with `accepted` first. |
| `<name>/correction` | `double[3]`, no role | `[dx, dy, dHeading]` of this loop in inches and radians, in both modes. |
| `<name>/mode` | text, no role | `shadow` or `apply`. |
| `<name>/fieldSizeIn` | `double`, no role | The field size (inches, one side) that converts the camera's frame to the estimator's. Libraries before 1.9.26 do not send it, and use 144 or the size of `fieldBounds`. |
| `<name>/stdDevs` | `double[6]`, no role | `[vision x, y, heading, odometry x, y, heading]`, in inches and radians. |

An app that does not know the two roles ignores them, and a robot library older than the topics `<name>/mode` and `<name>/stdDevs` does not send them: the Fusion card then says **Not reported**.

The `det/` and `box/` arrays keep their last values when the camera sees nothing, so the app hides them while `<name>/valid` is false or the camera's `captureAgeMs` is more than a second old.

**Cameras in `hello`.** `hello.cameras` and `GET /api/info` list each camera as `{name, url, stream?, live?}`. `url` is a path on the robot server (`/camera/limelight`) or an absolute address. `stream` is `{maxFps?, maxWidthPx?, quality?}`, the caps of a camera the robot serves itself; each cap is absent when the robot does not report it, and no camera reports them in this version. `live` is `{fps, kbps, viewers}` counted over the last second for a camera the robot serves itself: `fps` is the highest frame rate among the viewers, `kbps` the sum of their data rates in kilobits per second, and `viewers` the open connections. `hello` is a snapshot from when the app connected, and `GET /api/info` is current. Both keys are absent on older robots.

## Limelight REST proxy

`GET` or `POST /limelight/api/<path>` on Kinetic's port forwards the request to `http://<limelight host>:5807/<path>` and passes back the status, content type, and body. The host is the Limelight the robot found (default `172.29.0.1`; see `Kinetic.limelightHost`). The query string and a POST body are forwarded, and so are the `Content-Type` and `snapname` headers.

| Method | Paths that pass |
|---|---|
| `GET` | `status`, `results`, `hwreport`, `pipeline-atindex` |
| `POST` | `pipeline-switch`, `capture-snapshot` |

What the robot answers, in the order it checks:

| Status | When |
|---|---|
| 503 | Competition mode is on (the proxy is off). |
| 403 | The method and path are not on the list above (every other path, including the calibration requests, and every other method), or a `POST` carries an `Origin` that is not the Kinetic app's (the same origins as in [Transport](#transport)). A POST with no `Origin` passes. |
| 503 | The robot has no Limelight to forward to (none in the active configuration, and no `Kinetic.limelightHost`). |
| 409 | Another request to the same path is still running. One request per path runs at a time. |
| 400 | The query string has spaces or control characters. |
| 502 | The Limelight's answer is larger than 1 MB. |
| 503 | The Limelight did not answer in time (2 seconds to connect, 3 seconds to read) or the connection failed. Nothing is retried. |
| 404 | A robot whose Kinetic library is older than the proxy: the route does not exist. |
| Others | Any status the Limelight itself answers passes through unchanged. |

Each request is a real request to the Limelight; the Vision page asks for `status` every 2 seconds and `results` twice a second, while its card is on screen. The simulator answers the same paths with a demo Limelight unless it was started with `--no-fake-limelight`.

## Robot to app

On connect the robot sends, in order: `hello`, `opmodes`, `opmodeState`, `topics`, `values` (everything), `tunables`, `devices`, `telemetry`, `gamepadStatus`, and the last 200 `log` lines. After that:

| Message | When |
|---|---|
| `values` | Up to 50 times a second, only the topics that changed. Numbers that changed more than once in between come with every sample (`h`), so graphs see loop-rate data. |
| `announce` / `unannounce` | A topic appears or disappears. |
| `telemetry` | Each `telemetry.update()` (at most about 25 per second). |
| `opmodeState` | INIT, RUNNING, or STOPPED. |
| `tunable` | One constant changed (by any laptop or by the robot). |
| `log` | A log line; `src: "notify"` is a notification, `src: "selectTab"` switches the dashboard tab. A line the connect replay already sent is not sent again. A connection is logged (`Dashboard connected from …`, and `Dashboard disconnected (…)` when it ends) once it has lasted 2 s; shorter ones are summed up in at most one line a minute (`Dashboard: 3 short connections (under 2 s) in the last minute`). The gamepad and hardware monitor turning on or off are `debug` lines, except a gamepad monitor lease that lapsed, which stays `info`. |
| `clock` | The robot's wall clock was set, as the Driver Station does when it connects: `wallMs` is the new time at robot time `ts`. Sent within about a second. Libraries before 1.9.26 do not send it. |
| `devices`, `gamepadStatus`, `result`, `pong` | Device list, laptop-gamepad state, command answers, latency. |
| `competition` | Just before the robot turns its Kinetic server off for competition mode: who turned it on (`sources`), the flag file, a one-sentence message, and the delay before the connection closes (`closingInMs`). |

`hello` also carries `serverPort` (the port the server is on and why; see [Server port](#server-port)) and `coexist` (other dashboards and libraries found in the robot code: a list of `{id, version?, ports?, note?}`, with `id` one of `COEXIST_IDS` in `protocol.ts`, such as `ftcDashboard`, `panels`, `nextFtc`, or `pedroAutoTune`). Both are absent on older robots, and `coexist` is absent when the robot did not check. `hello` also lists the robot's `cameras` (see [Vision topics](#vision-topics)). `hello.robot.wallMs` is the robot's wall clock (`System.currentTimeMillis()`) when the `hello` was built, so the app can match a recording's times to the robot log's times: the robot time of a moment in a recording is `wallMs` plus the laptop time since that `hello` (or a later `clock` message, whose `wallMs` takes its place) was recorded, read in the laptop's time zone (log stamps are the robot's local time; see [Device clocks](logs-replay.md#device-clocks)). It is absent on older robots.

With `hello.features.diag`, each `LynxModule` entry of `devices` carries `hub`: `{address, parent, firmware, serial}` (`address` is the RS485 module address, `parent` is true for the hub the Robot Controller talks to directly, and `firmware` and `serial` are `null` when unknown). Motors and servos carry `hubName`, the configured name of the hub they are plugged into. Libraries after 1.8.2 also send, all optional: on a hub, `embedded: true` (the Control Hub's built-in module) or `via` (the parent hub of a child on RS485), both with a `null` serial; on an I2C, analog, or digital device, `hubName` and, for I2C, `bus`; and on a device that is not on a hub, `link`: `usb-network` (a network device on a USB port, such as a Limelight 3A), `ethernet` (only when the SDK's text says Ethernet and not USB), or `usb` (a webcam).

## App to robot

| Message | Does |
|---|---|
| `set` | Sets a writable topic (number, toggle, text, chooser, button). |
| `tune`, `tuneSave`, `tuneRevert` | Changes a constant; saves on the robot; reverts to the code's value. |
| `opmode` | `init` (with a name), `start`, or `stop`. A `start` with a name is refused unless that OpMode is the one in INIT; without a name it starts whichever OpMode is in INIT. See [Late INIT and START](#late-init-and-start). A `stop` that nobody pressed (the end of Autonomous, a practice match, or behind an unanswered INIT or START) carries `run`: see [Automatic STOP](#automatic-stop). |
| `gamepad` | Laptop gamepad state for slot 1 or 2, sent 20 to 50 times a second. The robot stops using it 500 ms after the last message. From library 1.9.25 on, the connection whose messages drive a slot keeps it until it sends `enabled: false`, closes, or is silent for 500 ms; a connection opened after its last message may take the slot at once (the same laptop after a drop). Another connection's `enabled: true` is refused: with `req` as an error `result`, without it as one `log` line with `src: "notify"` that only this connection gets. It stays refused until it sends `enabled: false`, so a stick held there does not start to drive when the slot becomes free. Its `enabled: false` does not end the other one's. After a slot timed out (500 ms of silence), its frames are ignored until one is at rest (no button, and every stick and trigger below 0.05), whichever connection sends it, or until that connection sent `enabled: false` and then `enabled: true`. A connection that timed out must do so even when another one drove meanwhile. While the robot waits, `gamepadStatus` says `injecting: false`, and the sender is told once per timeout, in the same way as when it is refused. From library 1.9.27 on, a slot that is not at rest when an OpMode goes to INIT or RUNNING reads as centered for 500 ms, or until its next frame at rest; `gamepadStatus` does not change. From library 1.9.29 on, a frame may say which OpMode state its sender has let go for: `stateTs`, the `ts` of the newest `opmodeState` it received. While that is not the `ts` of the robot's own state, the slot reads as centered, however long that takes. Send it only for inputs that can stay held by themselves (on-screen sticks and keys), and leave it out for a real controller. Without it, the 500 ms rule applies; an older library ignores it. |
| `hwMonitor`, `hwSet` | Live device readings; commands for the Device Tester OpMode only. See [Device Tester](#device-tester) and [Robot health](#robot-health). |
| `gamepadMonitor` | Asks the robot to publish its real `gamepad1` and `gamepad2` (`enabled`, `hz`), renewed every 2 s. See [Gamepad monitor and controller labels](#gamepad-monitor-and-controller-labels). Only when `hello.features.gamepadMonitor` is true. |
| `layoutPut` | Stores a dashboard layout on the robot. |
| `ping`, `sync` | Latency; resend everything. |
| `competition` | Switches the robot to competition mode (`enabled: true`, sent once). The robot writes its flag file, answers with `result`, sends `competition`, and closes every connection. Only when `hello.features.competitionMode` is true. |
| `serverConfig` | Saves the server's port settings on the robot (`port`, `fallbackPort`, `nextFtc`, all three required) in `server.json`. The robot answers with `result`: `ok` with `data` `{restartNeeded: true, file}`, or an `error` sentence (an invalid value, or an OpMode is running). Used when the Robot Controller app next starts. See [Server port](#server-port). |

Commands that carry `req` get a `result` message with the same number (`ok`, and `error` text when it failed).

`tuneSave`, `tuneRevert`, `layoutPut`, and `serverConfig` write a file. From library 1.9.26 on, their `result` comes when the file is on the disk, and the robot reads and answers later messages, STOP among them, meanwhile: match answers by `req`, not by their order. A `tuneSave` saves the values of the moment it arrived. When several `layoutPut` messages wait for a slow disk, the robot writes only the newest layout and then answers all of them. From library 1.9.29 on, the others do the same. Several `tuneSave` messages that wait become one write with the newest values, several `tuneRevert` messages, too, and every sender is answered when that write is on the disk, or failed. Of several `serverConfig` messages, the newest is written, and a sender of different settings gets an `error` that names the saved ones. The robot refuses a command with an `error` ("The robot is still saving, so it did not take this one. Try again in a moment") when 1000 of the same connection already wait, or when 16 saves and reverts in turn wait. It disconnects a client that leaves more than 32 MB of messages unread.

### Late INIT and START

An INIT or START can wait in a paused connection and arrive seconds later, when nobody expects the robot to move. The app sends `sentTs` with both: the robot clock when it sent them, from `hello.ts` and the `ts` of later `values` and `pong` messages (absent while unknown). A robot library newer than 1.9.16 refuses one that arrives more than 1.5 s after `sentTs`, and says how late it was. That is enough for a packet that the laptop had to send again twice (about 0.9 s) on a slow link. A time ahead of the robot's clock, as after a restart of the robot app, is never late, and STOP is never checked. An older library ignores `sentTs`. From library 1.9.40 on, the same holds for `testStart` and for an `hwSet` that moves something: `signCheck`, `pairNudge`, `position`, `pwmLow`, `pwmHigh`, a nonzero `power` or `velocity`, and `pwmEnable` 1. The app sends `sentTs` with every `testStart` and `hwSet`; `stop`, `clearFault`, zero `power` or `velocity`, PWM off, `currentLimit`, `servoMin`, `servoMax`, `watch`, and `snapshot` are never refused for being late. The same holds for `set`, `tune`, `testApply`, and `tuneRevert`, because a target or a gain can move a mechanism; the value `false` is never refused. From library 1.9.41 on, neither is a `set` or `tune` of 0 that certainly stops something: for the role `velocity`, `output`, or `appliedVolts`, for a `setpoint` or `goal` of a `flywheel` or `roller`, or for units of `power` or of a speed (`ticks/s`, `RPM`, `deg/s`). Without units, a name that ends in `rpm`, `rps`, `tps`, `velocity`, `speed`, or `power` counts. Units and names do not count when the name contains a word of a limit or a helper (`max`, `min`, `hold`, `grip`, `ready`, `margin`, or `kV`, also joined as in `HOLDPOWER`), or when a speed is for an arm, a lift, a claw, or something else that moves to a position. Any other 0 is refused, because it can move something: a motion profile with a top speed of 0 is off, and the mechanism jumps to its goal. Choosers and number lists are refused too. That library also refuses a command that another connection sent before a stop that is already there: an older value (`set`, `tune`, `tuneRevert`, or `testApply`) for the same topic or tunable, an older Device Tester command after `stop`, an OpMode STOP, or zero power for the same device, an older INIT or START after STOP, and an older `testStart` after `testStop`. So the app sends `sentTs` with the stops, too, and no stop is ever refused for its time. It also holds for `testRebuild`, because the team's own constructor can move a servo. STOP ALL needs nothing more: a command sent before it over a connection that went silent arrives late. A refused command with `req` also writes a log line on the robot.

### Automatic STOP

A STOP that nobody pressed says which run it is for, so one that arrives late never ends a newer run: `{"t": "opmode", "action": "stop", "run": {"name": "Left auto", "ts": 81250.5}}`. `ts` is the `ts` of the run's `opmodeState` (INIT or RUNNING); it is absent when the app does not know it. A robot library newer than 1.9.16 does not stop when it is certain that another run is in INIT or running: an OpMode with another name, or with the same name and an INIT later than `ts`. It then answers `ok` with `data` `{"otherRun": "Drive"}`, the OpMode that goes on, and the app says so. In doubt, it stops.

A STOP from a person (**STOP** or **Esc**) never carries `run`, so it is not limited to one run: it stops whatever runs. An older library ignores `run` and stops whatever runs.

## Device Tester

`hwSet` drives one device, and only while the built-in OpMode `Kinetic Device Tester` (`DEVICE_TESTER_OPMODE`) is in INIT or running; never in competition mode. Motors and continuous servos stop when no `power` or `velocity` command arrived for them in the last second, and everything stops when the OpMode stops. The props:

| `prop` | `name` | `value` | Does |
|---|---|---|---|
| `power` | motor or continuous servo | -1 to 1 | Sets the power. |
| `position` | servo | 0 to 1 | Sets the position, clamped to the servo's marked range (`servoMin`, `servoMax`). |
| `velocity` | motor | ticks/s | Runs the motor with the encoder: switches it to `RUN_USING_ENCODER` and sets the velocity, so the hub's own velocity loop holds it. A later `power`, `signCheck`, or `pairNudge` switches it back to `RUN_WITHOUT_ENCODER`. The app shows the speed in RPM from the motor picked in the tester. |
| `stop` | (none) | (none) | Stops every motor and continuous servo, and a running check. |
| `currentLimit` | (none) | 0, or 0.1 to 15 A | The over-current trip; 0 turns the current checks off for this run. |
| `clearFault` | (none) | (none) | Clears the latched fault (`Tester/Fault`). |
| `signCheck` | motor | power 0.15 to 0.25 | Runs the motor forward for 300 ms, then sets `Tester/<motor>/SignCheck` to `ok` (the encoder counted up), `reversed` (it counted down), `no encoder change`, or `current with no motion` (no change, with the current checks on and a mean current of 1 A or more). |
| `pairNudge` | two motors, joined by a line break | power 0.05 to 0.4, either sign | Runs both for 300 ms and stops early when their moves differ by more than 20 ticks or 5% of the larger move, whichever is larger. Sets `Tester/Pair/Result` to `<status>: <sentence>`, status `ok`, `diverged`, `opposite` (the encoders counted in opposite directions), or `no encoder change`. |
| `servoMin`, `servoMax` | servo | 0 to 1 | The servo's range for this run (minimum below maximum); later positions outside it are clamped. |
| `pwmLow`, `pwmHigh` | servo | 500 to 2,500 µs | The servo's PWM range (the SDK default is 600 to 2,400 µs); put back when the OpMode stops. |
| `pwmEnable` | servo | 1 or 0 | Turns the servo's PWM on, or off (the servo goes limp, a safe state). |
| `watch` | an IMU, distance sensor, touch sensor, digital channel, or color sensor | 1 or 0 | Starts or keeps reading the sensor (1), or stops (0). Reads only; nothing moves. See [Sensor watch](#sensor-watch). |
| `snapshot` | motor, servo, or continuous servo | (ignored) | Reads the device's settings as the SDK reports them and publishes them once as the JSON string topic `Tester/Snapshot/<device>`. Reads only; nothing moves. |

A sign check or pair nudge runs only while nothing else moves; its result topic is empty while it runs and stays empty when it was interrupted (by `stop`, a fault, a `power` or `velocity` command to one of its motors, a nonzero one to any other device, competition mode, or the OpMode stopping). While a fault is latched, nonzero `power` and `velocity`, `signCheck`, `pairNudge`, `pwmLow`, `pwmHigh`, and `pwmEnable` 1 are refused with the fault's message; `stop`, `currentLimit`, `clearFault`, `position`, `servoMin`, `servoMax`, `watch`, and `pwmEnable` 0 never are. The tester also publishes `Tester/Fault` (the fault's message, or empty), `Tester/<motor>/peakA` and `meanA` (A), and `Tester/MinV` (V).

## Tuning tests

Messages for Drive Tuning and the mechanism tools (`test*` in `protocol.ts`). A robot accepts them only while `hello.features.tuning` lists the target kind (`drive` or `mechanism`): a tuning OpMode is in INIT or running, or the simulator registered one. The built-in tuning OpModes are `Kinetic Drive Tuning` (`DRIVE_TUNING_OPMODE`, kind `drive`) and `Kinetic Mechanism Tuning` (`MECHANISM_TUNING_OPMODE`, kind `mechanism`). They are never accepted in competition mode. The app sends them only while the feature lists the kind; a robot without it refuses each one (a `result` error when the command carries `req`).

| Message | Direction | Does |
|---|---|---|
| `testStart` | app to robot | Starts one test: `test` (the kind), `target` (`{kind, group}`), and `params`. |
| `testStop` | app to robot | Stops the test in the same robot loop. Always wins. |
| `testHeartbeat` | app to robot | Sent every 100 ms while a test runs; `held` is the hold-to-run state. With no heartbeat for 250 ms the robot zeroes every output. |
| `testApply`, `testRead` | app to robot | Sets a value live and reads it back, or only reads it. `target` names the value (`id`, `path`, `kind`, `applies`, `valid`). |
| `testRebuild` | app to robot | Rebuilds the team's follower or drive (`factory`) so values marked `rebuild` take effect. Drive targets only; refused while a test runs. |
| `testAck`, `testResend` | app to robot | Confirms the sample chunks up to `seq`, or asks for the chunks in `seqs` again. |
| `testClearFault` | app to robot | Clears a latched fault; new tests are refused until then. |
| `testProgress` | robot to app | A few times a second and on every state change: `state`, `elapsedS`, `message`, live `values`, and `fault` after a trip. |
| `testResult` | robot to app | A test finished, stopped, or faulted, or an apply or read answered (`apply`: `target`, `before`, `after`, `readBack`, `applies`, `error`). |
| `testSamples` | robot to app | Numbered chunks of sample rows (`seq`, `rows`); the first chunk names the `columns`, the first being the time. `seq` starts at 0 for each test. Never sent through `values`. |
| `simFault`, `simDrag` | app to simulator | Simulator only (`hello.features.simFaults`, `simDrag`): turn on a simulated fault; hold a mechanism where the user drags it. |

`applies` says when an applied value takes effect: `immediate`, `nextInit` (the next OpMode init, or the next test that builds the team's drive), `rebuild` (after `testRebuild`), or `deploy` (source only, after Build & deploy). A `fault` is a `TestFault`: `{kind, what, value, message}`, with `kind` one of `brownout`, `overCurrent`, `stall`, `hubUnresponsive`, `hubReset`, or `noBattery`. `what` is the hub name (`brownout`, `hubUnresponsive`), the motor name (`overCurrent`, `stall`), the SDK warning (`hubReset`), or empty; `value` is the volts or amps that tripped it (0 when there is none).

### Drive tests

The `test` of a drive `testStart` is one of `DriveTestKind`: `IMU`, `DIRECTIONS`, `PUSH_FORWARD`, `PUSH_LATERAL`, `SPIN_OFFSETS`, `OTOS`, `RAMP_FORWARD`, `RAMP_LATERAL`, `RAMP_ANGULAR`, `VMAX`, `DECEL`, `HEADING_BRAKE`, `HEADING_ID`, `BRAKE`, `TRANSLATIONAL_ID`, `FF_CHECK`, `FEEDBACK`, `ODOMETRY_CHECK`, `LOCALIZATION`, `VALIDATE`, and the Pedro Pathing 2.x loop kinds `PREDICTIVE_BRAKE`, `PIDF_LOOP`, and `CENTRIPETAL`. `OCTOQUAD` is reserved: a robot that does not know a kind, or that reserves it, refuses it with a message.

Its `params` (`DriveTestParams`; inches and radians):

| Key | Meaning |
|---|---|
| `motors` | Mecanum: `{fl, fr, bl, br}`; tank: `{left: [...], right: [...]}`. Each motor is `{name, direction}` (`FORWARD` or `REVERSE`, as the team's code sets it). A test without `motors` reuses the last configuration. |
| `localizer` | `{kind, names, factory?}`. `kind` is `driveEncoders`, `deadWheels2`, `deadWheels3`, `pinpoint`, `otos`, `octoquad`, or `teamFactory`; `names` are device names by job (for example `{par0, par1, perp}` or `{device}`); `factory` is `package.Class#method` for `teamFactory`. See below for the optional keys. |
| `imu` | `{name, logo, usb}`: the IMU's configured name and the hub faces (`UP`, `DOWN`, `FORWARD`, `BACKWARD`, `LEFT`, `RIGHT`). |
| `limits` | `{powerCap, distanceIn, crossDriftIn, headingRad, timeoutS}`. |
| `zeroPower` | `BRAKE` or `FLOAT`. |
| `rampRate`, `rampMax`, `triggerInPerS`, `trials`, `powers`, `distanceIn` | Per-test values (power per second, power, in/s, a count, powers, inches). |

Drive encoders and dead wheels give a pose only when `localizer` carries `inPerTick` (and optionally `lateralInPerTick`), with the hub IMU's heading. Without a readable IMU, the heading comes from the ticks: drive encoders divide the right side's travel minus the left side's by `turnDiameterIn` (twice the turn radius), and three dead wheels divide the right parallel pod's travel minus the left one's by `parSeparationIn` (the distance between the two parallel pods). Older apps sent `trackWidthIn` for both; the robot still reads it when the new keys are missing. Without them, a test that needs a pose refuses. `localizer.directions` gives the team's encoder directions: `{x, y}` for the Pinpoint, and one entry per pod job (`par`, `par0`, `par1`, `perp`) for dead wheels.

The app works out `turnDiameterIn` from the measured turn radius when the angular ramp ran; otherwise from the track width as the drive library means it: Road Runner (1.0 and 0.5.x) mecanum or X-drive 2 × track width, Road Runner tank the track width, Kinetic tank the track width, Kinetic mecanum the track width plus the wheelbase, and Kinetic X-drive √(track width² + wheelbase²).

### Mechanism tests

The [Mechanisms page](mechanisms.md) sends these with `target.kind` `mechanism`; the robot runs them in the `Kinetic Mechanism Tuning` OpMode or the simulator. The `test` of a mechanism `testStart` is one of `SWEEP`, `JOG`, `NUDGE`, `HOLD_PROBE`, `RAMP`, `STEP`, `SETPOINT_RUN`, `CHECKS`, `MAX_SPEED`, `EXERCISE`, `BURST`, and `COAST`. No kind is reserved now. A robot with an older library refuses the last four with "not built into this version of Kinetic yet". Only one mechanism test runs at a time.

Its `params` are the mechanism's `kinetic` object as `kinetic.project.json` stores it, with the test limits merged into `limits`:

| Key | Meaning |
|---|---|
| `type` | `lift`, `arm`, `turret`, `flywheel`, `roller`, or `servo` (required; a servo runs `CHECKS` only). |
| `name` | The mechanism name; live gains and published topics use it. |
| `motors` | `[{name, direction, encoder?, follower?}]`, at most 8, with `direction` `FORWARD` or `REVERSE` as the team's code sets it. The encoder is the motor marked `encoder`, else the first motor that is not a follower. Required except for a servo. |
| `limitSwitch`, `limitSwitchEnd` | A digital device name, and the end it is at: `min` (the default) or `max`. |
| `units`, `ticksPerUnit` | `in`, `deg`, `rev`, or `ticks` (the default), and encoder ticks per unit. |
| `calibration` | `{zeroTicks, topTicks, encoderSign, horizontalTicks}` in raw encoder ticks. Top must be past Zero in the direction of `encoderSign`. |
| `limits` | `{min, max}` (soft limits in units from Zero; both or neither, and only after calibration; without them a calibrated lift, arm, or turret uses its travel inset by 3% at each end), `powerCap` (default 0.4; `NUDGE` at most 0.35, `JOG` at most 0.2), `timeoutS`, and the runner's `currentCheck` and `currentLimitA`. |
| `gravity` | `NONE`, `STATIC`, or `COSINE` (default `STATIC` for a lift, `COSINE` for an arm, else `NONE`). |
| `gains` | `{kP, kI, kD, kS, kV, kA, kG}` in volts per unit; `kCos` is accepted for `kG`. |
| `profile` | `{maxVelocity, maxAcceleration}` in units per second, and per second squared. |
| `homing` | `limitSwitch`, `stall`, or `zeroHere`. |
| `servo`, `servoRange` | A servo name and its `{min, max}` from the range finder. |
| `applies` | `immediate` (the default) or `nextInit`, for the apply answers. |

Inside a test, positions are "up ticks": (raw − `zeroTicks`) × `encoderSign`, so up (or forward) is positive and Zero is 0. Without a calibration, Zero is the reading at the start.

| Kind | What it does | Its own params |
|---|---|---|
| `SWEEP` | Every motor floats at zero power while the student moves the mechanism by hand; the app marks Zero, Top, and Horizontal from the samples. Not hold-to-run. Result: start, end, min, and max ticks, and where the switch first read pressed. | `limits.timeoutS` (default 120 s) |
| `JOG` | Hold-to-run: drives at a low power inside a window (the soft limits, or before calibration ± `windowTicks` around `windowCenterTicks`), with the stall guard. Result: the move and the encoder sign it showed. | `direction` (+1 up, −1 down), `power` (default and at most 0.2), `windowTicks` (default 300), `windowCenterTicks` (raw; default the reading at the start) |
| `NUDGE` | Each motor alone, then all together: the power ramps up until the encoder moves. Gravity types record 0.5 s of drift first and nudge upward only. A paired run that diverges ends with a fault. | `sequence` (`alone`, `together`, or `both`, the default), `direction` |
| `HOLD_PROBE` | At mid-travel (or near level for an arm), raises the volts until the mechanism moves up, then lowers them until it moves down: kG is the midpoint and kS half the band. Repeats at 25% and 75% of travel and flags a spring or surgical tubing when kG changes. Time cap 40 s. Result: `kG`, `kS`, `upVolts`, `downVolts`, `neverFalls`, `springOrTubing`, and `checks`. | `voltsPerS` (default 1.0), `repeat` (default `true`) |
| `RAMP` | Volts ramp forward to the power cap or until a soft limit is near, coast 0.5 s, then the same in reverse. The app fits kS and kV from the rows (a flywheel's Tune step). | `voltsPerS` (default 1.5; 0.25 to 4), `reverse` (default `true`) |
| `STEP` | Constant volts for a short time, then 0.5 s of coast; the app reads a rough kV from the top speed. On a lift, arm, or turret the volts are lowered to stay well inside the soft limits, and the time cap is 4 s. | `volts` (default 2 V, or 4 V for a flywheel or roller; at most 4 V and 6 V), `direction`, `durationS` (default 1 s, or 2 s spinning) |
| `SETPOINT_RUN` | Closed loop through `KineticMechanismControl` with the live gains: each setpoint until at target, then a hold. Stops when the tracking error keeps growing or the mechanism moves against the reference. Result per setpoint: time to target, overshoot, and final error. | `setpoints` (or one `setpoint`; units, or units per second spinning), `holdS` (default 1 s), `tolerance` (default 1% of travel, or 5% of the speed) |
| `CHECKS` | The self-test suite; always ends with one `{id, result, message}` per check, `result` `pass`, `warn`, `fail`, or `skip`. A failed motion check skips the motion checks after it. Time cap 40 s. | `checks`: a list of ids (default all): `runMode`, `encoderAlive`, `direction`, `followerDirection`, `followerAgreement`, `softLimits`, `stall`, `homing`, `servo`, `zeroPowerFloat` (a flywheel with `bangBang` set, whose motors must be in FLOAT), and `countedVsFed` (after a `BURST`; skipped before one) |
| `MAX_SPEED` | A flywheel or roller at the power given (default the power cap) in `RUN_WITHOUT_ENCODER` and FLOAT until the speed is steady or `durationS` passes, then a spin-down. Needs the mentor power setting (`limits.powerCap`) and `onBlocks`. Result: the peak and steady speeds (ticks/s) and the battery volts, for the hub PIDF starting point. | `power` (above 0, at most the power cap; default the cap), `durationS` (0.5 to 5, default 3), `direction` (−1 spins backward) |
| `EXERCISE` | A flywheel's scripted pattern with the live gains: ramp up, coast, ramp down, then steps among three speeds, timing each move. Needs gains. | `speeds` (three, in units per second) or `setpoint` (then 60%, 80%, and 100% of it), `rampS` (0.5 to 10, default 2), `coastS` (0.5 to 5, default 1.5), `holdS` (0.5 to 5, default 1.5) |
| `BURST` | A flywheel held at the shot speed while a feeder pushes game pieces through it; measures each dip and recovery, the time to the at-speed band, and shots per second. Needs gains, `limits.powerCap`, and `onBlocks`. | `setpoint` (required, not 0; negative for a wheel that shoots in reverse, which a robot library up to 1.9.16 refuses; the speeds in the result then are negative too), `balls` (1 to 20, default 3), `intervalS` (0.3 to 5, default 1), `settleS` (0.2 to 3), `spinUpS` (1 to 10, default 5), `bandFrac` (0.01 to 0.3, default 0.05), `feeder` (`{pulseS, power, feedPosition, restPosition}`; the motor or servo comes from the mechanism, else by hand) |
| `COAST` | A flywheel or roller spins up, the power is cut with the motors floating, and the spin-down is recorded. The samples carry the spin-down. | `volts` (above 0, at most 12, default 6), `spinUpS` (0.5 to 6, default 3), `coastS` (1 to 15, default 6), `direction` |

Every mechanism test streams the same eight sample columns: `tNanos`, `power` (the largest power sent this loop, signed), `batteryVolts`, `appliedVolts` (power × battery), `position` and `velocity` (the encoder motor's raw ticks and ticks/s), `aux1` (the phase, or the setpoint index), and `aux2` (per kind: the second encoder, the limit switch, the commanded volts, or the reference).

`testApply` and `testRead` with a gain (`kP`, `kI`, `kD`, `kS`, `kV`, `kA`, `kG`, or `kCos`, named by the target's `id` or a `topic` path such as `Lift/kP`) change the session gains that `SETPOINT_RUN` uses, at once, also while it runs. Any other target is applied like a drive value and is refused while a test runs.

### Mechanism views

`KineticMechanismView` (`Kinetic.mechanismView(name, width, height)`) sends a mechanism drawing as one topic, `<name>/State`, with the `mechanismView` role, `meta.group` = the name, and `meta.kind` `mechanism2d`. It is a `double[]` topic whose structure rides once on its `meta.mech`, and is sent again only when the tree changes:

| Part | Content |
|---|---|
| `meta.mech` | `{w, h, units, nodes}`: the canvas width and height, the units (`in`, `cm`, or `mm`), and the nodes in the order they were added. Each node is `{name, parent, len, ang, color, weight, type, x, y}`: `type` is `root`, `ligament`, or `wheel`; `parent` is the node it hangs from; `len` and `ang` are the length and angle (degrees counterclockwise from the parent's direction) it was added with; `x` and `y` place a root. `color` and `weight` appear when set. |
| The value | A `double[]` with four slots per ligament and wheel, in the order they were added (a root has none): `[length, angle, targetLength, targetAngle]` for a ligament and `[speed, NaN, targetSpeed, NaN]` for a wheel. `NaN` means not set: the app then draws the length and angle the node was added with, and no target. |

The canvas has its origin at the bottom left. The Dashboard's [Mechanism view](widgets.md#mechanism-view) card draws it, with the target as a ghost. A mechanism without a drawing is drawn from its `meta.mech` `{type, units, min, max}` and its `setpoint` and `measured` topics instead.

### Mechanism simulator topics

The simulator (`robot/README.md`, **Simulator**) publishes these for mechanisms, with the topic names in the app's usual Topics list. All values are synthetic.

| Topic | Value | When |
|---|---|---|
| `Sim/Shooter/ExitSpeed` | number, m/s (`meta.group` `Shooter`): the exit speed of the last game piece the simulated flywheel launched | `--physics-flywheel` |
| `Sim/Shooter/Hits` | number: game pieces since INIT that left at the shot table's speed with the hood set right | `--physics-flywheel` |
| `Flywheel/kP` … `Flywheel/kG` | the seven writable gains of the flywheel's controller (role `gain`), with defaults from the plant | `--physics-flywheel` |
| `Flywheel/Setpoint`, `Measured`, `Output`, `AtTarget`, `Error`, `Velocity`, `AppliedVolts` | the controller's readouts, as `KineticMechanismControl` publishes them | `--physics-flywheel` |
| `Lift/Target in`, `Arm/Target deg`, `Turret/Target deg` | numbers the simulated TeleOp holds each mechanism at (inches, degrees, and degrees from facing forward) | `--profile mechanisms` |
| `Lift/kP` … `Lift/kG`, `Arm/…`, `Turret/…` | the live gains of each mechanism's controller | `--profile mechanisms` |

With `--physics-flywheel` the demo robot also has a hood servo named `hood` (a device, not a topic).

## Robot health

With `hello.features.diag`, the robot has Kinetic's robot health (see [Hardware](hardware.md#robot-health)):

- `hwMonitor` takes `scope`: `all` (the default: every device plus the hubs) or `hubs` (only the hub readings, at most 2 Hz). Motor current is read only at 5 Hz or slower. Each client has its own request, which ends when it disconnects; the robot runs them merged (`all` beats `hubs`, and the highest `hz` wins).
- `hwSet` (Device Tester only) takes `prop` `currentLimit`, `clearFault`, and `watch` too (see [Device Tester commands](#device-tester-commands) and [Sensor watch](#sensor-watch)).
- The robot sends these topics (`DIAG_TOPICS` and `hubTopic` in `protocol.ts`). None is sent in competition mode.

| Topic | Meaning |
|---|---|
| `Robot/HubWarnings` | Text list (role `hubWarnings`): the SDK's hub warnings, without repeats, once a second while a laptop is connected. |
| `Robot/LoopMs` (role `loopTime`), `Robot/LoopMsP95`, `Robot/LoopMsMax`, `Robot/LoopHz` | The OpMode's loop time over the last second (see [Loop time and robot health topics](robot-api.md#loop-time-and-robot-health-topics)). |
| `Kinetic/MonitorMs` | One hardware monitor pass, ms. |
| `Robot/HeapUsedMB`, `Robot/HeapMaxMB` | The robot app's memory, MB. |
| `HW/<hub>/inputV`, `minInputV`, `auxV` | V: the input, its lowest since the last OpMode INIT, and the 5 V rail. |
| `HW/<hub>/currentA`, `gpioA`, `i2cA` | A: the hub's total, GPIO, and I2C currents. |
| `HW/<hub>/tempC` | °C. |
| `HW/<hub>/notResponding`, `bulkMode` | Boolean; `AUTO`, `MANUAL`, or `OFF`. |
| `Tester/Fault` | Text, empty when none: the Device Tester's latched guard trip. |
| `Tester/MinV` | V: the lowest hub input while the Device Tester drove a device. |
| `Tester/<motor>/peakA`, `Tester/<motor>/meanA` | A: the peak and average current of a motor's last hold. |
| `Tester/Sensor/<name>/<field>` | A watched sensor's reading: number or boolean, per field. Only while the Device Tester watches the sensor. See [Sensor watch](#sensor-watch). |

Each hub reading carries `meta.group` = the hub's name.

### Device Tester commands

`hwSet` drives one device of the **Kinetic Device Tester** OpMode (`HwSetCmd` in `protocol.ts`). The robot refuses it in competition mode and whenever that OpMode is not in INIT or running, and answers a command that carries `req` with a `result` (an `error` sentence when it was refused). The OpMode applies accepted commands on its own thread.

| `prop` | `name` | `value` | Does |
|---|---|---|---|
| `power` | A motor or continuous servo | -1 to 1 | Runs it. A device with no `power` or `velocity` command for 1 s stops; the app resends every 200 ms while a button is held. |
| `velocity` | A motor (`DcMotorEx`) | ticks per second | Runs it with the motor's velocity control. |
| `position` | A servo | 0 to 1 | Moves it. |
| `stop` | Not used | Not used | Stops every motor and continuous servo. |
| `currentLimit` | Ignored | 0, or 0.1 to 15 (A) | With `hello.features.diag`: sets the guard's current limit for this run, and the current alert of every motor already run. 0 turns the current and current-alert checks off; brownout and hub checks stay on. |
| `clearFault` | Ignored | Not used | With `hello.features.diag`: clears the latched trip and enables every motor the guard disabled. |
| `watch` | An IMU, distance sensor, touch sensor, digital channel, or color sensor | 1 or 0 | Starts or keeps reading the sensor (1), or stops reading it (0). See [Sensor watch](#sensor-watch). |

Any other `prop` is refused as unknown. While a trip is latched, `power` and `velocity` other than 0 are refused with the trip's message; `position` and 0 still work. The guard's rules and its `Tester/*` topics are in [Current limit and faults](hardware.md#current-limit-and-faults): `Tester/Fault` holds the latched trip's `message` (empty when none, and again after the OpMode stops), the same text as a `TestFault` `message`.

### Sensor watch

`watch` is what the Hardware page's [Robot check](hardware.md#robot-check) uses. The robot reads a sensor of the active configuration on the Device Tester's own OpMode thread and publishes it as topics. It never moves a motor or a servo, and a latched trip does not stop it. `name` is the configured name of an IMU, a distance sensor, a touch sensor, a digital channel, or a normalized color sensor.

- `value` 1 starts the watch, and resending it keeps it. The app resends it every 500 ms (`TESTER_WATCH_RESEND_MS`). A watch ends 2 s after the last resend (`TESTER_WATCH_TTL_MS`), when the app sends `value` 0, when the OpMode stops, and when competition mode turns on.
- At most 4 sensors are watched at once (`TESTER_WATCH_MAX`). A fifth is refused, and the reply names the sensors being watched.
- The robot reads each watched sensor at most 10 times a second.
- A command with `req` gets a `result`: `ok` with `data.msg` of `Watching <name> (<fields>)` or `Stopped watching <name>`, or an `error` sentence. A resend replies `Watching <name>` with no field list, and `value` 0 on a sensor that is not watched replies `<name> was not being watched` (as `ok`). The robot refuses a `value` other than 1 or 0, a name that is not in the active configuration, and a device the Robot check does not read.
- The Device Tester's telemetry on the Driver Station lists the watched sensors on a **Watching** line.

The fields (`TesterSensorField`, with `testerSensorTopic(name, field)` building the topic):

| Topic | Sensor | Value |
|---|---|---|
| `Tester/Sensor/<name>/yaw` | IMU | Yaw, in degrees. |
| `Tester/Sensor/<name>/angularVelocity` | IMU | Yaw rate, in degrees per second. |
| `Tester/Sensor/<name>/distance` | Distance sensor | Distance, in mm. |
| `Tester/Sensor/<name>/state` | Touch sensor or digital channel | Boolean: pressed, or the channel reads high. |
| `Tester/Sensor/<name>/red`, `green`, `blue`, `alpha` | Color sensor | Normalized 0 to 1, no unit. |

The robot reads each sensor with the SDK's own methods, found by name, like the hub readings. A field the SDK on the robot does not have is never published; the robot logs `Robot Check: <name>: <field>: Not reported by this SDK` once for that watch, and the app shows the reading as empty. A read that fails is logged once the same way (`could not be read`). The simulator answers `watch` for its own IMU, touch sensor, and distance sensor with the same limits, so the Robot check works without a robot.

## Recording files

A recording is a JSON Lines file (one JSON object per line), written on the laptop:

| Line | Meaning |
|---|---|
| `{"lt": <ms>, "m": <message>}` | One message the robot sent, with the laptop's time. |
| `{"lt": <ms>, "mark": {"kind", "label", "data"?}}` | A mark. `kind` is `practice` (a practice match's start, phases, and end; the phases make the match phase bands), `cue`, `shot`, `note`, `gain`, `test`, `robot`, or `diag` (a fault Kinetic latched, or a lost and restored link). `label` is short text, and `data` any JSON object. A reader skips a kind it does not know. See [Marks and match phases](logs-replay.md#marks-and-match-phases). |
| `{"lt": <ms>, "app": {"latencyMs": <n>}}` | The laptop link's round trip when a pong arrived (the **Laptop link (ms)** series). |

A reader skips lines of any other kind, so files from older and newer versions of Kinetic load. Versions of Kinetic from before marks count a mark line as a bad line and skip it, so they open a recording with marks, without them.

A robot mark is not a line of its own: `Kinetic.mark("text")` sends a `log` message with `src` `mark` (the same as `Kinetic.log("info", "mark", "text")`), and the viewer shows it as a `robot` mark. In competition mode `Kinetic.mark` sends nothing. The app writes the `gain` and `test` marks itself, from the gains and tests it sends.

## Server port

The server listens on 5810 unless that port is taken, NextFTC's telemetry server needs it, or `server.json` names another port. The robot's port settings are in `server.json` in the Kinetic storage folder (`/sdcard/FIRST/kinetic/server.json` on a robot), read when the Robot Controller app starts:

```json
{
  "port": 5810,
  "fallbackPort": 5812,
  "nextFtc": "yield"
}
```

- `port`: the port the server tries first. `fallbackPort`: the port it tries when `port` is in use.
- `nextFtc`: what Kinetic does when NextFTC's telemetry server (port 5810) is in the robot code. `yield` starts Kinetic on `fallbackPort`; `keep` keeps Kinetic on `port`, and NextFTC's server then cannot start.
- Each port is a whole number from 1024 to 65535, and the two ports differ. These are refused: 5800 to 5809 (the Limelight), 8000 (FTC Dashboard), 8001 and 8002 (Panels), and 8080 (the Robot Controller's web server).
- A missing file gives the defaults (5810, 5812, and `yield`). An unreadable or invalid file gives the defaults and one warning in the robot log.

The app writes the file with the `serverConfig` command (**Settings > Network > Robot server port**); the file is easy to edit by hand too. The robot refuses the command while an OpMode runs.

`hello.serverPort` is `{port, reason, config?}`. `reason` is `configured` (the server is on `port`), `fallback-busy` (`port` was in use when the Robot Controller app started), or `fallback-nextftc` (NextFTC is in the robot code and `nextFtc` is `yield`). `config` holds the saved settings when the robot read them.

When the user types no port, the app tries the port that worked last time for that address, then the other of 5810 and 5812. While another port is left to try, a socket that opens but does not send Kinetic's `hello` first (a `server` starting with `kinetic-robot/`) within 3 seconds is another program's server, and the app tries the next port. A typed port is the only one tried.

## Tunables

`tunables` lists every group with its fields (`id` is `<Group>.<FIELD>`, plus `type`, `value`, `defaultValue`, `saved`, `modified`, and `readOnly`). A field with `@KineticTunable` also carries these keys, flat on the field (not nested under `meta`): `label`, `units`, `min`, `max`, `step`, `description`, `role` (such as `gain` or `setpoint`), `declared` (true when the annotation is present and its range is valid), and `whileRunning` (false: the robot refuses a change while an OpMode is running). Every field also carries `source`, where the robot found it: `kinetic` (absent means the same), `ftcDashboard` (an FTC Dashboard `@Config` class, from `Kinetic.tunablesFromAnnotations()`), or `panels` (a Panels `@Configurable` class, from `KineticPanels.configurables()`). The app shows it as a badge, and a value from FTC Dashboard also carries the note that FTC Dashboard can change it too. The app shows a `source` it does not know as Kinetic's. A class with `@KineticTunable` carries `label` and `description` on its group. The robot enforces `min` and `max`: a `tune` or a saved value outside them gets a `result` with a readable `error`.

`fixedLength` (a number, on an array field, absent for most) says a 1-D array keeps its length, so an editor offers no add or remove. The robot sets it for an OpenCV `Scalar` (published as `double[]`) and `Rect` (published as `int[]`: x, y, width, and height), both 4, and for a `public static final` 1-D array, at the array's length (an empty one has none). A `tune` of another length gets a `result` with a readable `error` that names the length. A write to an OpenCV field replaces its object; a write to a final array lands in the same array.

The `tunables` message and `GET /api/tunables` also carry `protocol` (`kinetic-tuning/1`), `overrides` (how many fields differ from the code), and `snapshot`: one line per such field, `<id> = <value>   (code <default>)`, with `, saved on the robot` inside the parentheses when it is saved there (after two comment lines that start with `#`). The app's **Snapshot…** shows it.

The read-only boolean topic `Kinetic/LiveTuning` is false while the robot code locks live tuning (`Kinetic.liveTuning(false)`); the robot then refuses `set`, `tune`, `tuneSave`, and `tuneRevert`. `hello.features.liveTuning` gives the state at connect.

## Competition mode

`hello.features.competitionMode` is true when the robot accepts the `competition` command. The app sends `{"t": "competition", "enabled": true, "req": 7}` once, when the user turns on **Competition mode** (app setting `competitionMode`) while connected. The robot writes the flag file `/sdcard/FIRST/kinetic.competition`, answers with `result`, and sends:

```json
{"t": "competition", "enabled": true, "sources": ["app"], "closingInMs": 250,
 "flagFile": "/sdcard/FIRST/kinetic.competition", "message": "Competition mode is on: the Kinetic server stops so only the Driver Station talks to the robot."}
```

`message` is one sentence for the app (the robot's text also names the [match rules](controllers.md#match-rules)). `sources` lists what turned it on: `code` (`Kinetic.competitionMode(true)`), `file` (the flag file), and `app` (this command). `flagFile` is `null` when the file could not be written. After `closingInMs` the robot closes every connection and stops listening on its port until competition mode is turned off on the robot (see [Competition mode](robot-api.md#competition-mode)). While the app setting is on, the app makes no robot connection and no HTTP request to the robot.

Other `hello.features` keys: `roles` (the library sets `meta.role`), `gamepadMonitor`, and `controls` (see below); `diag` (see [Robot health](#robot-health)); `logsFull` (the robot serves the whole log, the log list, and the log files; see [Transport](#transport)); `tuning` (the test targets the robot accepts now; see [Tuning tests](#tuning-tests)); and, from the simulator only, `simFaults` and `simDrag`.

## Gamepad monitor and controller labels

The [Controllers](controllers.md) page reads the robot's real gamepads through the **gamepad monitor**, and the action labels robot code declares with `Kinetic.controls`. The TypeScript names are in [`app/shared/protocol/gamepads.ts`](../app/shared/protocol/gamepads.ts) (`GAMEPAD_TOPICS`, `GAMEPAD_BITS`, `GAMEPAD_FLAGS`, `CONTROL_IDS`, and `ControlMapValue`); the Java side is `com.kinetic.core.GamepadSnapshot` and `com.kinetic.KineticControls`.

**Features.** `hello.features.gamepadMonitor` is true when the robot can sample its gamepads (the FTC glue or the simulator provides them), and `hello.features.controls` is true when the library has `Kinetic.controls`.

**The lease.** The app sends `{"t": "gamepadMonitor", "enabled": true, "hz": 25}` when the Controllers page shows its Robot source, again every 2 s (`GAMEPAD_MONITOR_RENEW_MS`) and after every reconnect, and `enabled: false` when the page closes or switches source. `hz` is clamped to 5 to 50 (default 25). The robot keeps one request per connection and samples at the highest rate requested; a request ends when its connection closes, when it sends `enabled: false`, or when no renewal arrived for 5 s (`GAMEPAD_MONITOR_LEASE_MS`), so a sleeping laptop does not keep the monitor on. Nothing is sampled in competition mode or while no laptop is connected.

**Topics** (kind `value`):

| Topic | Type | Role | Value |
|---|---|---|---|
| `Kinetic/Gamepad1`, `Kinetic/Gamepad2` | `double[]` | `gamepad` (`meta.group` `gamepad1`, `gamepad2`) | The snapshot below. Sent when it changes, and again once a second while it does not, so the app treats a snapshot older than 2 s as stale. |
| `Kinetic/Gamepad1/Type`, `Kinetic/Gamepad2/Type` | `string` | `gamepadType` | The SDK `Gamepad.Type` name (`XBOX_360`, `LOGITECH_F310`, `SONY_PS4`, `SONY_PS4_SUPPORTED_BY_KERNEL`, `UNKNOWN`), or `""`. Sent when it changes. |
| `Kinetic/Controls/<name>` | `json` | `controlMap` (`meta.label` = the name) | One `Kinetic.controls` map, below. |

When the monitor stops, the last values stay in the topic store. Session recordings keep these topics like any others.

**The snapshot** (`double[13]`, layout version 1):

| Index | Meaning |
|---|---|
| 0 | Layout version, `1`. |
| 1-4 | `left_stick_x`, `left_stick_y`, `right_stick_x`, `right_stick_y`, rounded to 0.001, with the SDK's signs (y is negative when the stick is pushed up). |
| 5-6 | `left_trigger`, `right_trigger`, 0 to 1, rounded to 0.001. |
| 7 | Button bits, bit 0 first: `a`, `b`, `x`, `y`, `dpad_up`, `dpad_down`, `dpad_left`, `dpad_right`, `left_bumper`, `right_bumper`, `back`, `start`, `guide`, `left_stick_button`, `right_stick_button`, `touchpad`, `touchpad_finger_1`, `touchpad_finger_2` (bits 0 to 17; an integer, exact in a double). |
| 8-11 | Touchpad finger 1 x and y, finger 2 x and y (-1 to 1; 0 when the finger is up or the controller has no touchpad), rounded to 0.001. |
| 12 | Flags: 1 = a controller is assigned on the Driver Station (`id != -1`), 2 = a Kinetic laptop gamepad is driving this slot, 4 = synthetic (`id == -2`), 8 = no OpMode is active (the other values are 0). |

There is no time field: the SDK's gamepad timestamp is in the Driver Station's clock, so the app measures "Last input" from value changes itself. A snapshot with another version or length shows the status "Gamepad data not supported". The robot never calls the SDK's "was pressed" or "was released" getters, which clear a flag that team code reads (see [The gamepad monitor](robot-api.md#the-gamepad-monitor)).

**A control map** (`ControlMapValue`):

```json
{
  "v": 1,
  "name": "Main TeleOp",
  "opMode": "Main TeleOp",
  "bindings": [
    { "pad": 1, "control": "left_stick", "action": "Drive", "mode": "axis" },
    { "pad": 1, "control": "a", "with": ["left_bumper"], "action": "Reset heading", "mode": "press", "note": "Face away from the drivers first" },
    { "pad": 2, "control": "dpad_left", "action": "Red alliance", "mode": "press", "initOnly": true }
  ]
}
```

`control` is a control id from `CONTROL_IDS` (the SDK field names, plus `left_stick`, `right_stick`, and the four stick axes), or the text as written when the library did not recognize it. `with` lists the controls held first. `mode` is `press`, `hold`, `toggle`, `axis`, or `other`. `opMode` defaults to the map's name; the app matches maps to the running OpMode by `opMode`, then by `name`. The robot publishes the whole map again after every change, and an unchanged map is not sent again.

## Auto Builder files and endpoints

The [Auto Builder](auto-builder.md) stores each project as three kinds of JSON files. The TypeScript types are in [`app/shared/protocol/autoBuilder.ts`](../app/shared/protocol/autoBuilder.ts) (`KProject`, `KPath`, `KAuto`, `KCommandNode`, and the `RobotAuto*` responses); the Java classes in `com.kinetic.auto` read the same fields. Units are inches, degrees, and seconds.

### Files and where they live

| Relative path | Contents |
|---|---|
| `kinetic.project.json` | `KProject`: the robot, default constraints, field, frame, alliance flip, controller gains, linked waypoints, and no-go areas. |
| `paths/<name>.kpath` | `KPath`: one path. |
| `autos/<name>.kauto` | `KAuto`: one auto. |

| Location | Root folder |
|---|---|
| Robot project (Android Studio), built into the robot app | `TeamCode/src/main/assets/kinetic/` (in the app: the assets folder `kinetic/`) |
| Robot SD card, written by **Send to robot** | `/sdcard/FIRST/kinetic/autos/` |
| Simulator | `<--storage folder>/autos/` |

- **Flat names.** There are no subfolders: the file name without its extension is the file's identity, and the `name` field inside must equal it. `folder` is only for grouping in the editor.
- **Valid paths** (`isValidAutoPath` in TypeScript, `AutoFiles.validPath` in Java): exactly `kinetic.project.json`, `paths/NAME.kpath`, or `autos/NAME.kauto`, where NAME is 1 to 64 characters of letters, digits, spaces, `_`, `.`, and `-`, starts with a letter or digit, does not end with a space or `.`, does not contain `..`, and is not a Windows device name (`con`, `nul`, `com1`, and so on).
- **Size and encoding.** UTF-8, at most `AUTO_FILE_MAX_BYTES` (1,048,576 bytes).
- **Version.** Every file has `"version": 1`.
- **Hash.** `autoFileHash` / `AutoFiles.hash`: FNV-1a 32-bit over the UTF-8 bytes, as 8 lowercase hex digits (`""` → `811c9dc5`, `"a"` → `e40c292c`, `"kinetic"` → `6fefd814`). The app compares hashes to tell whether the robot's copy differs.
- **Newer wins.** The robot uses the SD card copy when there is no copy in the app, or when the SD card file is at least as new as the app's install time (`PackageInfo.lastUpdateTime`); otherwise the copy built into the app.
- **Parsing is tolerant.** Missing optional fields get their defaults, unknown fields are ignored (and dropped when the editor saves), and missing or non-finite geometry is an error that names the field, for example `waypoints[2].anchor.x is not a number`.

### `kinetic.project.json`

| Field | Type | Default | Meaning |
|---|---|---|---|
| `frame` | `"pedro"` or `"ftc"` | `"pedro"` | Coordinate frame of the project (see [Field topics](#field-topics) for the two frames). |
| `fieldPreset`, `fieldSizeIn`, `fieldTiles` | text, number, number | `"biobuzz-2026"`, 141.348, 6 | Field drawing and size (wall to wall). |
| `robot` | object | see below | The robot block. |
| `holonomic` | boolean | `true` | Default drive style of paths. |
| `defaultConstraints` | constraints | 40 in/s, 40 in/s², 270 deg/s, 540 deg/s² | Speed limits of paths that use the project defaults. |
| `batteryScale` | 0.5 to 1 | 1 | Scales the physical top speed. |
| `allianceFlip` | `"none"`, `"mirrorX"`, `"mirrorY"`, `"rotate180"` | `"mirrorX"` | How the other alliance's version is made. Defined in the pedro frame: `mirrorX` is x → S − x, rotation → 180° − r; `mirrorY` is y → S − y, rotation → −r; `rotate180` is both, rotation + 180°. The default is for a file without the key; a new project in the app writes `"rotate180"`. |
| `defaultAlliance` | `"red"` or `"blue"` | `"red"` | The alliance the files are drawn for. |
| `controller` | object | | `translation` and `rotation` `{ kP, kI, kD }` (3, 0, 0 each) and `feedforward` `{ kV, kA, kStatic, units? }` (0, 0, 0). `units` is `"power"` (the default, not written) or `"volts"` (volts per in/s, per in/s², and static volts; the robot divides by the battery voltage). |
| `linkedWaypoints` | `{ name: { x, y } }` | `{}` | Shared positions of linked waypoints. |
| `keepOut` | no-go area list | `[]` | See below. |
| `wallMarginIn` | number | 0 | Clearance from the field walls. |
| `collisionMode` | `"warn"` or `"refuse"` | `"warn"` | What the robot does with an auto that hits a no-go area. |
| `namedCommands` | `{ name: { previewSeconds?, description? } }` | `{}` | Editor hints only. |
| `season` | a season pack id, or `"none"` | (absent) | Locks the [season rules](settings.md#season-rules) for everyone who opens the project: `"none"` means no pack (standard timings, no scoring). Without it, each laptop uses its own choice. An id Kinetic does not have falls back to that choice. |

`robot`: `widthIn`, `lengthIn` (frame, 18 × 18), `bumperIn` (added on each side, 0), `drivetrain` (`mecanum`, `xdrive`, `swerve`, or `tank`), `trackWidthIn` (14), `wheelbaseIn` (13), `wheelDiameterIn` (4.094), `maxWheelSpeedIn` (in/s at the wheel; about 66.9 for 312 RPM), `motor` (`{ rpm, gearRatio }` or `null`), `massLb` (30), `moiLbIn2` (or `null`), `trackingOffset` (`{ xIn, yIn }` from the frame center, x forward, y left), `mechanisms` (`[{ name, xIn, yIn, headingDeg }]`), `strafeMultiplier` (optional; `KineticMecanum.fromProject` uses 1 when it is missing), and `provenance` (optional: where a field's value came from, `{ <field>: "measured" | "datasheet" | "typed" | "estimated" }`; **Drive Tuning** marks the values it measured). Keys Kinetic does not know are kept when it saves the file.

Constraints (`KConstraints`, also used by paths and zones): `maxVelIn`, `maxAccIn`, `maxDecIn` (`null` = `maxAccIn`), `maxAngVelDeg`, `maxAngAccDeg`, `maxCentripetalIn` (`null` = `maxAccIn`), and `unlimited` (only the physical limits apply). Values must be above 0.

No-go areas (`KKeepOut`): `id` (stable, `[A-Za-z0-9_-]`), `name`, `shape` (`{ type: "rect", cx, cy, w, h, rotationDeg }`, `{ type: "circle", cx, cy, r }`, or `{ type: "polygon", points: [{ x, y }, ...] }` with 3 or more points), `marginIn`, `alliance` (`"both"`, `"red"`, or `"blue"`: robots of which alliance avoid it), `autoOnly`, `enabled`, `source` (`"preset:<preset>:<structure>"` when it came from a field preset), and `mirrorOf` (the id of the area it mirrors). Shapes are real field coordinates in the project frame and are never flipped.

### `paths/<name>.kpath`

| Field | Meaning |
|---|---|
| `name`, `folder`, `frame` | The file name, display folder, and the frame the path is drawn in. |
| `waypoints` | 2 or more `{ anchor: { x, y }, prevControl, nextControl, linkedName?, locked? }`. Segment i is a cubic Bezier from `anchor[i]` through `nextControl[i]` and `prevControl[i+1]` to `anchor[i+1]`; a `null` control is the anchor itself. |
| `rotationTargets` | `[{ t, rotationDeg }]`. |
| `eventMarkers` | `[{ name, t, endT?, command }]`. `endT` makes a zoned marker; `command` `null` runs the named command called `name`. |
| `constraintZones` | `[{ name, minT, maxT, constraints }]`; the first matching zone wins. |
| `pointTowardsZones` | `[{ name, minT, maxT, x, y, offsetDeg, mechanism? }]`. |
| `globalConstraints`, `useDefaultConstraints` | The path's own limits, used when `useDefaultConstraints` is `false`. |
| `idealStartingState`, `goalEndState` | `{ velocityIn, rotationDeg }` at the start and the end. |
| `reversed` | Non-holonomic paths drive backward. |
| `holonomic` | `true`, `false`, or absent (the project's default). |

Positions `t`, `endT`, `minT`, and `maxT` are in waypoint units: `0` is the first waypoint, `1.5` is halfway between the second and the third.

### `autos/<name>.kauto`

```json
{
  "version": 1,
  "name": "Near 3",
  "folder": null,
  "startingPose": null,
  "resetPose": true,
  "command": { "type": "sequential", "children": [
    { "type": "path", "path": "Near 1" },
    { "type": "named", "name": "score" },
    { "type": "deadline", "children": [
      { "type": "path", "path": "Near 2" },
      { "type": "named", "name": "intake" } ] },
    { "type": "wait", "seconds": 0.5 }
  ] }
}
```

- `startingPose`: `{ x, y, rotationDeg }`, or `null` for the start of the first path.
- `resetPose` (default `true`): reset the robot's pose to the starting pose at START.
- Command nodes: `sequential`, `parallel`, `race`, and `deadline` (`children`; the first child of a deadline is the deadline), `path` (`path`: a path name), `named` (`name`), and `wait` (`seconds`). The root is a `sequential` node. Two paths may not run at the same time, and a marker's command may not contain a path.

### Robot endpoints

Both are on the robot's Kinetic port, 5810 (or the fallback port; see [Server port](#server-port)) (`HTTP_ENDPOINTS.autos` and `HTTP_ENDPOINTS.autosFile`):

| Request | Success | Errors |
|---|---|---|
| `GET /api/autos` | 200 `RobotAutoList`: `{ root, apkTime, version, files }` | 503 when the robot has neither a storage folder nor files in the app |
| `GET /api/autos/file?path=REL` | 200, the file's bytes as `application/json; charset=utf-8`, with headers `X-Kinetic-Source` (`sdcard` or `apk`) and `X-Kinetic-Hash` | 400 bad path, 404 missing |
| `PUT /api/autos/file?path=REL` | 200 `RobotAutoPutResult`: `{ ok, path, size, mtime, hash }` | 400 bad path, not UTF-8, not JSON, not an object, `version` not 1, or `name` not the file name; 411 no `Content-Length`; 413 larger than 1 MiB (not read); 415 a `Content-Type` that is not JSON (none is fine); 503 no storage folder; 500 the write failed |
| `DELETE /api/autos/file?path=REL` | 200 `RobotAutoDeleteResult`: `{ ok, path, deleted, apkCopy }` | 400 bad path; 404 no SD card copy (the message says when only the app has the file) |
| `OPTIONS` | 204, allowing `GET, PUT, DELETE, POST, OPTIONS` | |

- Each `files` entry (`RobotAutoFile`) is `{ path, size, mtime, hash, source, sdcard, apk }`: the effective copy's size, time in milliseconds, hash, and source, and which copies exist. `root` is the SD card folder (`null` when there is none), `apkTime` the app's install time in milliseconds (or `null`), and `version` a counter that goes up with every write and delete.
- PUT stores the body exactly as received: it writes `<file>.tmp`, syncs it, and renames it over the old file. DELETE removes only the SD card copy; a copy built into the app stays.
- Errors are one-sentence `text/plain` messages, which the app shows as they are. Responses expose the `X-Kinetic-*` headers to cross-origin requests.
- PUT and DELETE are accepted only on `/api/autos/file`; every other path still answers 405.
- The runner reloads changed files during INIT (at most once a second) and at START, never while an auto runs.

For example, with curl:

```sh
curl http://192.168.43.1:5810/api/autos
curl "http://192.168.43.1:5810/api/autos/file?path=autos/Near%203.kauto"
curl -X PUT -H "Content-Type: application/json" --data-binary @"Near 3.kauto" \
     "http://192.168.43.1:5810/api/autos/file?path=autos/Near%203.kauto"
```

### Desktop app (Electron IPC)

The app reads and writes a project folder through the `autos` namespace of [`app/shared/ipc.ts`](../app/shared/ipc.ts): `projectRoot(projectDir)` (the `TeamCode/src/main/assets/kinetic` folder of a project, not created), `chooseFolder()`, `folderInside(dir)` (the folder for Kinetic files below a folder that the user chose, or null), `list(root)`, `read(root, rel)`, `write(root, rel, text)`, `remove(root, rel)` (moves the file to the trash), and `rename(root, from, to)`. A root must end with `TeamCode/src/main/assets/kinetic` or be a folder the user chose; relative paths follow the same rule as the robot, links that lead out of the root are refused, and writes are checked (size, a JSON object with `version` 1) and atomic.

The Controllers page saves its profiles in the same folder through the separate `controls` namespace: `projectFile(projectDir)`, `read(projectDir)`, and `write(projectDir, text, { dryRun, baseHash })`. The file is `TeamCode/src/main/assets/kinetic/controls.json` (`{ "kinetic": "controls", "version": 1, "profiles": [...], "removed": { "<profile id>": <time> } }`, at most 256 KiB). A dry run returns the text before and after, the hash of the new text (`hash`), and the hash of the file's bytes as they are now (`baseHash`, `null` when there is no file). A write must pass that `baseHash` back (a write without one is refused); when it no longer matches the file, nothing is written and the result has `stale: true`; otherwise the old file is copied to `controls.json.kinetic-bak` and the new one is written atomically. `autos.write` never writes this file.

Two namespaces keep files in the app's own data folder, not in the project: `seasons` (`list()`, `read(name)`, `write(name, text)`, and `delete(name)` for imported season packs, `<userData>/seasons/<id>.season.json`, at most 1 MB; see [Season packs](seasons.md)) and `practice` (`list()`, `read(day, name)`, `write(day, name, text)`, and `delete(day, name)` for the practice log, `<userData>/practice/<yyyy-mm-dd>/<match id>.practice.json`, a `kinetic.practice/1` JSON object of at most 2 MB; see [Practice Match](practice-match.md#save-and-export)). Names are lowercase letters, digits, and dashes; writes are atomic, and `delete` moves the file to the trash.

### Runtime topics

While a `KineticAuto` runs, the robot publishes `Field/Auto` (a route plan built from the auto: a `start` step, a `drive` step per path with its event markers as `marker` steps, a nominal `drive` step per pathfind step (a preview; the robot plans its own path when the step starts), a step per named command (`intake` when the name contains "intake"; `score` for "score", "shoot", or "launch"; `park` for "park"; else `marker`), a `wait` step per wait, and `end`), `Field/AutoStep`, `Field/AutoPose`, `Field/Target`, `Field/AutoTrajectory`, and `Kinetic/Auto/*` (`Status`, `Name`, `Path`, `Time`, `Error/X`, `Error/Y`, `Error/Rotation`, `Error/Distance`, `Commands`, `Autos`, `Warnings`, and once a pathfind leg runs `Pathfind/Goal`, `Pathfind/Status`, `Pathfind/Error`, `Pathfind/Name`, and `Pathfind/Run`), plus the choosers `Auto/Routine` and `Auto/Alliance` and the controller numbers `Auto/Controller/*`. The names are in `AUTO_TOPICS` in `protocol.ts`; their meaning is in the [Robot API](robot-api.md#topics-the-runner-publishes).

`Kinetic/Auto/CommandSources` (`AUTO_COMMAND_SOURCES_TOPIC`) is a `string[]` parallel to `Kinetic/Auto/Commands`, in the same order: the library each registered name comes from, one of `kinetic`, `ftclib`, `solverslib`, `ivy`, or `nextftc1`. The Auto Builder shows a badge for each name that is not `kinetic`, and shows a value it does not know as is. The topic exists only while at least one name comes from another library (`KineticNamedCommands.registerForeign` and `registerForeignScheduled`), and is removed when every name is Kinetic's. A missing topic, or a name with no entry, means Kinetic's.

While a path runs inside a parallel, race, or deadline group, `Field/AutoStep` stays on its drive step (named and wait steps that start with it are skipped); event marker steps still advance it.
