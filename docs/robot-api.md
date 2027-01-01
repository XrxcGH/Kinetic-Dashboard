# Robot API

The Kinetic library is plain Java 8 in the package `com.kinetic`. Your robot code calls static methods of `com.kinetic.Kinetic` (and, for libraries you already use, `com.kinetic.adapt.KineticAdapters`). The same rules hold for every call on this page:

- **It never throws into your code.** A bad argument or a failure is logged once to the Kinetic log and the robot log, then at most once every 10 seconds.
- **It is cheap and safe in loops.** Most calls allocate nothing when the value did not change (see [Thread safety and cost](#thread-safety-and-cost)).
- **It works before the server starts.** Calls made early, for example in an `@OnCreateEventLoop` method, are kept and sent when the laptop connects.
- **It does nothing in competition mode.** Every call returns after one check, inputs return their defaults, and buttons return `false` (see [Competition mode](#competition-mode)).

Topic names use `/` to make folders, for example `Arm/Angle` or `Drive/Heading`. Name them after your own mechanisms. A **role** (`meta.role`) sent with a topic says what the value means (a setpoint, a camera's `tx`, the battery voltage), so a topic does not need a particular name to be understood. See [Roles](#roles).

| I want to | Use |
|---|---|
| Graph or show any value | [`Kinetic.put`](#send-values), or keep your `telemetry.addData` (captured as `Telemetry/<caption>`) |
| Show the robot on the field | [`Kinetic.odometry`](#odometry), [`Kinetic.pose`](#the-field), or an [adapter](#adapters-for-libraries-you-already-use) for Pedro Pathing, Road Runner, the Pinpoint, or the OTOS |
| Show what a camera sees | [`Kinetic.vision`](#vision), or the Limelight or VisionPortal [adapter](#adapters-for-libraries-you-already-use) |
| Tune a flywheel, arm, or lift | The [Mechanisms page](mechanisms.md) and [`Kinetic.mechanismControl`](#mechanism-control), or [`Kinetic.mechanism`](#mechanisms-and-motors) with [`Kinetic.pidf`](#live-gains) or [`@KineticTunable`](#tunable-constants) fields |
| Change a value from the laptop | [`Kinetic.number`, `toggle`, `text`, `chooser`, `button`](#get-input-from-the-laptop) |
| Pick an auto before START | [`Kinetic.chooser`](#get-input-from-the-laptop) |
| Label what each gamepad button does | [`Kinetic.controls`](#controller-labels) |
| Show a planned auto | [`Kinetic.route`](#planned-autonomous-routes), or the [Auto Builder](#autos-from-the-auto-builder) |
| Turn Kinetic off for an event | [Competition mode](#competition-mode) |

Complete OpModes for common setups are in [Examples](#examples): Pedro Pathing, Road Runner, a VisionPortal webcam, a Limelight, an arm or lift PIDF tuner, and OnBot Java.

## Send values

| Call | Topic type | Shows up as |
|---|---|---|
| `Kinetic.put(String name, double v)` (also `float`, `int`, `long`) | number | Graph, number, gauge, bar. |
| `Kinetic.put(String name, double v, String units)` | number with `meta.units` | The same, with the units shown next to it. |
| `Kinetic.put(String name, boolean v)` | boolean | A green ✓ / red ✕ boolean box. |
| `Kinetic.put(String name, String v)` | text | Text. `null` is sent as `""`. |
| `Kinetic.put(String name, Enum<?> v)` | text | The constant's `name()`. |
| `Kinetic.put(String name, double[] v)` (also `float[]`, `int[]`, `long[]`) | number list | A list. The array is copied, so you may reuse it. |
| `Kinetic.put(String name, boolean[] v)` | boolean list | A list. |
| `Kinetic.put(String name, String[] v)` | text list | A list, such as tag IDs or route names. |
| `Kinetic.put(String name, List<?> v)` | number, text, or boolean list; else JSON | All numbers become a number list, all strings a text list, all booleans a boolean list, anything else a JSON array. |
| `Kinetic.put(String name, Map<String, ?> v)` | JSON | A JSON object. |
| `Kinetic.put(String name, Object v)` | depends | A boxed number is a number, a `CharSequence` is text, an array or collection follows the rules above, anything else is `String.valueOf(v)`. |
| `Kinetic.putJson(String name, String json)` | JSON | Any valid JSON (invalid JSON is logged and ignored). |

```java
Kinetic.put("Arm/Angle", angleDeg);
Kinetic.put("Shooter/Velocity", flywheel.getVelocity(), "ticks/s");
Kinetic.put("Intake/State", intakeState);                          // an enum: its name()
Kinetic.put("Auto/Steps", Arrays.asList("Shoot", "Intake", "Park"));  // a text list
```

Telemetry is captured without any call: `telemetry.addData("Flywheel", v)` becomes the topic `Telemetry/Flywheel`, and numbers stay numbers.

Notes:

- `put` of a `List`, `Map`, or `Object` converts the value on every call: keep those out of tight loops.
- `Kinetic.put(name, null)` does not compile (it matches more than one overload). Write `Kinetic.put(name, (String) null)`.
- A topic that changes type (a number written as text) is announced again with the new type.

### Telemetry lines that are numbers

A bare `telemetry.addLine("name: number")` line also becomes the number topic `Telemetry/<name>`. This is how Panels' telemetry reaches the Robot Controller, so a number you graph in Panels shows in Kinetic as a number too. A line matches only when it is exactly a name, a colon, and a number. The name is 1 to 40 characters: letters, digits, spaces, `/`, `.`, `_`, and `-`. At most `TelemetryLines.MAX_NAMES` (64) names per OpMode become topics; a later new name stays text on the Driver Station, and one log line says so. A `/` in the name becomes a division slash (`∕`) in the topic name, as it does for a caption, so `"Lift/ticks: 512"` is the topic `Telemetry/Lift∕ticks`. The topics are on by default and clear when a different OpMode starts INIT.

```java
import com.kinetic.ftc.KineticTelemetry;

KineticTelemetry.setNumberLines(false);        // keep "name: number" lines as text only, for every OpMode
boolean on = KineticTelemetry.numberLines();   // true by default
```

If a caption and a `name: number` line (or a key from [NextFTC](#nextftc-experimental)) use the same name, they share one topic (the last write wins).

### Topic handles and groups

`Kinetic.topic(name)` returns a `KineticTopic`: one topic with its metadata, and writes that allocate nothing when the value is unchanged (arrays included). The same instance comes back for the same name, so keeping it in a field and calling `Kinetic.topic(name)` every loop cost the same.

```java
KineticTopic vel = Kinetic.topic("Shooter/Velocity").units("ticks/s").label("Flywheel")
        .role(KineticRoles.MEASURED).group("Shooter");
vel.put(flywheel.getVelocity());                                     // every loop
```

| `KineticTopic` call | Does |
|---|---|
| `units(s)`, `label(s)`, `description(s)` | Units shown next to the value, a short display name, and one sentence of help. `null` removes it. |
| `role(s)`, `group(s)` | What the value means (a [`KineticRoles`](#roles) constant) and which mechanism, camera, or drive it belongs to. |
| `min(v)`, `max(v)`, `step(v)` | On a number the laptop can edit, the robot refuses a value outside `[min, max]` and clamps the value it returns; on a readout, the display range. `NaN` removes it. |
| `meta(key, value)` | Any other metadata key (`String`, `double`, or `boolean`). |
| `put(...)`, `putJson(json)` | The same overloads as `Kinetic.put`. |
| `number(def)`, `toggle(def)`, `text(def)`, `button()` | The [laptop inputs](#get-input-from-the-laptop), carrying this handle's metadata. |
| `name()` | The full topic name. |

Set metadata once (in `init`), not every loop: a change of metadata announces the topic again.

`Kinetic.group(prefix)` returns a `KineticGroup`, a name prefix over the whole value and input API, so a subsystem writes short names. `"Shooter"` and `"Shooter/"` are the same group.

```java
KineticGroup shooter = Kinetic.group("Shooter");
shooter.put("Velocity", flywheel.getVelocity(), "ticks/s");          // Shooter/Velocity
double kP = shooter.number("kP", 0.1, 0, 2, 0.001);                  // Shooter/kP
KineticGroup feeder = shooter.group("Feeder");                       // Shooter/Feeder/...
```

A group has every `put` overload, `putJson`, `number` (with or without a range), `toggle`, `text`, both `chooser` forms, `button`, `topic(leaf)`, `group(sub)`, `name(leaf)` (the full name), and `prefix()`.

### Inputs objects

`Kinetic.inputs(group, inputs)` publishes an inputs object (AdvantageKit style) in one call: every public instance field becomes the topic `<group>/<field>`. `"Lift"` and `"Lift/"` are the same group, and a null or empty group publishes the bare field names. An optional `@KineticInput(role, units)` on a field gives its [role](#roles) and units; a field with a role also gets `meta.group`, the group name, so a card that looks for a role in one group finds it.

```java
public static class LiftInputs {
    @KineticInput(role = KineticRoles.POSITION, units = "in") public double position;
    @KineticInput(role = KineticRoles.VELOCITY, units = "in/s") public double velocity;
    public boolean atBottom;
    public LiftState state;                                          // an enum: its name()
}

io.updateInputs(inputs);                                             // every loop
Kinetic.inputs("Lift", inputs);   // Lift/position, Lift/velocity, Lift/atBottom, Lift/state
```

| Field type | Published as |
|---|---|
| `double`, `float`, `long`, `int`, `short`, `byte` | A number. |
| `boolean` | A boolean. |
| `String`, enum | Text (an enum by its `name()`; null is sent as `""`). |
| `double[]`, `float[]`, `long[]`, `int[]`, `boolean[]`, `String[]` | A list. |
| An object of your own with public fields | Its fields, as `<group>/<field>/<nested field>`. Only one level deep; a null object publishes nothing. |

Static fields are never published. Any other field is skipped, with one Kinetic log line per class that names it. The field list and the annotations are read once per class, and after that only changed values are sent: a call with nothing changed allocates nothing. In competition mode it does nothing, and it never throws.

## The field

Inches and radians (counter-clockwise, 0 along the frame's +x). Tell Kinetic which field frame your coordinates use: see [Field frames](#field-frames).

| Call | Draws |
|---|---|
| `Kinetic.pose("Robot", x, y, heading)` | A robot with a heading arrow (topic `Field/Robot`). Use other names for more poses, for example `"Vision"`. |
| `Kinetic.pose("Robot", x, y, heading, tagsInView)` | The same, plus where the pose comes from: the number of AprilTags it is checked against right now. `1` or more draws a green, solid **tag fix**; `0` an amber, dashed **odometry estimate** with an uncertainty ring; a negative number sends the plain 3-number pose (source unknown). See [Pose source](autos-field.md#pose-source-tag-fix-or-odometry). |
| `Kinetic.odometry("Robot")...send()` | The same pose plus velocity and heading, with unit conversion. See [Odometry](#odometry). |
| `Kinetic.targetPose(x, y, heading)` | Where the robot is driving to: a long-dashed outline labeled Target (topic `Field/Target`). See [Target pose](#target-pose). |
| `Kinetic.path("Path", new double[]{x0, y0, x1, y1, ...})` | A line through the points (topic `Field/Path`). |
| `Kinetic.pathPoints("Path", listOfXy)` | The same from a `List<double[]>` of `{x, y}`. |
| `Kinetic.field("Overlay").rect(x, y, w, h, "#ef4444").circle(x, y, r, color).line(pts, color).poly(pts, color, fill).text(x, y, "HIVE", color).robot(x, y, h, w, l, color).send()` | Shapes (zones, obstacles, targets). `rect` starts at its minimum corner; `poly` closes the shape and `fill` may be `null`. Send static drawings once. Styles: `width(px)` sets the line width in screen pixels for the shapes added after it; `circle(x, y, r, color, fill)` and `rect(x, y, w, h, color, fill)` take a fill (`null` for an outline only); `line(pts, color, width, dash)` draws a solid or dashed line; `text(x, y, text, color, size)` sets the text size in pixels. |
| `Kinetic.route("Auto")...send()` | A planned autonomous route with a shape for each step (topic `Field/Auto`). See [Planned autonomous routes](#planned-autonomous-routes). |
| `Kinetic.routeStep("Auto", index)` | The step of that route the robot is doing now (topic `Field/AutoStep`); `-1` when it is not running. |

Count only tags from a fresh camera frame for `tagsInView` (for example frames at most 0.25 s old), so the dashboard stops showing a tag fix soon after the tags leave the view.

### Field frames

| Frame | Coordinates | Used by | Call |
|---|---|---|---|
| `"pedro"` | 0 to 144 in, origin in the corner where the red alliance wall meets the audience side, +x from the red wall toward blue, +y away from the audience | Pedro Pathing | `Kinetic.setFieldFrame("pedro")` |
| `"ftc"` | The FTC field coordinate system of the DECODE season: −72 to 72 in, origin at the field center, +y from the red wall toward blue, +x toward the audience wall. Poses from the CENTERSTAGE and INTO THE DEEP seasons are turned 180 degrees from it. | Road Runner, SparkFun OTOS, the SDK's AprilTag localization, the Limelight's botpose, and most other code that uses this system | `Kinetic.setFieldFrame("ftc")` |

The two frames are turned 90 degrees from each other, not only shifted: Kinetic converts positions and headings the same way Pedro Pathing's `FTCCoordinates` does: x<sub>pedro</sub> = y<sub>ftc</sub> + 72, y<sub>pedro</sub> = 72 − x<sub>ftc</sub>, and heading<sub>pedro</sub> = heading<sub>ftc</sub> − 90° (with half the field size for 72). For example, an FTC-frame robot at (0, 0) with heading 0 is drawn at the field center, facing the audience wall.

There are two ways to say which frame your numbers are in:

- **In your code (best):** call `Kinetic.setFieldFrame("ftc")` or `("pedro")` once, before the first `pose`, `path`, `field`, or `route` call, for example in an `@OnCreateEventLoop` method or at the start of `init`. Every field topic then carries its frame, and every laptop draws it correctly with no setup. The code always wins over the app's settings. `Kinetic.fieldFrame()` returns the frame you set, or `null`.
- **In the app:** if your code never calls `setFieldFrame`, the field topics carry no frame, and the app's **Field frame** setting decides: **Settings > Project > Field and robot** for every Field card, or the **Frame** setting of one Field card. **Automatic** (the default) means Pedro.

So a team with FTC-frame poses that does neither sees the robot shifted by half a field and turned by 90 degrees. Either fix works; the line of code fixes it for every laptop.

One topic can also carry its own frame, and it wins over `setFieldFrame`. Use it when one pose comes from another library than the rest, for example a Limelight pose (FTC frame) on a Pedro robot:

| Call | Frame of |
|---|---|
| `Kinetic.pose("Vision", x, y, heading, "ftc")` and `Kinetic.pose(name, x, y, heading, tagsInView, "ftc")` | That pose |
| `Kinetic.path(name, xy, "ftc")` and `Kinetic.pathPoints(name, list, "ftc")` | That path |
| `Kinetic.field(name, "ftc")` | That drawing |
| `Kinetic.route(name, "ftc")` | That planned route |
| `Kinetic.odometry(name).frame("ftc")` and `Kinetic.vision(name).frame("ftc")` | Their poses |

The adapters set it on their own topics too (Pedro poses are `pedro`; Road Runner, Limelight, and AprilTag poses are `ftc`). A frame of `null`, or a later call without a frame, follows `setFieldFrame` again.

`setFieldFrame`, `setRobotSize`, and `setRobotExtents` can be called at any time: the poses, paths, drawings, and routes already on the field are sent again with the new frame or size right away, so the Field card redraws them without a restart.

### Robot size

`Kinetic.setRobotSize(widthIn, lengthIn)` (width side to side, length front to back) sets the outline the Field card draws for every pose, centered on the pose. Without it, Kinetic uses a route's `.robot(w, l)`, the size in **Settings > Project > Field and robot** or the card's own setting, and otherwise 18 × 18 in, the largest robot the rules allow.

The size also goes out on its own, as the topic `Kinetic/RobotSize` (role `robotSize`, `[w, l, front, rear, left, right]` in inches), so Kinetic knows it before your code sends any pose: for example in an OpMode that sends a pose only after the camera sees a tag, or one that sends none. Kinetic sends it when the size changes and to each app that connects later, never on every loop, and not in competition mode. A pose topic's own size (`meta.robot`) wins over it.

Many robots do not turn about the center of their box: the point your pose names (usually the drivetrain or odometry center, the point the robot turns about) is closer to one end or one side, so the box reaches farther forward than back, or farther to one side. Give the distances from that point to each side instead:

```java
// In init, once: an 18 x 18 in box whose turning point is 1.5 in behind its center:
// 10.5 in to the front, 7.5 in to the rear, and 9 in to the left and to the right.
Kinetic.setRobotExtents(10.5, 7.5, 9, 9);   // front, rear, left, right (inches)
```

The Field card then draws the outline, its front edge, and its heading arrow where the robot really is around the pose: the live robot, the start ghost, the vision ghost, and the target pose, in either field frame. `setRobotSize(w, l)` is the same as `setRobotExtents(l / 2, l / 2, w / 2, w / 2)`, and the last call of the two wins. Each distance must be 0 or more, and the two of each axis must add up to more than 0; other values are ignored. The topics carry `meta.robot` = `{w, l, front, rear, left, right}` with `w` = left + right and `l` = front + rear, so an older Kinetic app still draws a box of the right size, centered on the pose. The same per-side distances can be set for a robot whose code does not send them in **Settings > Project > Field and robot** (**Custom**, then **The robot turns about a point off its center**), and an Auto Builder project's tracking offset does the same for its robot.

### Target pose

`Kinetic.targetPose(x, y, heading)` publishes where the robot is driving to now (a path follower's target or a point-to-point goal) as `Field/Target`, a `pose` topic with the role `targetPose`. The Field card draws it under the robots as a long-dashed outline with a heavier dashed front edge and a cross at its center, labeled Target, with a **Target** legend entry, so the shape and the words say which outline is the target, never color alone.

```java
// Every loop while driving to a point (inches and radians, in your setFieldFrame frame):
Kinetic.pose("Robot", pose.x, pose.y, pose.heading);
Kinetic.targetPose(goal.x, goal.y, goal.heading);
```

| Call | Publishes |
|---|---|
| `Kinetic.targetPose(x, y, heading)` | `Field/Target` in the frame named with `Kinetic.setFieldFrame`. |
| `Kinetic.targetPose(x, y, heading, "ftc")` | The same in a named frame (`"pedro"` or `"ftc"`), which wins over `setFieldFrame`; `null` follows it again. |
| `Kinetic.targetPose(name, x, y, heading)` and `Kinetic.targetPose(name, x, y, heading, frame)` | `Field/<name>`, for a robot with more than one goal. The Field card colors a target like the pose of the same group: its `meta.group`, else its name without a `Target` ending, so `targetPose("RobotTarget", ...)` matches `pose("Robot", ...)`. |

It costs about as much as `Kinetic.pose`: no allocation while the target does not change, and nothing at all in competition mode. The Road Runner and Pedro Pathing adapters publish their followers' targets with the same role (see [Adapters for libraries you already use](#adapters-for-libraries-you-already-use)). Code that sent its target with `Kinetic.pose("Target", ...)` draws it as a second robot; switch to `targetPose` to draw it as a target.

### Odometry

`Kinetic.odometry(name)` returns a `KineticOdometry`: set it up once, then stage the values each loop and `send()` them. It converts from your units and publishes, always in inches and radians:

| Topic (for `Kinetic.odometry("Robot")`) | Value | Role |
|---|---|---|
| `Field/Robot` | `[x, y, heading]`, or `[x, y, heading, tagsInView]` (the same topic `Kinetic.pose` writes) | (kind `pose`) |
| `Robot/Velocity` | `[vx, vy, omega]` in in/s and rad/s, with `meta.relative` = `field` or `robot` | `chassisSpeeds` |
| `Robot/HeadingDeg` | Heading in degrees | `heading` |

```java
KineticOdometry odo = Kinetic.odometry("Robot").inMeters().degrees();                  // once
odo.pose(xM, yM, headingDeg).velocity(vxM, vyM, omegaDeg).tagsInView(tagCount).send(); // every loop
```

| Call | Does |
|---|---|
| `inInches()` (default), `inMeters()`, `inCentimeters()`, `inMillimeters()`, `inFeet()` | The unit of the positions and speeds you pass. |
| `radians()` (default), `degrees()` | The unit of the headings and turn rates you pass. |
| `frame("pedro" or "ftc")` | This pose's field frame; `null` follows `Kinetic.setFieldFrame`. |
| `publishHeading(false)` | Do not publish `<name>/HeadingDeg`. |
| `pose(x, y, heading)` | The robot's pose. |
| `velocity(vx, vy, omega)` | Field-relative velocity. |
| `robotVelocity(vx, vy, omega)` | Robot-relative velocity: `vx` forward, `vy` left. |
| `tagsInView(n)`, `visionFix(boolean)` | The pose source for this send (see `Kinetic.pose` above). |
| `send()` | Publishes what was set since the last `send()`, then forgets it. |
| `name()`, `poseTopic()` | The name, and the pose topic (`Field/<name>`). |

Use one `KineticOdometry` per name from one thread (the OpMode thread). Do not also call `Kinetic.pose` for the same name with a different frame.

## Planned autonomous routes

`Kinetic.route(name)` returns a `com.kinetic.RoutePlan` builder. Add the steps in the order the robot does them, then `send()` it. The Field card draws each step with its own shape (see [The planned route](autos-field.md#the-planned-route)) and the Autos & Field page lists the steps. While the route runs, send the index of the current step with `Kinetic.routeStep`.

```java
// When the route or the alliance changes (and once at START), not every loop:
Kinetic.route("Auto")                                   // topic Field/Auto
        .name("Near: shoot, intake, park").alliance("red").totalSec(9)
        .start(56, 8, Math.PI / 2)                                                     // 0
        .drive(new double[]{56, 8, 58, 46, 60, 84}, "To the shooting spot").times(0, 1.4) // 1
        .score(60, 84, 2.3, 16, 132, 3, "Shoot 3").times(1.4, 4.0).nominal()           // 2
        .drive(new double[]{60, 84, 40, 60}).times(4.0, 5.0)                           // 3
        .intake(40, 60, Math.PI, 24, 60, 3, "Intake row 2 (+3)").times(5.0, 6.5)       // 4
        .waitAt(40, 60, Math.PI, 1.0).times(6.5, 7.5)                                  // 5
        .drive(new double[]{40, 60, 38, 33}).times(7.5, 9.0)                           // 6
        .park(38, 33, Math.PI / 2).times(9.0, 9.0)                                     // 7
        .send();

// Every loop while the route runs (cheap): the step it is doing now, counting from 0.
Kinetic.routeStep("Auto", stepIndex);                   // topic Field/AutoStep

// In stop(), or when the route is refused:
Kinetic.routeStep("Auto", -1);
```

| Builder call | Does |
|---|---|
| `.name(text)`, `.id(text)` | The title shown on the dashboard, and a machine id. |
| `.alliance("red")` or `"blue"` | Draws the path in that alliance's color. Anything else clears it. |
| `.color("#22c55e")` | Draws the path in this color instead. |
| `.robot(widthIn, lengthIn)` | The footprint for the start, stance, park, and end outlines (default: the card's robot size). |
| `.totalSec(seconds)` | The planned length of the whole route. |
| `.start(x, y, h)` | **Start**: the starting pose. |
| `.drive(xyPath)`, `.drive(xyPath, label)` | **Drive**: a leg as `{x0, y0, x1, y1, ...}`. Sample curves every few inches. |
| `.intake(x, y, h, targetX, targetY, count, label)` | **Intake**: stand at `(x, y, h)` and pick up `count` pieces at the target. |
| `.score(x, y, h, aimX, aimY, count, label)` | **Score**: stand at `(x, y, h)` and launch `count` pieces at the aim point. |
| `.waitAt(x, y, h, seconds)` | **Wait** at a pose. |
| `.park(x, y, h)` | **Park**. |
| `.end(x, y, h)` | **End**: the final pose. Optional: without it, the route ends at the last pose of the last step that has one (markers do not count). |
| `.marker(x, y, label)` | **Marker**: a labeled pin. Its heading is always 0 and is not used. |
| `.times(t0, t1)` | The planned start and end of the **last added** step, in seconds from the start of autonomous. |
| `.nominal()` | The last step's pose is decided at run time: drawn dashed. |
| `.error()` | The last step was flagged by your own route checker: amber outline and a "!" badge. |
| `.note(text)` | A note on the last step, shown under it in the **Planned route** list on the Autos & Field page. |
| `.send()` | Publishes the plan as `Field/<name>` (kind `route`) in the current field frame. |
| `.size()`, `.toJson()` | The number of steps so far; the plan as JSON (for tests). |

- Units are inches and radians, in the field frame set with `Kinetic.setFieldFrame` (call it before `send()`).
- `times`, `nominal`, `error`, and `note` change the step added last. Before the first step they do nothing. A time that is NaN or infinite is left out.
- The index for `routeStep` counts every step you added, starting at 0, markers included. The plan above has 8 steps (0 to 7).
- Build and send a new plan only when the route changes. `routeStep` is cheap enough for every loop, but sending it only when the number changes is cheaper still.
- Every builder call is safe: nothing throws into your code, and a broken step is skipped on the dashboard while the rest still draw.

## Get input from the laptop

Each call creates the control on first use and returns its current value (the default until someone changes it).

| Call | Laptop control |
|---|---|
| `double v = Kinetic.number("Shooter/Target", 1200)` | Number input. |
| `double v = Kinetic.number("Shooter/Target", 1200, 0, 2400, 10)` | Number input or slider with a range and step. The robot refuses a value outside `[min, max]` (the laptop shows why) and the value returned is clamped to the range. Use `Double.NaN` for an open end. |
| `boolean on = Kinetic.toggle("Intake/Enabled", false)` | Switch or toggle button. |
| `String s = Kinetic.text("Test/Note", "")` | Text box. |
| `String pick = Kinetic.chooser("Auto/Start", new String[]{"Left", "Right"}, "Left")` | Dropdown or a row of buttons. |
| `Route r = Kinetic.chooser("Auto/Route", Route.NEAR)` | Dropdown of an enum's constants; returns the selected constant. |
| `if (Kinetic.button("Shooter/Record row")) { ... }` | A button: `true` once per press. |

Your code can also change these values with `Kinetic.put(...)` (for example when the D-pad changes the route): the laptop shows the new value, and the next `chooser`/`number` call returns whichever side changed last. Every chooser appears in the **Auto choices** card and the **Choosers** panel of the Autos & Field page, under any name.

## Controller labels

`Kinetic.controls` declares what each gamepad button does in an OpMode. The app's [Controllers](controllers.md) page shows these labels on its controller diagrams (with the badge **From robot**), and they go on the printable controller sheet. The labels are documentation only: they do not change what a button does.

```java
@Override
public void init() {
    Kinetic.controls("Main TeleOp")                    // the OpMode's name, as the Driver Station shows it
        .driver("left_stick", "Drive")                 // a whole stick is an axis by default
        .driver("right_stick_x", "Turn")
        .driver("rb", "Intake").hold()
        .driver("lb+a", "Reset heading").note("Face away from the drivers first")
        .operator("dpad_up", "Arm up").hold()
        .operator("dpad_left", "Red alliance").initOnly();
}
```

| Call | What it does |
|---|---|
| `Kinetic.controls(name)` | The map named `name` (the same instance for the same name), published as `Kinetic/Controls/<name>`. `Kinetic.controls()` is the map named "Default". |
| `driver(control, action)`, `operator(control, action)` | Adds a label on gamepad 1 or gamepad 2. A later label for the same gamepad, control, and held controls replaces it. |
| `bind(gamepad, control, action)` | The same for gamepad `1` or `2`. |
| `press()`, `hold()`, `toggle()`, `axis()`, `mode(m)` | How the label added last works: once per press (the default for buttons and triggers), while held, on and off, or analog (the default for sticks and stick axes). `mode` takes `KineticControls.PRESS`, `HOLD`, `TOGGLE`, `AXIS`, or `OTHER`. |
| `initOnly()` | The label added last works during INIT only (shown as "INIT: Red alliance"). |
| `note(text)` | A note on the label added last. |
| `opMode(name)` | The OpMode this map belongs to. It defaults to the map's name, so name the map after the OpMode (as the Driver Station lists it), or call `opMode`. |
| `clear()` | Removes every label of this map. |
| `KineticControls.normalize(control)` | The control id a name stands for (`"lb"` is `left_bumper`, `"cross"` is `a`), as the app reads it. |

- **Controls.** SDK field names (`a`, `dpad_up`, `left_bumper`, `left_trigger`, `back`, `start`, `guide`, `left_stick_button`, `touchpad`), a whole stick (`left_stick`, `right_stick`), or one stick axis (`left_stick_x`, `right_stick_y`, and so on). PlayStation and Xbox names work too (`cross`, `circle`, `square`, `triangle`, `options`, `share`, `view`, `menu`), and so do short names (`lb`, `rb`, `lt`, `rt`, `ls`, `rs`, `l3`, `r3`, `up`, `down`). Case, spaces, `-`, and `.` do not matter. `"x"` is always the SDK field `x`, which is Square on a PlayStation controller. A combo is written `"lb+a"`: the last part is the button, and the earlier parts are held first. A name Kinetic does not know is kept as written, and the app lists it under **Not on the diagram**.
- **Where to call it.** Once, in `init()` (or in `runOpMode()` before `waitForStart()`). Declaring the same map again at the next INIT sends nothing, because nothing changed.
- **Which map the app shows.** The app matches a map to the running OpMode by its OpMode name, then by the map's name. `Kinetic.controls()` (the map named "Default") applies to every OpMode that has no map of its own, and to the time when no OpMode runs, so one call covers TeleOps that share a layout. **Import from robot** on the Controllers page copies any map into the shown profile.
- **Limits.** An action is at most 80 characters and a note at most 200 (longer text is cut, and the log says so once). At most 64 labels per map and 32 maps; extra ones are logged once and ignored.
- **Copy as Java** on the Controllers page writes these calls for you from labels you typed in the app.
- In [competition mode](#competition-mode), every call returns at once and nothing is published.

### The gamepad monitor

The Controllers page can show the robot's real `gamepad1` and `gamepad2`, as the Driver Station sends them. Your code needs nothing for this: the library reads the gamepads of the active OpMode.

- **Only on request.** The robot sends the gamepads only while a laptop asks: the Controllers page, with its **Robot** source, asks for 25 updates a second and renews the request every 2 seconds. The robot stops by itself when that laptop disconnects or has not renewed the request for 5 seconds (for example, when the laptop went to sleep).
- **Topics.** `Kinetic/Gamepad1` and `Kinetic/Gamepad2` (a list of 13 numbers: the sticks, triggers, buttons, touchpad, and whether a controller is assigned; role `gamepad`), sent when a value changes and once a second when nothing changes, and `Kinetic/Gamepad1/Type` and `Kinetic/Gamepad2/Type` (the SDK's controller type, such as `XBOX_360`; role `gamepadType`). The layout is in [Protocol](protocol.md#gamepad-monitor-and-controller-labels). Session recordings keep them, so a replay shows them too.
- **Cost.** The library samples on its own gamepad thread (the one that copies the laptop gamepad), never on your OpMode's thread, and a failure there is logged once and never reaches your code.
- **Off in competition mode**, and while no laptop is connected.
- **It never calls the SDK's "was pressed" or "was released" methods.** In the SDK, each button has one shared "was pressed" flag that is cleared when it is read. If Kinetic read it, your code would miss button presses. Kinetic reads only the plain button, stick, and trigger values, so your OpMode's own edge detection works exactly as before.

## Tuning

Kinetic offers three ways to tune, from most permanent to least:

| Way | Survives a restart | Best for |
|---|---|---|
| [`Kinetic.tunables(MyConstants.class)`](#tunable-constants) | Yes, when you save the value on the robot (and for good once you copy it into the code) | Constants classes: gains, positions, timings, shot tables |
| [`Kinetic.pidf("Arm", kP, kI, kD, kF)`](#live-gains) | No | Four gains of one controller while you tune it |
| [`Kinetic.number(...)`](#get-input-from-the-laptop) and [`Kinetic.tunable(...)`](#values-your-code-owns) | No | One-off test values, and values that live in an object |

### Tunable constants

```java
Kinetic.tunables(MyConstants.class);   // nested classes included; repeated calls are ignored
```

Tunable fields are `public static` (not `final`) of these types: `double`, `float`, `int`, `long`, `short`, `byte`, `boolean`, `char`, `String`, any enum, arrays (`double[]`, `float[]`, `int[]`, `long[]`, `boolean[]`, `String[]`, `double[][]`, `int[][]`), and OpenCV's `Scalar` and `Rect` (see [OpenCV values and fixed-length arrays](#opencv-values-and-fixed-length-arrays)). `static final` fields are listed as read-only, except a 1-D array, whose elements stay editable. Values saved from the laptop are applied when the class is registered. See [Tuning](tuning.md) for the Tunables page, saving, and **Write to code**.

`@KineticTunable` (a plain runtime annotation, `com.kinetic.KineticTunable`) adds a label, units, a range the **robot** enforces, a step, a sentence of help, and a role:

```java
public static class MyConstants {
    public static class Shooter {
        @KineticTunable(label = "Flywheel kP", min = 0, max = 2, step = 0.001, role = KineticRoles.GAIN,
                description = "Proportional gain of the flywheel velocity loop.")
        public static double kP = 0.1;

        @KineticTunable(units = "in", whileRunning = false)
        public static double WHEEL_DIAMETER = 4.09;
    }
}
```

| Element | Default | Does |
|---|---|---|
| `label` | the field name | Short display name. |
| `units` | none | Shown next to the value. |
| `min`, `max` | no bound | The robot refuses a value outside the range (every element of an array is checked), and ignores a saved value outside it at start, with a warning. |
| `step` | the app decides (1 for whole numbers) | Slider and arrow increment. |
| `description` | none | One sentence of help. |
| `role` | none | What the value means, such as `KineticRoles.GAIN` (see [Roles](#roles)). |
| `whileRunning` | `true` | `false`: changing, saving, or reverting the field is refused while an OpMode is RUNNING (INIT is fine). Use it for a gear ratio, a limit, or a zero. |
| `exclude` | `false` | `true`: the field (or the class and its nested classes) is not tunable at all. |

On a class, only `label`, `description`, and `exclude` are used. An invalid annotation (min above max, a negative step, a range on a field that is not a number, or a code value outside the range) never throws: it is logged once and the field is listed without its range.

`Kinetic.addTunableListener((id, value) -> { ... })` runs your code after a field changed (from the laptop, a revert, or a saved value); `id` is `"Group.FIELD"`. It runs on a Kinetic thread, and for a saved value applied at INIT or START on the OpMode's own thread, just before `init()` or `start()`: keep it short, and prefer reading the field in your loop.

### OpenCV values and fixed-length arrays

Some tunables keep the same number of values, so the app edits the values and offers no **Add** or **Remove**. These are published with `fixedLength`:

| Field | The app sees | Length |
|---|---|---|
| `public static Scalar LOWER = new Scalar(100, 120, 60);` (`org.opencv.core.Scalar`) | `double[]` of its four values | 4 |
| `public static Rect REGION = new Rect(0, 0, 320, 240);` (`org.opencv.core.Rect`) | `int[]` of `x`, `y`, `width`, and `height` | 4 |
| `public static final double[] LOWER = {0, 0, 0};` (any public static final 1-D array) | The array itself | Its length |

Kinetic recognizes `Scalar` and `Rect` by class name, so the library never depends on OpenCV. A write from the app replaces the field's object with a new `Scalar` or `Rect`, so code that compares references can tell the value changed (see [Color tuner](vision.md#color-tuner), which sends bounds this way). A final array keeps its array object: a write lands in the same array. In every case the robot refuses a value of another length with a message that names the length. An empty final array gets no fixed length. A `Scalar` or `Rect` that is `final` is read-only like any other final field, and a range from `@KineticTunable` is checked on every value.

### Objects, single fields, and other tools' annotations

These calls add tunables that `Kinetic.tunables(...)` would not find by itself. Each tunable keeps a **source**, and the Tunables page shows it as a badge (see [Tuning](tuning.md#where-a-value-comes-from)).

| Call | Adds |
|---|---|
| `Kinetic.tunables(MyConstants.class)` | Also a `public static` field whose type is a plain class (a `PARAMS`-style object): its public non-static, non-final fields become the group `Owner.FIELD` (for example `MyDrive.PARAMS.inPerTick`), up to 3 levels deep. Arrays of objects and cycles are skipped. Kinetic reads the object again on every read and write, so an object your code replaces is followed. A saved value is applied to an object your code creates or replaces later at the next INIT or START, or when you call this again before START. |
| `Kinetic.tunableField(String group, java.lang.reflect.Field field)` | One static field (a private field works too) as `<group>.<field name>`, for a field outside the classes you registered. A plain-class field is walked as a nested group. |
| `Kinetic.tunableField(String group, Object owner, java.lang.reflect.Field field)` | One field of `owner`. Call it again with a new object under the same group (the next OpMode's subsystem, say) and the tunable moves to the new object, with any saved value applied to it. |
| `Kinetic.tunablesFromAnnotations()` | Every FTC Dashboard `@Config` class in your app, with no registration of each class. |
| `KineticPanels.configurables()` | Every field Panels lists from its `@Configurable` classes. |

```java
import com.kinetic.Kinetic;
import com.kinetic.adapt.KineticPanels;

public class ArmConstants {
    public static double kP = 0.02;
    private static double kG = 0.1;
}

@Override
public void init() {
    try {
        Kinetic.tunableField("Arm", ArmConstants.class.getDeclaredField("kG"));
    } catch (NoSuchFieldException e) {
        // the field was renamed: nothing to tune
    }
    Kinetic.tunablesFromAnnotations();   // FTC Dashboard @Config classes, found once in the background
    KineticPanels.configurables();       // Panels @Configurable classes
}
```

How they behave:

- **`tunablesFromAnnotations()` runs once per app process**, on a background thread (never your loop), and reads only your app's own classes. A second call does nothing. It matches `com.acmerobotics.dashboard.config.Config` by name, so Kinetic builds without FTC Dashboard. The group is the `@Config` value or the class's simple name; public static non-final fields become tunables, and a plain-class field is a nested group. A class that also has `@Disabled` is skipped, and `@Configurable` classes are not searched (they go through `KineticPanels`). A field of a type Kinetic cannot tune yet is skipped with one warning. **Not yet hub-tested:** how the app's classes are listed on Robot Controller SDK 11 and 12 is still to be confirmed on a Control Hub. If the listing fails, one warning goes to the robot log and nothing is added. The simulator lists none, so register those classes with `Kinetic.tunables(...)` there.
- **`KineticPanels.configurables()` reads Panels' own list**, one tunable per field, with the group the field's class name and the id `<Class>.<field>` (private fields included). Call it from `init`, not from a static block or a hook, so Panels has found its classes first; calling it again adds only new fields. A field Kinetic cannot tune yet (a boxed number, a `List`, a `Map`, or a library object) is skipped with one warning. When the app changes one of these values, Kinetic asks Panels to re-read that class so Panels shows it too. **Not yet hub-tested:** Panels' member names and the time its search finishes are still to be confirmed on a Control Hub. If they differ, one warning is logged and nothing is added.
- **A field is listed once.** A field already registered by `Kinetic.tunables`, `tunableField`, `tunablesFromAnnotations`, or `KineticPanels.configurables` keeps its first name. Saved values are applied as each field is added.
- **The last change wins.** FTC Dashboard, Panels, and Kinetic each write the same field, and nothing arbitrates between them, so tune in one tool at a time.
- **Competition mode.** `tunableField` and `tunablesFromAnnotations` work in competition mode too (they read local files only); `KineticPanels.configurables()` returns at once. None of them throws.

### Live gains

`Kinetic.pidf(name, kP, kI, kD, kF)` returns a `KineticPidf`: four numbers the laptop can edit, `<name>/kP`, `/kI`, `/kD`, and `/kF` (role `gain`, `meta.gain` says which). The defaults apply only when the topics are created; later calls with the same name return the same object. The values last until the robot app restarts: copy the ones you keep into your code, or use `@KineticTunable` fields for values that should survive.

```java
KineticPidf pid = Kinetic.pidf("Arm", 0.01, 0, 0.0005, 0.1).range(0, 1).step(0.0001);   // once
if (pid.changed()) controller.setPIDF(pid.p(), pid.i(), pid.d(), pid.f());              // every loop
```

| Call | Does |
|---|---|
| `p()`, `i()`, `d()`, `f()` | The current gains. |
| `changed()` | `true` once after any gain changed since the last call, then `false` (also `false` on the first call). |
| `range(min, max)`, `step(s)`, `description(text)` | For all four gains. Without `range`, gains that all start at 0 or more get a range of 0 and up; otherwise none. |

### Values your code owns

`Kinetic.tunable(name, getter, setter)` (and `tunable(name, getter, setter, min, max, step)`) is for a value that lives in an object, such as a controller's gain. Call it every loop: when the laptop set a new value since the last call, it calls your setter **on your thread** and returns the new value; otherwise it reads your getter, publishes the value when it changed, and returns it. No callback ever runs on a network thread.

```java
double kP = Kinetic.tunable("Drive/Heading kP", () -> headingPid.kP, v -> headingPid.kP = v, 0, 5, 0.01);
```

Without lambdas (OnBot Java), pass anonymous `KineticDoubleGetter` and `KineticDoubleSetter` classes.

### Locking live tuning

`Kinetic.liveTuning(false)` makes the robot refuse every change from the laptop (numbers, switches, text, choosers, buttons, and tunables, including save and revert) with "Live tuning is locked by the robot code"; inputs keep returning their current values. `Kinetic.liveTuning(true)` unlocks it (the default), and `Kinetic.isLiveTuning()` reads it. The state is published as the read-only topic `Kinetic/LiveTuning` once your code calls `liveTuning`.

### Output cap and hold to run

`Kinetic.tuning` holds two settings for Kinetic's own tests (Drive Tuning, Mechanism Tuning, and the Device Tester) and for [`KineticTestGuard`](#kinetictestguard). Set them once in an `@OnCreateEventLoop` method, so they apply before a tuning OpMode runs:

```java
@OnCreateEventLoop
public static void register(Context context, FtcEventLoop eventLoop) {
    Kinetic.tuning.maxPower(0.8);       // no Kinetic test drives a motor above 0.8
    Kinetic.tuning.requireHold(true);   // powered tests run only while the button is held in the app
}
```

| Call | Does |
|---|---|
| `maxPower(x)` | Your robot's output cap: no Kinetic test drives a motor above it, whatever the app asks. Takes 0.1 to 1.0 (a value outside is clamped into it, with a warning in the robot log; `NaN` is ignored). Without it the cap is 0.6. Each test's own cap can only be lower. **Max speed** is exempt from the 0.6 default, not from a cap you set, and the **Burst** feeder stays within the cap. `maxPower()` reads the cap in effect. |
| `requireHold(true)` | Every powered test runs only while the person holds the button in the app, and the robot refuses a test started any other way (an app too old to say how it started one included). The app shows **Require holding the button** on and locked. |
| `outputCapLine()` | The line the tuning OpModes show in INIT: "Output cap 0.8", or "Output cap 0.6 (Kinetic default)" with no call. |

### KineticTestGuard

`KineticTestGuard` brings the rules of Kinetic's one-person tests to your own test OpMode. Build one guard per run, wait for A with `confirmed(gamepad1, gamepad2)`, call `arm()`, then call `mustStop(...)` every loop and stop the motors the first time it returns true.

```java
KineticTestGuard guard = KineticTestGuard.drive(KineticTestGuard.Tier.STAND).timeLimit(8);
while (opModeIsActive() && !Kinetic.isCompetitionMode() && !guard.confirmed(gamepad1, gamepad2)) {
    telemetry.addLine("Stand back, then press A");
    telemetry.update();
}
if (guard.arm()) {
    while (opModeIsActive()) {
        double power = guard.clamp(0.4);
        if (guard.mustStop(gamepad1, gamepad2, power, speedInPerS)) break;
        drive.setPower(power);
    }
}
drive.setPower(0);
guard.disarm();
telemetry.addLine(guard.reason());   // why it stopped or was refused
```

| Call | Does |
|---|---|
| `drive(tier)`, `mechanism(tier, topEncoderSpeed)` | A guard for a drive (speeds in in/s) or a mechanism (encoder ticks/s, with the motor's top speed). The tier sets the default cap: `READ` and `HAND` 0, `WALK` 0.5, `STAND` and `HOLD` the output cap. |
| `maxPower(p)`, `timeLimit(s)` | A lower cap for this run (it never raises the tier's cap), and the time limit (10 s by default, at most 600). |
| `allowFullDrivePower(true)` | For a drive test that needs full power, such as following a path at match speed: skips the 0.6 default cap. The robot then drives as fast as in a match, so keep the whole route clear. Only for `STAND` and `HOLD`; with `STAND`, `arm()` refuses until `confirmed` has seen A before each run. The guard cannot see whether everybody stands back: that is your job. A cap you set with `Kinetic.tuning.maxPower` or on the guard still applies, and so does every other stop. |
| `exemptKeys(keys)` | Buttons that do not stop the run (for example `KineticTestGuard.DPAD`). X, B, and BACK always stop it. |
| `confirmed(g1, g2)` | True once a person presses A. A Kinetic virtual gamepad can stop a run but never confirm one. It is never true in competition mode, so leave the wait loop then, as the example does: `arm()` refuses, and `reason()` says why. |
| `arm()`, `disarm()`, `reason()` | Start the run, end it, and say why it stopped or was refused. `arm()` refuses in competition mode, for a mechanism guard without a top speed, after a stop until A is pressed again, and for full drive power with `STAND` until A is pressed. |
| `mustStop(g1, g2, power, speed)` | True when the run must stop: X, B, or BACK on either gamepad, another new button press, a power above the cap, the time limit, a lost Driver Station link, competition mode, or a stall. A drive test that turns also passes its turn rate. |
| `clamp(power)` | The power within the cap (0 while not armed). |

A stall is power of 0.3 or more for 0.75 s while a drive moves slower than 1 in/s, or a mechanism turns slower than 2% of its top encoder speed. `confirmed` and `mustStop` allocate nothing and never throw. Use one guard from the OpMode thread.

**A lost Driver Station link.** When no heartbeat has come from the Driver Station for 0.5 s, `mustStop` returns true and the reason is "Stopped: the Driver Station link was lost." You need no extra call. Until then the robot drives on: at 65 in/s that is about 33 inches, plus the way it needs to stop. A run that you arm after the link was lost stops in its first loop. A robot that never had a Driver Station can run a test, except in `HOLD`. The guard only tells you to stop. It works only while your loop keeps running, calls `mustStop` every time, and sets the motors to 0 when it returns true. A loop that waits (a long `sleep`, or a call that waits for a camera) stops nothing.

**Following a path with the guard.** The guard cannot limit a path follower, only stop it, because the follower drives the motors itself. `clamp` changes nothing there, so set a lower speed in the follower's own settings if you need one. This example is for Pedro Pathing 3. Hold A to drive:

```java
KineticTestGuard guard = KineticTestGuard.drive(KineticTestGuard.Tier.HOLD).allowFullDrivePower(true).timeLimit(15);
while (opModeIsActive() && !Kinetic.isCompetitionMode() && !guard.confirmed(gamepad1, gamepad2)) {
    telemetry.addLine("Clear the whole route, then hold A");
    telemetry.update();
}
if (guard.arm()) {
    follower.follow(path);
    while (opModeIsActive() && follower.following()) {
        Velocity v = follower.velocity();            // com.pedropathing.math.Velocity: in/s and rad/s
        // The follower's power is not known, so pass the highest one that the guard allows.
        if (guard.mustStop(gamepad1, gamepad2, guard.maxPower(), Math.hypot(v.vx, v.vy), v.omega)) break;
        follower.update();
    }
}
follower.stop();
follower.update();                                   // Pedro 3 sets the motors to 0 in this update
guard.disarm();
telemetry.addLine(guard.reason());
telemetry.update();
```

With another follower, use its own call that ends the path, and check that the motors get 0 afterward.

## Vision

`Kinetic.vision(name)` returns a `KineticVision`: stage what the camera sees each loop, then `send()`. Each value becomes `<name>/<leaf>` with its role and `meta.group = name`. Only the values you set are published. The [Vision guide](vision.md) covers the rules, the Vision page, MegaTag, and the AprilTag frames.

```java
KineticVision cam = Kinetic.vision("Limelight");
LLResult r = limelight.getLatestResult();
if (r != null && r.isValid()) {
    cam.valid(true).target(r.getTx(), r.getTy(), r.getTa())
            .latencyMs(r.getCaptureLatency() + r.getTargetingLatency());
} else {
    cam.noTarget();
}
cam.status(limelight.isConnected() ? "OK" : "DISCONNECTED").send();
```

| Call | Leaf (role) |
|---|---|
| `valid(boolean)` | `valid` (`visionValid`) |
| `target(txDeg, tyDeg, taPct)` | `tx`, `ty`, `ta` (`tx`, `ty`, `ta`): degrees, + = target to the right and up; area in % of the image |
| `tags(int... ids)`, `tags(int[] ids, int count)` | `tags` (`tagIds`) and `tagCount` (`tagCount`). The second form reuses your array (no allocation); varargs allocate an array per call. |
| `tagCount(n)` | `tagCount`, when you count tags yourself |
| `tag(id, range, bearingDeg, yawDeg)` | The nearest tag: `tagId` (`tagId`), `rangeIn` (`targetRange`, inches from the camera to the tag), `bearingDeg` (`bearing`, + = left), `yawDeg` (`tagYaw`) |
| `latencyMs(ms)` | `latencyMs` (`latencyMs`) |
| `fps(fps)` | `fps` (`fps`) |
| `status(text)` | `status` (`visionStatus`), for example `OK`, `STALE`, or `DISCONNECTED` |
| `robotPose(x, y, heading)`, `robotPose(x, y, heading, tags)` | `Field/<name>` (kind `pose`, role `visionPose`): the robot pose measured by vision, drawn by the Field card next to odometry |
| `robotPoseAlt(x, y, heading)` | `Field/<name> MT1` (kind `pose`, role `visionPoseAlt`): a second robot pose from the same camera, such as the Limelight's other MegaTag pose. Rename it with `leaf(KineticRoles.VISION_POSE_ALT, "Limelight MT2")`. The app never draws it as the main pose while another pose exists. |
| `stdDevs(x, y, headingRad)` | `stdDevs` (`visionStdDevs`): how much to trust this loop's vision pose, as the array `[x, y, heading]` (lengths in your unit, converted to inches; the heading in radians) |
| `captureAgeMs(ms)` | `captureAgeMs` (`visionCaptureAge`): the total age of this loop's camera frame when you publish it (capture, processing, and waiting). `latencyMs` stays the pipeline latency. The Field card fades the vision ghost by it. |
| `pipeline(index)` | `pipeline` (`pipelineIndex`): the camera's active pipeline |
| `cluster(name, percentFound)` | `cluster` (text) and `clusterPct` (%): a group of tags measured as one target, for the SDK's `AprilTagClusterDetection`, which has no id, corners, or decision margin |
| `imageSize(widthPx, heightPx)` | `imageW` and `imageH` (px): the camera image size, which the app needs to scale `box` overlays and to give USB hints |
| `detection(id, x, y, z, yawDeg, pitchDeg, rollDeg, decisionMargin)` | One more entry in the parallel number arrays under `<name>/det/`: `id`, `x`, `y`, `z` (your length unit, converted to inches), `yaw`, `pitch`, `roll` (degrees), and `margin`. The axes are the camera frame you choose. Call it once per detection. |
| `detectionRobotPose(x, y, headingDeg)` | `det/rx`, `det/ry` (inches), and `det/rh` (degrees) for the last `detection(...)`: the robot pose that tag gives on its own. A detection without it reads NaN there. |
| `box(cxPx, cyPx, wPx, hPx, angleDeg)` | One more entry in the parallel arrays under `<name>/box/`: `cx`, `cy`, `w`, `h` (pixels in the camera image), and `angle` (degrees). Use it for color blobs and other 2D targets. |
| `noTarget()` | `valid = false` this loop. Staged target values (offsets, tags, poses, std devs, cluster, detections, and boxes) are dropped; `status`, `fps`, `latencyMs`, `captureAgeMs`, `pipeline`, and the image size are kept. The pose topics keep their last value. |
| `send()` | Publishes what was set since the last `send()`, then forgets it |

`detection`, `detectionRobotPose`, and `box` take up to `KineticVision.MAX_DETECTIONS` (16) entries per loop; extra calls are dropped, with one log line. Their arrays have no role: the app finds them under the camera's name (`<name>/det/id` and `<name>/box/cx`), and their `meta.group` is `<name>/detections`. They keep their last values when a loop sends no detections, so read `valid` first; the app hides stale tags and boxes by `valid` and `captureAgeMs`.

Setup calls: `inInches()` (default), `inMeters()`, or `inMillimeters()` for the range, robot poses, detections, and std devs; `poseDegrees(true)` when the robot-pose heading is in degrees; `frame("ftc")` for the robot poses' field frame (it applies to `robotPose`, `robotPoseAlt`, and `det/rx`, `ry`, and `rh`); and `leaf(role, leafName)` to keep a name you already use, for example `leaf(KineticRoles.LATENCY_MS, "ageMs")` (call it before the first `send()`; the arrays and the `cluster`, `clusterPct`, `imageW`, and `imageH` leaves keep their names).

`tx` follows the Limelight convention (+ = right) and `bearing` the FTC SDK's (+ = left). Send whichever your camera gives you. Which axes `detection` uses is up to you: the Detections card shows the values as sent. See [AprilTag frames](vision.md#apriltag-frames).

### Pose estimator

`KineticPoseEstimator` fuses your localizer's odometry with the vision poses from `Kinetic.vision(...)` or an adapter. It is plain Java (no vendor types), so it works with Pedro Pathing, Road Runner, or your own odometry. The [Vision guide](vision.md#fusing-vision-with-odometry) explains what it does and how to read the Fusion card.

```java
KineticPoseEstimator fused = new KineticPoseEstimator("Fused").frame("pedro").visionFrame("ftc");
fused.reset(startX, startY, startHeading);

// every loop
fused.addOdometry(x, y, heading, System.nanoTime());
if (newVisionFrame) fused.addVision(vx, vy, vHeading, captureNanoTime, tagCount, avgRangeIn, targetAreaPct);
fused.send();
```

| Call | Does |
|---|---|
| `new KineticPoseEstimator(name)` | An estimator named `name` (`null` or empty: `"Fused"`). **The name must differ from every vision name** (`"Limelight"`, `"Webcam"`): a name is one set of topics, and two sources would share their leaves. |
| `mode(KineticPoseEstimator.SHADOW)` or `APPLY` | **SHADOW** (the default) runs every gate and publishes the fused pose, but `correctionX()`, `correctionY()`, and `correctionHeading()` read 0 and `correctedThisLoop()` is false. **APPLY** gives the real corrections. Other values are ignored. |
| `frame("pedro")` or `("ftc")`, `visionFrame(...)` | The frame of the odometry poses and the output (`null`: the frame from `Kinetic.setFieldFrame`), and of the vision poses (default `"ftc"`, what the adapters publish). Vision poses are converted before any gate runs. |
| `reset(x, y, heading)` | Sets the fused pose and clears the buffer. Call it with your start pose before the first loop. |
| `addOdometry(x, y, heading, nanoTime)` | The localizer's pose this loop (inches and radians, counterclockwise), read at `System.nanoTime()`. Call it first each loop. A pose that is not a number is ignored. |
| `addVision(x, y, heading, captureNanoTime, tagCount, avgRangeIn, area)` | A vision pose taken at `captureNanoTime` (the same clock: now minus the frame's age), with the tag count, the average range in inches, and the target area in percent. Returns the decision (`ACCEPTED` or a reason). A second form adds your own std devs (`sxIn, syIn, sHeadingRad`), used as they are. |
| `visionTags(ids, count)` | The tag ids in view, for `allowedTags`. Call it before `addVision`. |
| `x()`, `y()`, `heading()` | The fused pose, in the estimator's frame. |
| `correctedThisLoop()`, `correctionX()`, `correctionY()`, `correctionHeading()` | In APPLY, whether a frame was accepted since the last `addOdometry`, and how far vision moved the pose this loop. **Your code applies it**, in the loop it was made: `if (est.correctedThisLoop()) follower.setPose(new Pose(est.x(), est.y(), est.heading()));` for Pedro Pathing, or `localizer.setPose(...)` for Road Runner. Write back the whole pose, and only when `correctedThisLoop()` is true. Do not add the corrections to your own pose: they say how far vision moved the fused pose, so your own pose drifts when its heading is off. To keep your own heading, or to keep raw odometry separate, see [Fusing vision with odometry](vision.md#fusing-vision-with-odometry). Kinetic never calls a localizer. |
| `lastDecision()`, `count(reason)`, `KineticPoseEstimator.reasonName(reason)` | The latest decision, how many frames got each one, and its name (`"accepted"`, `"jump"`, and so on). |
| `odometryStdDevs(x, y, heading)`, `visionStdDevs(x, y, heading)`, `multiTagScale(f)`, `distanceScaleIn2(kd)`, `bufferSeconds(s)` | How much to trust each source (inches and radians), how much two or more tags shrink the vision std devs (default 0.25), how fast distance grows them (default 46,500 in squared), and how much odometry the estimator keeps (default 1.5 s). |
| `fieldSizeIn(in)` | The field size that converts vision poses to the estimator's frame. Without it: twice the half width in `fieldBounds`, else the `fieldSizeIn` of the project on the robot (`kinetic.project.json`), else 144 in. |
| `maxAgeMs`, `maxRangeIn`, `maxJumpIn(in, recoverFrames)`, `maxHeadingJumpDeg(deg)`, `maxSpinDegPerSec`, `maxSpeedInPerSec`, `minArea`, `allowedTags(ids)`, `fieldBounds(halfWidthIn, halfLengthIn, marginIn)`, `minIntervalMs`, `enabled(boolean)` | The gates. Each is described, with its default, in the table of decisions in the [Vision guide](vision.md#fusing-vision-with-odometry). |
| `tunable(true)` | Publishes the gates and weights as tunables under `<name>/` so the Tunables page can change them. Off by default. |
| `send()` | Publishes the topics below. Call it once per loop. In competition mode the math runs and nothing is published. |

`send()` publishes these topics (`<name>` is the estimator's name):

| Topic | Role | Value |
|---|---|---|
| `Field/<name>` | `fusedPose` (a `pose` topic, with `meta.frame`) | The fused pose, in the estimator's frame. The Field card draws it as its own trace, never as the main pose. |
| `<name>/decision` | `visionDecision` | The decision for the latest frame: `accepted`, or a reason (`noTags`, `stale`, `tooOldForBuffer`, `outOfOrder`, `jump`, `spinning`, `moving`, `lowArea`, `tagNotAllowed`, `highStdDev`, `outOfField`, `rateLimit`, `disabled`). |
| `<name>/counts` | none | One count per decision, in the order above, `accepted` first. |
| `<name>/correction` | none | `[dx, dy, dHeading]`: the correction of this loop, in inches and radians. It is published in both modes: in SHADOW it is what APPLY would have given. |
| `<name>/mode` | none | `shadow` or `apply`. |
| `<name>/fieldSizeIn` | none | The field size in use, in inches. |
| `<name>/stdDevs` | none | `[vision x, y, heading, odometry x, y, heading]`, in inches and radians: the vision std devs of the latest accepted frame (the base ones before any), then the odometry std devs. |

The estimator allocates nothing per loop and never throws. Use one instance per name, from one thread.

## Mechanisms and motors

`Kinetic.mechanism(name)` returns a `KineticMechanism` for anything with a target: a flywheel, an arm, a lift, a turret. Stage the values each loop, then `send()`.

```java
KineticMechanism shooter = Kinetic.mechanism("Shooter").units("ticks/s").tolerance(40);               // once
shooter.setpoint(targetTps).measured(flywheel.getVelocity()).output(flywheel.getPower()).send();      // every loop
```

| Call | Default leaf (role) |
|---|---|
| `setpoint(v)` | `Setpoint` (`setpoint`) |
| `measured(v)` | `Measured` (`measured`) |
| `output(v)` | `Output` (`output`, units `power`, usually −1 to 1) |
| `atTarget(boolean)` | `AtTarget` (`atTarget`). Computed for you with `tolerance(t)`: \|setpoint − measured\| ≤ t. |
| `error(v)` | `Error` (`error`). Computed as setpoint − measured with `publishError(true)`. |
| `position(v)` | `Position` (`position`, ticks) |
| `velocity(v)` | `Velocity` (`velocity`, ticks/s) |
| `current(amps)` | `Current` (`current`, A) |
| `appliedVolts(v)` | `AppliedVolts` (`appliedVolts`, V): the volts a controller applies to the motor |
| `goal(v)` | `Goal` (`goal`): the final target of a profiled move (the setpoint is the moving reference) |
| `send()` | Publishes what was set since the last `send()` (plus the computed `AtTarget` and `Error`), then forgets it |

Setup calls: `units(s)` labels the setpoint, measured value, error, and goal; `describe(type, units, min, max)` says what the mechanism is (`lift`, `arm`, `turret`, `flywheel`, `roller`, or `servo`; another name is kept in lower case; `null` removes it), the units of its positions, and its travel (`NaN` leaves a bound out), sent once as `meta.mech` on the `Setpoint` topic; `geometry(lengthIn, pivotXIn, pivotYIn)` adds the arm or slide length and the pivot position in inches for drawing it; `tolerance(t)` (`NaN` turns it off); `publishError(boolean)`; and your own leaf names with `names(setpointLeaf, measuredLeaf)`, `names(setpointLeaf, measuredLeaf, atTargetLeaf)`, or `leaf(role, leafName)` (before the first `send()`). A team that already sends `Shooter/TargetTps`, `Shooter/VelocityTps`, and `Shooter/AtSpeed` keeps those names and gains the roles:

```java
Kinetic.mechanism("Shooter").names("TargetTps", "VelocityTps", "AtSpeed").units("ticks/s").tolerance(40);
```

`Kinetic.motor(name, motor)` publishes a motor or servo without any SDK type in the library (it reads by method name): `<name>/power` (`getPower()`, role `output`), `<name>/position` (`getCurrentPosition()`, role `position`, ticks; a servo's `getPosition()`, 0 to 1), and `<name>/velocity` (`getVelocity()`, `DcMotorEx` only, role `velocity`, ticks/s). A CR servo publishes its power. `Kinetic.motor(name, motor, true)` also reads `getCurrent(CurrentUnit.AMPS)` as `<name>/current` (role `current`). Each read is a hub command unless you turned on bulk caching, and current is never in the bulk data, so every current read is its own hub command; that is why it is off by default. What that costs depends on the robot: compare the **Loop time** card on the **Hardware** page with it on and off (see [Loop time card](hardware.md#loop-time-card)). The lowercase leaves match the hardware monitor's `HW/<device>/<value>` names.

## Mechanism control

`KineticMechanismControl` runs a lift, arm, turret, flywheel, or roller for you: a motion profile, feedforward, and PID in **volts**, turned into a motor power with the battery voltage, plus soft limits and a power cap. It publishes its readouts through `Kinetic.mechanism` under the same name, so the graphs, tuners, and the [Mechanisms page](mechanisms.md) find them. The Mechanisms page's Save step generates a class that uses it, so most teams never write this by hand.

```java
KineticMechanismControl lift = Kinetic.mechanismControl("Lift", KineticMechanismControl.Type.LIFT)
        .units("in").ticksPerUnit(TICKS_PER_IN).softLimits(0, 30).maxPower(0.9).tolerance(0.5).profile(30, 60);  // once
lift.gains().gravity(KineticGains.Gravity.STATIC);                                                                // once
lift.gains().set(KP, KI, KD, KS, KV, KA, KG);                                                // every loop (cheap)
lift.goTo(targetInches);
liftMotor.setPower(lift.update(liftMotor.getCurrentPosition(), liftMotor.getVelocity(), batteryVolts));
```

**Run the motor in `RUN_WITHOUT_ENCODER`.** In `RUN_USING_ENCODER` or `RUN_TO_POSITION`, `setPower` is a request to the hub's own control loop, and the two loops stack. See [Run mode](mechanisms.md#run-mode).

`Kinetic.mechanismControl(name, type)` is cached per name: later calls return the first controller, whatever type they pass. `new KineticMechanismControl(name, type)` makes one that is not cached. Use one controller per mechanism, from the OpMode thread. The control math runs in competition mode too (matches need it); only publishing and app edits of live gains stop. It never throws: a failed loop returns power 0 and is logged once.

| Setup (once) | Does |
|---|---|
| `units(u)` | The position unit: `in`, `deg`, `rev`, or `ticks` (default `ticks`). |
| `ticksPerUnit(t)` | Encoder ticks per unit (default 1). `update` takes ticks; everything else is in units. |
| `softLimits(min, max)` | Goals are clamped inside them, and `power()` does not push past them (`NaN` leaves a side open). |
| `maxPower(p)` | The largest power sent, 0 to 1 (default 1). |
| `tolerance(t)` | The at-target band, in units (units per second for a speed). Without it, `atTarget()` is always `false`. |
| `profile(maxVelocity, maxAcceleration)` | A trapezoid motion profile for position moves (units per second, and per second squared). 0 or less turns it off, and the reference jumps to the goal. |
| `batteryFilter(tauSeconds)` | The battery filter's time constant (default 0.5 s; 0 or less uses each reading as it is). |
| `integralLimit(volts)` | The largest I term (default 2 V; 0 turns the integral off). |
| `useGains(gains)` | Uses these gains, for example from `Kinetic.gains` (below); `update` then copies in the app's edits. `null` goes back to the controller's own gains. |
| `gains()` | The gains in use. |

| Each loop | Does |
|---|---|
| `goTo(position)` | Moves to a position in units, clamped to the soft limits. A new goal resets the integral. |
| `velocity(unitsPerSecond)` | Holds a speed (flywheels and rollers). |
| `power(p)` | Open loop, clamped to the power cap; 0 past a soft limit in that direction. |
| `stop()` | Power 0 until the next `goTo`, `velocity`, or `power`. |
| `limitForward(blocked)`, `limitReverse(blocked)` | Blocks positive or negative power, for example from a limit switch. Stays set until called again, so call them every loop. |
| `update(positionTicks, velocityTicksPerSec, batteryVolts)` | Runs one loop and returns the motor power. The time step comes from the auto clock (the system clock on a robot, the simulator's clock in the simulator); `update(..., dtSeconds)` takes it from you. |

Readouts from the last `update`: `position()`, `velocity()`, `setpoint()` (the profile's moving reference), `goal()`, `error()`, `atTarget()`, `appliedVolts()`, `power()`, `timeLeft()` (of the profiled move), `mechanism()` (its `KineticMechanism`), `name()`, and `type()`.

Each loop it reads the position and velocity in ticks and converts them with `ticksPerUnit`; corrects the hub's velocity reading when it is off by a multiple of 65,536 (see [The velocity wrap](mechanisms.md#the-velocity-wrap)); filters the battery reading (a reading of 0 or less, or `NaN`, keeps the last good one, or 12 V before the first, with a one-time warning); steps the profile; adds feedforward + P + I + D in volts (D is kD × (reference velocity − velocity) during a profiled move, else −kD × velocity; a speed target uses −kD × acceleration); divides by the battery; clamps to the power cap; and publishes `Setpoint`, `Goal` (profiled moves only), `Measured`, `Output`, `AtTarget`, `Error`, `Velocity`, and `AppliedVolts`, plus `meta.mech` from `describe`. `AtTarget` waits for the profile to finish. `Measured` is the velocity for a speed target, a flywheel, or a roller, else the position.

### Gains in volts

`KineticGains` holds seven gains and the feedforward math. It is plain math (it works in competition mode), allocates nothing, and never throws. A gain set to `NaN` or infinity keeps its last value.

| Call | Does |
|---|---|
| `set(kP, kI, kD, kS, kV, kA, kG)` | Sets all seven. Seven field writes: fine every loop. |
| `pid(kP, kI, kD)`, `feedforward(kS, kV, kA, kG)` | Sets the feedback or the feedforward gains. |
| `gravity(Gravity.NONE / STATIC / COSINE)` | No gravity term (turrets, flywheels, rollers); a constant kG (a lift); or kG × cos θ of the measured angle (an arm). |
| `cosineZero(horizontalPosition, unitsPerRadian)` | For `COSINE`: the reading with the arm level and pointing forward, and the units per radian (`180 / Math.PI` for degrees). Until it is called, `COSINE` adds kG at every angle. |
| `gravityAngleOffset(radians)` | For `COSINE` on a wrist mounted on an arm: the arm's angle from level, passed every loop, so the term is kG × cos(θ + offset). Default 0. |
| `staticSign(StaticSign.VELOCITY / ERROR)`, `staticDeadband(d)` | What kS follows (the reference velocity, the default, or the error), and the band below which kS is 0 so a mechanism holding still does not chatter. |
| `kP()` … `kG()`, `gravity()`, `staticSign()` | Read them back. |
| `feedforwardVolts(measuredPosition, velocityRef, accelRef, error)` | kS × sign + kV × velocity + kA × acceleration + gravity. |
| `worstGravityVolts(min, max)`, `maxAchievableVelocity(volts, accel, gravityVolts)`, `maxAchievableAcceleration(volts, velocity, gravityVolts)` | What the motor can do at a supply voltage; the app's profile suggestion uses the same formulas. |
| `poll()` | For gains from `Kinetic.gains`: copies in the app's edits and returns `true` once after a change. |

Units, where "unit" is the mechanism's unit: kS and kG in volts; kV in volts per (unit/s); kA in volts per (unit/s²); kP in volts per unit; kI in volts per (unit × s); kD in volts per (unit/s). A speed controller uses kP in volts per (unit/s), kI in volts per unit, and kD in volts per (unit/s²). Why volts, and how these map to other libraries' forms, is in [Volts, power, and feedforward forms](mechanisms.md#volts-power-and-feedforward-forms).

`Kinetic.gains(name, defaults)` returns `defaults` bound to seven live topics, `<name>/kP` … `<name>/kG` (role `gain`, `meta.gain`, `meta.group = name`), that the app's tuners and the Mechanisms page edit. Give it to a controller with `useGains`, or call `poll()` yourself. It is cached per name (later calls ignore their defaults), and the values last until the robot app restarts: for values that survive a restart, keep the gains in `@KineticTunable(role = KineticRoles.GAIN)` static fields and call `set` every loop, as the generated class does. In competition mode the topics are not created, and the gains still work. Do not use the same name for `Kinetic.pidf`: both publish `<name>/kP`.

```java
KineticGains armGains = Kinetic.gains("Arm", new KineticGains().pid(0.04, 0, 0.001).feedforward(0.18, 0.021, 0, 0.95));
arm.useGains(armGains);   // a KineticMechanismControl; its update() copies the app's edits in
```

### Speed and turret controls

Four more setup calls on `KineticMechanismControl` shape a turret or a flywheel. Each returns the controller, so they chain with the setup above, and each is configuration: call it once, not every loop.

| Setup (once) | Does |
|---|---|
| `continuous(periodUnits)` | Makes positions wrap every `periodUnits` (`360` for a turret in degrees on a slip ring), so a `goTo` takes the shortest way around: from 350 to 10 it moves 20 forward, not 340 back. The error and `atTarget()` use the wrapped distance, while `position()` keeps counting past one turn. Soft limits do not apply while it is on (a slip ring has no end stops). Meant for a turret. `0` or less, or `NaN`, turns it off. |
| `velocityRamp(maxAccel)` | Limits how fast a `velocity(...)` target changes, in units per second squared. The reference starts from the measured speed and moves toward the target at most this fast, its rate goes into the kA feedforward, and `atTarget()` waits until the reference reaches the target. Meant for a flywheel or roller; it keeps the battery from sagging at spin-up. `0` or less, or `NaN`, turns it off, and the reference jumps to the target. |
| `bangBang(on, feedforwardScale)` | Bang-bang speed control, for a flywheel only (ignored, with a one-time warning, on other types): full power (up to `maxPower`) while the speed is below the reference, otherwise `feedforwardScale` times the feedforward volts (`NaN` uses 0.9; below 0 uses 0). It never sends reverse power, and a target of 0 or less sends 0. P, I, and D are not used while it is on. Set the motors' zero-power behavior to `FLOAT` first: with `BRAKE` the motor brakes between pulses and fights the controller. The [Check step](mechanisms.md#check)'s **Zero-power FLOAT** check looks for it. |
| `atSpeedBand(belowFrac, aboveFrac, floor)` | A flywheel's `atTarget()` band, which can differ between the sides under and over the target. It is true when the speed is short of the target by at most max(`belowFrac` × \|target\|, `floor`) and over it by at most max(`aboveFrac` × \|target\|, `floor`), with `floor` in units per second. `atSpeedBand(0.05, 0.10, 20)` at 1000 ticks/s accepts 950 to 1100. It replaces `tolerance` for speed targets, and a negative or `NaN` argument turns it off. The flywheel [burst](mechanisms.md#flywheel-tools) suggests the numbers. |

```java
KineticMechanismControl turret = Kinetic.mechanismControl("Turret", KineticMechanismControl.Type.TURRET)
        .units("deg").ticksPerUnit(TICKS_PER_DEG).continuous(360).maxPower(0.6).tolerance(1.0);          // once
KineticMechanismControl shooter = Kinetic.mechanismControl("Shooter", KineticMechanismControl.Type.FLYWHEEL)
        .units("ticks/s").velocityRamp(4000).atSpeedBand(0.05, 0.10, 20);                                 // once
shooter.velocity(targetTps);                                                                              // every loop
if (shooter.atTarget()) feeder.setPower(1.0);                                                             // feed only at speed
```

### Motion profiles

`KineticProfile(maxVelocity, maxAcceleration)` is the trapezoid profile the controller uses (a triangle on short moves), for your own loops. It publishes nothing and works the same in competition mode.

```java
KineticProfile profile = new KineticProfile(30, 60);   // in/s and in/s², for example
profile.reset(liftInches, 0);                          // once, when the mechanism starts moving
profile.goal(targetInches);                            // every loop
profile.step(dtSeconds);
double reference = profile.position(), velocityRef = profile.velocity();
```

`step` always moves on from the profile's own reference, never from the measured state, so a mechanism that lags behind does not drag the reference back; seed it with `reset(position, velocity)` once. The time step is clamped to 0 to 0.1 s. A maximum velocity of 0 or less means no velocity limit; a maximum acceleration of 0 or less makes the reference jump to the goal. Also `constraints(maxV, maxA)`, `acceleration()`, `finished()`, and `timeLeft()`.

### Drawing a mechanism

`KineticMechanismView` draws a mechanism for the Dashboard's **Mechanism view** card, in the style of WPILib's Mechanism2d: a canvas, **roots** placed on it, **ligaments** (straight segments) chained from them, and **wheels**. Build the tree once, then set the live lengths, angles, and targets each loop and call `send()`.

```java
KineticMechanismView v = Kinetic.mechanismView("Lift", 24, 40);      // once: canvas in inches, origin bottom left
KineticMechanismView.Ligament stage = v.root("Base", 12, 2).ligament("Stage", 6, 90).weight(6);
KineticMechanismView.Ligament wrist = stage.ligament("Wrist", 8, -90);
// every loop:
stage.length(liftIn).targetLength(liftTargetIn);
wrist.angle(wristDeg).targetAngle(wristTargetDeg);
v.send();
```

| Call | Does |
|---|---|
| `Kinetic.mechanismView(name, width, height)` | The view for a name (cached: a later call returns the same view with the new canvas size). A size that is not positive is logged once and ignored. The default canvas is 18 by 18. |
| `units(u)` | The units of the canvas, positions, lengths, and radii: `"in"` (the default), `"cm"`, or `"mm"`. |
| `root(name, x, y)` | A fixed point at (`x`, `y`) from the canvas's bottom left. Ligaments and wheels hang from it. |
| `ligament(name, length, angleDeg)` (on a root or ligament) | A segment that starts at the end of its parent. The angle is in degrees counterclockwise relative to the parent's direction (relative to the canvas's +x axis on a root). |
| `wheel(name, radius)` | A wheel at the end of its parent. |
| `length(v)`, `angle(deg)` | The live length and angle of a ligament. |
| `targetLength(v)`, `targetAngle(deg)` | The target, drawn as a ghost. `NaN` hides it. |
| `minLength(v)`, `color("#RRGGBB")`, `weight(px)` | A ligament's shortest drawn length (a lift stage's retracted length), line color, and line width. Configuration, not every loop. |
| `speed(v)`, `targetSpeed(v)`, `color(...)`, `weight(px)` | A wheel's live and target speed, and its look. |
| `send()` | Publishes the live values (and the structure, once after it changed). |

Node names are unique in a view, and calling `root`, `ligament`, or `wheel` again with a name already in the view returns that node (updating its position, length, or angle), so an OpMode can build the view in every `init`. Values stay until changed. Use one instance per name, from one thread. The setters and `send()` allocate nothing when the values are unchanged, never throw, and do nothing in competition mode.

The view is one topic, `<name>/State`, with the `mechanismView` role (see [Protocol](protocol.md#mechanism-views)). The card's **Copy as Java** button writes builder code like the above for the mechanisms it shows.

### The Kinetic Mechanism Tuning OpMode

The library includes a TeleOp named **Kinetic Mechanism Tuning** (group Kinetic) for the Mechanisms page's tests. INIT it from the Mechanisms page or the Driver Station; while it is in INIT or running, the robot accepts the page's tests (see [Mechanism tests](protocol.md#mechanism-tests)). It knows no device names: each test names its motors, limit switch, and servo. During a test it sets the motors to `RUN_WITHOUT_ENCODER` and `BRAKE` with the directions the test gives, and puts back each motor's mode, direction, and zero-power behavior when the test ends. It shows one line of status on the Driver Station. It does nothing in competition mode.

## Drivetrain

`Kinetic.drive(name)` returns a `KineticDrive` for the wheels and the drive command.

```java
KineticDrive drive = Kinetic.drive("Drive").type(KineticDrive.Type.MECANUM); // once, at setup

// every loop
drive.wheels(fl.getPower(), fr.getPower(), bl.getPower(), br.getPower())
        .wheelVelocities(fl.getVelocity(), fr.getVelocity(), bl.getVelocity(), br.getVelocity())
        .command(forward, strafe, turn).send();
```

| Call | Leaves (role) |
|---|---|
| `type(type)` | Declares the drive's type on every leaf (`meta.driveType`), from the next `send()`: `MECANUM`, `X_DRIVE`, `TANK`, or `SWERVE` in `KineticDrive.Type`. Call it once at setup; `null` removes it. |
| `wheels(fl, fr, bl, br)` | `frontLeft/power`, `frontRight/power`, `backLeft/power`, `backRight/power` (`wheelPower`, `meta.wheel` = `fl`, `fr`, `bl`, `br`) |
| `wheels(left, right)` | `left/power`, `right/power` for a tank drive (`meta.wheel` = `l`, `r`) |
| `wheelVelocities(...)` | The same leaves with `/velocity` (`wheelVelocity`; units from `velocityUnits(s)`, default ticks/s) |
| `chassis(vx, vy, omega)` | `Chassis` = measured robot-relative speeds (`chassisSpeeds`): `vx` forward, `vy` left, `omega` counter-clockwise; in/s and rad/s, converted from `inMeters()` and `degrees()` |
| `command(forward, strafe, turn)` | `Command` = the commanded powers, −1 to 1 (`chassisCommand`) |
| `send()` | Publishes what was set since the last `send()`, then forgets it |

Four wheel values do not say what the drive is, so declare its type. The **Mecanum drive** and **Wheel vectors** cards then show:

| Type | Mecanum drive card | Wheel vectors card |
|---|---|---|
| Not declared | A mecanum drive, and it says so | A mecanum drive |
| `MECANUM` | The direction, the turn, and a check of the wheels | Each wheel's push and the chassis arrow |
| `X_DRIVE` (four omni wheels at 45 degrees) | The same, with the wheels drawn at 45 degrees | The same, with the wheels drawn at 45 degrees |
| `TANK`, two values | One arrow per side | One arrow per side and the chassis arrow |
| `TANK`, four values | Each wheel's value, without a direction or a check | Each wheel straight ahead, and the chassis arrow (forward and turn) |
| `SWERVE` (each module's drive motor) | Each wheel's value, without a direction or a check | Each wheel's value along the wheel, without a chassis arrow: the module angles are not sent |

If your code sends no wheel values and the cards read the hardware monitor, the type still counts when the drive sends something else, such as `command(...)`.

## Match alliance

`Kinetic.alliance()` is the match-wide alliance: `"red"`, `"blue"`, or `null` while none is known. It lasts for the robot app's session, so the alliance picked for AUTO is still there in TeleOp. It is published on `Match/Alliance` (role `matchAlliance`).

| Who sets it | When |
|---|---|
| The dashboard's alliance chip in the connection bar | While no OpMode runs (stopped or INIT), also before the first INIT. A change sent while an OpMode runs is refused, and the topic goes back to the current alliance. |
| Your code: `Kinetic.setAlliance("blue")` (any case; `null` forgets it), for example a gamepad picker in INIT | Any time, competition mode included |
| `KineticAuto.setAlliance(...)` | The same as your code |
| A pick on an "Auto/Alliance" chooser (from `KineticAuto`, or your own with the options Red and Blue) | While no OpMode runs, at once. During a run the card refuses the click and says why. A pick that still arrives, for example from an older app, goes back to the alliance in use, and the robot log says so. |
| An OpMode's own default, while nobody picked: `Kinetic.alliance("blue")`, or `defaultAlliance` or `alliance` in `KineticAuto.Options` | At every call, competition mode included |

**While an OpMode runs, no dashboard can change the alliance.** Stop the OpMode, or change it in the next INIT. A pick made during a run is not kept for later, so the robot does not use it. Only your code can change it in a run, and then both show the new one.

**Who wins:**

1. The newest pick by a person wins, wherever it was made: the alliance chip, the "Auto/Alliance" chooser, a gamepad picker in your code, or another dashboard. Of two picks close together, the later click counts. The chip and the chooser then show the same alliance.
2. An OpMode's default counts only while nobody picked. It never beats a pick.
3. A pick ends when the robot app restarts. The dashboard then shows the alliance it remembers with a dashed outline, and does not send it: click it to set it.
4. A pick made while the dashboard is not connected, or the robot is off, is sent when it connects, with a message, but only while no OpMode is in INIT or runs, and only when nobody picked on the robot meanwhile. Otherwise the robot keeps its alliance, and the dashboard shows both and asks you to choose with one click.
5. `alliance` in `KineticAuto.Options` fixes that OpMode to one alliance, also against a pick. The dashboard shows the alliance in use in the connection bar, and the "Auto/Alliance" chooser keeps the pick and says that it is not used. The pick stays for the next OpMode.

With a version before 1.9.31, a pick during a run differs:

| App | Library | A pick on the "Auto/Alliance" chooser during a run |
|---|---|---|
| 1.9.31 or later | Any | The card refuses it and says why. |
| 1.9.28 to 1.9.30 | 1.9.31 or later | The card shows it for a moment, and then the alliance in use again. The robot log has a warning. |
| 1.9.28 to 1.9.30 | 1.9.29 or 1.9.30 | The card keeps showing it, but the robot does not use it. Update one side. |

The other rules need Kinetic 1.9.29 or later on both sides. A robot with an older library has no alliance topic before your code asks for the alliance, so the dashboard says that the pick is not on the robot yet: check the chip in INIT, before START. Send your code again with the new library to fix it.

The first four rows are picks: a pick wins over the default of every OpMode until the robot app restarts, or until your code calls `Kinetic.setAlliance(null)` (`KineticAuto` then uses the project's alliance when the OpMode has no default, and the chooser shows it). An OpMode's default replaces only the default of the OpMode before it, so a blue auto runs as blue after a red one, and a TeleOp that calls `Kinetic.alliance()` keeps the alliance of the auto before it. The alliance chip shows the alliance in use. `Kinetic.setAlliance` in your code is a pick, too: when an OpMode only states its own alliance, use `Kinetic.alliance("blue")`.

`KineticAuto` uses its own `setAlliance` first, then `Options.alliance`, then a pick, then `Options.defaultAlliance`, then the match-wide alliance of the last OpMode, then the project's drawn alliance. The "Auto/Alliance" chooser shows every pick. A default from `Kinetic.alliance("red")` in a TeleOp, and `Kinetic.setAlliance(null)`, change only the chip: until the next INIT of a `KineticAuto` OpMode, the chooser can still show the alliance from before. The chip is right. While a default is in use, the chooser says that nobody picked, or that the OpMode is fixed to its alliance (`Options.alliance`). In competition mode the dashboard is off, so only your code sets it.

## Drive mode

Kinetic does not drive your robot in TeleOp; it gives your code a drive mode the dashboard can switch, and a heading for field-centric driving. The **Drive mode** card on the TeleOp tab switches between field-centric and robot-centric, shows the mode your code really uses, and has a **Reset heading** button.

```java
if (gamepad1.back) Kinetic.resetHeading();
double h = Kinetic.driveHeading(imu.getRobotYawPitchRollAngles().getYaw(AngleUnit.RADIANS));
double x = -gamepad1.left_stick_y, y = -gamepad1.left_stick_x;
if (Kinetic.driveMode() == Kinetic.DriveMode.FIELD) {
    double c = Math.cos(-h), s = Math.sin(-h);
    double fx = x * c - y * s;
    y = x * s + y * c;
    x = fx;
}
```

| Call | Does |
|---|---|
| `Kinetic.driveMode()` / `driveMode(Kinetic.DriveMode.FIELD)` | Returns `FIELD` or `ROBOT`: the default (`ROBOT`, or the one you pass) until the dashboard, `setDriveMode`, or `toggleDriveMode` picks one; a pick lasts for the session. Call it every loop: it applies the dashboard's request and publishes the mode it returns on `Drive/Mode` (role `driveMode`, read-only), so the card never shows a stale mode after a gamepad toggle. |
| `Kinetic.setDriveMode(mode)`, `Kinetic.toggleDriveMode()` | Switch from your code, for example a gamepad button. They work in competition mode too. |
| `Kinetic.driveHeading(headingRad)` | The robot's heading relative to field forward, in radians: turn the stick by minus this value. Pass the heading you drive with, counter-clockwise. The first call adds the card's **Reset heading** button (`Drive/Reset heading`). |
| `Kinetic.resetHeading()` | The next `driveHeading` takes the robot's heading at that moment as forward, like the card's button. A reset lasts until the OpMode ends (a reset in INIT carries into the run). |

Before a reset, forward is away from your alliance wall when `Kinetic.alliance()` is known and the heading is in the field frame (a pose carried over from AUTO, for example): 0 for red and π for blue in the Pedro frame, π/2 for red and −π/2 for blue in the FTC frame. With no alliance, forward is heading 0. An IMU yaw that starts at 0 with the OpMode is not in the field frame, so reset the heading once at the start.

The card asks through `Drive/Mode request` (named in the `Drive/Mode` topic's `meta.request`); the robot applies it at the next `driveMode()` call and clears it. The dashboard can switch at any time, except in competition mode, which turns the dashboard off: map a gamepad button to `toggleDriveMode()` for matches. None of these calls allocates in your loop.

## Status, battery, and logs

| Call | On the laptop |
|---|---|
| `Kinetic.status("Ready to shoot")` | One line of robot status, shown as **Robot says** on the **Robot status** card (when the card is four rows tall or taller) (topic `Robot/Status`, role `status`). |
| `Kinetic.status("warn", "Battery low")` | The same with a level that colors it (`Robot/StatusLevel`, role `statusLevel`): `ok`, `info`, `warn`, or `error`. |
| `Kinetic.battery(volts)` | `Robot/Battery` (role `batteryVolts`, V). On a Control Hub Kinetic already sends the hub's voltage once a second while an app is connected; it pauses while your code called `battery` in the last 3 s, so the two never fight. |
| `Kinetic.log("text")` / `Kinetic.log("warn", "shooter", "text")` | A line in the log (levels: `debug`, `info`, `warn`, `error`). |
| `Kinetic.info(src, msg)`, `Kinetic.warn(src, msg)`, `Kinetic.error(src, msg)` | The same as `log` with that level. |
| `Kinetic.notify("warn", "Low battery", "12.1 V")` | A pop-up notification and an entry in the Alerts card. |
| `Kinetic.selectTab("Autonomous")` | Switches the dashboard to that tab (case-insensitive). |

Every log line also goes to the robot's own log (`robotControllerLog.txt`), in competition mode too.

### Marks

`Kinetic.mark(label)` marks this moment in the app's recordings and live graphs: a game piece taken in, a state machine step, a path segment starting. It is one log line with the source `mark` (no new message type), which the app draws as a labeled tick of kind **Robot mark** on the Logs & Recordings plots and on live tuning graphs (see [Marks from your robot code](logs-replay.md#marks-from-your-robot-code)).

```java
if (pieceJustTakenIn) Kinetic.mark("Piece in");      // on an event, not every loop
Kinetic.mark("Shoot from the far zone");
```

Call it when something happens, not every loop: each call is one log line. Keep the label short (the graphs show about 32 characters). A `null` label is sent empty. In competition mode it does nothing: nothing is logged or sent, and nothing is allocated.

## Loop time and robot health topics

`Kinetic.loop()` is optional. Call it once per pass of your OpMode's loop for an exact loop time:

```java
while (opModeIsActive()) {
    Kinetic.loop();
    // ... your loop ...
}
```

Without it, Kinetic times your OpMode's `telemetry.update()`, which is right when the OpMode calls it once per loop. In an iterative `OpMode` (not a `LinearOpMode`), the SDK also calls `telemetry.update()` after each `loop()`, so an OpMode that calls it in `loop()` as well is counted twice and shows about half its real loop time: call `Kinetic.loop()` in that OpMode. While your code calls `Kinetic.loop()`, the telemetry timing is ignored; it comes back 3 s after the last call. A pause longer than 2 s (between INIT and START, for example) is not counted as a loop. `Kinetic.loop()` allocates nothing except the once-a-second publish, so it is cheap enough for every loop. The **Loop time** card on the **Hardware** page shows these topics (see [Loop time card](hardware.md#loop-time-card)).

The library sends these by itself:

| Topic | Units | When |
|---|---|---|
| `Robot/LoopMs` (role `loopTime`) | ms | The mean loop time, once a second while an OpMode is in INIT or running. Robot code that puts this topic itself keeps it: the library leaves it alone while your code writes it, and takes it back about 3 s after your code stops. |
| `Robot/LoopMsP95`, `Robot/LoopMsMax` | ms | The 95th percentile and the slowest loop of that second. |
| `Robot/LoopHz` | Hz | Loops per second. |
| `Kinetic/MonitorMs` | ms | How long one pass of Kinetic's hardware monitor takes, at most once a second while the monitor runs. |
| `Robot/HubWarnings` (role `hubWarnings`) | text list | The FTC SDK's hub warnings, once a second while the laptop is connected. |
| `Robot/HeapUsedMB`, `Robot/HeapMaxMB` | MB | The robot app's memory in use and its limit, once a second while the laptop is connected. |
| `HW/<hub>/inputV`, `HW/<hub>/minInputV`, `HW/<hub>/currentA` | V, V, A | Each hub's input voltage, its lowest input since the last OpMode INIT, and its total current. |
| `HW/<hub>/auxV`, `/gpioA`, `/i2cA`, `/tempC`, `/notResponding`, `/bulkMode` | V, A, A, °C | The 5 V rail, the GPIO and I2C bus currents, the temperature, whether the SDK says the hub stopped responding, and its bulk caching mode. Sent every fourth hub reading. |
| `HW/<analog>/voltage` | V | Each analog input's voltage (for example a feedback servo's wire), at most 5 times a second while the hardware monitor reads every device. |

`<analog>` is the analog input's name in the configuration. The simulator does not publish analog inputs, so this topic appears only on a real robot. `<hub>` is the hub's name in the configuration. Kinetic reads the hubs (at most twice a second) only while the hardware monitor runs: **Device readings** on the **Hardware** page turns it on for every device, and **Hub readings** on the Hubs card and the **Hub health** card turns it on for the hubs only (it starts from **Settings > Network > Robot health > Read hub health automatically**). In competition mode, none of these is sent, and the hub reading stops. Kinetic also reads the battery voltage of each hub once a second (`Robot/Battery`), only while an app is connected, or once your code uses `KineticMecanum` in volts mode, which divides by it. It never does in competition mode: volts mode then uses the last reading, or 12 V. Pass your own reading to `batteryVolts` to use the real voltage in a match.

## Adapters for libraries you already use

`com.kinetic.adapt.KineticAdapters` publishes the objects your code already has with one line per loop. Call it **after** your own `update()`:

```java
follower.update();
KineticAdapters.pedro(follower);                     // Field/Robot, Robot/Velocity, Robot/HeadingDeg, Field/Path
KineticAdapters.limelight(limelight, "Limelight");   // Limelight/valid, tx, ty, ta, tags, ... and Field/Limelight
KineticAdapters.motor("Shooter", flywheel);          // Shooter/power, Shooter/position, Shooter/velocity
```

| Call | Takes | Publishes |
|---|---|---|
| `pedro(follower)`, `pedro(follower, poseName, pathName)` | A Pedro Pathing `Follower`: 3.x (`pose()`, `velocity()`, `currentPath()`), or 1.x and 2.x (`getPose()`, `getVelocity()`, `getCurrentPath()`). Ivy teams pass the same `Follower`. | `Field/<poseName>` (default `Robot`, frame `pedro`), `<poseName>/Velocity` (field-relative), `<poseName>/HeadingDeg`, and the current path as `Field/<pathName>` (default `Path`; `null` for none), sent again only when the path changes; while the follower has a path, the point it drives toward as `Field/<poseName>Target` (role `targetPose`, frame `pedro`), which the Field card draws as a dashed outline labeled Target (read from `closestPose()` on Pedro 3, or `getClosestPose()` on 1.x and 2.x; a follower without it logs once and publishes no target) |
| `roadRunner(poseSource)`, `roadRunner(poseSource, poseVelocity, poseName)` | A Road Runner 1.0 `Pose2d`, a localizer with `getPose()`, or a quickstart drive with a `localizer` or `pose` field (Road Runner 0.5 drives and poses too); optionally the `PoseVelocity2d` your `updatePoseEstimate()` returned | `Field/<poseName>` (default `Robot`, frame `ftc`), `<poseName>/HeadingDeg`, and `<poseName>/Velocity` (robot-relative) when you pass the velocity |
| `pinpoint(driver)`, `pinpoint(driver, poseName)` | A `GoBildaPinpointDriver` (SDK 10 and later, and the older goBILDA driver) | `Field/<poseName>` (default `Pinpoint`, in your `setFieldFrame` frame), `<poseName>/Velocity`, `<poseName>/HeadingDeg`, `<poseName>/Status` |
| `otos(sensor)`, `otos(sensor, poseName)` | A `SparkFunOTOS` | `Field/<poseName>` (default `OTOS`, in your `setFieldFrame` frame), `<poseName>/Velocity`, `<poseName>/HeadingDeg`. One I2C read (about 1 ms) per call. |
| `limelight(ll, name)`, `limelight(ll, name, megaTag2)` | A `Limelight3A` | The [vision](#vision) leaves under `<name>/` (default `Limelight`): `valid`, `tx`, `ty`, `ta`, `tags`, `tagCount`, the nearest tag's `tagId`, `rangeIn`, `bearingDeg`, `yawDeg`, `latencyMs` (capture, targeting, and staleness), `fps`, `pipeline` (`getPipelineIndex()`), `captureAgeMs` (staleness plus capture and targeting latency, so the capture time is `System.nanoTime()` minus it), and `status` (`OK`, `STALE` after 1 s without a new result, `NO_RESULT`, `DISCONNECTED`, `STOPPED`); after the first `limelightHeading` call, `headingAgeMs` (how long ago the camera last accepted a heading, `NaN` while you send none) and `headingNotTaken` (`true` while the camera accepts no heading in time); with tags in view, the robot pose (`getBotpose()`, or `getBotpose_MT2()` with `megaTag2 = true`) as `Field/<name>` (frame `ftc`), the other MegaTag pose as `Field/<name> MT2` (or `Field/<name> MT1` with `megaTag2 = true`; role `visionPoseAlt`; skipped while it is all zero, which the Limelight reports when it did not compute it), and `stdDevs` of the pose you chose (`getStddevMt1()` or `getStddevMt2()`: x and y in inches, heading in radians). See [MegaTag 1 and MegaTag 2](vision.md#megatag-1-and-megatag-2). |
| `limelightHeading(ll, yawDegrees)` | A `Limelight3A` | Nothing: it sends the robot heading to the camera for MegaTag 2, without waiting (see [Vision adapters](#vision-adapters)) |
| `aprilTags(src, name)`, `aprilTags(src, name, anglesInRadians)`, `aprilTags(src, name, anglesInRadians, visionPortal)` | An `AprilTagProcessor` or a `List` of `AprilTagDetection`; optionally the `VisionPortal` for fps and camera state | The vision leaves under `<name>/` (default `AprilTags`): `valid`, `tags`, `tagCount`, the nearest tag's `tagId`, `rangeIn`, `bearingDeg`, `yawDeg`, `tx` (= −bearing), `ty` (= elevation), `latencyMs`, `fps`, `status`; the robot pose as `Field/<name>` (frame `ftc`) when the SDK computed one (a camera pose set on the processor). The pose comes from the best detection that has a place on the field: a tag group (cluster) before a single tag, and among groups the one with more tags found; then the closest; then the larger decision margin. Tags with no field position (such as a season's obelisk tags) never move the robot pose. `tagCount` counts each tag of a group that was found. It also publishes, for the first 16 detections in list order, the `det/` arrays: `id` (**-1 for a cluster**, which has no id), `x`, `y`, and `z` (the `rawPose` translation in inches: x right, y down, z forward), `yaw`, `pitch`, and `roll` (the `ftcPose` angles in degrees), `margin` (NaN for a cluster), and `rx`, `ry`, and `rh` (that detection's own `robotPose`, NaN when it has none, or no field pose); `cluster` and `clusterPct` for the cluster with the most tags found; and `captureAgeMs` (now minus the newest `frameAcquisitionNanoTime`). When nothing is in view the `det/` arrays keep their last values: read `valid` first. See [AprilTag frames](vision.md#apriltag-frames). |
| `colorBlobs(blobs, name)` | The `List` from an SDK 12 `ColorBlobLocatorProcessor`'s `getBlobs()` | The vision leaf `valid` (true when at least one blob gave a box this loop) and, for the first 16 blobs in list order, the `box/` arrays under `<name>/box/` (default name `ColorBlobs`): `cx`, `cy`, `w`, `h` (pixels), and `angle` (degrees), from each blob's `getBoxFit()`. The list carries no image size, so call `Kinetic.vision(name).imageSize(width, height).send()` once with the camera resolution. A blob without a readable box is skipped, with one log line. Sort or filter the list first to choose which blobs are sent. |
| `ftcDashboardPacket(packet)`, `ftcDashboardPacket(packet, prefix)`, `ftcDashboardPacket(packet, prefix, frame)` | An FTC Dashboard `TelemetryPacket` | Each key as a topic (under `<prefix>/` when given), as a number, boolean, or text; `addLine` lines go to the Kinetic log; and the packet's field drawing as `Field/<prefix>/Overlay` (`Field/Dash/Overlay` with no prefix). `frame` is `"ftc"` (the default) or `"pedro"`, for a drawing in Pedro Pathing's coordinates. It does not send the packet to FTC Dashboard. See [FTC Dashboard packets and Road Runner](#ftc-dashboard-packets-and-road-runner). |
| `roadRunnerPacket(packet)`, `roadRunnerPacket(packet, prefix)` | The `TelemetryPacket` your Road Runner 1.0 action filled in `run(packet)` | `Field/<group>/Pose`, `<group>/Error`, and `Field/<group>/Target` (the group is the prefix, `Dash` by default), in the `ftc` frame |
| `motor(name, m)`, `motor(name, m, current)` | A `DcMotor`, `DcMotorEx`, `Servo`, or `CRServo` | The same as [`Kinetic.motor`](#mechanisms-and-motors) |

How every adapter behaves:

- **Reflection only.** The adapters import nothing from Pedro Pathing, Road Runner, FTC Dashboard, or the SDK, so they compile in every project whether or not it has those libraries. Members are found by name and parameter list.
- **Read only,** except `limelightHeading`, which sends the robot heading to the camera (see [Vision adapters](#vision-adapters)). They never call `update()`, `follow()`, `setPose()`, `start()`, `pipelineSwitch()`, `getFreshDetections()`, or the Limelight's `getStatus()` (an HTTP request on every call). Keep calling your own `update()`.
- **Quiet.** `null`, or an object without the expected members, returns at once and logs one warning per adapter and class. A value that cannot be read is skipped, never guessed.
- **Cheap.** Members are looked up once per class. Reflection boxes each number it reads (a few small objects per call), and some vendor getters allocate (`getDetections()` copies its list).
- **Frames.** When the adapter's frame matches `Kinetic.setFieldFrame`, the pose goes through `Kinetic.pose`, so `setRobotSize` applies; otherwise the topic carries its own frame.
- **The vision adapters own their camera's handle.** `limelight`, `aprilTags`, and `colorBlobs` publish through `Kinetic.vision(name)`, and `limelight` and `aprilTags` set that handle to inches, radian pose headings, and frame `ftc` on every call. Leave the units of `Kinetic.vision(name)` alone for a name an adapter publishes, and give color blobs a name of their own (not the name of an AprilTag or Limelight camera), because `valid` would be shared. `aprilTags` reads `getDetections()`, never `getFreshDetections()`, so it takes no frames away from your own code.
- **Verified against** FTC SDK 12.0 (Pinpoint, OTOS, Limelight 3A, VisionPortal AprilTags, motors) and Pedro Pathing 3.0.1. The Pedro 1.x/2.x, Road Runner, and FTC Dashboard member names come from their published sources; a name that differs in your version only skips that value.

### Vision adapters

Call the vision adapters once per loop, after you read the camera. Each camera gets its own name.

```java
// Limelight 3A: MegaTag 2 is the main pose, MegaTag 1 is sent beside it as Field/Limelight MT1.
KineticAdapters.limelightHeading(limelight, imu.getRobotYawPitchRollAngles().getYaw(AngleUnit.DEGREES)); // MegaTag 2 needs the heading every loop
KineticAdapters.limelight(limelight, "Limelight", true);

// A webcam's AprilTags: per-tag arrays under Webcam/det/, a robot pose when the processor has a camera pose.
KineticAdapters.aprilTags(aprilTag, "Webcam", false, visionPortal);

// A webcam's color blobs: boxes under ColorBlobs/box/. Send the image size once, before the loop.
Kinetic.vision("ColorBlobs").imageSize(640, 480).send();
// ...and every loop:
KineticAdapters.colorBlobs(colorLocator.getBlobs(), "ColorBlobs");
```

**The heading for MegaTag 2.** `limelightHeading(limelight, yawDegrees)` never waits: a background thread, one per Limelight, sends the newest heading. Do not call the SDK's own method in a loop: `limelight.updateRobotOrientation` waits for the camera's answer, up to 15 seconds when a camera hangs, and the motors keep their last power for that long. The thread sends nothing while the camera is not connected, works in competition mode, and ends half a second after your last call (when a request still waits for a camera that hangs, as soon as that request ends, at most 15 seconds). One request that hangs holds back all headings for that long. When the camera accepts no heading for 0.5 s, the log says so once, the **Vision** page shows a warning, and `limelight(...)` publishes the age as `<name>/headingAgeMs`: check the camera's cable and power, and do not trust MegaTag 2 until the warning is gone. The SDK's `pipelineSwitch`, `reloadPipeline`, `captureSnapshot`, `updatePythonInputs`, `getStatus`, and upload, delete, and calibration calls wait for the camera, too, so keep them out of your loop.

Leave the units of `Kinetic.vision(name)` alone for a name an adapter publishes. To publish detections you computed yourself, use a name of your own with `Kinetic.vision(name).detection(...)` (see [Vision](#vision)). A full OpMode is in `robot/examples/KineticVisionExample.java`.

### FTC Dashboard packets and Road Runner

If your code already builds FTC Dashboard packets, keep them and add one line where you send them. The values show in Kinetic as topics, and the field drawing shows on the Field card:

```java
TelemetryPacket packet = new TelemetryPacket();
packet.put("flywheel rpm", rpm);
packet.fieldOverlay().setStroke("#3f51b5").strokeCircle(x, y, 9);
KineticAdapters.ftcDashboardPacket(packet, "Dash");          // topics Dash/flywheel rpm and Field/Dash/Overlay
FtcDashboard.getInstance().sendTelemetryPacket(packet);
```

- **Values.** `put` already turned every value into text, so each one is published as a number when it parses as one (`NaN` and `Infinity` too, so a value never changes type), as a boolean for `true` and `false`, and as text otherwise.
- **The drawing.** The packet's `field` canvas, then its `fieldOverlay()` canvas, is published as a `field` topic with the role `fieldOverlay`, whose `canvas` list holds FTC Dashboard's own operations: circle, polygon, polyline, stroke, fill, stroke width, alpha, translate, rotation, scale, text, grid, and spline. The Field card draws them with FTC Dashboard's rules, in the `ftc` frame unless you pass `"pedro"`. FTC Dashboard's default field (its season image and grid) is left out because Kinetic draws its own field, and other images are skipped. The drawing is converted at most every 100 ms per prefix, and only when it is not empty, so the latest drawing stays up. At most 2,000 operations are kept; the rest are skipped, and one log line says so.
- **Cost.** One string parse per key per call. Within 100 ms of the last conversion, a call reads nothing from the canvases.
- **Road Runner.** The Road Runner 1.0 quickstart's `FollowTrajectoryAction` puts the robot's pose and the trajectory's error into the packet each loop. Call `roadRunnerPacket` after `run(packet)`:

```java
TelemetryPacket packet = new TelemetryPacket();
boolean running = action.run(packet);
KineticAdapters.roadRunnerPacket(packet, "Drive");           // Field/Drive/Pose, Drive/Error, Field/Drive/Target
FtcDashboard.getInstance().sendTelemetryPacket(packet);
```

It reads the keys `x`, `y`, `heading (deg)`, `xError`, `yError`, and `headingError (deg)`. `Field/<group>/Pose` is the pose; `<group>/Error` is the error (role `poseError`, relative to the robot, in inches, inches, and radians); and `Field/<group>/Target` is the pose composed with that error (role `targetPose`), which the Field card draws as a dashed outline labeled Target. A packet without these keys (a turn, or no trajectory running) publishes nothing, so the last values stay. Both calls read only the packet's private `data` map, call nothing on the packet, and never send it. They do nothing in competition mode.

### FTCLib and SolversLib

`com.kinetic.adapt.KineticFtcLib` shows your FTCLib or SolversLib motors, controllers, odometry, and command scheduler in Kinetic, and applies gain edits from the app. Like the other adapters it uses reflection only, so nothing from FTCLib or SolversLib is imported, and it never throws (a `null` argument, or a class without the expected members, logs once and returns). Call each method every loop. The class description in its source says it only reads, which is no longer true: `commandScheduler` registers hooks on your scheduler, and a gain edit from the app is written back through the library's own setter.

```java
import com.kinetic.adapt.KineticFtcLib;

flywheel.set(1.0);                                    // your MotorEx in velocity control
KineticFtcLib.ftclibMotor("Flywheel", flywheel);

double power = liftPid.calculate(lift.getCurrentPosition());
KineticFtcLib.pidController("Lift", liftPid);

odometry.updatePose();
KineticFtcLib.ftclib(odometry, "Robot", "in");

CommandScheduler.getInstance().run();
KineticFtcLib.commandScheduler(CommandScheduler.getInstance());
```

| Call | Publishes |
|---|---|
| `ftclibMotor(String name, Object motorEx)` | The motor as `Kinetic.motor` publishes it (`<name>/power`, `position`, `velocity`), `<name>/Setpoint` (in velocity control the velocity setpoint in ticks per second; in position control the position setpoint; nothing in raw power mode), and the gains as writable tunables: `kP`, `kI`, and `kD` (velocity controller), `kS`, `kV`, and `kA` (feedforward), and `<name>/Position/kP`. Call it after `set(...)`. A motor group shows its leader. |
| `pidController(String name, Object controller)` | `<name>/Setpoint`, `Measured`, `Error`, `AtTarget`, and, for a profiled controller, `Goal`, plus `kP`, `kI`, `kD`, and `kF` as writable tunables. Call it after `calculate(...)`. Values the controller updates only in `calculate` (the error and at-target) are as of the last `calculate`. |
| `ftclib(Object poseOrOdometry, String poseName, String units)` | `Field/<poseName>` (in your `setFieldFrame` frame, in inches and radians) and `<poseName>/HeadingDeg`. Pass an odometry object or a `Pose2d`. `units` is `"in"` or `"m"` (`"cm"`, `"mm"`, and `"ft"` work too); `null` means meters for `getPoseMeters()` and inches otherwise. Call it after `updatePose()`. |
| `commandScheduler(Object scheduler)` | `Commands/Running` (the names of the commands running now) and `Commands/Event` (`start <Name>`, `finish <Name>`, or `interrupt <Name>`). Call it every loop, after `scheduler.run()`, with `CommandScheduler.getInstance()` of that moment. |

Things to know:

- **Gains.** An edit in the app is written back on the thread that calls the publisher, never on a network thread, and lasts until the robot app restarts; type the tuned values into your code to keep them. A gain that can be read but not written is left out, and one log line says so. Do not use the same name for `Kinetic.pidf` or `Kinetic.gains`, because both publish `<name>/kP`. Drive each name from one thread. These methods never call `get()`, `calculate`, or `reset`.
- **`commandScheduler` every loop, not once.** `CommandOpMode` resets the scheduler when each run ends, and the next `getInstance()` is a new one, which Kinetic notices and hooks. The first call for each scheduler instance registers hooks (`onCommandInitialize`, `onCommandInterrupt`, and `onCommandFinish`). An FTCLib command that was already running when the hooks were added shows from its next `execute`, without a start event.
- **Several events in one loop collapse to the last.** Each event is published at once, so when several happen in one loop the app shows only the last on `Commands/Event`, and the store drops a repeat of the same text. `Commands/Running` always has the full list.
- **SolversLib's `getScheduledCommands()` name is unverified.** When the scheduler has `getScheduledCommands()`, Kinetic reads the running list from it each call. Whether SolversLib's method has that name and type is not confirmed, and without it the list is kept from the events, as for FTCLib.
- **Cost.** A call allocates nothing in Kinetic while the running list is unchanged. The motor reads are hub transactions unless you turned on bulk caching. Every method returns at once in competition mode.

### Panels

Panels needs no adapter for its values: [`KineticPanels.configurables()`](#objects-single-fields-and-other-tools-annotations) adds its `@Configurable` fields as tunables, and a bare `telemetry.addLine("name: number")` line is already a number topic (see [Telemetry lines that are numbers](#telemetry-lines-that-are-numbers)).

### Commands from other libraries

Commands from FTCLib, SolversLib, NextFTC 1, and Pedro Pathing's Ivy run inside Kinetic autos and groups. Kinetic can run one in two modes, and you choose the mode: Kinetic never guesses it from the object, because every FTCLib and SolversLib command has both the lifecycle methods and `schedule()`.

| Mode | Kinetic does | Use it for |
|---|---|---|
| **Direct** (the default) | Calls the command's own lifecycle itself, the way it runs its own commands, and never touches the other library's scheduler. Interrupting it calls `end(true)` (NextFTC 1: `stop(true)`). The library's requirements and default commands do not apply. | Commands inside Kinetic groups, and code that runs no scheduler |
| **Proxy** (scheduled) | Calls the command's `schedule()` when it starts, counts it as finished when `isScheduled()` turns false, and calls `cancel()` when it is interrupted. Your scheduler runs it, so requirements and default commands stay correct. | Code that calls its library's `CommandScheduler.run()` every loop. Not for a command that belongs to one of the library's own groups: scheduling it throws, so Kinetic logs a warning and counts the step as finished. |

Direct mode matches these shapes by member name: FTCLib and SolversLib (`initialize()`, `execute()`, `isFinished()`, `end(boolean)`), NextFTC 1 (`start()`, `update()`, `isDone()`, `stop(boolean)`), and Ivy (`start()`, `execute()`, `done()`, `end(EndCondition)`). None of these calls throws: an exception from the command is a warning and the command counts as finished, and an object of no known shape (or `null`) becomes a command that warns once and ends.

| Call | What it makes |
|---|---|
| `KineticCommands.foreign(Object command)` | A `KineticCommand` that runs an FTCLib, SolversLib, NextFTC 1, or Ivy command in direct mode. A `KineticCommand` is returned as is. |
| `KineticCommands.foreignScheduled(Object command)` | The same in proxy mode, for an FTCLib, SolversLib, or Ivy command. |
| `KineticCommands.fromIvy(Object ivyCommand)` | An Ivy command in direct mode (`start()`, `execute()` until `done()`, then `end(EndCondition)`, with the end condition found by name). Use `foreignScheduled` for Ivy's scheduled mode. |
| `KineticCommands.toIvy(KineticCommand command, Object... requirements)` | A Kinetic command as an Ivy command, so an Ivy scheduler or group can run it. It returns `null` and logs once when Ivy is not in the project. |
| `KineticCommands.fromNextFtcV1(Object command)` | A NextFTC 1 command in direct mode (`start()`, `update()` until `isDone()`, then `stop(boolean)`). |
| `KineticNamedCommands.registerForeign(String name, Object commandOrSupplier)` | Registers the command under a name your autos use, in direct mode. |
| `KineticNamedCommands.registerForeignScheduled(String name, Object commandOrSupplier)` | The same in proxy mode: call your library's `CommandScheduler.run()` every loop. |

Register a **supplier** (any object with a public `get()` that returns the command, such as `java.util.function.Supplier`) to make a fresh command each time an auto runs the name. A command object is reused on every run, so do not use it twice at the same time. A `KineticCommand`, `Runnable`, or `KineticCommandFactory` registers as with `register`, and a second registration of the same name replaces the first. Neither method throws.

```java
import com.kinetic.auto.KineticCommands;
import com.kinetic.auto.KineticNamedCommands;

import java.util.function.Supplier;

// in registerCommands(), or before KineticAuto.configure in your own OpMode
KineticNamedCommands.registerForeign("intake", new Supplier<Object>() {
    @Override
    public Object get() {
        return new IntakeCommand(intake);          // your own FTCLib command class
    }
});
KineticNamedCommands.registerForeignScheduled("score", scoreCommand);   // runs on your scheduler

// inside a Kinetic group:
KineticCommands.sequential(KineticCommands.foreign(new LiftCommand(lift)), KineticCommands.waitSeconds(0.5));
```

The Auto Builder shows a library badge next to each registered name that comes from another library (see [Auto Builder](auto-builder.md)). The library is found from the command's package (for a supplier, from the return type of `get()`, or else from one call to `get()` when you register, whose command is not run). Ivy's API is unverified: the names Kinetic reads on Ivy's `Command` interface and its end conditions come from its published source, and are not yet checked on a robot.

### NextFTC (experimental)

`com.kinetic.adapt.KineticNextFtc` is **experimental and not yet hub-tested**. NextFTC v2 is before 1.0, so every NextFTC class and member name it looks up may change, and whether NextFTC keeps Kinetic's telemetry backend across OpModes is still to be confirmed on a Control Hub. It uses reflection and `java.lang.reflect.Proxy` only, so Kinetic builds without NextFTC. Kinetic changes no NextFTC setting: it never calls `setServerEnabled` and never touches NextFTC's server, port, or log files. Every method returns at once in competition mode, and none throws (a missing class or member logs one line and does nothing).

| Call | Does |
|---|---|
| `KineticNextFtc.telemetry()` | Registers one Kinetic backend with NextFTC's telemetry, so each NextFTC telemetry key becomes the topic `Telemetry/<key>` (the leading `/` dropped, and each further `/` shown as a division slash). Numbers become number topics, booleans boolean topics, number arrays number-array topics, and other values text topics; structs are not shown yet. It registers once per app process, so calling it in every OpMode's `init` is safe. At most `KineticNextFtc.MAX_KEYS` (64) keys per OpMode become topics, with one log line at the cap. |
| `KineticNextFtc.hook()` | A NextFTC v2 `OpModeHook` that calls `telemetry()` and restarts the cap on new keys when an OpMode is built. Cast it to `OpModeHook`. Every call returns the same hook; it returns `null` when NextFTC v2 is not in the app. |
| `KineticNextFtc.hook(Object... sources)` | The same hook, and after every loop (during INIT and after START) it publishes each source with the adapter that fits it: a Pedro Pathing `Follower` (`KineticAdapters.pedro`), a goBILDA Pinpoint (`pinpoint`), a SparkFun OTOS (`otos`), or a Limelight 3A (`limelight`, named `"Limelight"`). A `Runnable` source is run, for any other publishing code. Any other source is skipped with one log line. |
| `KineticNextFtc.present()` | `true` when NextFTC's telemetry, command library, or v2 OpMode base class is in the app. Cheap, and it answers the same in competition mode. |

```java
import com.kinetic.adapt.KineticNextFtc;

// in a NextFTC v2 OpMode's constructor
super(robot, (OpModeHook) KineticNextFtc.hook(follower, pinpoint));

// or, from any OpMode's init, for the telemetry alone
KineticNextFtc.telemetry();
```

A key that NextFTC and a `name: number` line both write shares one `Telemetry/` topic, and the last write wins.

## Competition mode

FTC's Competition Manual allows only the Driver Station on the robot's Wi-Fi during matches and prohibits third-party telemetry and streaming tools (see [Match rules](controllers.md#match-rules) for the rules, and [At competitions](getting-started.md#at-competitions) for the steps before an event). Kinetic is a practice, test-day, and pit tool, so it has a competition mode that turns the server off completely.

| Turn it on with | Lasts |
|---|---|
| The Driver Station OpMode **Kinetic Competition Mode** (group "Kinetic"): INIT shows the state and the tuned values saved on the robot; START switches the mode on or off | Until switched off the same way (it writes or deletes the flag file) |
| The flag file `/sdcard/FIRST/kinetic.competition` (any content): `adb shell touch /sdcard/FIRST/kinetic.competition`; delete it to turn it off | Until the file is deleted. Kinetic checks it at start-up, before the server opens its port, and then once a second. |
| `Kinetic.competitionMode(true)` in your code; `competitionMode(false)` clears only this request | Until your code clears it or the robot app restarts |

Any one source turns it on; it is off only when all are off. `Kinetic.isCompetitionMode()` returns the current state.

| While it is on | Still works |
|---|---|
| The Kinetic server is stopped (a connected laptop is told first, then disconnected within a quarter second), so port 5810 is closed. | Your OpModes and the Driver Station, unchanged. Telemetry goes only to the Driver Station. |
| Every `Kinetic`, handle, builder, and adapter call returns after one check: inputs return their defaults, `button` returns `false`, `pidf` returns its defaults, and `tunable` returns your getter's value. | `Kinetic.tunables(...)` and the values saved on the robot (a local file). Revert them or copy them into your code before an event: the Competition Mode OpMode lists them. |
| The telemetry capture, hardware monitor, laptop gamepad, gamepad monitor, OpMode control, Device Tester commands, cameras, and Limelight forwarding. | Log lines, written to the robot's log file for reading after the match. |

When the last source turns off, the server starts again in the same robot app.

## Roles

A role says what a value means; the topic name stays yours. The structured calls (`mechanism`, `vision`, `odometry`, `drive`, `pidf`, `motor`, `status`, `battery`) and the adapters set roles for you. For your own topics, use `Kinetic.topic(name).role(KineticRoles.SETPOINT)` (any constant below) or `@KineticTunable(role = KineticRoles.GAIN)`. `meta.group` names the mechanism, camera, drive, or odometry the value belongs to, so two cameras or two mechanisms stay apart.

Every role is sent with its topic, and the app's cards look for roles first: a card with no topic chosen takes the topic with the role it needs, then the usual name, as [How cards find your data](#how-cards-find-your-data) explains. A topic you choose in a card's settings always wins. An app that does not know a role ignores it, so a newer library works with an older app.

| Role (`KineticRoles`) | Value | Sent by | Meant for |
|---|---|---|---|
| `setpoint` (`SETPOINT`) | number, your units | `mechanism(n).setpoint` → `n/Setpoint` | Flywheel and PID tuners, shot table, trajectory, shooter graphs |
| `measured` (`MEASURED`) | number, your units | `mechanism(n).measured` → `n/Measured` | The same |
| `output` (`OUTPUT`) | number, power −1 to 1 | `mechanism(n).output` → `n/Output`; `motor(n, m)` → `n/power` | PID tuner output trace |
| `atTarget` (`AT_TARGET`) | boolean | `mechanism(n)` → `n/AtTarget` | Flywheel tuner's at-speed band, "At speed" boxes |
| `error` (`ERROR`) | number (setpoint − measured) | `mechanism(n)` → `n/Error` | PID tuner statistics |
| `position` (`POSITION`) | number, ticks | `mechanism(n).position`; `motor(n, m)` → `n/position` | Graphs, position loops |
| `velocity` (`VELOCITY`) | number, ticks/s | `mechanism(n).velocity`; `motor(n, m)` → `n/velocity` | Graphs |
| `current` (`CURRENT`) | number, A | `mechanism(n).current`; `motor(n, m, true)` → `n/current` | Graphs and gauges, Test Day current checks |
| `gain` (`GAIN`) | writable number | `pidf(n, ...)` → `n/kP` ... (`meta.gain`); `gains(n, ...)` → `n/kP` ... `n/kG`; `@KineticTunable(role = GAIN)` | Gain lists of the PID and flywheel tuners, the Mechanisms page |
| `appliedVolts` (`APPLIED_VOLTS`) | number, V | `mechanism(n).appliedVolts` → `n/AppliedVolts`; `mechanismControl(n, ...)` | Mechanisms page, graphs |
| `goal` (`GOAL`) | number, your units | `mechanism(n).goal` → `n/Goal`; `mechanismControl(n, ...)` during a profiled move | Mechanisms page, graphs (the setpoint is the moving reference) |
| `mechanismView` (`MECHANISM_VIEW`) | `double[]` of live values, with the drawing's structure in `meta.mech` and `meta.kind` `mechanism2d` | `mechanismView(n)` → `n/State` (see [Drawing a mechanism](#drawing-a-mechanism)) | The **Mechanism view** card |
| `wheelPower` (`WHEEL_POWER`) | number, power (`meta.wheel`) | `drive(n).wheels` | Mecanum card |
| `wheelVelocity` (`WHEEL_VELOCITY`) | number, ticks/s (`meta.wheel`) | `drive(n).wheelVelocities` | Mecanum card |
| `chassisSpeeds` (`CHASSIS_SPEEDS`) | `[vx, vy, omega]`, in/s and rad/s (`meta.relative`) | `odometry(n)` → `n/Velocity`; `drive(n).chassis` → `n/Chassis` | Speed readouts, velocity arrows |
| `chassisCommand` (`CHASSIS_COMMAND`) | `[forward, strafe, turn]`, power | `drive(n).command` → `n/Command` | Mecanum card's command arrow, OpMode Control page |
| `heading` (`HEADING`) | number, degrees | `odometry(n)` → `n/HeadingDeg` | Gyro card |
| `poseSource` (`POSE_SOURCE`) | number of tags (0 = odometry only) | your own topic | Field card's pose source |
| `robotSize` (`ROBOT_SIZE`) | `[w, l, front, rear, left, right]`, inches | `setRobotSize`, `setRobotExtents` → `Kinetic/RobotSize` | Field card's robot outline before any pose arrives, the Shot session's legality |
| `visionValid` (`VISION_VALID`) | boolean | `vision(n).valid` → `n/valid` | Vision target card, Camera card crosshair |
| `tx`, `ty`, `ta` (`TX`, `TY`, `TA`) | degrees, degrees, % of image | `vision(n).target` | Vision target card, Camera card aim marker |
| `tagIds` (`TAG_IDS`) | number or text list | `vision(n).tags` → `n/tags` | Tag chips |
| `tagCount` (`TAG_COUNT`) | number | `vision(n)` → `n/tagCount` | Field card's pose source, vision card |
| `tagId` (`TAG_ID`) | number | `vision(n).tag` → `n/tagId` | Vision card |
| `targetRange` (`TARGET_RANGE`) | inches | `vision(n).tag` → `n/rangeIn` | In a camera's group: the distance to the tag (**Tag distance** on the Vision card). In a shooter's group: the distance to the goal (**Goal distance** on the shot table, and the trajectory) |
| `bearing` (`BEARING`) | degrees, + = left | `vision(n).tag` → `n/bearingDeg` | Vision card |
| `tagYaw` (`TAG_YAW`) | degrees | `vision(n).tag` → `n/yawDeg` | Vision card |
| `latencyMs` (`LATENCY_MS`) | ms | `vision(n).latencyMs` | Vision card, Test Day vision check |
| `fps` (`FPS`) | frames/s | `vision(n).fps` | Vision card |
| `visionStatus` (`VISION_STATUS`) | text | `vision(n).status` → `n/status` | Vision card status line |
| `visionPose` (`VISION_POSE`) | pose, in inches and radians | `vision(n).robotPose` → `Field/<n>` | Field card's vision ghost (never its main pose unless it is the only pose) |
| `visionPoseAlt` (`VISION_POSE_ALT`) | pose, in inches and radians | `vision(n).robotPoseAlt` → `Field/<n> MT1` (the Limelight adapter: `Field/<n> MT2` or `MT1`, whichever pose it did not choose) | Vision page's MegaTag card; Limelight card's pose rows. Never the Field card's main pose while another pose exists |
| `visionStdDevs` (`VISION_STDDEVS`) | `[x, y, heading]`, inches, inches, and radians | `vision(n).stdDevs` → `n/stdDevs` | Limelight card's std devs row |
| `visionCaptureAge` (`VISION_CAPTURE_AGE`) | ms | `vision(n).captureAgeMs` → `n/captureAgeMs` | Field card's vision ghost (fades by it); Camera card overlays and Vision page (stale rule); Vision page's Health card |
| `pipelineIndex` (`PIPELINE_INDEX`) | number | `vision(n).pipeline` → `n/pipeline` | Vision page's Limelight card |
| `cameraPose` (`CAMERA_POSE`) | `[x, y, z, yaw, pitch]` or `[x, y, z, yaw, pitch, roll]`: a camera's pose relative to the robot, in inches and degrees on the robot frame of [Points of interest](#points-of-interest-kineticrobot); `meta.group` names the camera point when there are several. The layout may still change | your own topic (no builder sets it) | The 3D Field page: places a moving camera (a turret camera) for the Robot camera view and the Camera check |
| `fusedPose` (`FUSED_POSE`) | pose, in inches and radians, with `meta.frame` | `KineticPoseEstimator.send()` → `Field/<name>` | Field card: its own labeled trace and marker, never the main pose; Vision page's Fusion card |
| `visionDecision` (`VISION_DECISION`) | text: `accepted`, or the reason a vision frame was refused | `KineticPoseEstimator.send()` → `<name>/decision` | Vision page's Fusion card; Field card (what the pose source says) |
| `targetPose` (`TARGET_POSE`) | pose, in inches and radians, with `meta.frame` | `Kinetic.targetPose` → `Field/Target` (or `Field/<name>`); `roadRunnerPacket` → `Field/<group>/Target`; `pedro(follower)` → `Field/<poseName>Target` | Field card: a dashed outline labeled Target |
| `poseError` (`POSE_ERROR`) | `[x, y, heading]`, inches, inches, and radians, the target relative to the robot | `roadRunnerPacket` → `<group>/Error` | Field card: an error readout beside the target |
| `fieldOverlay` (`FIELD_OVERLAY`) | JSON, a field overlay with a `canvas` list (`meta.group` names the source) | `ftcDashboardPacket` → `Field/<prefix>/Overlay` | Field card: one **Overlays** layer per group |
| `commandsRunning` (`COMMANDS_RUNNING`) | text list, the commands running now | `KineticFtcLib.commandScheduler` → `Commands/Running` | Any text-list or graph card; no card looks for this role yet |
| `commandEvent` (`COMMAND_EVENT`) | text, the latest event (`start Name`) | `KineticFtcLib.commandScheduler` → `Commands/Event` | Any text card; no card looks for this role yet |
| `batteryVolts` (`BATTERY_VOLTS`) | V | `Kinetic.battery`, and the hub reading → `Robot/Battery` | Connection bar, Test Day, battery cards |
| `status` (`STATUS`) | text | `Kinetic.status` → `Robot/Status` | **Robot status** card (**Robot says**), **Readouts** on Setup |
| `statusLevel` (`STATUS_LEVEL`) | `ok`, `info`, `warn`, `error` | `Kinetic.status(level, text)` → `Robot/StatusLevel` | The mark and color of the status line on the **Robot status** card and **Readouts** on Setup (✓ for `ok`, ! for `warn`, ✕ for `error`; `info` is plain text) |
| `loopTime` (`LOOP_TIME`) | ms, one OpMode loop | `Robot/LoopMs`, sent by the library (see [Loop time and robot health topics](#loop-time-and-robot-health-topics)) | The default tabs' **Loop time** gauge and the **Robot status** card |
| `gamePiece` (`GAME_PIECE`) | boolean, true while the robot holds a game piece | your own topic (a touch, distance, color, or beam-break sensor) | The default tabs' **Game piece** card |
| `gamepad` (`GAMEPAD`) | `double[13]` gamepad snapshot (`meta.group` `gamepad1` or `gamepad2`) | The [gamepad monitor](#the-gamepad-monitor) → `Kinetic/Gamepad1`, `Kinetic/Gamepad2` | Controllers page, Robot source |
| `gamepadType` (`GAMEPAD_TYPE`) | text, the SDK controller type | The gamepad monitor → `Kinetic/Gamepad1/Type`, `Kinetic/Gamepad2/Type` | Controllers page (which diagram to draw) |
| `controlMap` (`CONTROL_MAP`) | JSON, the labels of one map | [`Kinetic.controls(n)`](#controller-labels) → `Kinetic/Controls/<n>` | Controllers page labels and the controller sheet |
| `matchAlliance` (`MATCH_ALLIANCE`) | text: `red`, `blue`, or empty while none is known; writable while no OpMode runs; there from the start of the robot app | [`Kinetic.alliance()`](#match-alliance) → `Match/Alliance` | The connection bar's alliance chip, which sets the alliance for the Field cards, Practice, Shooter, and the robot |
| `driveMode` (`DRIVE_MODE`) | text: `field` or `robot` (`meta.request`, `meta.reset`) | [`Kinetic.driveMode()`](#drive-mode) → `Drive/Mode` | The **Drive mode** card on the TeleOp tab |

**Roles for 3D logs.** The 3D Field page also reads the roles `truthPose`, `gamePieces` (with `element` and `alliance`), `fieldComponent` (with `component`), `shotPath`, and `matchPhase` from entry metadata, in place of its log names. They have no `KineticRoles` constant yet; set them with `.role("truthPose")`, or in a WPILOG entry's JSON metadata. See [Log names](field-3d.md#log-names) and [Roles instead of names](field-3d.md#roles-instead-of-names).

`KineticRoles` also names the metadata keys (`META_ROLE`, `META_GROUP`, `META_UNITS`, `META_LABEL`, `META_DESCRIPTION`, `META_MIN`, `META_MAX`, `META_STEP`, `META_WHEEL`, `META_DRIVE_TYPE`, `META_GAIN`, `META_RELATIVE`, `META_FRAME`, `META_ACHIEVEMENT`, `META_ELEMENT`). `KineticMechanism.describe` adds `meta.mech`. The wire format is in [Protocol](protocol.md).

### Game counts

The [Practice Match](practice-match.md) page can read game counts your robot code sends, and score them with the [season pack](seasons.md). Nothing scores points on the robot: these are plain counts, and the ids in the meta keys are the season pack's own (`achievements` and `elements`, see [The format](seasons.md#the-format)). They are all optional.

| Role (`KineticRoles`) | Value | Meta | On the laptop |
|---|---|---|---|
| `heldCount` (`HELD_COUNT`) | number: game pieces the robot holds now (a sensor or an estimate) | `element` (`META_ELEMENT`), optional | "Held 3 of 4 (rule)" against the season's possession limit, on the Practice Match page and the Shooter & Vision page header |
| `launchCount` (`LAUNCH_COUNT`) | number: pieces launched, starts at 0, never goes down during an OpMode | `element`, optional | The Practice Match page's tip assist, and the shot log's **Add a row per launch**. With no topic in this role, Kinetic reads `Shooter/Shots` as the launch count. |
| `scoreCount` (`SCORE_COUNT`) | number: times a scoring achievement happened, starts at 0, never goes down during an OpMode | `achievement` (`META_ACHIEVEMENT`), required; `alliance` (`red` or `blue`), optional | Each rise is offered on the Practice Match page as a chip to confirm or dismiss; a decrease is ignored |
| No role, a number | a count right now, such as pieces in a goal | `achievement`, required | A gauge: its last value is offered as that achievement's at-rest count when the match is reviewed |

```java
// Pieces the intake holds now, for the possession limit
Kinetic.topic("Intake/Held").role(KineticRoles.HELD_COUNT).meta(KineticRoles.META_ELEMENT, "pollen").put(held);
// Tips a sensor saw, for the practice scorer to confirm
Kinetic.topic("Score/Tips").role(KineticRoles.SCORE_COUNT).meta(KineticRoles.META_ACHIEVEMENT, "hiveTip")
    .meta("alliance", "red").put(tips);
// A gauge: pieces in the goal right now
Kinetic.topic("Score/CellCount").meta(KineticRoles.META_ACHIEVEMENT, "cellLeftover").put(inCell);
```

The ids above are the BIOBUZZ pack's; use your season pack's ids. In competition mode the library sends none of these, and the app reads none of them.

**Robot marks.** A log line with the source `mark` becomes a **Robot mark** in a recording, drawn on the plot at the time it was sent (see [Marks and match phases](logs-replay.md#marks-and-match-phases)):

```java
Kinetic.log("info", "mark", "Intake jammed");
```

## Units and frames

| Data | Unit on the wire | Convention |
|---|---|---|
| Poses, paths, field drawings, routes, vision poses | inches and radians | In the field frame (`pedro` or `ftc`, see [Field frames](#field-frames)); heading counter-clockwise, 0 along the frame's +x |
| `chassisSpeeds` | in/s, in/s, rad/s | `meta.relative = field`: x and y of the field frame; `robot`: `vx` forward, `vy` left |
| `chassisCommand`, `output`, wheel power | power, −1 to 1 | `forward`, `strafe` (left), `turn` (counter-clockwise) |
| `tx`, `ty` | degrees | + = target to the right, + = target up (Limelight) |
| `bearing` | degrees | + = target to the left (FTC SDK `ftcPose.bearing`) |
| `targetRange`, `rangeIn` | inches | Converted by `vision(n).inMeters()` or `inMillimeters()` |
| Anything else | what you send | Labeled with `meta.units` (`put(name, v, units)`, `.units(...)`) |

The builders convert for you (`inMeters()`, `inMillimeters()`, `degrees()`, ...). `Kinetic.Units` has the same conversions for your own code: `metersToInches`, `millimetersToInches`, `inchesToMeters`, `degreesToRadians`, `radiansToDegrees`, `wrapRadians` (to −π..π), and the constants `IN_PER_M`, `IN_PER_CM`, `IN_PER_MM`, and `IN_PER_FT`. Common unit spellings: `in`, `in/s`, `deg`, `rad`, `deg/s`, `rad/s`, `ticks`, `ticks/s`, `rpm`, `A`, `V`, `ms`, `s`, `%`, `power`, `Hz`. `NaN` and infinite numbers are sent as empty values and shown as a dash.

## Thread safety and cost

| Call | Threads | Allocation per call, once running |
|---|---|---|
| `Kinetic.put(name, number)` | any | None when the value is unchanged; one boxed number when it changes |
| `Kinetic.put(name, boolean / String / Enum)` | any | None |
| `Kinetic.put(name, array)` | any | One copy of the array (so you may reuse yours). `Kinetic.topic(name).put(array)` copies only when it changed. |
| `Kinetic.put(name, List / Map / Object)`, `putJson` | any | Converts every call: not for tight loops |
| `Kinetic.topic`, `group`, `odometry`, `vision`, `mechanism`, `drive`, `pidf` | any | None after the first call for a name (cached) |
| `KineticTopic.put`, `KineticGroup.put` | any | As `Kinetic.put`, without the name lookup |
| `number`, `toggle`, `text`, `chooser`, and `button`; `KineticPidf` getters and `changed()` | any | None |
| `Kinetic.tunable(...)` | the thread that calls it (the setter runs there) | None when unchanged |
| Builder setters and `send()` (odometry, vision, mechanism, drive) | one thread per name | None for unchanged values; one boxed number per changed value, one small array per changed pose or vector |
| Adapters | one thread per source | A few boxed numbers from reflection, plus what the vendor getter allocates |
| Any call in competition mode | any | None (one check, then return) |

Hardware cost is separate from Kinetic's own cost: `Kinetic.motor` and the motor adapter read the hub (free with bulk caching, except current), `otos` reads I2C once, and `limelight`, `pinpoint`, and `aprilTags` only read values the driver already has. Kinetic sends values to the laptop from its own threads, so a slow or disconnected laptop never blocks your loop.

## Replace your own helpers

Most teams already have a few lines that print, draw, or tune something. Each can become one Kinetic call that every Kinetic card understands.

Moving from another dashboard? See [Coming from FTC Dashboard or Panels](coming-from-dashboard-or-panels.md).

| Your code now | With Kinetic |
|---|---|
| `telemetry.addData("Flywheel", v)` only to watch it | Nothing to change: it is already `Telemetry/Flywheel`. For units, a stable name, and a role: `Kinetic.put("Shooter/Velocity", v, "ticks/s")` |
| A helper that prints the robot pose or draws it on FTC Dashboard's field | `Kinetic.odometry("Robot").pose(x, y, heading).send()`, or `Kinetic.pose("Robot", x, y, heading)` |
| Copying `follower.getPose()` into telemetry (Pedro Pathing) | `KineticAdapters.pedro(follower)` |
| `Drawing.drawRobot(...)` with Road Runner's pose | `KineticAdapters.roadRunner(drive, poseVelocity, "Robot")` |
| Printing `pinpoint.getPosX(...)` and friends | `KineticAdapters.pinpoint(pinpoint, "Robot")` |
| A Limelight logger (`tx`, `ty`, `ta`, tag IDs, botpose) | `KineticAdapters.limelight(limelight, "Limelight")`, or `Kinetic.vision("Limelight")...send()` |
| A loop that prints each AprilTag's `ftcPose` | `KineticAdapters.aprilTags(aprilTag, "Webcam", false, visionPortal)` |
| An "at speed" check printed for the drivers | `Kinetic.mechanism("Shooter").units("ticks/s").tolerance(40).setpoint(t).measured(v).send()` |
| Motor power, position, and velocity in telemetry | `Kinetic.motor("Lift", liftMotor)` |
| Wheel powers in telemetry | `Kinetic.drive("Drive").wheels(fl, fr, bl, br).send()` |
| FTC Dashboard `@Config` classes with `public static` fields | `Kinetic.tunables(MyConstants.class)`, plus `@KineticTunable` for ranges and units. `@Config` can stay. |
| A tuning OpMode that changes a gain with the D-pad | `Kinetic.pidf("Arm", kP, kI, kD, kF)` or `Kinetic.number("Arm/kP", 0.02, 0, 1, 0.001)` |
| `TelemetryPacket` with `packet.put(...)` | Keep it and add `KineticAdapters.ftcDashboardPacket(packet)` before `sendTelemetryPacket` |
| An auto selector on the D-pad in `init_loop` | `Kinetic.chooser("Auto/Route", Route.NEAR)` (keep the D-pad too: `Kinetic.put` the new choice) |
| `RobotLog.ii(TAG, "...")` | `Kinetic.info("Arm", "...")`: the dashboard log and the robot log |
| A status line for the drivers | `Kinetic.status("warn", "Battery low")` |

## Examples

Each example is a complete OpMode for an Android Studio project with the Kinetic library installed (see [Put Kinetic in your robot code](robot-setup.md)), except the last, which is for OnBot Java. They were compiled against FTC SDK 12.0 and Pedro Pathing 3.0.1; change the hardware names to yours.

### A Pedro Pathing team

The adapter reads the `Follower` your code already updates. `Constants.createFollower(hardwareMap)` is the Pedro quickstart's factory; build the follower however your version does.

```java
package org.firstinspires.ftc.teamcode;

import com.kinetic.Kinetic;
import com.kinetic.adapt.KineticAdapters;
import com.pedropathing.follower.Follower;
import com.qualcomm.robotcore.eventloop.opmode.OpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;

import org.firstinspires.ftc.teamcode.pedroPathing.Constants;

@TeleOp(name = "Pedro TeleOp")
public class PedroTeleOp extends OpMode {
    private Follower follower;

    @Override
    public void init() {
        Kinetic.setFieldFrame("pedro");                      // Pedro poses: 0 to 144 in, corner origin
        Kinetic.setRobotSize(17.5, 17.0);                    // width, length in inches
        follower = Constants.createFollower(hardwareMap);    // however your Pedro version builds it
    }

    @Override
    public void init_loop() {
        follower.update();
        KineticAdapters.pedro(follower);                     // see where the robot thinks it is before START
    }

    @Override
    public void loop() {
        follower.update();                                   // your code still calls update()
        KineticAdapters.pedro(follower);                     // Field/Robot, Robot/Velocity, Robot/HeadingDeg, Field/Path
        Kinetic.status(follower.isBusy() ? "Following a path" : "Driver control");
    }
}
```

### A Road Runner team

For the Road Runner 1.0 quickstart (`MecanumDrive` is the quickstart's class). Pass the `PoseVelocity2d` that `updatePoseEstimate()` returns to also get the robot's speed.

```java
package org.firstinspires.ftc.teamcode;

import com.acmerobotics.roadrunner.Pose2d;
import com.acmerobotics.roadrunner.PoseVelocity2d;
import com.acmerobotics.roadrunner.Vector2d;
import com.kinetic.Kinetic;
import com.kinetic.KineticDrive;
import com.kinetic.adapt.KineticAdapters;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;

@TeleOp(name = "Road Runner TeleOp")
public class RoadRunnerTeleOp extends LinearOpMode {
    @Override
    public void runOpMode() {
        Kinetic.setFieldFrame("ftc");                        // Road Runner poses: field center origin
        Kinetic.setRobotSize(18, 18);
        MecanumDrive drive = new MecanumDrive(hardwareMap, new Pose2d(0, 0, 0));
        KineticDrive driveOut = Kinetic.drive("Drive");

        waitForStart();
        while (opModeIsActive()) {
            double forward = -gamepad1.left_stick_y, strafe = -gamepad1.left_stick_x, turn = -gamepad1.right_stick_x;
            drive.setDrivePowers(new PoseVelocity2d(new Vector2d(forward, strafe), turn));

            PoseVelocity2d vel = drive.updatePoseEstimate();  // your update; the adapter never calls it
            KineticAdapters.roadRunner(drive, vel, "Robot");  // Field/Robot, Robot/Velocity, Robot/HeadingDeg
            driveOut.command(forward, strafe, turn).send();   // Drive/Command for the Mecanum card
        }
    }
}
```

If you also send a `TelemetryPacket` to FTC Dashboard, add `KineticAdapters.ftcDashboardPacket(packet)` next to `sendTelemetryPacket(packet)`.

### A VisionPortal webcam team

Kinetic cannot show a webcam's image yet (see [Cameras](#cameras)), but it shows everything the AprilTag processor finds.

```java
package org.firstinspires.ftc.teamcode;

import com.kinetic.Kinetic;
import com.kinetic.adapt.KineticAdapters;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;

import org.firstinspires.ftc.robotcore.external.hardware.camera.WebcamName;
import org.firstinspires.ftc.vision.VisionPortal;
import org.firstinspires.ftc.vision.apriltag.AprilTagProcessor;

@TeleOp(name = "Webcam AprilTags")
public class WebcamAprilTags extends LinearOpMode {
    @Override
    public void runOpMode() {
        Kinetic.setFieldFrame("ftc");                        // the SDK's robotPose is in the FTC field frame
        AprilTagProcessor tags = new AprilTagProcessor.Builder().build();
        VisionPortal portal = new VisionPortal.Builder()
                .setCamera(hardwareMap.get(WebcamName.class, "Webcam 1"))
                .addProcessor(tags)
                .build();

        while (opModeInInit() || opModeIsActive()) {
            // Webcam/valid, tags, tagCount, tagId, rangeIn, bearingDeg, yawDeg, tx, ty, latencyMs, fps, status,
            // and Field/Webcam when the processor knows the camera's pose on the robot
            KineticAdapters.aprilTags(tags, "Webcam", false, portal);
            sleep(20);
        }
        portal.close();
    }
}
```

If you build the processor with `setOutputUnits(DistanceUnit.INCH, AngleUnit.RADIANS)`, pass `true` as the third argument. Distances follow the processor's units by themselves.

### A Limelight team

With a Limelight 3A in the active configuration, Kinetic already shows its stream and web UI ([Cameras](#cameras)). The adapter adds what it sees and its MegaTag 2 robot pose.

```java
package org.firstinspires.ftc.teamcode;

import com.kinetic.Kinetic;
import com.kinetic.adapt.KineticAdapters;
import com.qualcomm.hardware.limelightvision.Limelight3A;
import com.qualcomm.hardware.rev.RevHubOrientationOnRobot;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;
import com.qualcomm.robotcore.hardware.IMU;

import org.firstinspires.ftc.robotcore.external.navigation.AngleUnit;

@TeleOp(name = "Limelight TeleOp")
public class LimelightTeleOp extends LinearOpMode {
    @Override
    public void runOpMode() {
        Kinetic.setFieldFrame("ftc");                        // Limelight botpose is in the FTC field frame
        Limelight3A limelight = hardwareMap.get(Limelight3A.class, "limelight");
        IMU imu = hardwareMap.get(IMU.class, "imu");
        imu.initialize(new IMU.Parameters(new RevHubOrientationOnRobot(
                RevHubOrientationOnRobot.LogoFacingDirection.UP, RevHubOrientationOnRobot.UsbFacingDirection.FORWARD)));
        limelight.pipelineSwitch(0);
        limelight.start();

        waitForStart();
        while (opModeIsActive()) {
            KineticAdapters.limelightHeading(limelight, imu.getRobotYawPitchRollAngles().getYaw(AngleUnit.DEGREES)); // MegaTag 2
            // Limelight/valid, tx, ty, ta, tags, tagCount, tagId, rangeIn, bearingDeg, yawDeg, latencyMs, fps,
            // status, pipeline, captureAgeMs, Field/Limelight (the MegaTag 2 robot pose) for the Field card's compare
            // ghost, Field/Limelight MT1 (the other pose), and Limelight/stdDevs
            KineticAdapters.limelight(limelight, "Limelight", true);
        }
        limelight.stop();
    }
}
```

To send only some values, or values you computed, use [`Kinetic.vision("Limelight")`](#vision) instead.

### An arm or lift PIDF tuning team

The gains are live on the laptop (`Arm/kP`, `kI`, `kD`, `kF`), the target is a slider (`Arm/Target`), and the constants keep a range the robot enforces. Graph `Arm/Setpoint` and `Arm/Measured` together while you tune. For a lift, replace the cosine with a constant `kF` (the power that holds the lift still).

```java
package org.firstinspires.ftc.teamcode;

import com.kinetic.Kinetic;
import com.kinetic.KineticMechanism;
import com.kinetic.KineticPidf;
import com.kinetic.KineticTunable;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.util.ElapsedTime;

@TeleOp(name = "Arm Tuner")
public class ArmTuner extends LinearOpMode {
    /** Saved on the robot from the Tunables page; copy the values you keep into this file. */
    public static class ArmConstants {
        @KineticTunable(units = "ticks/deg", min = 0.1, max = 100, whileRunning = false,
                description = "Encoder ticks per degree of arm rotation.")
        public static double TICKS_PER_DEG = 7.47;

        @KineticTunable(units = "power", min = 0, max = 1, step = 0.05)
        public static double MAX_POWER = 0.8;
    }

    @Override
    public void runOpMode() {
        DcMotorEx arm = hardwareMap.get(DcMotorEx.class, "arm");
        arm.setMode(DcMotor.RunMode.STOP_AND_RESET_ENCODER);
        arm.setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER);

        Kinetic.tunables(ArmConstants.class);
        KineticPidf gains = Kinetic.pidf("Arm", 0.02, 0, 0.0008, 0.12).step(0.0005);   // Arm/kP, kI, kD, kF
        KineticMechanism mech = Kinetic.mechanism("Arm").units("deg").tolerance(2).publishError(true);

        ElapsedTime timer = new ElapsedTime();
        double integral = 0, lastError = 0;
        waitForStart();
        timer.reset();
        while (opModeIsActive()) {
            double target = Kinetic.number("Arm/Target", 45, 0, 120, 1);   // degrees, slider 0 to 120
            double angle = arm.getCurrentPosition() / ArmConstants.TICKS_PER_DEG;
            double dt = Math.max(timer.seconds(), 1e-3);
            timer.reset();

            if (gains.changed()) integral = 0;                              // new gains: restart the integral
            double error = target - angle;
            integral += error * dt;
            double derivative = (error - lastError) / dt;
            lastError = error;
            double power = gains.p() * error + gains.i() * integral + gains.d() * derivative
                    + gains.f() * Math.cos(Math.toRadians(angle));          // gravity; a lift uses a constant kF
            power = Math.max(-ArmConstants.MAX_POWER, Math.min(ArmConstants.MAX_POWER, power));
            arm.setPower(power);

            // Arm/Setpoint, Arm/Measured, Arm/Output, Arm/AtTarget (within 2 deg), Arm/Error, Arm/Position
            mech.setpoint(target).measured(angle).output(power).position(arm.getCurrentPosition()).send();
        }
    }
}
```

The arm moves as soon as a gain or the target changes: keep clear of it, and keep a driver at the Driver Station, ready to press STOP.

### An OnBot Java team

The Kinetic library has to be built into the Robot Controller app once from Android Studio (see [OnBot Java and Blocks](robot-setup.md#onbot-java-and-blocks)). After that, every OpMode's telemetry is captured with no calls at all. The OpMode below also calls Kinetic directly; it is written for OnBot Java (no lambdas), but calling Kinetic from OnBot Java code has not been tested on a robot yet. If the OnBot Java build says `package com.kinetic does not exist`, remove the `Kinetic` lines and keep the telemetry: it still reaches Kinetic as `Telemetry/<caption>`.

```java
package org.firstinspires.ftc.teamcode;

import com.kinetic.Kinetic;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;

@TeleOp(name = "Lift Test")
public class LiftTestOnBot extends LinearOpMode {
    static final double TICKS_PER_INCH = 113.6;

    @Override
    public void runOpMode() {
        DcMotorEx lift = hardwareMap.get(DcMotorEx.class, "lift");
        lift.setMode(DcMotor.RunMode.STOP_AND_RESET_ENCODER);
        lift.setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER);
        String[] speeds = {"Slow", "Normal", "Fast"};

        while (opModeInInit()) {
            telemetry.addData("Speed", Kinetic.chooser("Lift/Speed", speeds, "Normal"));
            telemetry.update();                              // also sent to Kinetic as Telemetry/Speed
            sleep(50);
        }

        String speed = Kinetic.chooser("Lift/Speed", speeds, "Normal");
        double scale = "Slow".equals(speed) ? 0.4 : "Fast".equals(speed) ? 1.0 : 0.7;
        while (opModeIsActive()) {
            if (Kinetic.button("Lift/Zero encoder")) {
                lift.setMode(DcMotor.RunMode.STOP_AND_RESET_ENCODER);
                lift.setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER);
            }
            double power = -gamepad2.left_stick_y * scale;
            lift.setPower(power);

            Kinetic.motor("Lift", lift);                     // Lift/power, Lift/position, Lift/velocity
            Kinetic.put("Lift/Height", lift.getCurrentPosition() / TICKS_PER_INCH, "in");
            telemetry.addData("Lift ticks", lift.getCurrentPosition());
            telemetry.update();
        }
    }
}
```

The [Auto Builder](#autos-from-the-auto-builder) runner is plain Java 8 too, so its commands can be anonymous classes, but its OpMode is built from Android Studio with the library; writing it in OnBot Java has not been tested.

## Points of interest: KineticRobot

`com.kinetic.KineticRobot` reads the points of interest your team measured on the robot's CAD model on the [3D Field](field-3d.md#points-of-interest) page: the camera, the intake, the shooter exit, the center of mass, and any others. Use them instead of hand-measured constants:

```java
KineticRobot.Poi cam = KineticRobot.poi("Camera");
if (cam != null) {
    cameraForwardIn = cam.xIn;
    cameraLeftIn = cam.yIn;
    cameraHeightIn = cam.zIn;
    cameraPitchDeg = cam.pitchDeg;
}
```

| Call | Returns |
|---|---|
| `KineticRobot.poi(name)` | The point with this name, or `null` when there is none (or no file). The name matches exactly first, then ignoring case and spaces at either end, then as the point's id. |
| `KineticRobot.pois()` | Every point, in file order (an empty list when there is no file). |
| `KineticRobot.reload()` | Reads the file again, for example after a new copy was saved to the robot. |
| `KineticRobot.parse(json)` | Reads `robot3d.json` text with no robot, for a desktop (JVM) test: a `Parsed` with `ok()`, `error()`, `problemCount()`, `firstProblem()`, `pois()`, and `poi(name)`. It never throws, logs nothing, and does not change what `poi` returns. |

A `KineticRobot.Poi` has `id`, `name`, `type` (`Poi.CAMERA`, `INTAKE`, `SHOOTER_EXIT`, `SENSOR`, `WHEEL`, `CENTER_OF_MASS`, or `CUSTOM`), the position `xIn`, `yIn`, and `zIn`, the direction `yawDeg`, `pitchDeg`, and `rollDeg`, and, for a camera, the field of view `hfovDeg` and `vfovDeg` (`hasFov()` is true; other points have 0 there).

**The file.** The points come from `robot3d.json` (format `kinetic.robot3d/1`), which the 3D Field page saves next to the robot model. Two copies can exist:

| Copy | Where |
|---|---|
| Built into the robot app | `TeamCode/src/main/assets/kinetic/robot/robot3d.json` in your project (the APK asset `kinetic/robot/robot3d.json`) |
| On the robot's storage | `robot/robot3d.json` in Kinetic's storage folder (`/sdcard/FIRST/kinetic/robot/robot3d.json`) |

The storage copy is used when it is newer than the installed robot app (or the app has no copy); otherwise the built-in copy is used. This is the same rule as the [Auto Builder files](#where-the-robot-finds-the-files).

**Units.** Inches and degrees, as stored, in the robot frame: the origin at the tracking point (the point your odometry reports), +X forward, +Y left, and +Z up from the floor. Yaw is counter-clockwise from +X (left positive), pitch is up positive, and roll turns about the point's forward axis.

**Rules.**

- The file is read once, on the first call, and kept; later calls allocate nothing. `reload()` reads it again.
- A missing file is normal: `poi` returns `null` and nothing is logged.
- A file that cannot be used (not JSON, not a robot3d file, or a newer format) or that has bad values gives one log line per read. Bad values take their defaults, so one bad value never hides the other points, and unknown keys are ignored.
- It never throws and is thread-safe.
- Competition mode reads the same files (matches need the measurements) and sends nothing to the app; its log line goes only to the robot log.
- The offsets are fixed. A point on a moving part (a camera on a turret, for example) gives its place with that part at its zero. A camera that moves can tell the 3D view where it is now with a topic in the role `cameraPose` (see [Roles](#roles)).

## Other

| Call | Purpose |
|---|---|
| `Kinetic.isDashboardConnected()` | `true` while a laptop is connected. |
| `Kinetic.camera("Arena cam", "http://10.0.0.20:8080/stream.mjpg")` | Adds a camera that already serves an MJPEG stream at an HTTP address, proxied at `/camera/arena-cam`. See [Cameras](#cameras). |
| `Kinetic.removeCamera("Arena cam")` | Removes a camera added with `camera`; `false` if there was none with that name. |
| `Kinetic.limelightHost` | The Limelight's address on the hub's USB network (default `172.29.0.1`). See [Cameras](#cameras). |
| `KineticRobot.parse(json)` | Reads `robot3d.json` text with no robot, for a desktop test of the 3D Field page's points of interest: `ok()`, `error()`, `pois()`, `poi(name)`, and `problemCount()`. Never throws. See [Points of interest: KineticRobot](#points-of-interest-kineticrobot). |

## Cameras

The Camera card shows an MJPEG stream that the robot serves at `/camera/<name>`. What you get depends on the camera:

| Camera | What to do | What works |
|---|---|---|
| **Limelight 3A** on the Control Hub's USB | Nothing: add it to the active hardware configuration as usual. | When the active configuration has a Limelight 3A, Kinetic adds the camera **Limelight** (stream at `/camera/limelight`) and forwards the Limelight web UI to `http://192.168.43.1:5801` and the stream to port 5800. When the configuration has none, there is no Limelight camera and those ports stay closed. |
| A camera that already serves **MJPEG over HTTP** (an IP camera, or a coprocessor) | `Kinetic.camera("Name", "http://address/stream")` once. | The stream through the robot, with the Camera card's crosshair and aim marker. |
| A **USB webcam** used with `VisionPortal` or the SDK AprilTag processor | See below. | **No webcam image yet**: Kinetic cannot show its image. |
| No camera | Nothing. | No camera is listed. |

The Camera card's **Robot camera** source lists the robot's cameras under **Camera**. **Automatic** (the default) shows a camera your code adds first and the Limelight after it, and tries the next camera when one does not answer; pick a name to always show that camera. A **Custom URL** such as `http://192.168.43.1:5810/camera/<name>` (the name in lowercase, spaces as `-`) also works.

**USB webcams.** A webcam on the Control Hub has no stream address: the FTC SDK hands its frames to `VisionPortal` inside the Robot Controller app, and the Kinetic library has no way to stream those frames yet (**no webcam image yet**). Until it does:

- Send what the camera finds as topics: `KineticAdapters.aprilTags(processor, "Webcam", false, visionPortal)` sends the tags, the nearest tag's range and bearing, each detection's position and angles, and the SDK's robot pose (see [A VisionPortal webcam team](#a-visionportal-webcam-team)); `KineticAdapters.colorBlobs(blobs, "ColorBlobs")` sends color blobs as boxes; or send your own values with [`Kinetic.vision`](#vision). Cards show those like any other value, and the Field card draws the vision pose as a ghost beside the robot's odometry pose.
- To see the image, use the Driver Station's camera preview during INIT, or, if your code uses FTC Dashboard, its camera view (`FtcDashboard.getInstance().startCameraStream(visionPortal, fps)`) on **Robot Web Apps**.

**What the robot reports about its cameras.** `hello` and `GET /api/info` list each camera with its `name` and `url`. For a camera the robot serves itself they also carry `live`: `fps` (the highest frame rate among the viewers), `kbps` (the viewers' data rates added up), and `viewers` (the open pictures, Kinetic's own included), counted over the last second. `hello` is a snapshot from when the app connected; `GET /api/info` is current. The Vision page's **Cameras** card reads them (see [Streams and bandwidth](vision.md#streams-and-bandwidth)). View each camera in one tool at a time.

**Fewer frames for one viewer.** The Limelight and a camera added with `Kinetic.camera(name, url)` accept `?fps=N` on the stream address, for example `http://192.168.43.1:5810/camera/limelight?fps=10`: that picture gets at most N whole frames a second, and the robot drops the others for it. Other viewers keep the full rate. Without `fps` every frame is sent, as before.

**Changing the Limelight forwarding.** `Kinetic.limelightHost` is the Limelight's address on the hub's USB network. Set it to another address to forward a Limelight there even when the configuration does not list one, or to `null` to turn the Limelight camera and the forwarded ports off even when the configuration has one. Kinetic checks it about once a second and at every INIT, so any place in your code works, for example an `@OnCreateEventLoop` method.

### Limelight REST proxy

While a Limelight 3A is in the active configuration, the robot also forwards a short list of the Limelight's REST requests (its port 5807) at `/limelight/api/<path>` on Kinetic's port. The Vision page's **Limelight** card uses it, so the card's requests all go through the robot. Robot code does not call it: your own code keeps using `Limelight3A`.

| Method and path | What it does |
|---|---|
| `GET status` | The Limelight's temperature, CPU use, frame rate, and active pipeline |
| `GET results` | Its latest results |
| `GET hwreport` | Its hardware report |
| `GET pipeline-atindex?index=N` | One pipeline's settings |
| `POST pipeline-switch?index=N` | Switches the active pipeline (practice only: robot code can switch it back) |
| `POST capture-snapshot` | Saves a snapshot of the camera image on the Limelight |

Everything else is refused, including every calibration request. Each request has a 2 second connect and a 3 second read limit, and answers over 1 MB are not passed on. Only one request per path runs at a time, and nothing is retried. The answers, such as 403 and 503, are in [Protocol](protocol.md#limelight-rest-proxy). In competition mode the proxy is off.

<a id="topic-names-the-built-in-widgets-look-for"></a>

## How cards find your data

Every card shows whatever topic you choose in its settings. When you have not chosen one, many cards find their data by themselves, so they work on any robot and with any topic names. Each one tries, in this order:

1. **The topic you chose** in the card's settings (the gear in its title bar, or **Choose topic** on a card). Your choice always wins and is never replaced.
2. **A role**: a topic your code sends with the [role](#roles) the card needs, such as `batteryVolts` or `measured`. A card that shows one mechanism or camera looks only in that group (`meta.group`), so two cameras or two mechanisms stay apart. The structured calls (`mechanism`, `vision`, `odometry`, `drive`, `pidf`, `status`, and `battery`) and the adapters send roles for you.
3. **The usual name**: the names older robot code and the simulator send, listed below.
4. **A guess**, for a few cards only: a topic whose name looks right (such as a boolean named like "has sample"), or the robot's main pose. A card that guessed shows a small **Found automatically** icon in its title bar.

The card's settings show what it found under **Data source** (for example "Found automatically: Robot/Battery"), with **Use automatic** after you chose a topic yourself. So you can send the roles, send the usual names, or keep your own names and choose them in the settings. Telemetry captions always start with `Telemetry/`, so they never match a role or a usual name; choose them in the settings instead.

| Card | Roles it looks for | Group | Usual names |
|---|---|---|---|
| **Battery** (with no topic chosen), the default tabs' **Battery** cards, and the connection bar | `batteryVolts` | | `Robot/Battery` (the library sends the hub's reading by itself) |
| **Robot status** on Setup | `status`, `statusLevel` | | `Robot/Status`, `Robot/StatusLevel` |
| **Gyro (heading dial)** on the default tabs | `heading` | | `Drive/HeadingDeg`, then a number named `heading` or `yaw` (found automatically), then the main pose |
| **Robot speed** | `chassisSpeeds` | | Worked out from the main pose |
| **Mecanum drive** | `wheelPower`, else `wheelVelocity`, with `meta.wheel` (`fl`, `fr`, `bl`, `br`) | The first drive group | `HW/<device>/power` from the hardware monitor: `frontLeft`, `frontRight`, `backLeft`, and `backRight`, or common names such as `leftFront`, `front_left`, or `lf`. A drive with only `l` and `r` wheels, or with two motors named like `left_drive` and `right_drive`, is a two-sided drive, drawn with one arrow per side. For a four-motor tank or a swerve drive, declare the type with `Kinetic.drive(...).type(...)`, or set **Drive type** in the card's settings. |
| **Mechanisms** | `measured`, `setpoint`, `atTarget` | Each mechanism group | `Shooter/VelocityTps`, `Shooter/TargetTps`, `Shooter/AtSpeed` |
| **Flywheel tuner**, **Shot table**, **Trajectory** | `setpoint`, `measured`, `atTarget`, `targetRange`, and the group's `gain` topics | The shooter group: a mechanism group described as `"flywheel"` (any name), else one named like shoot, flywheel, launch, outtake, cannon, or catapult, or the one you pick in **Mechanism** | `Shooter/TargetTps`, `Shooter/VelocityTps`, `Shooter/AtSpeed`, `Shooter/RangeIn`; while connected, other shooter or flywheel topics by name (found automatically) |
| **PID tuner** | `setpoint`, `measured`, `output`, `error`, and the group's `gain` topics | The group you pick in **Mechanism**, else the only group with a setpoint and a measurement | None: choose the topics, or a mechanism |
| **Vision target (Limelight)** | `visionValid`, `tx`, `ty`, `ta`, `tagIds`, `tagCount`, `tagId`, `targetRange`, `fps`, `latencyMs`, `visionStatus`; for its pose and std dev rows, `visionPose`, `visionPoseAlt`, and `visionStdDevs` | The camera group named by its prefix (default `Limelight`), else the first camera group (found automatically) | `<prefix>valid`, `<prefix>tx`, and so on: `Limelight/valid`, `tx`, `ty`, `ta`, `tags`, `tagCount`, `tagId`, `rangeIn`, `fps`, `ageMs` (latency), `status` |
| **Camera** aim marker | `tx`, `ty` | A camera group | `Limelight/tx`, `Limelight/ty` |
| **Camera** overlays (tag outlines, blob boxes) | The camera's `det/` and `box/` arrays, `imageW` and `imageH`, `visionValid`, and `visionCaptureAge` | The vision name picked in **Detections from**, else the shown camera's own | `<name>/det/id`, `x`, `y`, `z`, `yaw`, `pitch`, `roll`; `<name>/box/cx`, `cy`, `w`, `h`; `<name>/imageW`, `imageH` |
| **Field** | Every pose topic; `visionPose` for the vision ghost; `poseSource` or `tagCount` for the pose source | | The main pose is drawn as the first robot; `Field/Vision` is the vision ghost; `Limelight/tagCount`, else `Limelight/valid`, for the pose source |
| **Auto choices** and the Autos & Field page's **Auto choices** card | Every chooser (`Kinetic.chooser`), under any name | | |
| **Shot table** (its table) | A `double[][]` tunable | | `SHOT_TABLE`, else a `double[][]` whose name has SHOT, SHOOT, FLYWHEEL, or LAUNCH in it, else a TABLE or LOOKUP `double[][]` in a shooter group (such as `Constants.Shooter`) |

**The main pose.** The Field card draws the main pose as the first robot, and the default tabs' heading, speed, and position cards read it. It is the pose your odometry sends: a pose topic that is not a vision pose comes first, then a pose whose group also sends a `heading` or `chassisSpeeds` topic (`Kinetic.odometry` and the localizer adapters do), then `Field/Robot`, then the shortest name, then A to Z. A vision pose is the main pose only when it is the only pose, so the Field card keeps following your odometry even while an auto runs, and draws the vision pose as a faded ghost.

Older code that sends the usual names keeps working: `Kinetic.vision("Limelight")` (and the Limelight adapter with the name `"Limelight"`) uses the `Limelight/` leaf names above with their roles, and `Kinetic.mechanism("Shooter").names("TargetTps", "VelocityTps", "AtSpeed")` the `Shooter/` ones.

Other defaults that are names, not topics:

- **Shooter & Vision quick-run buttons**: the first OpMode whose name fits (a shooter or flywheel tuner, and a vision or Limelight check or diagnostic); change them with **Quick-run OpModes** on that page.
- **Hardware name check**: the string fields of a tunables group named `Hardware` (or `HardwareNames`, `HardwareMap`, or `HardwareConfig`), for example `MyConstants.Hardware`, or a list you type on the Hardware page.
- **Shot table record button**: `Shooter/Record row`, when the Shot table's **Record row** is set to press the robot's button.

## How the default tabs find your data

The default **Setup**, **Autonomous**, **TeleOp**, and **Testing** tabs (see [Dashboard and cards](dashboard.md#tabs)) are the same for every robot. Each card finds its data the way [How cards find your data](#how-cards-find-your-data) says: your choice, then a role, then the usual name, then, for a few, a guess. A card that finds nothing says what it needs, and **Show me how** shows the code below for it. The **Robot status** card counts what was found ("Dashboard data: 9 of 13 found"), and **What's missing?** lists the rest.

Many robots send a value only while an OpMode runs, so press INIT before you add code. The cards that list what the robot offers (**Robot buttons**, **Commands**, **Setpoints**, **Auto choices**, the camera, the drive, and **Tunables**) fill from [Get input from the laptop](#get-input-from-the-laptop), [Cameras](#cameras), [Drivetrain](#drivetrain), and [Tunable constants](#tunable-constants).

| Data | Cards | Role | Usual name | Last resort |
|---|---|---|---|---|
| [Battery](#default-tabs-battery) | Battery (Setup and TeleOp) | `batteryVolts` | `Robot/Battery` | |
| [Loop time](#default-tabs-loop-time) | Loop time, Robot status | `loopTime` | `Robot/LoopMs` | |
| [Status](#default-tabs-status) | Robot status | `status`, `statusLevel` | `Robot/Status`, `Robot/StatusLevel` | |
| [Heading](#default-tabs-heading) | Heading, Readouts | `heading` | `Drive/HeadingDeg` | A number named `heading` or `yaw`; the main pose |
| [Speed](#default-tabs-speed) | Speed | `chassisSpeeds` | | The main pose |
| [Game piece](#default-tabs-game-piece) | Game piece, Readouts | `gamePiece` | | A boolean named like "has sample" or "beam break" |
| [Vision](#default-tabs-vision) | Target in view, Readouts | `visionValid`, `tagCount` | `Limelight/valid`, `Limelight/tagCount` | |
| [Position](#default-tabs-position) | Readouts, Field | (the main pose) | `Field/Robot` | |
| [Mechanisms](#default-tabs-mechanisms) | Mechanisms, Target vs. actual | `measured`, `setpoint`, `atTarget` | `Shooter/VelocityTps`, `Shooter/TargetTps`, `Shooter/AtSpeed` | |

### Default tabs: battery

The default **Setup** and **TeleOp** tabs have a **Battery** card (the connection bar shows the volts on every tab): the volts over a bar with a scale, plus a trend when the card is tall enough. The library sends the Control Hub's battery reading as `Robot/Battery` by itself, so this card usually needs no code. If your robot reads the battery another way, send it yourself:

```java
Kinetic.battery(voltageSensor.getVoltage());
```

### Default tabs: loop time

The loop time is how long one pass of your OpMode's loop takes, in milliseconds. A slow loop makes the robot feel laggy. The library sends `Robot/LoopMs` (role `loopTime`) by itself, timed from your OpMode's `telemetry.update()`. For the exact loop time, call `Kinetic.loop()` once per loop (see [Loop time and robot health topics](#loop-time-and-robot-health-topics)):

```java
Kinetic.loop();
```

With an older Kinetic library (one without `Kinetic.loop()`), the library does not send the loop time, so time each pass yourself and send it with the `loopTime` role:

```java
Kinetic.topic("Robot/LoopMs").role(KineticRoles.LOOP_TIME).units("ms").put(loopMs);
```

`loopMs` is your own measurement, for example the time since the last pass from an `ElapsedTime`. Add `import com.kinetic.KineticRoles;`. After you update the library, replace that line with `Kinetic.loop()`. Until you do, the library leaves `Robot/LoopMs` to your code (it still sends `Robot/LoopMsP95`, `Robot/LoopMsMax`, and `Robot/LoopHz`) and takes it back about 3 s after your code stops putting it.

### Default tabs: status

One line, in words, that tells the drive team whether the robot is ready. The level (`ok`, `info`, `warn`, or `error`) colors it:

```java
Kinetic.status("ok", "Ready to run");
```

### Default tabs: heading

Which way the robot faces. `Kinetic.odometry` sends the heading (`<name>/HeadingDeg`, role `heading`) with the pose:

```java
Kinetic.odometry("Drive").pose(x, y, headingRad).send();
```

Without it, the card takes `Drive/HeadingDeg`, a number named `heading`, `headingDeg`, `yaw`, or `yawDeg` (found automatically), or the heading of the [main pose](#how-cards-find-your-data).

### Default tabs: speed

How fast the robot drives and turns. Send the velocity with the pose (inches per second and radians per second):

```java
Kinetic.odometry("Drive").pose(x, y, h).velocity(vx, vy, omega).send();
```

Without a velocity, the card works the speed out from the main pose.

### Default tabs: game piece

Whether the robot holds a game piece, from a touch, distance, color, or beam-break sensor. Send a boolean with the `gamePiece` role:

```java
Kinetic.topic("Intake/HasPiece").role(KineticRoles.GAME_PIECE).put(hasPiece);
```

Without the role, the card takes a boolean whose name says so, such as `Intake/hasSample`, `HasArtifact`, `holdingBall`, or `BeamBreak` (found automatically).

### Default tabs: vision

Whether the camera sees a target, and how many AprilTags it sees. The Limelight adapter and `Kinetic.vision` send both with their roles:

```java
KineticAdapters.limelight(limelight, "Front");
// or, from your own vision code:
Kinetic.vision("Front").valid(seen).target(tx, ty, ta).send();
Kinetic.vision("Front").tagCount(n).send();
```

Without the roles, the cards take `Limelight/valid` and `Limelight/tagCount`. See [Vision](#vision).

### Default tabs: position

Where the robot thinks it is. The Field cards and the Position row of **Readouts** read the [main pose](#how-cards-find-your-data), so they never disagree:

```java
Kinetic.odometry("Drive").pose(x, y, heading).send();
```

`Kinetic.pose("Robot", x, y, heading)` (topic `Field/Robot`) works too, and so do the localizer [adapters](#adapters-for-libraries-you-already-use). Tell Kinetic your [field frame](#field-frames).

### Default tabs: mechanisms

Whether each mechanism reaches its target. Every `Kinetic.mechanism` group gets its own dial, with a notch at the setpoint:

```java
Kinetic.mechanism("Arm").setpoint(target).measured(arm.getCurrentPosition()).send();
```

The **Target vs. actual** graph on **Testing** draws the first mechanism's setpoint and measured value. Without mechanism groups, both use `Shooter/TargetTps`, `Shooter/VelocityTps`, and `Shooter/AtSpeed`. See [Mechanisms and motors](#mechanisms-and-motors).

## Built in, no code needed

- Every OpMode's telemetry (`Telemetry/<caption>`), the OpMode list, and INIT / START / STOP from the laptop.
- `Robot/Battery` (volts, role `batteryVolts`, once a second while an app is connected), `Robot/OpMode`, and `Robot/OpModeState`.
- The device list of the active configuration; with the hardware monitor on, `HW/<device>/power`, `/position`, `/velocity`, and `/current`, and each hub's readings (`HW/<hub>/inputV` and the others in [Loop time and robot health topics](#loop-time-and-robot-health-topics)).
- The loop time (`Robot/LoopMs` and the others, timed from `telemetry.update()`), the SDK's hub warnings (`Robot/HubWarnings`), and the robot app's memory (`Robot/HeapUsedMB`, `Robot/HeapMaxMB`).
- The OpMode **Kinetic Device Tester** (group "Kinetic") for testing each motor and servo from the laptop, with a current limit and brownout guard (see [Device Tester](hardware.md#device-tester)).
- The OpMode **Kinetic Drive Tuning** (TeleOp, group "Kinetic") for the **Drive Tuning** page. It moves nothing until the laptop starts a test, and stops the drive when the laptop's link drops, on STOP, at each test's time limit, and when the OpMode stops. In competition mode it runs no tests (see [Drive Tuning](drive-tuning.md)).
- The OpMode **Kinetic Competition Mode** (group "Kinetic") for turning Kinetic off before an event, from the Driver Station (see [Competition mode](#competition-mode)).
- The laptop gamepad (copied into `gamepad1` or `gamepad2`), for OpModes with `loop()` and with `runOpMode()`. In `loop()`, the values stay the same until the next loop, as with a Driver Station gamepad. The SDK's "was pressed" and "was released" methods work with it too. Read `gamepad1` and `gamepad2` themselves, and do not put other `Gamepad` objects in their place. See [Laptop gamepad](opmode-control.md#laptop-gamepad) for when both gamepads are in use. `gamepad1.getGamepadId()` stays the Driver Station gamepad's, so it says `ID_UNASSOCIATED` when only the laptop drives. If your code checks whether a gamepad is connected, also accept `Kinetic.laptopGamepadActive(1)`: it is true while the laptop gamepad is on for that gamepad, and false in competition mode.
- The [gamepad monitor](#the-gamepad-monitor): the robot's real `gamepad1` and `gamepad2` for the Controllers page, sent only while that page asks.
- With a Limelight 3A in the active configuration: the Limelight stream at `/camera/limelight`, and the Limelight web UI forwarded to `http://192.168.43.1:5801` (see [Cameras](#cameras)).

## Autos from the Auto Builder

The [Auto Builder](auto-builder.md) makes path and auto files; the `com.kinetic.auto` package runs them on the robot. Your code supplies three things:

1. **A drivetrain** (`KineticDrivetrain`): the robot's pose from your localizer, a way to reset it, and a way to drive at field-relative speeds.
2. **Named commands** (`KineticNamedCommands`): what `intake`, `score`, and the other names in your autos do.
3. **An OpMode** that runs the chosen auto: subclass `KineticAutoOpMode` and add `@Autonomous`.

Everything is plain Java 8 with no other libraries. The library and this OpMode are built into the Robot Controller app once from Android Studio (see [OnBot Java and Blocks](robot-setup.md#onbot-java-and-blocks)); after that, paths and autos change with **Send to robot** and need no rebuild. Writing the OpMode in OnBot Java has not been tested. Like the rest of Kinetic, no call throws into your code: failures are logged, listed on the Driver Station and in the topic `Kinetic/Auto/Warnings`, and leave the robot stopped.

### A complete mecanum auto OpMode

This OpMode runs every auto on the robot with a mecanum drivetrain and a goBILDA Pinpoint. Copy it into `TeamCode/src/main/java/org/firstinspires/ftc/teamcode/` and change the hardware names, motor directions, and Pinpoint offsets. The same file is in the repository as [`robot/examples/KineticAutoExample.java`](../robot/examples/KineticAutoExample.java).

```java
package org.firstinspires.ftc.teamcode;

// Example only: copy this file into TeamCode/src/main/java/org/firstinspires/ftc/teamcode/ and change the hardware names,
// motor directions, and odometry offsets to match your robot. It is not compiled into the Kinetic library.
//
// It runs the autos you make in the Kinetic desktop app's Auto Builder: during INIT pick the auto (and the alliance)
// on the dashboard, press START, and the robot follows the paths and runs the named commands below. Files sent from the
// desktop app with "Send to robot" reload on the next INIT without rebuilding the robot app.
//
// Hardware: a mecanum drivetrain (four motors) and a goBILDA Pinpoint odometry computer. With another localizer
// (SparkFun OTOS, three-wheel odometry, Road Runner, Pedro Pathing), only the PoseSource below changes: return the robot
// pose in inches and radians in the Auto Builder project's frame, counter-clockwise positive.

import com.kinetic.auto.KineticAuto;
import com.kinetic.auto.KineticCommand;
import com.kinetic.auto.KineticCommandFactory;
import com.kinetic.auto.KineticCommands;
import com.kinetic.auto.KineticCondition;
import com.kinetic.auto.KineticDrivetrain;
import com.kinetic.auto.KineticDrivetrains;
import com.kinetic.auto.KineticMecanum;
import com.kinetic.auto.KineticNamedCommands;
import com.kinetic.ftc.KineticAutoOpMode;
import com.qualcomm.hardware.gobilda.GoBildaPinpointDriver;
import com.qualcomm.robotcore.eventloop.opmode.Autonomous;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorSimple;
import com.qualcomm.robotcore.hardware.Servo;

import org.firstinspires.ftc.robotcore.external.navigation.AngleUnit;
import org.firstinspires.ftc.robotcore.external.navigation.DistanceUnit;
import org.firstinspires.ftc.robotcore.external.navigation.Pose2D;

@Autonomous(name = "Kinetic Auto", group = "Kinetic")
public class KineticAutoExample extends KineticAutoOpMode {
    private GoBildaPinpointDriver pinpoint;
    private DcMotor intake;
    private Servo claw;

    @Override
    protected KineticDrivetrain createDrivetrain() {
        // --- odometry: the Pinpoint reports the pose of its tracking point (set the offsets so it is the robot center,
        // or enter the same offset as "Tracking offset" in the Auto Builder's robot settings)
        pinpoint = hardwareMap.get(GoBildaPinpointDriver.class, "pinpoint");
        pinpoint.setOffsets(-84.0, -168.0, DistanceUnit.MM);   // x pod left of center, y pod behind center (yours differ)
        pinpoint.setEncoderResolution(GoBildaPinpointDriver.GoBildaOdometryPods.goBILDA_4_BAR_POD);
        pinpoint.setEncoderDirections(GoBildaPinpointDriver.EncoderDirection.FORWARD,
                GoBildaPinpointDriver.EncoderDirection.FORWARD);
        pinpoint.resetPosAndIMU();

        KineticDrivetrains.PoseSource pose = new KineticDrivetrains.PoseSource() {
            @Override
            public double[] pose() {
                pinpoint.update();
                Pose2D p = pinpoint.getPosition();
                return new double[]{p.getX(DistanceUnit.INCH), p.getY(DistanceUnit.INCH), p.getHeading(AngleUnit.RADIANS)};
            }

            @Override
            public void setPose(double x, double y, double headingRad) {
                pinpoint.setPosition(new Pose2D(DistanceUnit.INCH, x, y, AngleUnit.RADIANS, headingRad));
            }
        };

        // --- drive motors: power 1 on all four must drive the robot forward
        DcMotor fl = motor("frontLeft", DcMotorSimple.Direction.REVERSE);
        DcMotor fr = motor("frontRight", DcMotorSimple.Direction.FORWARD);
        DcMotor bl = motor("backLeft", DcMotorSimple.Direction.REVERSE);
        DcMotor br = motor("backRight", DcMotorSimple.Direction.FORWARD);

        // wheel speed, track width, wheelbase, and feedforward come from the Auto Builder project (robot and controller
        // settings); strafeMultiplier makes up for mecanum strafing slower than it drives
        KineticMecanum mecanum = KineticMecanum.fromProject(KineticAuto.project()).strafeMultiplier(1.1);
        return KineticDrivetrains.mecanum(pose, mecanum, fl, fr, bl, br);
    }

    private DcMotor motor(String name, DcMotorSimple.Direction direction) {
        DcMotor m = hardwareMap.get(DcMotor.class, name);
        m.setDirection(direction);
        m.setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER);
        m.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.BRAKE);
        return m;
    }

    @Override
    protected void registerCommands() {
        intake = hardwareMap.get(DcMotor.class, "intake");
        claw = hardwareMap.get(Servo.class, "claw");

        // "score": open the claw, wait for the piece to drop, close it again
        KineticNamedCommands.register("score", new KineticCommandFactory() {
            @Override
            public KineticCommand create() {
                return KineticCommands.sequential(
                        KineticCommands.instant(new Runnable() {
                            @Override
                            public void run() {
                                claw.setPosition(1.0);
                            }
                        }),
                        KineticCommands.waitSeconds(0.4),
                        KineticCommands.instant(new Runnable() {
                            @Override
                            public void run() {
                                claw.setPosition(0.0);
                            }
                        }));
            }
        });

        // "intake": run the intake until the command is interrupted (use it in a deadline group or a zoned marker)
        KineticNamedCommands.register("intake", new KineticCommandFactory() {
            @Override
            public KineticCommand create() {
                return KineticCommands.startEnd(new Runnable() {
                    @Override
                    public void run() {
                        intake.setPower(1.0);
                    }
                }, new Runnable() {
                    @Override
                    public void run() {
                        intake.setPower(0.0);
                    }
                });
            }
        });

        // "waitForPiece": a condition checked every loop (here: give up after 1.5 s)
        KineticNamedCommands.register("waitForPiece", new KineticCommandFactory() {
            @Override
            public KineticCommand create() {
                final double start = KineticCommands.nowS();
                return KineticCommands.waitUntil(new KineticCondition() {
                    @Override
                    public boolean get() {
                        return KineticCommands.nowS() - start > 1.5;
                    }
                });
            }
        });
    }

    @Override
    protected void configure(KineticAuto.Options options) {
        // options.alliance = "blue";        // fix the alliance instead of using the dashboard's "Auto/Alliance" chooser
        // options.collisionMode = "refuse"; // refuse to start an auto whose paths enter a no-go area
    }

    @Override
    protected void onUpdate() {
        // per-loop subsystem work goes here (lift PID, shooter speed, ...)
    }
}
```

What `KineticAutoOpMode` does for you:

| OpMode stage | Kinetic does |
|---|---|
| `init()` | Clears earlier named commands, calls your `registerCommands()`, `createDrivetrain()`, and `configure(options)`, then `KineticAuto.configure(...)`. `hardwareMap` is ready in all three. |
| `init_loop()` | `KineticAuto.initLoop()`: publishes the **Auto/Routine** chooser (and **Auto/Alliance** when the project flips paths), loads the chosen auto, reloads files sent from the app (at most once a second), and draws the route on the dashboard. The Driver Station shows the auto, the alliance, the status, and up to three warnings. |
| `start()` | `KineticAuto.start()`: checks the auto, resets the pose to its starting pose, and starts it. |
| `loop()` | `KineticAuto.update()`, then your `onUpdate()`, then the status, time, and current path on the Driver Station. When `onUpdate()` throws in every loop for a quarter of a second, the auto and the drivetrain stop, and **Auto stopped** on the Driver Station says why. |
| `stop()` | `KineticAuto.stop()`: interrupts every command and stops the drivetrain. |

Each stage catches its own errors and reports them on the Driver Station and in the Kinetic log, so a bug in a command does not crash the OpMode. Kinetic does not know your mechanisms: after an error in `onUpdate()` they keep the power your code last gave them until the OpMode stops.

### Named commands

Register every name your autos and event markers use, in `registerCommands()` (or before `KineticAuto.configure` in your own OpMode). Names are case-sensitive. A name the robot does not know is skipped (nothing runs) and shows up as the warning "Unknown command “X”". The registered names are published as `Kinetic/Auto/Commands`, so the Auto Builder suggests them and flags unknown names once the OpMode has been INIT'd while the app is connected.

| Registration | Runs |
|---|---|
| `KineticNamedCommands.register("score", Runnable)` | The action once, each time the name is used. |
| `KineticNamedCommands.register("intake", KineticCommandFactory)` | A fresh command from `create()` each time the name is used. Best for anything with state or timing. |
| `KineticNamedCommands.register("spinUp", KineticCommand)` | The same command object every time. Do not use the name twice at the same time. |

Also: `has(name)`, `create(name)`, `names()` (sorted), `unregister(name)`, and `clear()`. Commands from other libraries register with `registerForeign` and `registerForeignScheduled` (see [Commands from other libraries](#commands-from-other-libraries)).

A `KineticCommand` has four methods, like a WPILib command: `initialize()` once, `execute()` every loop until `isFinished()` returns `true`, then `end(false)`; a command that is cut short (by a race, a deadline, a zoned marker, the end of its path, or STOP) gets `end(true)`. Build them with `KineticCommands`:

| Factory | Command |
|---|---|
| `none()` | Finishes at once. |
| `instant(Runnable)` | Runs the action once and finishes. |
| `run(Runnable)` | Runs the action every loop; never finishes by itself. |
| `runUntil(Runnable, KineticCondition)` | Runs the action every loop until the condition is true. |
| `startEnd(Runnable onStart, Runnable onEnd)` | Runs `onStart` once, `onEnd` when interrupted; never finishes by itself. |
| `waitSeconds(s)` | Waits. |
| `waitUntil(KineticCondition)` | Waits until the condition is true. |
| `sequential(...)`, `parallel(...)`, `race(...)`, `deadline(first, ...)` | Groups, the same as in the Auto Builder. |
| `named("score")` | The registered command of that name, looked up when it starts. |
| `foreign(command)`, `foreignScheduled(command)`, `fromIvy(command)`, `fromNextFtcV1(command)` | A command from FTCLib, SolversLib, NextFTC 1, or Ivy, in direct or proxy mode (see [Commands from other libraries](#commands-from-other-libraries)). |
| `safe(cmd)` | Catches exceptions: a command that throws is logged and counts as finished. Commands in groups and autos are wrapped for you. |
| `nowS()` | The command clock in seconds (use it for timeouts, as above). |

`KineticCondition` has one method, `boolean get()`. Write commands as anonymous classes, as above: OnBot Java does not accept lambdas.

### The drivetrain interface

```java
public interface KineticDrivetrain {
    double[] pose();                                        // {x, y, headingRad} of the tracking point
    void setPose(double x, double y, double headingRad);    // reset the localizer
    void driveFieldRelative(double vxInPerS, double vyInPerS, double omegaRadPerS);
}
```

- **Units and frame.** Inches and radians, counter-clockwise positive, in the Auto Builder **project's** coordinate frame (Project settings, **Field**, **Coordinate frame**: `pedro` or `ftc`; see [Field frames](#field-frames)). The pose is the robot's **tracking point** (the project's tracking offset; the frame center when it is 0).
- **Localizers you can set** (Pinpoint, OTOS, dead wheels): the runner resets the pose to the auto's starting pose at START, so they are in the project frame automatically.
- **Localizers with a fixed frame** (Pedro Pathing, Road Runner, AprilTag localization): set the project's frame to match (Pedro Pathing: `pedro`; Road Runner and AprilTags: `ftc`), or convert with `KineticFrames.convertPoint(from, to, fieldSizeIn, x, y)` and `KineticFrames.convertRotation(from, to, rotationDeg)` (degrees).
- `pose()` is called once per loop, so it is a good place to call your localizer's `update()`.

Two ready-made adapters build a `KineticDrivetrain` from a `KineticDrivetrains.PoseSource` (the `pose()` and `setPose()` methods above):

| Adapter | Use it for |
|---|---|
| `KineticDrivetrains.mecanum(poseSource, KineticMecanum, fl, fr, bl, br)` | Four mecanum or X-drive motors with no drive library. The motors can be any objects with `setPower(double)`. |
| `KineticDrivetrains.robotRelative(poseSource, RobotRelativeOutput)` | Any drive with a robot-relative method: `drive(forwardInPerS, leftInPerS, omegaRadPerS)`. Kinetic rotates the field-relative speeds by the heading for you. |
| `KineticDrivetrains.tank(poseSource, KineticAuto.project(), leftMotors, rightMotors)` | A tank (differential) drive with no drive library: arrays of the left and right motors (any objects with `setPower(double)`). Track width and max wheel speed come from the project's **Robot** tab. `tank(poseSource, trackWidthIn, TankOutput)` gives you the left and right side speeds in in/s instead. |

`KineticMecanum` turns speeds into wheel powers:

| Call | Does |
|---|---|
| `KineticMecanum.fromProject(KineticAuto.project())` | Max wheel speed, track width, wheelbase, and strafe multiplier from the project's robot block (1 when the project has none), and `kV`, `kA`, `kStatic` from **Controller and commands**, in the project's feedforward units (`controller.feedforward.units`: `power`, the default, or `volts`). While live tuning is on, `kV`, `kA`, and `kStatic` are also live numbers (`Auto/Controller/Feedforward/kV`, `/kA`, `/kStatic`), with the project's values as defaults. |
| `new KineticMecanum(maxWheelSpeedIn, trackWidthIn, wheelbaseIn)` | The same from your own numbers. |
| `.feedforward(kV, kA, kStatic)` | Power per in/s, per in/s², and the power that just overcomes friction. With `kV` 0 (the default), power = wheel speed / max wheel speed. |
| `.feedforwardVolts(kV, kA, kS)` | The same in volts per in/s, per in/s², and the static volts; power = volts / battery volts, so the robot drives the same on a fresh or a tired battery. |
| `.batteryVolts(v)` | The battery voltage for volts mode. Pass a filtered reading, so a short dip does not jerk the robot. Without it (or outside 6 to 20 V), Kinetic uses `Robot/Battery`, then 12 V. |
| `.liveFeedforward(prefix)` | Reads `<prefix>kV`, `kA`, and `kStatic` with `Kinetic.number` on every update, with your values as defaults. In competition mode your values are used. `null` turns it off. |
| `.isVolts()` | Whether this drive's feedforward is in volts. |
| `.strafeMultiplier(m)` | Mecanum strafes slower than it drives; 1.1 to 1.3 is common. **Drive Tuning** measures it (see [Drive Tuning](drive-tuning.md)). |
| `.fieldRelative(vx, vy, omega, headingRad)`, `.robotRelative(forward, left, omega)` | Powers `{fl, fr, bl, br}`, scaled down together when one would exceed 1. |

**Pedro Pathing.** Use the follower as the localizer and its TeleOp drive as the output. Set the project's frame to `pedro`. The names below are Pedro Pathing 2.x (1.x calls the drive method `setTeleOpMovementVectors`); its drive takes powers from −1 to 1, so divide by the robot's top speed.

```java
// import com.pedropathing.geometry.Pose;
// in createDrivetrain(); follower is your Pedro Follower, built as in your TeleOp
follower.startTeleopDrive();
final double vMax = KineticAuto.project().physicalVelIn();      // in/s at full power
final double rTurn = KineticAuto.project().effectiveRadiusIn(); // in from the center to a wheel
return KineticDrivetrains.robotRelative(new KineticDrivetrains.PoseSource() {
    @Override public double[] pose() {
        follower.update();
        Pose p = follower.getPose();
        return new double[]{p.getX(), p.getY(), p.getHeading()};
    }
    @Override public void setPose(double x, double y, double headingRad) {
        follower.setPose(new Pose(x, y, headingRad));
    }
}, new KineticDrivetrains.RobotRelativeOutput() {
    @Override public void drive(double forward, double left, double omega) {
        follower.setTeleOpDrive(forward / vMax, left / vMax, omega * rTurn / vMax, true);
    }
});
```

**Road Runner 1.x.** The quickstart's `MecanumDrive` has a localizer and public motor fields, so use its pose and Kinetic's mecanum output. Set the project's frame to `ftc`, and enter your Road Runner feedforward in the project's **Controller and commands** tab: Kinetic's `kStatic` is Road Runner's `kS`, and its `kV` and `kA` are Road Runner's `kV / inPerTick` and `kA / inPerTick`. Older quickstarts keep the pose in `drive.pose` instead of `drive.localizer`.

```java
// import com.acmerobotics.roadrunner.Pose2d;
// in createDrivetrain(); MecanumDrive is the Road Runner quickstart's class in your TeamCode
final MecanumDrive drive = new MecanumDrive(hardwareMap, new Pose2d(0, 0, 0));
KineticDrivetrains.PoseSource pose = new KineticDrivetrains.PoseSource() {
    @Override public double[] pose() {
        drive.updatePoseEstimate();
        Pose2d p = drive.localizer.getPose();
        return new double[]{p.position.x, p.position.y, p.heading.toDouble()};
    }
    @Override public void setPose(double x, double y, double headingRad) {
        drive.localizer.setPose(new Pose2d(x, y, headingRad));
    }
};
return KineticDrivetrains.mecanum(pose, KineticMecanum.fromProject(KineticAuto.project()),
        drive.leftFront, drive.rightFront, drive.leftBack, drive.rightBack);
```

**Your own drive code.** Implement `KineticDrivetrain` directly, or use `robotRelative` with your drive method. For a **tank** drive, draw non-holonomic paths (set the **Type** to Tank) and use `KineticDrivetrains.tank`. A tank drive cannot move sideways, so the adapter turns the controller's sideways correction into steering: the robot points its front (its back when the path is reversed) a little toward the path, up to 45 degrees, and drives back onto it. If you write your own output instead, do not drop `left`, or the robot drifts beside the path and never comes back.

### Your own OpMode (LinearOpMode)

`KineticAutoOpMode` is optional. In a LinearOpMode, call the runner yourself, from the OpMode thread:

```java
KineticNamedCommands.register("score", ...);           // before configure
KineticAuto.configure(drivetrain);                    // or configure(drivetrain, options)
while (opModeInInit()) {
    KineticAuto.initLoop();                            // choosers, hot reload, route preview
    telemetry.addData("Auto", KineticAuto.loadedAuto());
    telemetry.update();
}
KineticAuto.start();
while (opModeIsActive()) {
    KineticAuto.update();                              // once per loop
    // your subsystems
}
KineticAuto.stop();
```

| Call | Does |
|---|---|
| `configure(drivetrain)`, `configure(drivetrain, options)` | Sets the drivetrain and options and reads the project file. |
| `initLoop()` | The INIT work described above. |
| `start()` | Loads the chooser's auto if none is loaded, checks it, resets the pose, and starts it. |
| `update()` | Reads the pose, runs the commands, drives, and publishes. Call it every loop. |
| `stop()`, `stopWithError(why)` | Interrupts the auto and stops the drivetrain. With `why`, the status is `error` and the reason joins the warnings. |
| `load(name)` | Loads one auto by name (instead of the chooser); `false` when it cannot run. |
| `autos()`, `chooser()`, `loadedAuto()` | The autos on the robot, the chooser's choice, and the loaded auto. |
| `alliance()`, `setAlliance("red" \| "blue")` | The alliance used to flip paths. |
| `status()` | `idle`, `ready`, `running`, `finished`, or `error`. Also `isRunning()`, `isFinished()`, `elapsedS()`, `currentPath()`. |
| `warnings()`, `issues()` | Everything that went wrong, and the collision issues of the loaded auto. |
| `project()` | The project file, or the defaults (with a warning) when it is not on the robot. Never null. |
| `reset()` | Forgets the configuration and the loaded auto (a new OpMode). |

`KineticAuto.Options` (pass to `configure`, or change in `KineticAutoOpMode.configure`):

| Field | Default | Meaning |
|---|---|---|
| `alliance` | `null` | `"red"` or `"blue"` to fix the alliance of this OpMode, also against a pick (a warning says that the pick is not used). Another word is not used, and a warning says so. `null`: the picked alliance, else `defaultAlliance`. |
| `resetPose` | `true` | Reset the pose to the starting pose at START (the auto file can also turn this off). |
| `collisionMode` | `null` | `"warn"` or `"refuse"`; `null` uses the project's setting. With `"refuse"`, an auto whose paths enter a no-go area shows the status `error` and the reason in INIT, and START runs nothing. |
| `defaultAuto` | `null` | The auto that runs when nobody picked one, for example `"Near 3"`. `null` or empty: the first auto by name. If no auto on the robot has this name, START runs nothing until somebody picks an auto. |
| `defaultAlliance` | `null` | `"red"` or `"blue"`: the alliance when nobody picked one. `null`: the alliance of the last OpMode, or the project's drawn alliance when there is none. |
| `chooserTopic` | `"Auto/Routine"` | The chooser that lists the autos. |
| `allianceChooser` | `true` | Publish **Auto/Alliance** when the project flips paths. |
| `publish` | `true` | Publish the route, progress, pose, errors, and status topics. |

Set the auto and the alliance that an OpMode starts with in `configure`. This also decides what runs in a match, where competition mode turns the dashboard choosers off:

```java
@Override
protected void configure(KineticAuto.Options options) {
    options.defaultAuto = "Near 3";       // exactly the auto's name in the Auto Builder
    options.defaultAlliance = "blue";
}
```

- **A pick wins over `defaultAuto`.** A pick on the dashboard also counts for the next runs and for your other autonomous OpModes, until the robot app restarts. In competition mode, pick with gamepad 1 during INIT instead; that pick counts for one run.
- **A default or picked auto that is not on the robot never becomes another auto.** The Driver Station shows **Auto: (none: pick one)**, **Status: error**, and a warning with the name, and START runs nothing until somebody picks an auto. The dashboard says so beside START, on **Auto choices**, and on **Autos & Field**.
- **A pick wins over `defaultAlliance`, too.** That is a pick on the dashboard, with gamepad 1, or by your code with `setAlliance`; it counts for every OpMode until the robot app restarts. Without a pick, each OpMode runs its own `defaultAlliance`, and the TeleOp after it keeps that alliance. Check **Alliance** on the Driver Station before START. To fix the alliance for one OpMode, set `alliance`.

### Compose commands and pathfindTo

You can build your own command tree from Auto Builder files and start it with `KineticAuto.start(command)` (no route is published and the pose is not reset):

| Call | Command |
|---|---|
| `KineticAuto.pathCommand("Near 1")` | Follows one path (flipped for the alliance) with its event markers. |
| `KineticAuto.autoCommand("Near 3")` | The whole command tree of an auto file. |
| `KineticAuto.pathfindTo(x, y, rotationDeg)` | When it starts, plans a path from where the robot is to `(x, y, rotationDeg)` around the project's no-go areas, then follows it. |
| `KineticAuto.pathfindTo(x, y, rotationDeg, false)` | The same, ignoring no-go areas marked AUTO only (for TeleOp). |

The `pathfindTo` goal is in the project frame, for the project's drawn alliance, and is flipped like the paths for the other alliance. A goal that cannot be reached is reported as a warning and the command ends without moving; a goal the robot is already at is skipped. Read the path files during INIT (`pathCommand` and `autoCommand` read them when called).

An auto file can do the same with a **Pathfind to waypoint** step (`{ "type": "pathfind", "waypoint": "Launch spot", "rotationDeg": 90 }`): the goal is the project's linked waypoint of that name, read when the step starts, and the step uses the AUTO-only no-go areas too (see [Pathfind to a waypoint](auto-builder.md#pathfind-to-a-waypoint)). A missing waypoint is an error when the auto loads.

While a pathfind leg runs, the dashboard's fields show the planned path (`Field/AutoTrajectory`), the goal, and the trail driven since the leg started, from the `Kinetic/Auto/Pathfind/*` topics below. Call `KineticAuto.update()` every loop, as in the example, so the pose and the trail are published.

```java
// Auto: run an auto file, then drive to the park spot around anything in the way
KineticAuto.start(KineticCommands.sequential(
        KineticAuto.autoCommand("Near 3"),
        KineticAuto.pathfindTo(36, 12, 90)));

// TeleOp: drive to the scoring spot on a button, hand control back when the driver moves a stick
if (gamepad1.a && !KineticAuto.isRunning()) KineticAuto.start(KineticAuto.pathfindTo(60, 84, 135, false));
if (KineticAuto.isRunning()) {
    KineticAuto.update();
    if (Math.abs(gamepad1.left_stick_y) > 0.2) KineticAuto.stop();
} else {
    // your normal TeleOp drive
}
```

### Controller tuning

The runner follows each trajectory with feedforward plus PID on x, y (shared translation gains), and rotation. The `Auto/Controller/*` dashboard numbers override the project's controller settings (gains, end tolerances, and end timeout) while the robot runs, so you can tune without a redeploy: the topics, their defaults, and how to tune are in [Tune the controller live](auto-builder.md#tune-the-controller-live).

### Topics the runner publishes

Points are in the robot code's field frame (`Kinetic.setFieldFrame`, else Pedro).

| Topic | Type | Meaning |
|---|---|---|
| `Field/Auto`, `Field/AutoStep` | route, number | The loaded auto's planned route, and the step running now (`-1` when idle). |
| `Field/AutoPose` | pose | The drivetrain's pose, during INIT and while running. |
| `Field/Target` | pose | The pose the controller is driving to. |
| `Field/AutoTrajectory` | path | The path being driven. |
| `Kinetic/Auto/Status` | text | `idle`, `ready`, `running`, `finished`, or `error`. In INIT, `error` means that START runs nothing: no auto is picked, there are none on the robot, or the picked one cannot start. The INIT of each OpMode sets it back to `idle` and clears the warnings. |
| `Kinetic/Auto/Name`, `Kinetic/Auto/Path` | text | The loaded auto and the current path. |
| `Kinetic/Auto/Time` | number | Seconds since START. |
| `Kinetic/Auto/Error/X`, `/Y`, `/Rotation`, `/Distance` | number | Following error (in, in, degrees, in). |
| `Kinetic/Auto/Commands`, `Kinetic/Auto/Autos` | text list | Registered named commands, and the autos on the robot. |
| `Kinetic/Auto/Warnings` | text list | Unknown commands, collisions, and load errors. |
| `Kinetic/Auto/Pathfind/Goal` | number list | The running pathfind leg's goal, `[x, y, headingRad]`, flipped for the alliance; empty when the goal is unknown. |
| `Kinetic/Auto/Pathfind/Status` | text | `running`, `finished`, `failed`, `interrupted`, or `idle` (a new OpMode). |
| `Kinetic/Auto/Pathfind/Error`, `Kinetic/Auto/Pathfind/Name` | text | Why the leg failed (else empty), and the linked waypoint of a **Pathfind to waypoint** step (empty for `pathfindTo`). |
| `Kinetic/Auto/Pathfind/Run` | number | Counts pathfind legs, so a new leg to the same goal starts a new trail. |
| `Auto/Routine`, `Auto/Alliance` | chooser | The auto and alliance choosers. |

### Where the robot finds the files

The robot reads the project, path, and auto files from the robot app (`TeamCode/src/main/assets/kinetic/`) and the SD card (`/sdcard/FIRST/kinetic/autos/`, written by **Send to robot**; OnBot Java and Blocks teams use only this one), and uses the newer copy of each file: see [Files and where they live](protocol.md#files-and-where-they-live).
