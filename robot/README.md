# Kinetic robot library

Kinetic is a live dashboard for FTC robots. This folder holds the robot side: a small server that runs inside the Robot
Controller app (one port for HTTP and WebSocket: 5810, or 5812 when 5810 is taken), a public `Kinetic` API for team
code, FTC SDK glue that captures telemetry and OpModes automatically, a laptop simulator, and tests.

```
robot/
  src/com/kinetic/Kinetic.java     public API (static methods)
  src/com/kinetic/*.java           what the API calls, one job per file (TopicValues, Handles, FieldMeta, FieldTopics,
                                   InputTopics, MatchState, StatusTopics, ApiLog)
  src/com/kinetic/Kinetic*.java    handles and builders (KineticTopic, KineticGroup, KineticOdometry, KineticVision,
                                   KineticMechanism, KineticDrive, KineticPidf, KineticControls), KineticRoles,
                                   @KineticTunable
  src/com/kinetic/adapt/...        KineticAdapters: one-line publishers for Pedro Pathing, Road Runner, Pinpoint, OTOS,
                                   Limelight 3A, VisionPortal AprilTags, and FTC Dashboard packets (reflection only)
  src/com/kinetic/auto/...         Auto Builder runtime (paths, autos, named commands)
  src/com/kinetic/core/...         pure Java: server, JSON, topics, tunables, telemetry, gamepad, logs
  src/com/kinetic/ftc/...          FTC SDK glue (hooks, telemetry wrapper, OpModes, devices, Limelight, Device Tester,
                                   Kinetic Competition Mode, KineticAutoOpMode)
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
   Every build (Android Studio or `gradlew`) then embeds `kinetic/build.json` (Git commit, branch, dirty flag, build time,
   last commit message, and project folder) and `kinetic/source.zip` (`TeamCode/src/main/**`) in the APK.
   Git is optional; without it `build.json` has fewer fields.
3. Build and install the Robot Controller app as usual. The server starts by itself when the app starts (SDK
   `@OnCreate` / `@OnCreateEventLoop` hooks in `com.kinetic.ftc`); no OpMode changes are needed.
4. Optional: register your constants classes for live tuning. Every Kinetic call works before the server starts, so
   any of these places is fine:
   ```java
   public final class KineticSetup {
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
libraries such as Pedro Pathing, Road Runner, and FTC Dashboard are recognized by class and method name, never imported,
and the library is written to build on **SDK 8.1 or newer** (the first with the universal `IMU` interface); versions
before 12.0 are untested. `docs/robot-setup.md` states the same.

## Connect

1. Join the laptop to the Control Hub's Wi-Fi network.
2. Open the Kinetic desktop app and connect to `192.168.43.1:5810` (the default; the server uses 5812 instead when
   5810 is taken, see "Server port" below).
3. Open `http://192.168.43.1:5810/` (or `:5812/`) in a browser to check that the server is running.

## Server port

The server tries port 5810 first and port 5812 when 5810 is in use (for example by another tool). NextFTC v2's
telemetry server (`FtcTelemetry`) also uses 5810, so when it is in your robot code Kinetic leaves 5810 to it and starts on
5812 instead. Kinetic never changes NextFTC's settings. The robot reports the port it chose and why in the `hello`
message (`serverPort`: `{port, reason, config}`, where `reason` is `configured`, `fallback-busy`, or
`fallback-nextftc`), and in `GET /api/info`.

To change the ports or the NextFTC policy, use the app's Settings > Network (it sends the `serverConfig` command while no
OpMode runs) or edit `/sdcard/FIRST/kinetic/server.json`, then restart the Robot Controller app:

```json
{
  "port": 5810,
  "fallbackPort": 5812,
  "nextFtc": "yield"
}
```

`nextFtc` is `"yield"` (the default: move to the fallback port when NextFTC is present) or `"keep"` (stay on `port`;
NextFTC's server then cannot open 5810). Each port is a whole number from 1024 to 65535, and the two must differ. Ports
5800 to 5809 (the Limelight), 8000 (FTC Dashboard), 8001 and 8002 (Panels), and 8080 (the Robot Controller's web server)
are refused. A missing file means the defaults; an invalid one is ignored with one warning in the robot log. If neither
port is free, the robot keeps running without the dashboard and logs an error naming both ports.

The robot also lists other dashboards and libraries it finds in the robot code (FTC Dashboard, Panels, NextFTC, Ivy,
FTCLib, SolversLib, and others) in `hello.coexist`, so the app can show what runs alongside Kinetic. These are class-name
checks only: Kinetic never runs any of their code.

## What you get without writing any code

- **Telemetry capture.** Every OpMode's `telemetry` is wrapped at INIT. Each `telemetry.update()` sends the same lines
  the Driver Station shows (at most 25 per second; the last one is always sent), and every caption becomes a topic
  `Telemetry/<caption>` (numbers and booleans keep their type, so they can be graphed). A `/` in a caption is replaced
  by `∕` so the caption stays one topic. `telemetry.log()` lines appear in the dashboard log. Captions of the previous
  OpMode are removed when a different OpMode starts INIT.
- **OpModes.** The OpMode list, the current state (STOPPED, INIT, or RUNNING), and INIT/START/STOP buttons.
- **Robot topics.** `Robot/Battery` (lowest voltage sensor, volts, every second, role `batteryVolts`), `Robot/OpMode`, and
  `Robot/OpModeState`.
- **Devices.** The active configuration's devices (name, type, class, connection, and port), and for each REV hub its
  address, whether it is the parent hub, its firmware, and its serial number.
- **Robot health.** The loop time (`Robot/LoopMs` and the others, timed from `telemetry.update()`, or exactly when your
  loop calls `Kinetic.loop()`), the SDK's hub warnings (`Robot/HubWarnings`), the robot app's memory, and, while the
  app's hardware monitor runs, each hub's input voltage, current, and temperature (`HW/<hub>/...`). Read only: Kinetic
  never changes a hub setting. Nothing is read in competition mode. See "Loop time and robot health topics" in
  [`docs/robot-api.md`](../docs/robot-api.md#loop-time-and-robot-health-topics).
- **Build and source.** Which commit is running, whether it had uncommitted changes, and the source code itself.
- **Limelight (only if the robot has one).** While the active hardware configuration has a Limelight 3A, the camera
  stream is at `/camera/limelight` and the Limelight web UI at `http://192.168.43.1:5801` (ports 5800 and 5801 are
  forwarded to the Limelight at `172.29.0.1`). Without one, no camera is registered and the ports stay closed.
  `Kinetic.limelightHost` overrides this: another address turns the forwarding on, `null` turns it off.

## API

The full reference, with roles, units, frames, cost, a migration table, and complete examples for Pedro Pathing, Road
Runner, VisionPortal, Limelight, arm or lift PIDF, and OnBot Java teams, is [`docs/robot-api.md`](../docs/robot-api.md).
In short: all methods are static on `com.kinetic.Kinetic`, thread-safe, cheap enough for loop code, never throw into
robot code (problems are logged once instead), work before the server starts, and do nothing in competition mode. The
entry points:

```java
// Values (dashboard topics, "/"-separated names such as "Arm/Angle")
void put(String name, double v);                 // also units, booleans, text, enums, arrays, lists, maps, and JSON
KineticTopic topic(String name);                 // cached handle: units, label, description, role, group, min/max/step
KineticGroup group(String prefix);               // the whole value and input API under "prefix/"

// Field (topics under "Field/"; inches and radians)
void pose(String name, double xIn, double yIn, double headingRad);   // also with int tagsInView (the pose source)
void path(String name, double[] xyIn);           // [x0, y0, x1, y1, ...]; pathPoints(name, List<double[]>)
FieldDraw field(String name);                    // .circle .line .poly .rect .text .robot ... .send()
RoutePlan route(String name);                    // planned autonomous route ... .send(); progress with routeStep
void setFieldFrame(String frame);                // "pedro" (0..144 in, corner origin) or "ftc" (-72..72 in, center)
void setRobotSize(double widthIn, double lengthIn);  // both re-announce the Field/ topics already sent
// One topic in its own frame (wins over setFieldFrame; null follows it again):
//   pose(name, x, y, h[, tagsInView], String frame), path(name, xy, frame), pathPoints(name, list, frame),
//   field(name, frame), route(name, frame)

// Structured helpers (your names, Kinetic's roles): stage values, then send()
KineticOdometry odometry(String name);   KineticVision vision(String name);
KineticMechanism mechanism(String name); KineticDrive drive(String name);  // .type(KineticDrive.Type.TANK) once

// Inputs from the dashboard: the first call creates the writable topic; every call returns the current value
double number(String name, double def);          // also toggle, text, chooser, and button

// Tuning
void tunables(Class<?>... classes);              // fields may carry @KineticTunable (range, units, role, ...)
void addTunableListener(TunableListener l);      // (id, value) -> { ... }; Kinetic.TunableListener also works
KineticPidf pidf(String name, double kP, double kI, double kD, double kF);   // <name>/kP ... live gains

// Gamepad labels for the app's Controllers page: Kinetic.controls("Main TeleOp").driver("rb", "Intake").hold()
KineticControls controls(String name);       // driver/operator(control, action), press/hold/toggle/axis, initOnly, note

// Status, logs, cameras, and competition mode (see "Match rules" in docs/controllers.md)
void status(String text);   void log(String msg);   void notify(String level, String title, String body);
void camera(String name, String upstreamMjpegUrl);
void competitionMode(boolean on);
```

Adapters for the libraries teams already use are in `com.kinetic.adapt.KineticAdapters` (reflection only, and read only except `limelightHeading`; call
them after your own `update()`): `pedro(follower[, poseName, pathName])`, `roadRunner(poseSource[, poseVelocity,
poseName])`, `pinpoint(driver[, poseName])`, `otos(sensor[, poseName])`, `limelight(ll, name[, megaTag2])`, `limelightHeading(ll, yawDeg)`,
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

The FTC Competition Manual allows only the Driver Station on the robot's Wi-Fi network during matches and prohibits
third-party telemetry and streaming tools (the rules are quoted in
[Match rules](../docs/controllers.md#match-rules)). Kinetic is for practice, test days, and the pit. Competition mode
turns the server off completely: its port stays closed, every Kinetic call returns after one check (inputs return their
defaults), and telemetry is no longer captured. Turn it on with the Driver Station OpMode **Kinetic Competition Mode**
(group "Kinetic"; START switches it), the flag file `/sdcard/FIRST/kinetic.competition`, or
`Kinetic.competitionMode(true)`. The app's **Competition mode** switch (Settings > Network) keeps the laptop from
connecting, and turning it on while connected asks the robot to turn its server off too. Saved tunables still apply,
and log lines still reach the robot log. The gamepad monitor and `Kinetic.controls` publish nothing. See "At
competitions" in `docs/getting-started.md` for the steps before an event.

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

## HTTP endpoints (port 5810, or the fallback port)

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
| `/api/logs/robot/full` | The whole Robot Controller log (up to its last 32 MB; header `X-Kinetic-Truncated: 1` when cut) |
| `/api/logs/list` | The Robot Controller log, its older copies, and the match logs, as JSON (`name`, `size`, `modified`) |
| `/api/logs/file/<name>` | One file from that list (same 32 MB cap) |
| `/api/layout` | Dashboard layout stored on the robot |
| `/camera/<name>` | A registered camera's MJPEG stream: `/camera/limelight` while a Limelight 3A is configured (503 if it is unreachable), or a camera added with `Kinetic.camera` |

All responses carry `Access-Control-Allow-Origin: *`, so any page can read. A CORS preflight allows `PUT`, `DELETE`,
and `POST` only for the Kinetic app's own origins (the installed app, or a page on `localhost`, `127.0.0.1`, or
`[::1]`); every other origin gets `GET` and `HEAD` only, so a web page cannot write or delete the robot's files.

## Device Tester and hardware monitor

- **Kinetic Device Tester** (TeleOp, group "Kinetic") lets the dashboard drive single devices by name: motor power or
  velocity, servo position, and CR servo power. Device commands are rejected unless this OpMode is in INIT or running.
  It shows what it is doing in the Driver Station telemetry. Dead-man: a power or velocity command must be repeated
  (the dashboard does this while you hold the control); after 1 s without a command the device is set to 0. Stopping
  the OpMode sets every motor and CR servo to 0.
- **Tester guard.** While the tester runs, it stops everything when a hub's input is at or below 9 V on two readings
  in a row, a hub stops responding or resets, or there is no battery; and it stops and disables one motor that stays
  above the current limit for 0.3 s (8 A unless the app sets another, 0.1 to 15 A) or that the hub flags as stalled.
  The fault stays (topic `Tester/Fault`) until the app's **Clear**. It also publishes each motor's peak and average
  current (`Tester/<motor>/peakA`, `/meanA`) and the lowest hub input (`Tester/MinV`). When the OpMode stops, disabled
  motors are enabled again and each motor's current alert is put back.
- **Kinetic Drive Tuning** (TeleOp, group "Kinetic") runs the app's Drive Tuning tests while it is in INIT or running.
  Nothing moves until the app starts a test; every test stops when the app's heartbeat stops (250 ms), on STOP, at
  its time limit, or when the OpMode stops. No test runs in competition mode. See
  [`docs/drive-tuning.md`](../docs/drive-tuning.md).
- **Device Tester commands beyond power and position.** `velocity` runs a motor in RUN_USING_ENCODER at ticks per
  second (a later `power` puts RUN_WITHOUT_ENCODER back); `signCheck` runs one motor forward for 300 ms and sets
  `Tester/<motor>/SignCheck` to `ok`, `reversed`, `no encoder change`, or `current with no motion`; `pairNudge` runs two
  motors together for 300 ms and sets `Tester/Pair/Result`; `servoMin` and `servoMax` clamp a servo for the run, and
  `pwmLow`, `pwmHigh`, and `pwmEnable` set a servo's PWM range and turn its PWM off (limp) or on. Each stops on `stop`,
  a fault, competition mode, or the OpMode stopping. See `docs/protocol.md` (Device Tester) in the repository.
- **Kinetic Mechanism Tuning** (TeleOp, group "Kinetic") runs the Mechanisms page's tests (`SWEEP`, `JOG`, `NUDGE`,
  `HOLD_PROBE`, `RAMP`, `STEP`, `SETPOINT_RUN`, and `CHECKS`) while it is in INIT or running, under the same rules as
  Drive Tuning: nothing moves until the app starts a test, every test stops when the app's heartbeat stops (250 ms), and
  no test runs in competition mode. It restores each motor's run mode, direction, and zero-power behavior when a test
  ends. The hold probe's first run takes about 3 s longer than its repeats (it finds each breakaway twice for a steadier
  kS), and the Homing check waits for the same 3 to 10 s as the generated `home()` (sized from the travel).
- **Hardware monitor** (off by default; each read costs bus time) publishes `HW/<device>/power`, `/position`,
  `/velocity`, and `/current` (current only at 5 Hz or slower) for motors, `HW/<device>/position` for servos, and
  `HW/<device>/power` for CR servos, at 1 to 20 Hz. It also reads each hub (`HW/<hub>/inputV`, `minInputV`,
  `currentA`, and every fourth time `auxV`, `gpioA`, `i2cA`, `tempC`, `notResponding`, and `bulkMode`) at most twice a
  second, and publishes how long one pass takes (`Kinetic/MonitorMs`). The app can ask for the hub readings only.

## Virtual gamepad

The dashboard can act as gamepad 1 or 2 of the active OpMode (keyboard or a gamepad on the laptop). The state is copied
into `gamepad1`/`gamepad2` about 50 times per second while enabled. If no update arrives for 500 ms (laptop asleep,
Wi-Fi lost, or app closed), injection stops and that gamepad is zeroed once (when the OpMode is just changing, as soon as the next one has it). A real Driver Station gamepad that changes
state overwrites the injected one.

**Gamepad monitor.** The other way around, the app's Controllers page can read the real `gamepad1` and `gamepad2` of the
active OpMode (as the Driver Station sends them), with no team code. It is opt-in: the robot publishes
`Kinetic/Gamepad1`, `Kinetic/Gamepad2`, and their `Type` topics only while the page asks and keeps renewing the request
(it stops 5 s after the last renewal or when that laptop disconnects), never in competition mode. It samples on the
same gamepad thread, and it never calls the SDK's "was pressed" or "was released" getters, which clear a flag that team
code reads. See "The gamepad monitor" in [`docs/robot-api.md`](../docs/robot-api.md#the-gamepad-monitor).

## Simulator

Runs the same server on your laptop with fake OpModes, physics, telemetry, a fake Limelight stream, tunables, and
devices, so the desktop app can be tested without a robot. It plays a demo shooter robot for the 2026-27 BIOBUZZ season
(its demo OpModes, the `DemoConstants` tunables, a shooter, a Limelight, Pedro Pathing autos, and the Pedro field
frame). None of that is required on your robot. For one real team's integration, see
[Example: team 38063's robot](../docs/examples/team-38063.md).

```powershell
robot\sim\run-sim.ps1                       # Windows
robot/sim/run-sim.sh                        # macOS / Linux
robot\sim\run-sim.ps1 --port 5810 --source C:\path\to\TeamCode\src\main
robot\sim\run-sim.ps1 --demo-gamepad          # moving demo input for the Controllers page
robot\sim\run-sim.ps1 --port-busy             # 5810 answers 404, so the simulator starts on 5812
robot\sim\run-sim.ps1 --local-only            # only this computer can connect (the desktop app's button uses it)
robot\sim\run-sim.ps1 --coexist ftcDashboard,panels,nextFtc   # report these tools in hello.coexist
robot\sim\run-sim.ps1 --profile drive        # a mecanum drive with the "Kinetic Drive Tuning" OpMode
robot\sim\run-sim.ps1 --hubs 4 --faults all   # four hubs, every robot health fault on
robot\sim\run-sim.ps1 --interop-demo         # stand-ins for FTC Dashboard, Road Runner, FTCLib, and their commands
robot\sim\run-sim.ps1 --sim-camera           # the simulated camera decides which tags the Limelight sees
robot\sim\run-sim.ps1 --sim-camera --tag-layout app\src\field\tagLayouts\decode.json   # a season's tags, not the demo tags
robot\sim\run-sim.ps1 --no-fake-limelight    # no fake Limelight REST server
robot\sim\run-sim.ps1 --odometry-error typical   # Field/Robot errs like dead wheels and an IMU
robot\sim\run-sim.ps1 --physics-flywheel     # the flywheel on a motor plant with a game-piece load
robot\sim\run-sim.ps1 --headless --speed max # simulated time, as fast as the laptop runs
```

`--interop-demo` adds synthetic stand-ins for other FTC libraries, driven through Kinetic's real adapters, so the app shows
their values, drawings, gains, and command events with no robot. Each library is one optional part class in
`com.kinetic.sim.interop`, loaded by class name when the flag is on: a part that is not compiled in is skipped without an
error, and a part that fails to start or throws is logged once and left out while the simulator keeps running. The startup
line lists the parts that started. Without the flag nothing is loaded and every default topic stays as it was. The parts:
an FTC Dashboard-style packet and field drawing (`Dash/x`, `Dash/y`, `Dash/heading (deg)`, `Dash/lap`, and
`Field/Dash/Overlay`); a Road Runner trajectory (`Field/RoadRunner/Pose`, `RoadRunner/Error`, and `Field/RoadRunner/Target`);
a `PARAMS`-style constants object (the Tunables groups `DemoParams.PARAMS` and its nested groups, and
`DemoParams.Lift.kG` added with `Kinetic.tunableField`); an FTCLib-shaped flywheel and lift under `FTCLib/` whose gains
change the simulated mechanism when you edit them in the app; a command scheduler that cycles through commands
(`Commands/Running` and `Commands/Event`); and two FTCLib-shaped named commands (one in direct mode, one in proxy mode)
with the auto "Interop demo" that runs both from the "Kinetic Auto" OpMode, written once into the Auto Builder files and
never replaced. The Auto Builder shows both commands with an FTCLib badge. The flag also gives the Autonomous "Route
Chooser Auto" an `autoTransition` of "Driver TeleOp", so the OpMode runner shows "then TeleOp: Driver TeleOp". The
classes are written from scratch for the simulator: they copy nothing from the real libraries and use no team, robot, or
season names.

**Simulated camera.** The demo Limelight always publishes more than the basic Limelight values: through its vision handle it
sends the per-detection arrays under `Limelight/det/` (`id`, `x`, `y`, `z`, `yaw`, `pitch`, `roll`, and `margin`, in the
camera frame of the SDK's `ftcPose`: x right, y out of the lens, z up), `Limelight/stdDevs`, `Limelight/captureAgeMs`,
`Limelight/pipeline`, `Limelight/imageW` and `imageH`, and a second robot pose, `Field/Limelight MT1` (the MegaTag 1 pose,
role `visionPoseAlt`, noisier than `Field/Limelight`). The simulated camera is a pinhole model with a resolution, a field of
view, pixel noise, a frame rate, an exposure, a latency, a maximum range, and a minimum tag area. Its numbers are
estimates for a demo robot, not measurements. The flags and two extra topics:

- `--sim-camera`: the camera model decides which tags are seen. A tag counts when it is in front of the camera and in range,
  faces the camera (less than 65 degrees off its face), has every corner inside the image, and covers the minimum area. The
  Limelight's tag count, tag ids, and `valid` follow that. Without the flag the values above still publish, but only
  while the demo's own Limelight check reports a valid target.
- `--tag-layout FILE` (needs `--sim-camera`): replaces the demo tags with the tags of a tag layout file that have a field pose
  (`app/src/field/tagLayouts/*.json`: `biobuzz`, `centerstage`, `decode`, `intothedeep`, or `sample`), and the fake camera
  stream draws each tag the camera reports as an outline with its id. A tag without a field pose is skipped, and the startup
  line says how many were used. Without `--sim-camera` the simulator stops with a usage message.
- `--no-fake-limelight`: the fake Limelight is on by default. It is a small REST server on the laptop that answers what
  Kinetic's Limelight proxy at `/limelight/api` allows (`status`, `results`, `hwreport`, `pipeline-atindex`,
  `pipeline-switch`, and `capture-snapshot`) with three demo pipelines (the other seven slots have the
  Limelight's default name), so the app's Vision page Limelight card works with
  no robot. A pipeline switch shows as `Limelight/pipeline` on the next loop. With the flag, the card reports that the robot
  has no Limelight proxy.
- `Sim/odometryDrift` (a number in inches per minute, 0 to 60, default 0): makes the published odometry (`Field/Robot`) drift
  away from the true pose by about that much each minute, along a slowly wandering direction, so a pose estimate has
  something to correct. 0 turns it off and clears the drift.
- `Field/Truth` (a pose with no role, in the Pedro frame): the demo robot's true pose, without the drift. Compare it with
  `Field/Robot` and `Field/Limelight`.

**Odometry error.** `--odometry-error off|calibrated|typical|rough` (default `off`) makes `Field/Robot`, and the
odometry the simulator's pose estimator reads, the estimate of a two-pod dead-wheel localizer with an IMU heading
instead of the true pose. It models pod scale and offset errors, scrub, slip under hard acceleration, and encoder
counts, plus the IMU's scale error, bias, and noise, so the error grows with distance and turning, much as a real
robot's does, and hardly at all while the robot is parked. `calibrated` is a well-tuned robot and `rough` an untuned
one. The presets are estimates, not measurements from a robot. The startup line names the preset and its values.
`Field/Truth`, the true pose to compare with, is published only with `--sim-camera`. The model has its own random
numbers, seeded from `--seed`, so the same seed gives the same run and every other value is the same as without the
flag. A jump the robot could not drive in one step (more than 12 in or 1 rad, such as placing the robot or starting an
auto) snaps the estimate back to the true pose. `Sim/odometryDrift` still adds its drift on top. `Drive/HeadingDeg`,
`Robot/Velocity`, and the simulator's own auto routes still use the true pose. Record a run with the flag and
`--sim-camera` to try the recording viewer's [Vision fusion what-if](../docs/logs-replay.md#vision-fusion-what-if) on a
realistic error.

Then connect the desktop app to `localhost:5810`. `--fallback-port` (default 5812) is the port the simulator uses when
`--port` is in use; the startup line prints the port and the reason. `--port-busy` first holds `--port` with a stand-in
server that answers every request with 404, like another tool's server, to try the fallback and the app's port probe on
a laptop. `--coexist` takes comma-separated tool ids (`ftcDashboard`, `ftcDashboardLimelight`, `panels`,
`panelsLimelight`, `nextFtc`, `nextFtcCore`, `ivy`, `nextControl`, `nextFtcV2OpMode`, `ftclib`, `solverslib`, and
`pedroAutoTune`) and reports each in `hello.coexist` with the note "simulated". `--source` is the folder served as
`/api/source.zip` (a TeamCode module folder or its `src/main`). `--storage` (default `robot/sim/data`) holds the
simulator's `tunables.json`, `layout.json`, and robot log; run as a plain jar without it, the simulator uses the folder
in the environment variable `KINETIC_SIM_STORAGE`, which can hold any folder name. The simulated OpModes are the demo robot's; hold the right trigger of virtual gamepad 1
to spin up the shooter, press A to feed, and use the left stick to drive. Autonomous OpModes follow the route chosen in
the `Auto/Route` chooser and stop after 30 s.

**Robot health.** The simulated configuration has a Control Hub and an Expansion Hub; `--hubs` takes 1 to 4 (4 adds a
hub with a long name, for layout checks). The hubs report their address, firmware, serial number, and readings like a
real robot. The toggles `Sim/Fault/brownout`, `hubUnresponsive`, `overCurrent`, `oldFirmware`, and `hubWarning` (in the
app, or `--faults all` or a comma-separated list at start, after which the brownout repeats) add each fault, and the
number `Sim/Loop delay ms` slows the simulated loop, which calls `Kinetic.loop()`. `<storage>/FIRST/matchlogs` holds one
synthetic match log for the Logs & Recordings page.

**Profiles.** `--profile demo` (the default) is the demo robot. `--profile drive` adds the "Kinetic Drive Tuning"
OpMode on a simulated mecanum drive, so every Drive Tuning test runs end to end on the laptop; it reads
`--motor-catalog` (the run-sim scripts pass `app/shared/motorCatalog.json` when it exists). `--profile mechanisms` is
described below. `--seed` seeds every noise source (the demo keeps its fixed seed by default; the other profiles start
from 1).

**Headless and physics options.** `--headless` makes every timer read simulated time instead of the laptop's clock, so
a run with the same `--seed` gives the same output. `--speed S` sets how fast the main loop runs: `max` skips the pacing
sleep so the simulator runs as fast as the laptop can, and a number from 0.1 to 100 runs at that many times real time
(1 is the default); timers read simulated time whenever S is not 1. `--headless --speed max` together is the way to run
a long scripted session in seconds. `--physics-flywheel` puts the demo flywheel on a motor plant, from the motor
catalog, whose game pieces take energy from it on the simulated battery. `KineticMechanismControl` holds its speed with
the live gains `Kinetic.gains("Flywheel")` in RUN_WITHOUT_ENCODER (the simulator has no hub velocity loop, so the motor
stays stopped in any other run mode). It adds a hood servo named `hood`, which the demo's code sets from the range, and
the topics `Sim/Shooter/ExitSpeed` (the exit speed in meters per second of the last game piece launched) and
`Sim/Shooter/Hits` (game pieces since INIT that left at the shot table's speed with the hood set right). With
`--profile mechanisms` the launcher gets the same load, so a burst shows speed dips. All of it is synthetic physics, no
team's robot.

**Drive profile and the fake team projects.** `--profile drive` runs the same Drive Tuning engine as the robot's "Kinetic
Drive Tuning" OpMode (`KineticTestRunner.forDrive`) behind a simulated mecanum drive with known true values, a
motor model from the catalog, and the drive and power faults (the `simFault` command). Hand tests (the pushes, a hand
Spin for offsets, and the OTOS hand runs) need someone to move the robot: the sticks of gamepad 1 push it (left stick
moves, right stick turns), and with the toggle `Sim/Drive/Auto push` on (its default) a scripted push does it when the
sticks are idle. Drive Tuning's follower and rebuild steps need team code to build, so the run-sim scripts also compile
the synthetic classes under `robot/sim/test/com/kinetic/sim/fakes` (stand-ins shaped like each library's quickstart,
against Kinetic's own simple classes, with no team's real code). Three sub-folders are whole fake team projects:
`pedro3` (a Pedro Pathing 3 `Constants` with Foresight, drivetrain, and Pinpoint configs and `createFollower`), `pedro2`
(a Pedro Pathing 2.x `Constants` with builder chains for the follower and the mecanum drive, and its own `Follower`),
and `rr1` (a Road Runner 1.0 `MecanumDrive` with its nested `Params`, a Pinpoint localizer, and `TuningOpModes`). After a
`testRebuild` the simulator binds the fake follower and drive to the simulated drive, so Feedback tuning and the
validation runs through "your own follower" move the simulated robot. If the fakes are not compiled in, the rebuild
finds nothing to build and the Kinetic follower still works. The Drive Tuning tests (`DriveRigTest`,
`DriveFollowerPathsTest`, and `DriveLoopSimTest`) rebuild against these classes. The fake PIDF loops, Predictive braking,
and Centripetal runs have been tried in the simulator only; the Pedro Pathing 2.x library names and Pedro's AutoTune
bridge have not been tried on a robot.

**Mechanisms profile.** `--profile mechanisms` adds the "Kinetic Mechanism Tuning" OpMode on top of the demo robot
(and starts with three hubs, because it has more motors than two hubs have ports), so every Mechanisms page step runs
end to end on the laptop. Everything in it is synthetic physics, no team's robot:

| Plant | Devices | Notes |
|---|---|---|
| Lift | motors `liftLeft` and `liftRight` on one spool, limit switch `liftDown` | Constant gravity, hard stops, and slide friction that just beats gravity, so it holds in BRAKE. `liftRight` is mounted mirrored, so code that runs it REVERSE is right and the Check step can find a wrong one. The switch reads pressed near the bottom stop. |
| Arm | motor `arm` on a 2:1 chain | Cosine gravity, resting on its lower stop (-45 degrees from horizontal-forward) with an upper stop at 80 degrees. |
| Wrist | positional servo `wrist` | Holds 0.5 until the Device Tester sets its position. |
| Launcher | motor `launcher` | A flywheel plant. The demo's own `flywheel` is unchanged. With `--physics-flywheel` it also carries a game-piece load, so a burst shows speed dips. |
| Turret | motor `turret` through a 4:1 ring gear | A turntable on a slip ring: no end stops and no gravity, so it turns freely past one turn. |
| Any other motor | the demo's motors | A default roller plant, created the first time a mechanism test names the motor. Its readings replace the demo's only while Mechanism Tuning is active. |

While Mechanism Tuning is in INIT or running, the simulator's plants answer the tests with the same runner the robot
library uses. While any other TeleOp runs, it holds the lift and arm with `KineticMechanismControl` and the live
`Kinetic.gains("Lift")` and `Kinetic.gains("Arm")` gains (targets `Lift/Target in` and `Arm/Target deg`), so a gain
edit on the Mechanisms page shows in the plants. It also holds the turret at `Turret/Target deg` (degrees from facing
forward, any angle) with `KineticMechanismControl.continuous(360)` and the live `Kinetic.gains("Turret")` gains, so a
move always takes the shortest way around. The battery does not drain in this profile.

The app's `simFault` command turns on a fault flag (the app lists them; each has a plain-language description). The
mechanism flags are `reversedMotor`, `reversedEncoder`, `swappedMotors`, `followerReversed`,
`followerReversedNoEncoder`, `encoderDead`, `binding`, `backlash`, `beltSlip`, `batterySag`, `leftInRunUsingEncoder`,
`frictionlessFloat`, `velocityWrap`, and `feedJam`. `feedJam` is accepted but has no effect yet. `simDrag` holds the
lift or arm where the student drags it, as a hand would, so the Sweep card can be tried without a robot. The simulator
does not publish analog input voltages (the robot library does: `HW/<name>/voltage`, at most 5 times a second), so the
servo range finder's feedback readout has nothing to show there.

**Run-mode rule.** The plants model the rule the Mechanisms guide teaches: Kinetic's volt gains need
RUN_WITHOUT_ENCODER. With `leftInRunUsingEncoder` on, the mode recorded at the start of a test reads
RUN_USING_ENCODER, as if team code had left the motors there, and the Check step's run mode check reports it.

**Trying a test from the page.** Start the simulator with `--profile mechanisms`, connect the app, choose
**Mechanisms**, press **INIT Mechanism Tuning**, check **Robot on blocks / mechanism free to move**, and run any card.
Turn a fault on first to see how the step reports it.

`--demo-gamepad` (or the toggle `Sim/Demo gamepad` in the app) shows moving demo input on the Controllers page's Robot
source with no controller: gamepad 1 presses every button in turn (350 ms each), rolls both sticks around their edge,
and ramps both triggers, and gamepad 2 presses the face buttons in turn. The demo only feeds the gamepad monitor; the
simulated robot does not move. The sim's TeleOps also declare their controls with `Kinetic.controls()` (the map for
every OpMode without its own), so the Controllers page shows them as **From robot** while a TeleOp runs.

## Testkit

`robot/testkit` runs a team's mechanism code in plain JUnit on a laptop against the simulator's mechanism plants. It
builds `kinetic-testkit.jar`, which a template project keeps in `TeamCode/libs` (its `TeamCode/build.gradle` already
adds every jar there to the unit tests):

```powershell
robot\testkit\build-testkit.ps1                             # tests, then robot\sim\out\testkit\kinetic-testkit.jar
robot\testkit\build-testkit.ps1 -Out <project>\TeamCode\libs\kinetic-testkit.jar
```

The jar holds the mechanism plants (`ArmPlant`, `ElevatorPlant`, `SimpleMotorPlant`, `KvKaPlant`, `BatteryModel`,
`MotorModel` with the app's motor catalog) and `com.kinetic.testkit`. It needs the Kinetic library and the FTC SDK on
the classpath, which every Kinetic TeamCode project has.

- `KineticSimHardware`: SDK devices (`DcMotorEx`, `VoltageSensor`, `DigitalChannel`) as proxies over the plants, so a
  mechanism's hardware IO runs unchanged. Motors follow the simulator's run-mode rule. There is no `HardwareMap` (the
  SDK's needs the robot app); hand the devices to the mechanism's IO layer.
- `SteppedRunner`: one loop of team code, then one loop period of physics, with simulated time as Kinetic's clock.
  Tests use it through `SimTestRunner`, so a later simulator runner can replace it.
- `DutyClamp` and `FuseGauge`: opt-in, off unless attached. A duty clamp caps a motor's power and its change per
  second; a fuse gauge sums the heating of the current above a rating (A²·s) and cuts its motors when it trips. They
  have no default numbers: use your own, and label estimates as estimates.

The template's `ArmSimTest` is the worked example. `robot/sim`'s `PlantGoldenTest` and the app's `plantGolden.test.mjs`
share `app/tests/fixtures/plants/motor-golden.json`, so the app's motor math and the plants agree. After a catalog
change, run the simulator's tests once with `KINETIC_WRITE_GOLDEN=1` to rewrite it.

## Tests

```powershell
robot\test\run-tests.ps1
robot\sim\run-sim-tests.ps1                          # the simulator's tests (run-sim-tests.sh on macOS / Linux)
robot\sim\run-sim-tests.ps1 --fixtures <dir> --seed 1  # write synthetic known-answer fixtures instead
```

Compiles the library and tests with plain `javac` and runs them with JUnit 4 (JSON, WebSocket framing, tunables and
`@KineticTunable`, topic batching, the wire shape of every API call, allocation of cached handles, units, competition
mode, the adapters against fakes with the real method names, the Auto Builder runtime, an end-to-end WebSocket
session, and the server port with its fallback and `server.json`).

## Safety

- **The dashboard can drive a real robot.** INIT/START from the dashboard, the virtual gamepad, and the Device Tester
  move motors. Put the robot on blocks or keep a driver at the Driver Station, ready to press STOP. If that
  fails, turn off the robot's main power switch if you can reach it safely. Keep clear of a raised lift or arm: it can
  drop when the power goes off.
- **Kinetic's tests are built for one person.** They cap every motor at 0.6 by default
  (`Kinetic.tuning.maxPower` sets your own cap), stop on X, B, or BACK on either gamepad, and stop a stalled motor.
  `Kinetic.tuning.requireHold(true)` makes every powered test run only while the button is held in the app, and
  `KineticTestGuard` brings the same rules to your own test OpModes. See
  [Output cap and hold to run](../docs/robot-api.md#output-cap-and-hold-to-run) and
  [KineticTestGuard](../docs/robot-api.md#kinetictestguard).
- **Tuned values change robot behavior immediately**, including while an OpMode is running. Change one value at a time
  and keep clear of mechanisms.
- **Competition.** The FTC rules allow only the Driver Station on the robot's network during matches and prohibit
  third-party telemetry tools (see [Match rules](../docs/controllers.md#match-rules)): turn on competition mode before
  an event (see above), keep laptops off the robot's Wi-Fi during matches, and follow the current Competition Manual and
  the event staff. Saved tuned values stay active in competition mode, so revert them or copy them into the code before
  competing.
- **The server never crashes the Robot Controller app.** All Kinetic work runs on background threads; errors are
  caught and logged, a slow or disconnected laptop never blocks robot code, and if the port cannot be opened the robot
  keeps running without the dashboard.
