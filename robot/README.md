# Kinetic robot library

Kinetic is a live dashboard for FTC robots. This folder holds the robot side: a small server that runs inside the Robot
Controller app (one port, 5810, for HTTP and WebSocket), a public `Kinetic` API for team code, FTC SDK glue that captures
telemetry and OpModes automatically, a laptop simulator, and tests.

```
robot/
  src/com/kinetic/Kinetic.java     public API (static methods)
  src/com/kinetic/core/...         pure Java: server, JSON, topics, tunables, telemetry, gamepad, logs
  src/com/kinetic/ftc/...          FTC SDK 12.0 glue (hooks, telemetry wrapper, OpModes, devices, Limelight, device tester)
  kinetic.gradle                   build snapshot (build.json + source.zip packaged as APK assets)
  sim/                             simulator (no robot needed)
  test/                            tests (plain javac/java + JUnit 4)
```

## Install into an FTC project

1. Copy `robot/src/com/kinetic` to `TeamCode/src/main/java/com/kinetic` (keep the folder structure: `com/kinetic/core`,
   `com/kinetic/ftc`).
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

Requirements: FTC SDK 12.0 (Java 8 language level, minSdk 24). The library uses only `java.*` plus the SDK.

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
- **Robot topics.** `Robot/Battery` (lowest voltage sensor, volts, every second), `Robot/OpMode`, and `Robot/OpModeState`.
- **Devices.** The active configuration's devices (name, type, class, connection, and port).
- **Build and source.** Which commit is running, whether it had uncommitted changes, and the source code itself.
- **Limelight.** The camera stream at `/camera/limelight`, and the Limelight web UI at `http://192.168.43.1:5801`
  (ports 5800 and 5801 are forwarded to the Limelight at `172.29.0.1`).

## API

All methods are static on `com.kinetic.Kinetic`, thread-safe, cheap enough for loop code, and never throw into robot
code (problems are logged instead).

```java
// Values (dashboard topics, "/"-separated names such as "Shooter/Velocity")
void put(String name, double v);
void put(String name, boolean v);
void put(String name, String v);
void put(String name, double[] v);
void put(String name, String[] v);
void putJson(String name, String json);          // must be valid JSON

// Field (topics under "Field/")
void pose(String name, double xIn, double yIn, double headingRad);   // "Field/<name>", kind pose
void path(String name, double[] xyIn);                                // [x0, y0, x1, y1, ...], kind path
void pathPoints(String name, List<double[]> xyPoints);                // same as path(), from {x, y} pairs
FieldDraw field(String name);   // .circle(x, y, r, color) .line(pts, color) .poly(pts, color, fill)
                                // .rect(x, y, w, h, color) .text(x, y, text, color)
                                // .robot(x, y, h, w, l, color) .send()
void setFieldFrame(String frame);   // "pedro" (default, 0..144 in) or "ftc" (-72..72 in, origin at center)

// Inputs from the dashboard: the first call creates the writable topic; every call returns the current value
double  number(String name, double def);
boolean toggle(String name, boolean def);
String  text(String name, String def);
String  chooser(String name, String[] options, String def);
boolean button(String name);    // true once per dashboard press, then the topic resets to false

// Tunables
void tunables(Class<?>... classes);
void addTunableListener(TunableListener l);   // (id, value) -> { ... }; Kinetic.TunableListener also works

// Misc
void log(String msg);
void log(String level, String src, String msg);   // level: debug, info, warn, or error
void notify(String level, String title, String body);   // toast notification on the dashboard
void selectTab(String tabName);                         // switch the dashboard to that tab
boolean isDashboardConnected();
void camera(String name, String upstreamMjpegUrl);      // proxied at /camera/<lowercase name>
static volatile String limelightHost = "172.29.0.1";   // change before the server starts if needed
```

Example:

```java
Kinetic.put("Shooter/VelocityTps", flywheel.getVelocity());
Kinetic.pose("Robot", pose.getX(), pose.getY(), pose.getHeading());
String route = Kinetic.chooser("Auto/Route", new String[]{"Near", "Far", "Park"}, "Near");
if (Kinetic.button("Shooter/Record row")) recordRow();
Kinetic.field("Plan").poly(hive, "#f5c542", "rgba(245,197,66,0.2)").circle(x, y, 3, "red").send();
```

Two-way inputs: `put()` on a topic created by `number()`, `toggle()`, `text()`, or `chooser()` keeps it writable (and keeps
the chooser's options) and only changes the value, so a robot-side menu and the dashboard can both change it; the next
`number()`/`chooser()` call returns whichever changed last.

## Tunables

- `Kinetic.tunables(MyConstants.class)` lists every `public static` field of the class and of its nested classes, at any
  depth. Supported types: `double`, `float`, `int`, `long`, `short`, `byte`, `boolean`, `char`, `String`, enums,
  `double[]`, `float[]`, `int[]`, `long[]`, `boolean[]`, `String[]`, `double[][]`, and `int[][]`.
- Groups are named after the class relative to the registered class, for example `MyConstants.Shooter`; ids are
  `MyConstants.Shooter.KP`.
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
| `/camera/limelight` | Limelight MJPEG stream (503 if the Limelight is unreachable) |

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
devices, so the desktop app can be tested without a robot.

```powershell
robot\sim\run-sim.ps1                       # Windows
robot/sim/run-sim.sh                        # macOS / Linux
robot\sim\run-sim.ps1 --port 5810 --source C:\path\to\TeamCode\src\main
```

Then connect the desktop app to `localhost:5810`. `--source` is the folder served as `/api/source.zip` (a TeamCode
module folder or its `src/main`). `--storage` (default `robot/sim/data`) holds the simulator's `tunables.json`,
`layout.json`, and robot log. The simulated OpModes mirror the team's list; hold the right trigger of virtual gamepad 1
to spin up the shooter, press A to feed, and use the left stick to drive. Autonomous OpModes follow the route chosen in
the `Auto/Route` chooser and stop after 30 s.

## Tests

```powershell
robot\test\run-tests.ps1
```

Compiles the library and tests with plain `javac` and runs them with JUnit 4 (JSON, WebSocket framing, tunables, topic
batching, and an end-to-end WebSocket session).

## Safety

- **The dashboard can drive a real robot.** INIT/START from the dashboard, the virtual gamepad, and the device tester
  move motors. Put the robot on blocks or keep a driver at the Driver Station, ready to press STOP. The Driver Station
  STOP button always works.
- **Tuned values change robot behavior immediately**, including while an OpMode is running. Change one value at a time
  and keep clear of mechanisms.
- **Competition.** Follow the current game manual. Matches must be controlled only from the Driver Station; do not use
  laptop control (virtual gamepad, OpMode buttons, device tester, or live tuning) during a match, and remove or disable
  Kinetic at events where the rules or the field staff require it. Saved tuned values remain active at events, so revert
  them or copy them into the code before competing.
- **The server never crashes the Robot Controller app.** All Kinetic work runs on background threads; errors are
  caught and logged, a slow or disconnected laptop never blocks robot code, and if the port cannot be opened the robot
  keeps running without the dashboard.
