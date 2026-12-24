# Robot Web Apps

The **Robot Web Apps** page opens the robot's own web pages inside Kinetic (in tabs, with back, reload, and close) or in your browser. Each card shows whether the page answers right now. Kinetic checks again every 20 seconds, keeping each card's last answer until the new one arrives.

| Page | Address | Use it for |
|---|---|---|
| Robot Controller console | `http://192.168.43.1:8080` | OnBot Java, Blocks, the robot's logs, Wi-Fi settings, and app updates. |
| FTC Dashboard | `http://192.168.43.1:8080/dash` | If your code also uses FTC Dashboard: its graphs, its camera view, and Road Runner's tuning OpModes. Works with or without the Kinetic library. |
| Panels | `http://192.168.43.1:8001` | If your code also uses Panels. |
| Pedro Pathing tuner | `http://192.168.43.1:10158` | If your code uses Pedro Pathing: its tuning procedures (Mecanum, Pinpoint, Foresight). Its pages answer on ports 10158 and 12649 from when the Robot Controller app starts. |
| Limelight (through the robot) | `http://192.168.43.1:5801` | If your robot has a Limelight 3A: pipelines, exposure, and AprilTag filters. Kinetic's robot library forwards it while the Limelight is in the active configuration, unless Panels' or FTC Dashboard's Limelight proxy serves it (see [Running alongside other tools](#running-alongside-other-tools)). With the Limelight plugged into the laptop instead: `http://172.29.0.1:5801` or `http://limelight.local:5801`. The **Vision** page's Limelight card also reads the Limelight's status, pipelines, and results through the robot, with a short allow-list of requests (see [Limelight REST proxy](protocol.md#limelight-rest-proxy)); it needs no extra setup. |
| Limelight camera stream | `http://192.168.43.1:5800` | If your robot has a Limelight 3A: the raw camera stream. The Camera widget and the Vision page's Cameras card show it through the robot instead (`/camera/limelight`). View a camera in one tool at a time (see [Cameras](#cameras)). |

The main list holds the Robot Controller console, the apps your project uses (Kinetic reads the Gradle files of the project folder for FTC Dashboard, Road Runner, Pedro Pathing, and Panels, and looks for a Limelight 3A on the robot), and any other app that answers. The rest wait, collapsed, under **Not found on this robot** with a neutral **Not running** badge; that is expected for apps your robot does not use. Kinetic keeps checking them, and one that starts answering moves up. FTC Dashboard is the exception: the Robot Controller answers at its address whether or not the code includes it, so it moves up only when the project names the library.

In a web browser, robot pages open in the browser's own tabs, so the page has no **Apps** and **Open tabs** switch. A browser that reaches Kinetic through the desktop app's USB connection cannot reach the other robot pages, because only the desktop app forwards their ports; the page says so in one line instead of a warning. Open them in the desktop app, or join the robot Wi-Fi.

Inside Kinetic, a robot page cannot use the camera, microphone, location, notifications, full screen, or USB devices, or read the clipboard, and its links cannot open other programs. Its **Copy** buttons work after a click, and selecting text and pressing Ctrl+C (⌘C on a Mac) copies it too. For full screen, press **Browser** above the page to open it in your web browser.

When a robot page shows a message or asks a question, it appears over that page, and the page waits for **OK** or **Cancel**. Everything else in Kinetic goes on working, so **STOP** and **Esc** still stop the robot; **Esc** also answers the message with Cancel while the message has the focus. When a page keeps sending messages, **Stop messages from this page** silences it until you reload it: its questions are then answered with Cancel. A page that asks for typed text in a message box (`prompt`) gets an error instead: open it with **Browser**.

## Tools and docs

| Button | Opens |
|---|---|
| **Android Studio** | Your project folder in Android Studio. |
| **VS Code** | Your project folder in VS Code. |
| **REV Hardware Client 2** | REV's own app for firmware updates and hub settings. Kinetic looks for it in the usual install places on Windows, macOS, and Linux. The button reads **REV Hardware Client 2** when it finds REV Hardware Client 2, and **REV Hardware Client (legacy)** when it finds only the older version. With neither installed (or in a web browser), it reads **Download REV Hardware Client 2** and opens REV's download page. Close it before you deploy from Kinetic: both use adb (see [Deploy fails while REV Hardware Client is open](troubleshooting.md#deploy-fails-while-rev-hardware-client-is-open)). |
| **GitHub** | Your project's GitHub page (needs internet). |
| Documentation | FTC Docs and Game Manual 0, plus the Road Runner, FTC Dashboard, Pedro Pathing, and Limelight docs for what your robot uses. The others are under **More docs**. |

## Running alongside other tools

Kinetic can share the robot code with other dashboards and libraries. Each tool opens its own ports on the robot, and two tools cannot use the same port at once, so Kinetic stays out of the way where a clash would break the other tool. Kinetic finds these tools by their class names in your robot code, and it never changes their settings. The only setting of theirs it reads is whether Panels' LimelightProxy plugin is enabled. While Kinetic is connected, the **Running alongside** card on **Robot Web Apps** lists the tools it found. When none of them needs anything from you, the card leaves out its **What to do** column and says so under the table.

| Tool | Ports on the robot | What Kinetic does | What you do |
|---|---|---|---|
| **Kinetic** | 5810, or 5812 when 5810 is taken or NextFTC's telemetry server is in the code. 5800 and 5801 (the Limelight forwarders) only while a Limelight 3A is in the active configuration. | — | Nothing. To use other ports, see [Kinetic shows port 5812](troubleshooting.md#kinetic-shows-port-5812). |
| **FTC Dashboard** | 8000, plus its page at `:8080/dash`. Version 0.6 also forwards the Limelight on 5800, 5801, 5805, and 5807. | Keeps its own Limelight forwarders. Whichever tool starts first serves the Limelight UI; the other one logs a warning and keeps running. | Use one Limelight UI address. Turn FTC Dashboard off [before an event](#before-an-event). |
| **Panels** | 8001 and 8002. Its LimelightProxy plugin uses 5800, 5801, 5805, and 5807. | Leaves 5800 and 5801 to Panels while the LimelightProxy plugin is enabled. | Turn Panels off [before an event](#before-an-event). |
| **NextFTC** (v2 telemetry) | 5810 | Starts on 5812 instead, so NextFTC's telemetry server gets 5810. | Nothing. |
| **NextFTC commands, NextControl, and Ivy** | None | Lists them. | Nothing. |
| **FTCLib and SolversLib** | None | Reads their motors with `Kinetic.motor`, shows their controllers, odometry, and command scheduler with `KineticFtcLib`, and runs their commands in Kinetic autos. | Nothing, or one line per loop (see [FTCLib and SolversLib](#ftclib-and-solverslib)). |
| **Pedro Pathing AutoTune** | 10158 and 12649, while the Robot Controller app runs | Lists it, and opens its page on **Robot Web Apps**. | Nothing. |
| **REV Hardware Client** | None (an app on the laptop) | Starts it from **Desktop tools**. Both use adb. | Close it before you deploy from Kinetic. |

The Robot Controller's own web server uses 8080 the whole time, and the Limelight 3A itself serves its stream on 5800 and its UI on 5801. Kinetic never moves its own server to ports 5800 to 5809 (the Limelight), 8000 (FTC Dashboard), 8001 or 8002 (Panels), or 8080.

None of this has been measured on a Control Hub yet. The Panels and NextFTC behavior below follows those tools' published source code and is not yet tested on a real robot. If something does not work, see [Troubleshooting](troubleshooting.md).

**FTC Dashboard.** Both run at the same time with no setup. Kinetic does not read FTC Dashboard's data by itself; if your code builds FTC Dashboard packets, `KineticAdapters.ftcDashboardPacket(packet)` also sends their values and their field drawing to Kinetic (see [Connecting other libraries](#connecting-other-libraries)). FTC Dashboard 0.6 and Kinetic both forward the Limelight; whichever starts first serves it, so pick one address for the Limelight UI.

**Panels.** If Panels' LimelightProxy plugin cannot open its ports, Panels stops loading the rest of its plugins, so Kinetic does not open 5800 and 5801 while that plugin is enabled. The Limelight camera still shows in Kinetic, because Kinetic reads the camera through its own server (`/camera/limelight`). At start-up, Kinetic waits up to 10 seconds for Panels to start before it opens those two ports. If Kinetic cannot tell whether the plugin is on, it opens them after the wait and writes a warning in the robot log. With the plugin turned off in Panels' configuration, Kinetic forwards the Limelight as usual. If Panels' plugins do not load, see [Panels' plugins did not load](troubleshooting.md#panels-plugins-did-not-load).

**NextFTC.** NextFTC's telemetry server also uses port 5810. When it is in your robot code, Kinetic starts on 5812 and leaves 5810 to NextFTC, and the Kinetic app finds it on 5812 by itself. Kinetic never turns NextFTC's server on or off. NextFTC's command library and NextControl use no ports.

**FTCLib and SolversLib motors.** Pass an FTCLib or SolversLib motor to `Kinetic.motor("Name", motor)` like an SDK motor: Kinetic reads its power, position, and velocity, and a motor group shows its first motor (the leader). Kinetic autos can drive these motors too. For their documentation, see the [FTCLib](https://github.com/FTCLib/FTCLib) and [SolversLib](https://github.com/FTC-23511/SolversLib) repositories on GitHub.

**Pedro Pathing AutoTune.** Pedro's tuning library starts its AutoTune pages on 10158 and 12649 when the Robot Controller app starts, so the **Pedro Pathing tuner** on **Robot Web Apps** answers whenever the robot app runs, with or without an OpMode. No port is shared with Kinetic.

**REV Hardware Client.** Kinetic only starts it (see [Tools and docs](#tools-and-docs)); it never updates firmware or changes hub settings itself. REV Hardware Client and Kinetic's deploy both use adb, so close the client before you deploy.

## Connecting other libraries

If your code already uses another library, add one line and Kinetic shows what it has. Every call below uses reflection only (Kinetic builds with or without the other library), never throws into your robot code, and does nothing in competition mode. Kinetic reads the other library's objects, and writes back only a value you change in the app (a gain or a tunable). The full signatures and Java 8 examples are in the [Robot API](robot-api.md#adapters-for-libraries-you-already-use).

None of the parts below has been tested on a Control Hub yet. Where a name or a behavior depends on the other library's own code and is not confirmed, this page says **not yet hub-tested** or **unverified**.

### FTC Dashboard

Moving from it? See [Coming from FTC Dashboard or Panels](coming-from-dashboard-or-panels.md).

- **Packets and drawings.** Add `KineticAdapters.ftcDashboardPacket(packet)` next to `sendTelemetryPacket(packet)`. Each key shows as a topic, and what your code draws on `packet.fieldOverlay()` shows on the Field widget as an **FTC Dashboard drawing** layer that you can turn off in the **Overlays** tool.
- **`@Config` classes as tunables.** Call `Kinetic.tunablesFromAnnotations()` once at init. One background scan finds every `@Config` class in your app, skips a class that also has `@Disabled`, and lists the fields on the **Tunables** page with an **FTC Dashboard @Config** badge. Whether the scan finds the classes on Robot Controller SDK 11 and 12 is **not yet hub-tested**.
- **The last change wins.** FTC Dashboard and Kinetic can both change the same value, and nothing arbitrates between them. Tune in one tool at a time.

### Road Runner and Pedro Pathing

- **Road Runner 1.0.** Call `KineticAdapters.roadRunnerPacket(packet, "Drive")` after your action's `run(packet)`. The Field widget shows the pose, and a dashed **Target** outline with a pose error row while a trajectory runs.
- **Pedro Pathing.** `KineticAdapters.pedro(follower)` also shows the point the follower is driving toward as a dashed **Target** outline while it has a path.
- **Constants objects.** A `PARAMS`-style object (as in a Road Runner drive class) is tunable too: `Kinetic.tunables(MyDrive.class)` walks it as a nested group.

### Panels

Moving from it? See [Coming from FTC Dashboard or Panels](coming-from-dashboard-or-panels.md).

Call `KineticPanels.configurables()` from `init` (not from a hook), after Panels has started. Panels' `@Configurable` fields show on the **Tunables** page with a **Panels @Configurable** badge, and Kinetic asks Panels to re-read a class after Kinetic changes one of its fields. This is **not yet hub-tested**: Panels' member names and the time its search finishes are still to be confirmed. The last change wins here too, so tune in one tool at a time. A number you graph in Panels (a `name: number` telemetry line) also shows in Kinetic as `Telemetry/<name>`.

### FTCLib and SolversLib

`KineticFtcLib` shows your `MotorEx` (with its gains), your PID controllers (with their gains), your odometry, and your command scheduler. Call these every loop:

- `ftclibMotor("Flywheel", flywheel)` and `pidController("Lift", liftPid)` publish their values and make their gains editable in the app. An edit lasts until the robot app restarts, so type the tuned values into your code to keep them.
- `ftclib(odometry, "Robot", "in")` draws the pose on the Field widget.
- `commandScheduler(scheduler)` shows `Commands/Running` and `Commands/Event`. Call it every loop, **after** `scheduler.run()`, because a run that ends resets the scheduler and the next one is a new instance. When several events happen in one loop, `Commands/Event` shows only the last. A command that was already running before your first call shows from its next `execute`. SolversLib's `getScheduledCommands()` name is **unverified**; without it Kinetic builds the running list from events, as for FTCLib.

### Commands from other libraries

Commands from FTCLib, SolversLib, NextFTC 1, and Pedro Pathing's Ivy run in Kinetic autos. You choose how:

- **Direct mode** (`KineticNamedCommands.registerForeign`): Kinetic calls the command's own lifecycle and never touches the other library's scheduler. Use it for commands inside Kinetic groups.
- **Proxy mode** (`KineticNamedCommands.registerForeignScheduled`): Kinetic calls `schedule()` and waits for the command to stop, so your scheduler must run every loop. Use it where your scheduler runs the command.

Register a supplier (an object with `get()`) to get a fresh command on every run. The Auto Builder shows an **FTCLib**, **SolversLib**, **Ivy**, or **NextFTC 1** badge next to each name that comes from another library. `KineticCommands.foreign`, `foreignScheduled`, `fromIvy`, `toIvy`, and `fromNextFtcV1` do the same inside your own code. Ivy's API is **unverified**: Kinetic reads it by member name from its published source.

### NextFTC

`KineticNextFtc` is **experimental and not yet hub-tested**: NextFTC v2 is before 1.0, so the names Kinetic looks up in it may change.

- `KineticNextFtc.telemetry()` shows NextFTC's telemetry keys as `Telemetry/<key>` topics. A key that NextFTC and a `name: number` line both write shares one topic, and the last write wins.
- `KineticNextFtc.hook(sources...)` is a NextFTC OpMode hook that does the same, and also publishes a Pedro `Follower`, a Pinpoint, an OTOS, or a Limelight 3A each loop. `KineticNextFtc.hook()` takes no sources.
- `KineticNextFtc.present()` says whether NextFTC is in the app.

It does nothing in competition mode, and Kinetic changes no NextFTC setting (see [Before an event](#before-an-event)).

### Cameras

View a camera in one tool at a time: if FTC Dashboard and Kinetic both show the same camera, the picture can freeze in one or both.

## Before an event

Kinetic is a practice, pit, and test-day tool. During matches, the FTC rules allow only the Driver Station on the robot's network, and they prohibit third-party telemetry tools, Kinetic included (see [Match rules](controllers.md#match-rules)). Before the event:

1. **Turn on Kinetic's competition mode.** On the Driver Station, INIT the OpMode **Kinetic Competition Mode** (group "Kinetic"), read the state it shows, and press START. Or create the flag file `/sdcard/FIRST/kinetic.competition`. Kinetic's server, its Limelight forwarders, and its camera view then stay off until you turn competition mode off again. Turn it on in the app too (**Settings > Network**). [At competitions](getting-started.md#at-competitions) has every step.
2. **Turn off FTC Dashboard** with its own switch, if your code uses it: see FTC Dashboard's [competition page](https://acmerobotics.github.io/ftc-dashboard/competition). Kinetic's competition mode does not turn it off.
3. **Turn off Panels** with its **Enable/Disable Panels** OpMode, if your code uses it. Kinetic's competition mode does not turn it off.
4. **Leave NextFTC's server the way your team set it.** Kinetic never changes NextFTC's settings, so check them yourself against the [Match rules](controllers.md#match-rules).
5. **Keep the laptop off the robot's Wi-Fi** during matches. Use the Driver Station for everything on the field.

After the event, run **Kinetic Competition Mode** again (or delete the flag file), and turn the other tools back on the same way you turned them off.
