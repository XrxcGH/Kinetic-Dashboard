# Kinetic robot library

Kinetic is a live dashboard for FTC robots. This folder holds the robot side: a small server that runs inside the Robot
Controller app (one port, 5810, for HTTP and WebSocket), a public `Kinetic` API for team code, FTC SDK glue that captures
telemetry and OpModes automatically, a laptop simulator, and tests.

```
robot/
  src/com/kinetic/Kinetic.java     public API (static methods)
  src/com/kinetic/Kinetic*.java    handles and builders (KineticTopic, KineticGroup, KineticOdometry, KineticVision,
                                   KineticMechanism, KineticDrive, KineticPidf), KineticRoles, @KineticTunable
  src/com/kinetic/adapt/...        KineticAdapters: one-line publishers for Pedro Pathing, Road Runner, Pinpoint, OTOS,
                                   Limelight 3A, VisionPortal AprilTags, and FTC Dashboard packets (reflection only)
  src/com/kinetic/auto/...         Auto Builder runtime (paths, autos, named commands, KineticAutoOpMode)
  src/com/kinetic/core/...         pure Java: server, JSON, topics, tunables, telemetry, gamepad, logs
  src/com/kinetic/ftc/...          FTC SDK glue (hooks, telemetry wrapper, OpModes, devices, Limelight, device tester,
                                   Kinetic Competition Mode)
  examples/                        KineticAutoExample.java (an Auto Builder OpMode)
  kinetic.gradle                   build snapshot (build.json + source.zip packaged as APK assets)
  sim/                             simulator (no robot needed)
  test/                            tests (plain javac/java + JUnit 4)
```

## Install into an FTC project

1. Copy `robot/src/com/kinetic` to `TeamCode/src/main/java/com/kinetic` (keep the folder structure: `com/kinetic/adapt`,
   `com/kinetic/auto`, `com/kinetic/core`, and `com/kinetic/ftc`).
2. Copy `robot/kinetic.gradle` next to `TeamCode/build.gradle`, and add this line at the end of `TeamCode/build.gradle`:
   ```groovy
   apply from: 'kinetic.gradle'
   ```
   Every build (Android Studio or `gradlew`) then embeds `kinetic/build.json` (git commit, branch, dirty flag, build time,
   user, host, last commit message, and project folder) and `kinetic/source.zip` (`TeamCode/src/main/**`) in the APK.
   Git is optional; without it `build.json` simply has fewer fields.
3. Build and install the Robot Controller app as usual. The server starts by itself when the app starts (SDK
   `@OnCreate` / `@OnCreateEventLoop` hooks in `com.kinetic.ftc`); no OpMode changes are needed.
4. Optional: register your constants classes for live tuning. Every Kinetic call works before the server starts, so
   any of these places is fine:
   ```java
   public final class DashboardSetup {
       @OnCreateEventLoop
       public static void setup(Context context, FtcEventLoop eventLoop) {
           Kinetic.tunables(MyConstants.class);   // nested classes are included
       }
   }
   ```
   or call `Kinetic.tunables(MyConstants.class)` at the start of your OpModes' init (repeated calls are ignored).

Requirements: an Android Studio FTC project (OnBot Java and Blocks: see `docs/robot-setup.md`), Java 8 language level,
minSdk 24. The library uses only `java.*` plus the SDK.

FTC SDK: tested with **12.0**. Devices that only newer SDKs or vendors provide (Limelight 3A, goBILDA Pinpoint) and
libraries such as Pedro Pathing, Road Runner, and FTC Dashboard are recognized by class and method name, never imported, and the library is written to build on **SDK 8.1 or newer** (the first with
the universal `IMU` interface); versions before 12.0 are untested. `docs/robot-setup.md` states the same.

## Connect

1. Join the laptop to the Control Hub's Wi-Fi network.
2. Open the Kinetic desktop app and connect to `192.168.43.1:5810` (the default).
3. Open `http://192.168.43.1:5810/` in a browser to check that the server is running.

## What you get without writing any code

- **Telemetry capture.** Every OpMode's `telemetry` is wrapped at INIT. Each `telemetry.update()` sends the same lines
  the Driver Station shows (at most 25 per second; the last one is always sent), and every caption becomes a topic
  `Telemetry/<caption>` (numbers and booleans keep their type, so they can be graphed). A `/` in a caption is replaced
  by `∕` so the caption stays one topic. `telemetry.log()` lines appear in the dashboard log. Captions of the previous
  OpMode are removed when a different OpMode starts INIT.
- **OpModes.** The OpMode list, the current state (STOPPED, INIT, or RUNNING), and INIT/START/STOP buttons.
- **Robot topics.** `Robot/Battery` (lowest voltage sensor, volts, every second, role `batteryVolts`), `Robot/OpMode`, and
  `Robot/OpModeState`.
- **Devices.** The active configuration's devices (name, type, class, connection, and port).
- **Build and source.** Which commit is running, whether it had uncommitted changes, and the source code itself.
- **Limelight (only if the robot has one).** While the active hardware configuration has a Limelight 3A, the camera
  stream is at `/camera/limelight` and the Limelight web UI at `http://192.168.43.1:5801` (ports 5800 and 5801 are
  forwarded to the Limelight at `172.29.0.1`). Without one, no camera is registered and the ports stay closed.
  `Kinetic.limelightHost` overrides this: another address turns the forwarding on, `null` turns it off.

## API

The full reference, with roles, units, frames, cost, a migration table, and complete examples for Pedro Pathing, Road
Runner, VisionPortal, Limelight, arm or lift PIDF, and OnBot Java teams, is `docs/robot-api.md`. In short: all methods are
static on `com.kinetic.Kinetic`, thread-safe, cheap enough for loop code, never throw into robot code (problems are logged
once instead), work before the server starts, and do nothing in competition mode.

```java
// Values (dashboard topics, "/"-separated names such as "Arm/Angle")
void put(String name, double v);                 // also float, int, long
void put(String name, double v, String units);   // units sent once as meta.units
void put(String name, boolean v);
void put(String name, String v);
void put(String name, Enum<?> v);                // its name()
void put(String name, double[] v);               // also float[], int[], long[], boolean[], String[]
void put(String name, List<?> v);                // number, string, or boolean list; else JSON (converts every call)
void put(String name, Map<String, ?> v);         // JSON object
void put(String name, Object v);                 // boxed numbers, CharSequence, arrays, collections, ...
void putJson(String name, String json);          // must be valid JSON
KineticTopic topic(String name);                 // cached handle: units, label, description, role, group, min/max/step
KineticGroup group(String prefix);               // the whole value and input API under "prefix/"

// Field (topics under "Field/"; inches and radians)
void pose(String name, double xIn, double yIn, double headingRad);                  // "Field/<name>", kind pose
void pose(String name, double xIn, double yIn, double headingRad, int tagsInView); // with the pose source
void path(String name, double[] xyIn);                                               // [x0, y0, x1, y1, ...]
void pathPoints(String name, List<double[]> xyPoints);
FieldDraw field(String name);   // .circle .line .poly .rect .text .robot ... .send()
RoutePlan route(String name);   // planned autonomous route ... .send()
void routeStep(String name, int index);
void setFieldFrame(String frame);   // "pedro" (0..144 in, corner origin) or "ftc" (-72..72 in, center origin)
String fieldFrame();
void setRobotSize(double widthIn, double lengthIn);

// Structured helpers (your names, Kinetic's roles): stage values, then send()
KineticOdometry odometry(String name);     // Field/<name>, <name>/Velocity, <name>/HeadingDeg; unit conversion
KineticVision vision(String name);         // <name>/valid, tx, ty, ta, tags, tagCount, tagId, rangeIn, ..., Field/<name>
KineticMechanism mechanism(String name);   // <name>/Setpoint, Measured, Output, AtTarget, Error, ... (renamable)
KineticDrive drive(String name);           // wheel powers and velocities, chassis speeds, drive command
void motor(String name, Object motor);                    // <name>/power, position, velocity (reflection)
void motor(String name, Object motor, boolean current);   // plus <name>/current (one extra hub command)

// Inputs from the dashboard: the first call creates the writable topic; every call returns the current value
double  number(String name, double def);
double  number(String name, double def, double min, double max, double step);   // range enforced by the robot
boolean toggle(String name, boolean def);
String  text(String name, String def);
String  chooser(String name, String[] options, String def);
<E extends Enum<E>> E chooser(String name, E def);
boolean button(String name);    // true once per dashboard press, then the topic resets to false

// Tuning
void tunables(Class<?>... classes);                      // fields may carry @KineticTunable (range, units, role, ...)
void addTunableListener(TunableListener l);              // (id, value) -> { ... }; Kinetic.TunableListener also works
KineticPidf pidf(String name, double kP, double kI, double kD, double kF);   // <name>/kP ... live gains
double tunable(String name, KineticDoubleGetter g, KineticDoubleSetter s);    // a value your code owns
double tunable(String name, KineticDoubleGetter g, KineticDoubleSetter s, double min, double max, double step);
void liveTuning(boolean enabled);                        // false: the robot refuses every change from the laptop
boolean isLiveTuning();

// Status, logs, and misc
void status(String text);                                // Robot/Status
void status(String level, String text);                  // plus Robot/StatusLevel: ok, info, warn, or error
void battery(double volts);                              // Robot/Battery
void log(String msg);
void log(String level, String src, String msg);          // level: debug, info, warn, or error
void info(String src, String msg);                       // also warn(src, msg) and error(src, msg)
void notify(String level, String title, String body);    // toast notification on the dashboard
void selectTab(String tabName);                          // switch the dashboard to that tab
boolean isDashboardConnected();
void camera(String name, String upstreamMjpegUrl);       // an HTTP MJPEG stream, proxied at /camera/<lowercase name>
boolean removeCamera(String name);
static volatile String limelightHost = "172.29.0.1";    // default: forward only when a Limelight 3A is configured;
                                                         // another address: always; null: never

// Competition mode (FTC rules R704 and R904)
void competitionMode(boolean on);
boolean isCompetitionMode();
// Kinetic.Units: metersToInches, millimetersToInches, inchesToMeters, degreesToRadians, radiansToDegrees, wrapRadians
```

Adapters for the libraries teams already use are in `com.kinetic.adapt.KineticAdapters` (reflection only, read only; call
them after your own `update()`): `pedro(follower[, poseName, pathName])`, `roadRunner(poseSource[, poseVelocity,
poseName])`, `pinpoint(driver[, poseName])`, `otos(sensor[, poseName])`, `limelight(ll, name[, megaTag2])`,
`aprilTags(processorOrDetections, name[, anglesInRadians[, visionPortal]])`, `ftcDashboardPacket(packet[, prefix])`, and
`motor(name, motor[, current])`.

Example:

```java
Kinetic.setFieldFrame("pedro");
Kinetic.put("Arm/Angle", arm.getAngleDeg(), "deg");
follower.update();
KineticAdapters.pedro(follower);                                  // Field/Robot, Robot/Velocity, Field/Path
Kinetic.mechanism("Shooter").units("ticks/s").tolerance(40)
        .setpoint(targetTps).measured(flywheel.getVelocity()).send();
String route = Kinetic.chooser("Auto/Route", new String[]{"Near", "Far", "Park"}, "Near");
if (Kinetic.button("Arm/Zero")) zeroArm();
```

Two-way inputs: `put()` on a topic created by `number()`, `toggle()`, `text()`, or `chooser()` keeps it writable (and keeps
the chooser's options) and only changes the value, so a robot-side menu and the dashboard can both change it; the next
`number()`/`chooser()` call returns whichever changed last.

## Competition mode

FTC Competition Manual rules R704 and R904 allow only the Driver Station on the robot's Wi-Fi network during matches and
prohibit third-party telemetry and streaming tools. Kinetic is for practice, test days, and the pit. Competition mode
turns the server off completely: port 5810 stays closed, every Kinetic call returns after one check (inputs return their
defaults), and telemetry is no longer captured. Turn it on with the Driver Station OpMode **Kinetic Competition Mode**
(group "Kinetic"; START switches it), the flag file `/sdcard/FIRST/kinetic.competition`, or
`Kinetic.competitionMode(true)`. Saved tunables still apply, and log lines still reach the robot log. See "At
competitions" in `docs/getting-started.md` for the rules and the steps before an event.

## Tunables

- `Kinetic.tunables(MyConstants.class)` lists every `public static` field of the class and of its nested classes, at any
  depth. Supported types: `double`, `float`, `int`, `long`, `short`, `byte`, `boolean`, `char`, `String`, enums,
  `double[]`, `float[]`, `int[]`, `long[]`, `boolean[]`, `String[]`, `double[][]`, and `int[][]`.
- Groups are named after the class relative to the registered class, for example `MyConstants.Shooter`; ids are
  `MyConstants.Shooter.KP`.
- `@KineticTunable` on a field adds a label, units, a range the robot enforces (an out-of-range value is refused), a step,
  a description, a role, `whileRunning = false` (no change while an OpMode is RUNNING), and `exclude`. On a class: the
  label, the description, and `exclude`.
- `static final` primitives and Strings are shown read-only: javac copies their values into the code that uses them, so
  changing the field would have no effect. Remove `final` to tune them. `static final` enums are read-only as well.
- Final arrays (such as a `static final double[][] SHOT_TABLE`) are edited in place, so the new value must have the same
  shape. Non-final arrays are replaced and may change size.
- A change applies immediately to the running code and is lost at the next restart unless you **save** it. Saved values
  are stored in `/sdcard/FIRST/kinetic/tunables.json` and applied every time the class is registered (robot start). The
  robot log shows a warning listing them, and during INIT the Driver Station shows a line such as
  `Kinetic: 3 tuned values saved on this robot differ from the code`. **Revert** restores the compiled value and forgets
  the saved one. Copy the values you want to keep into your code, then revert.

## Dashboard layout on the robot

The dashboard can save its layout on the robot (`/sdcard/FIRST/kinetic/layout.json`) and load it from
`GET /api/layout`. If no saved layout exists, the server serves the APK asset `kinetic/layout.json`; to ship a default
layout with your code, put it at `TeamCode/src/main/assets/kinetic/layout.json`.

## HTTP endpoints (port 5810)

| Path | Content |
|------|---------|
| `/` | Status page with links |
| `/ws` | WebSocket (the dashboard protocol) |
| `/api/info` | Robot info (the hello message) |
| `/api/build` | Build info (404 without `kinetic.gradle`) |
| `/api/source.zip` | Source snapshot (404 without `kinetic.gradle`) |
| `/api/tunables` | All tunables |
| `/api/topics` | All topics and current values |
| `/api/logs/robot` | Last 512 KB of the Robot Controller log |
| `/api/layout` | Dashboard layout stored on the robot |
| `/camera/<name>` | A registered camera's MJPEG stream: `/camera/limelight` while a Limelight 3A is configured (503 if it is unreachable), or a camera added with `Kinetic.camera` |

All responses allow cross-origin requests.

## Device tester and hardware monitor

- **Kinetic Device Tester** (TeleOp, group "Kinetic") lets the dashboard drive single devices by name: motor power or
  velocity, servo position, and CR servo power. Device commands are rejected unless this OpMode is in INIT or running.
  It shows what it is doing in the Driver Station telemetry. Dead-man: a power or velocity command must be repeated
  (the dashboard does this while you hold the control); after 1 s without a command the device is set to 0. Stopping
  the OpMode sets every motor and CR servo to 0.
- **Hardware monitor** (off by default; each read costs bus time) publishes `HW/<device>/power`, `/position`,
  `/velocity`, and `/current` (current only at 5 Hz or slower) for motors, `HW/<device>/position` for servos, and
  `HW/<device>/power` for CR servos, at 1 to 20 Hz.

## Virtual gamepad

The dashboard can act as gamepad 1 or 2 of the active OpMode (keyboard or a gamepad on the laptop). The state is copied
into `gamepad1`/`gamepad2` about 50 times per second while enabled. If no update arrives for 500 ms (laptop asleep,
Wi-Fi lost, or app closed), injection stops and that gamepad is zeroed once. A real Driver Station gamepad that changes
state overwrites the injected one.

## Simulator

Runs the same server on your laptop with fake OpModes, physics, telemetry, a fake Limelight stream, tunables, and
devices, so the desktop app can be tested without a robot. It is a demo of one real robot: team 38063's 2026-27
BIOBUZZ robot (its OpModes, its `BioBuzzConstants` tunables, a shooter, a Limelight, Pedro Pathing autos, and the Pedro
field frame; see `docs/examples/team-38063.md`). None of that is required on your robot.

```powershell
robot\sim\run-sim.ps1                       # Windows
robot/sim/run-sim.sh                        # macOS / Linux
robot\sim\run-sim.ps1 --port 5810 --source C:\path\to\TeamCode\src\main
```

Then connect the desktop app to `localhost:5810`. `--source` is the folder served as `/api/source.zip` (a TeamCode
module folder or its `src/main`). `--storage` (default `robot/sim/data`) holds the simulator's `tunables.json`,
`layout.json`, and robot log. The simulated OpModes mirror team 38063's list; hold the right trigger of virtual gamepad 1
to spin up the shooter, press A to feed, and use the left stick to drive. Autonomous OpModes follow the route chosen in
the `Auto/Route` chooser and stop after 30 s.

## Tests

```powershell
robot\test\run-tests.ps1
```

Compiles the library and tests with plain `javac` and runs them with JUnit 4 (JSON, WebSocket framing, tunables and
`@KineticTunable`, topic batching, the wire shape of every API call, allocation of cached handles, units, competition
mode, the adapters against fakes with the real method names, the Auto Builder runtime, and an end-to-end WebSocket
session).

## Safety

- **The dashboard can drive a real robot.** INIT/START from the dashboard, the virtual gamepad, and the device tester
  move motors. Put the robot on blocks or keep a driver at the Driver Station, ready to press STOP. The Driver Station
  STOP button always works.
- **Tuned values change robot behavior immediately**, including while an OpMode is running. Change one value at a time
  and keep clear of mechanisms.
- **Competition.** FTC rules R704 and R904 allow only the Driver Station on the robot's network during matches and
  prohibit third-party telemetry tools: turn on competition mode before an event (see above), keep laptops off the
  robot's Wi-Fi during matches, and follow the current Competition Manual and the event staff. Saved tuned values stay
  active in competition mode, so revert them or copy them into the code before competing.
- **The server never crashes the Robot Controller app.** All Kinetic work runs on background threads; errors are
  caught and logged, a slow or disconnected laptop never blocks robot code, and if the port cannot be opened the robot
  keeps running without the dashboard.
