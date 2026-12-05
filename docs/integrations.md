# Robot web apps and tools

The **Robot Web Apps** page opens the robot's own web pages inside Kinetic (in tabs, with back, reload, and close) or in your browser. Each card shows whether the page answers right now.

| Page | Address | Use it for |
|---|---|---|
| Robot Controller console | `http://192.168.43.1:8080` | OnBot Java, Blocks, the robot's logs, Wi-Fi settings, and app updates. |
| FTC Dashboard | `http://192.168.43.1:8080/dash` | If your code also uses FTC Dashboard: its graphs, its camera view, and Road Runner's tuning OpModes. Works with or without the Kinetic library. |
| Panels | `http://192.168.43.1:8001` | If your code also uses Panels. |
| Pedro Pathing tuner | `http://192.168.43.1:10158` | If your code uses Pedro Pathing: its tuning procedures (Mecanum, Pinpoint, Foresight). It answers only while Pedro's AutoTune OpMode runs (ports 10158 and 12649). |
| Limelight (through the robot) | `http://192.168.43.1:5801` | If your robot has a Limelight 3A: pipelines, exposure, and AprilTag filters. Kinetic's robot library forwards it while the Limelight is in the active configuration, unless Panels' or FTC Dashboard's Limelight proxy serves it (see [Running alongside other tools](#running-alongside-other-tools)). With the Limelight plugged into the laptop instead: `http://172.29.0.1:5801` or `http://limelight.local:5801`. |
| Limelight camera stream | `http://192.168.43.1:5800` | If your robot has a Limelight 3A: the raw camera stream. |

The main list holds the Robot Controller console, the apps your project uses (Kinetic reads the Gradle files of the project folder for FTC Dashboard, Road Runner, Pedro Pathing, and Panels, and looks for a Limelight 3A on the robot), and any other app that answers. The rest wait, collapsed, under **Not found on this robot** with a neutral **Not running** badge; that is expected for apps your robot does not use. Kinetic keeps checking them, and one that starts answering moves up. FTC Dashboard is the exception: the Robot Controller answers at its address whether or not the code includes it, so it moves up only when the project names the library.

## Tools on this laptop

| Button | Opens |
|---|---|
| **Android Studio** | Your project folder in Android Studio. |
| **VS Code** | Your project folder in VS Code. |
| **REV Hardware Client 2** | REV's own app for firmware updates and hub settings. Kinetic looks for it in the usual install places on Windows, macOS, and Linux. The button reads **REV Hardware Client 2** when it finds REV Hardware Client 2, and **REV Hardware Client (legacy)** when it finds only the older version. With neither installed (or in a web browser), it reads **Download REV Hardware Client 2** and opens REV's download page. Close it before you deploy from Kinetic: both use adb (see [Deploy fails while REV Hardware Client is open](troubleshooting.md#deploy-fails-while-rev-hardware-client-is-open)). |
| **GitHub** | Your project's GitHub page (needs internet). |
| Documentation | FTC Docs and Game Manual 0, plus the Road Runner, FTC Dashboard, Pedro Pathing, and Limelight docs for what your robot uses. The others are under **More docs**. |

## Running alongside other tools

Kinetic can share the robot code with other dashboards and libraries. Each tool opens its own ports on the robot, and two tools cannot use the same port at once, so Kinetic stays out of the way where a clash would break the other tool. Kinetic finds these tools by their class names in your robot code, and it never changes their settings. The only setting of theirs it reads is whether Panels' LimelightProxy plugin is enabled. While Kinetic is connected, the **Running alongside** card on **Robot Web Apps** lists the tools it found.

| Tool | Ports on the robot | What Kinetic does | What you do |
|---|---|---|---|
| **Kinetic** | 5810, or 5812 when 5810 is taken or NextFTC's telemetry server is in the code. 5800 and 5801 (the Limelight forwarders) only while a Limelight 3A is in the active configuration. | — | Nothing. To use other ports, see [Kinetic shows port 5812](troubleshooting.md#kinetic-shows-port-5812). |
| **FTC Dashboard** | 8000, plus its page at `:8080/dash`. Version 0.6 also forwards the Limelight on 5800, 5801, 5805, and 5807. | Keeps its own Limelight forwarders. Whichever tool starts first serves the Limelight UI; the other one logs a warning and keeps running. | Use one Limelight UI address. Turn FTC Dashboard off [before an event](#before-an-event). |
| **Panels** | 8001 and 8002. Its LimelightProxy plugin uses 5800, 5801, 5805, and 5807. | Leaves 5800 and 5801 to Panels while the LimelightProxy plugin is enabled. | Turn Panels off [before an event](#before-an-event). |
| **NextFTC** (v2 telemetry) | 5810 | Starts on 5812 instead, so NextFTC's telemetry server gets 5810. | Nothing. |
| **NextFTC commands, NextControl, and Ivy** | None | Lists them. | Nothing. |
| **FTCLib and SolversLib** | None | Reads their motors with `Kinetic.motor` and drives them in Kinetic autos. | Nothing. |
| **Pedro Pathing AutoTune** | 10158 and 12649, only while its AutoTune OpMode runs | Lists it, and opens its page on **Robot Web Apps**. | Nothing. |
| **REV Hardware Client** | None (an app on the laptop) | Starts it from **Desktop tools**. Both use adb. | Close it before you deploy from Kinetic. |

The Robot Controller's own web server uses 8080 the whole time, and the Limelight 3A itself serves its stream on 5800 and its UI on 5801. Kinetic never moves its own server to ports 5800 to 5809 (the Limelight), 8000 (FTC Dashboard), 8001 or 8002 (Panels), or 8080.

None of this has been measured on a Control Hub yet. The Panels and NextFTC behavior below follows those tools' published source code and is not yet tested on a real robot. If something does not work, see [Troubleshooting](troubleshooting.md).

**FTC Dashboard.** Both run at the same time with no setup. Kinetic does not read FTC Dashboard's data by itself; if your code builds FTC Dashboard packets, `KineticAdapters.ftcDashboardPacket(packet)` also sends their values to Kinetic (see [Adapters for libraries you already use](robot-api.md#adapters-for-libraries-you-already-use)). FTC Dashboard 0.6 and Kinetic both forward the Limelight; whichever starts first serves it, so pick one address for the Limelight UI.

**Panels.** If Panels' LimelightProxy plugin cannot open its ports, Panels stops loading the rest of its plugins, so Kinetic does not open 5800 and 5801 while that plugin is enabled. The Limelight camera still shows in Kinetic, because Kinetic reads the camera through its own server (`/camera/limelight`). At start-up, Kinetic waits up to 10 seconds for Panels to start before it opens those two ports. If Kinetic cannot tell whether the plugin is on, it opens them after the wait and writes a warning in the robot log. With the plugin turned off in Panels' configuration, Kinetic forwards the Limelight as usual. If Panels' plugins do not load, see [Panels' plugins did not load](troubleshooting.md#panels-plugins-did-not-load).

**NextFTC.** NextFTC's telemetry server also uses port 5810. When it is in your robot code, Kinetic starts on 5812 and leaves 5810 to NextFTC, and the Kinetic app finds it on 5812 by itself. Kinetic never turns NextFTC's server on or off. NextFTC's command library and NextControl use no ports.

**FTCLib and SolversLib motors.** Pass an FTCLib or SolversLib motor to `Kinetic.motor("Name", motor)` like an SDK motor: Kinetic reads its power, position, and velocity, and a motor group shows its first motor (the leader). Kinetic autos can drive these motors too. For their documentation, see the [FTCLib](https://github.com/FTCLib/FTCLib) and [SolversLib](https://github.com/FTC-23511/SolversLib) repositories on GitHub.

**Pedro Pathing AutoTune.** Pedro's AutoTune pages answer on 10158 and 12649 only while its AutoTune OpMode runs, so the **Pedro Pathing tuner** on **Robot Web Apps** opens only then. No port is shared with Kinetic.

**REV Hardware Client.** Kinetic only starts it (see [Tools on this laptop](#tools-on-this-laptop)); it never updates firmware or changes hub settings itself. REV Hardware Client and Kinetic's deploy both use adb, so close the client before you deploy.

## Before an event

Kinetic is a practice, pit, and test-day tool. During matches, the FTC rules allow only the Driver Station on the robot's network, and they prohibit third-party telemetry tools, Kinetic included (see [Match rules](controllers.md#match-rules)). Before the event:

1. **Turn on Kinetic's competition mode.** On the Driver Station, INIT the OpMode **Kinetic Competition Mode** (group "Kinetic"), read the state it shows, and press START. Or create the flag file `/sdcard/FIRST/kinetic.competition`. Kinetic's server, its Limelight forwarders, and its camera view then stay off until you turn competition mode off again. Turn it on in the app too (**Settings > Network**). [At competitions](getting-started.md#at-competitions) has every step.
2. **Turn off FTC Dashboard** with its own switch, if your code uses it: see FTC Dashboard's [competition page](https://acmerobotics.github.io/ftc-dashboard/competition). Kinetic's competition mode does not turn it off.
3. **Turn off Panels** with its **Enable/Disable Panels** OpMode, if your code uses it. Kinetic's competition mode does not turn it off.
4. **Leave NextFTC's server the way your team set it.** Kinetic never changes NextFTC's settings, so check them yourself against the [Match rules](controllers.md#match-rules).
5. **Keep the laptop off the robot's Wi-Fi** during matches. Use the Driver Station for everything on the field.

After the event, run **Kinetic Competition Mode** again (or delete the flag file), and turn the other tools back on the same way you turned them off.
