<img src="docs/assets/kinetic-icon.svg" width="64" height="64" alt="Kinetic logo">

# Kinetic: a real-time FTC robot dashboard

Kinetic is a laptop app for FTC teams. It borrows good ideas from FRC's [Elastic](https://frc-elastic.gitbook.io/docs) dashboard (cards you drag and resize, tabs per match phase, layouts stored on the robot) and builds them around FTC: OpModes, INIT / START / STOP, the Driver Station's telemetry, and the Control Hub. The Driver Station stays the emergency stop: keep it in someone's hands whenever the robot can move. Connect to the robot's Wi-Fi and see on a big screen what the small Driver Station cannot show: live telemetry and graphs, green/red indicators, the 2D field with odometry, the robot's camera, a live match timer, OpMode control, a laptop gamepad, a controller tester with printable button labels, live tuning that writes back into your code, log recording and replay, a test-day checklist runner, and code deploys over Wi-Fi or USB.

It needs only the robot's Wi-Fi: no internet, no Android Studio window, no redeploy to change a constant.

Kinetic is for any FTC robot. Telemetry, OpMode control, tuning, and the Device Tester work with any code once the small robot library is in it. Mechanism tools are optional extras for robots that use them: Limelight 3A forwarding, Pedro Pathing's tuner, a shooter's shot table and flywheel tuner, and planned autonomous routes. Road Runner, FTC Dashboard, and Panels keep working next to it.

## What is in this repository

| Folder | What it is |
|---|---|
| [`app/`](app/) | The desktop app (Electron, React, and TypeScript). |
| [`robot/`](robot/) | The robot library (plain Java, drop into any FTC project's TeamCode), `kinetic.gradle`, a simulator, and tests. |
| [`docs/`](docs/) | The user guide (also shown on the app's Help page). Start with [`docs/README.md`](docs/README.md). |

## Quick start

1. Download Kinetic from the [latest release](https://github.com/XrxcGH/Kinetic-Dashboard/releases/latest) (or build the app, see below):
   - **Windows** (64-bit, Windows 10 or later): run the installer, **Kinetic-x.y.z-setup.exe**. It is not code-signed yet, so Windows SmartScreen may warn the first time: choose **More info**, then **Run anyway**.
   - **Mac** (Apple Silicon or Intel, macOS 13 or later): open **Kinetic-x.y.z-mac.dmg** and drag Kinetic onto **Applications**. The Mac version is not signed by Apple yet, so the first open shows a warning: on macOS 15 and later, press **Open Anyway** in **System Settings > Privacy & Security**; on older macOS, Control-click Kinetic and choose **Open**. See [Install on a Mac](docs/getting-started.md#install-on-a-mac).
2. Add the robot library to your code: **Code & Deploy > Install Kinetic into this project** (or see [`docs/robot-setup.md`](docs/robot-setup.md)). No robot code yet? **Code & Deploy > Template > New project…** makes a project with Kinetic already in it. This needs an Android Studio project; OnBot Java and Blocks teams, see [OnBot Java and Blocks](docs/robot-setup.md#onbot-java-and-blocks).
3. Build once while the laptop has internet: **Code & Deploy > Build**. The first build downloads parts, and the robot's Wi-Fi has no internet.
4. Join the robot's Wi-Fi, or plug the Control Hub in with a USB cable. Then press **Code & Deploy > Deploy > Install last build**.
5. Kinetic connects to `192.168.43.1` by itself.

Without the library, the robot web apps, builds and deploys, Test Day, and replaying recordings still work: see [Without the Kinetic library](docs/getting-started.md#without-the-kinetic-library).

No robot? On the **Dashboard**, choose **I have no robot** on the setup card, then press **Start the simulator**. It is also in **Settings > Network**. It is part of the desktop app and needs Java on the laptop (see [Try it without a robot](docs/getting-started.md#5-try-it-without-a-robot)). It plays a demo robot for the 2026-27 season, with a shooter, a Limelight, and Pedro Pathing autos; your robot needs none of those.

## Build the app

```powershell
cd app
npm install
npm run dev        # run from source with hot reload
npm run web        # the same in a web browser, for work on the source (no project folder, USB, or builds)
npm run dist       # Windows installer (Kinetic-x.y.z-setup.exe) in app/release/
npm run dist:mac   # on a Mac: Kinetic-x.y.z-mac.dmg and .zip (Apple Silicon and Intel) in app/release/
```

The installer is the only Windows build, and the universal DMG is the Mac build. Every release ships both: pushing a version tag runs [`.github/workflows/release.yml`](.github/workflows/release.yml), which builds them, starts each packaged app once, and puts them in a draft release. Mac builds are signed ad-hoc until the repository has an Apple Developer ID certificate; with the secrets listed at the top of that file, they are signed and notarized. Installed copies update themselves from [GitHub Releases](https://github.com/XrxcGH/Kinetic-Dashboard/releases): when a new release is published, Kinetic downloads it in the background and asks to restart. Mac builds that are not signed by Apple show the new version and a download link instead (see [Updates on a Mac](docs/settings.md#updates-on-a-mac)).

## Features at a glance

| Area | Features |
|---|---|
| Dashboard | Tabs of cards you drag by the title bar and resize from any edge or corner; default Setup, Autonomous, TeleOp, Testing, and Tuning tabs whose cards find your robot's data by role, with **Show me how** for anything missing; the Dashboard's items in the File, Edit, View, and Help menus; a hideable side panel with Topics (drag a robot value onto the grid) and a Cards gallery; Lock layout; adjustable grid size; list layouts; copy and paste; undo and redo; automatic tab switching for Setup, Autonomous, TeleOp, and Testing; layouts saved on the laptop, in a file, or on the robot. |
| App | Kinetic's own title bar with File, Edit, View, Robot, and Help menus (or the standard Windows title bar), a competition mode that keeps the laptop off the robot during events, a window that fits beside the FTC Driver Station, dark and light modes, the Iris and Graphite themes, a team color for title bars and the tab strip, adjustable corner radius and UI scale, a connection bar with the robot, OpMode, latency, and battery, a status bar with the connection and your team number, and a remembered window position. |
| Cards | Text, large text, number, boolean box, readouts, graph, gauge, gyro, number bar, voltage, slider, toggle, chooser, button, robot inputs, match timer, telemetry, log, battery, robot status, mechanisms, robot speed, field, camera, PID tuner, tunables, mecanum drive, odometry, hardware monitor, alerts, and more; for robots that have them, Limelight, shot table, trajectory, and flywheel tuner. Cards find their data by role, so your own topic names work. A card whose topic is missing says so and offers to choose another. |
| Robot control | OpMode INIT / START / STOP, a laptop gamepad (physical, on-screen, or keyboard), and the Device Tester for every motor and servo. |
| Controllers | Xbox, PlayStation, Logitech F310, Switch Pro, and generic controller diagrams that light up as you press; a button checklist and stick drift check, on the laptop or through the Driver Station to the robot; labels for what each button does (typed, declared in robot code with `Kinetic.controls`, or suggested from your code); labels shared in the project for Git. |
| PNG export | A printable controller sheet with your labels, and route sheets of the field with an auto's path and numbered steps, one at a time or every auto at once, with your team number and team color. |
| Tuning | Live constants of any type, with labels, units, and ranges from `@KineticTunable`, saved on the robot, listed in a snapshot, and written back into the Java source with a before/after preview. |
| Testing | A Markdown checklist runner with OpMode buttons, live values, captures, fill-in blanks, and a Markdown report. |
| Practice match | A match clock with AUTO, the transition, and TELEOP that can follow your Autonomous OpMode, a scorer and review built from season rules (BIOBUZZ 2026-27 ships; other seasons import as packs), ranking point progress, a practice log, and Markdown, CSV, and JSON export. Scores are practice estimates; the referees and the official Score Calculator decide. See [Practice Match](docs/practice-match.md) and [Season packs](docs/seasons.md). |
| Code | For Android Studio projects: GitHub fetch/pull/clone, local folders, downloading the code that is on the robot, Gradle builds with the right JDK, and adb deploys over Wi-Fi or USB; switching branches, testing older commits, and undoing commits; and a built-in code editor with Java suggestions, FTC error checks, and a compile Check. See [Code Editor](docs/code-editor.md). |
| Logs | Robot log viewer, session recording with match marks and phase bands, replay through every card, and CSV export. |
| Integrations | The Robot Controller console (OnBot Java and Blocks), FTC Dashboard (Road Runner tuning), and Panels, plus the Pedro Pathing tuner and the Limelight UI when your robot uses them; a Vision page for a Limelight or webcam (Limelight pipelines, MegaTag poses, camera streams, and detections; see [Vision](docs/vision.md)); Android Studio and VS Code. See [Coming from FTC Dashboard or Panels](docs/coming-from-dashboard-or-panels.md). |

## Example integration

[Example: team 38063's robot](docs/examples/team-38063.md) shows one real team's robot code with Kinetic: what the team added (for a shooter, a Limelight, and Pedro Pathing autos) and the topics it sends. It is an example, not a requirement.

## License

[Apache License 2.0](LICENSE). See [NOTICE](NOTICE) for attribution, and [THIRD-PARTY-NOTICES.md](app/build/licenses/THIRD-PARTY-NOTICES.md) for the open-source packages Kinetic ships.

Contributors: read [CONTRIBUTING.md](CONTRIBUTING.md), and start with [DESIGN.md](DESIGN.md) for how Kinetic is put together and what has been verified.

<p align="center"><a href="https://groundworkrobotics.org"><img src="docs/assets/groundwork-mark.svg" width="28" height="28" alt="Groundwork Robotics"></a><br><sub>A GROUNDWORK ROBOTICS PROJECT</sub></p>
