# Kinetic: a real-time FTC robot dashboard

Kinetic is a laptop app for FTC teams, modeled on FRC's [Elastic](https://frc-elastic.gitbook.io/docs) dashboard. Connect to the robot's Wi-Fi and use the whole laptop instead of the small Driver Station screen: live telemetry and graphs, green/red indicators, the 2D field with odometry, the Limelight camera, a live match timer, OpMode control, a laptop gamepad, live tuning that writes back into your code, log recording and replay, a test-day checklist runner, and code deploys over Wi-Fi or USB.

It needs only the robot's Wi-Fi: no internet, no Android Studio window, no redeploy to change a constant.

## What is in this repository

| Folder | What it is |
|---|---|
| [`app/`](app/) | The desktop app (Electron, React, and TypeScript). |
| [`robot/`](robot/) | The robot library (plain Java, drop into any FTC project's TeamCode), `kinetic.gradle`, a simulator, and tests. |
| [`docs/`](docs/) | The user guide (also shown on the app's Help page). Start with [`docs/README.md`](docs/README.md). |

## Quick start

1. Build or download the app (see below) and open it.
2. Add the robot library to your code: **Code & Deploy → Install Kinetic into this project**, then **Build & Deploy** (or see [`docs/robot-setup.md`](docs/robot-setup.md)).
3. Join the robot's Wi-Fi. Kinetic connects to `192.168.43.1` by itself.

No robot? Run the simulator (`robot/sim/run-sim.ps1`) and connect to `localhost`.

## Build the app

```powershell
cd app
npm install
npm run dev        # run from source with hot reload
npm run dist       # Windows installer and portable .exe in app/release/
```

## Features at a glance

| Area | Features |
|---|---|
| Dashboard | Tabs of draggable, resizable widgets; topic tree with drag-to-add; list layouts; copy and paste; undo; automatic tab switching for Autonomous, TeleOp, and Testing; layouts saved locally or on the robot. |
| Widgets | Text, large text, number, boolean box, graph, gauge, gyro, number bar, voltage, slider, toggle, chooser, button, match timer, telemetry, log, battery, field, camera, Limelight, shot table, trajectory, flywheel tuner, PID tuner, mecanum drive, odometry, hardware monitor, alerts, and more. |
| Robot control | OpMode INIT / START / STOP, a laptop gamepad (physical, on-screen, or keyboard), and a device tester for every motor and servo. |
| Tuning | Live constants of any type, saved on the robot, written back into the Java source with a before/after preview. |
| Testing | A markdown checklist runner with OpMode buttons, live values, captures, fill-in blanks, and a markdown report. |
| Code | GitHub fetch/pull/clone, local folders, downloading the code that is on the robot, Gradle builds with the right JDK, and adb deploys over Wi-Fi or USB. |
| Logs | Robot log viewer, session recording, replay through every widget, and CSV export. |
| Integrations | Robot Controller console, Pedro Pathing tuner, Limelight UI, FTC Dashboard, Panels, Android Studio, and VS Code. |

## License

MIT.
