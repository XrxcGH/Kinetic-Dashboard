# Kinetic help

Kinetic is a real-time dashboard for FTC robots, built for the shop. It runs on your laptop, connects to the robot over the robot's Wi-Fi, and replaces the small Driver Station screen with the whole laptop: live telemetry and graphs, tuning without redeploying, OpMode control, the Limelight camera, the field with the robot on it, a test-day checklist, and code deploys.

It works like [Elastic](https://frc-elastic.gitbook.io/docs) does for FRC: tabs of widgets that you drag, resize, and bind to live robot values.

## Start here

| Guide | Read it when |
|---|---|
| [Getting started](getting-started.md) | You are opening Kinetic for the first time. |
| [Put Kinetic in your robot code](robot-setup.md) | Your robot code does not have the Kinetic library yet (any FTC project). |
| [Test day](test-day.md) | You are about to run a checklist such as `docs/TEST_DAY.md`. |

## Using Kinetic

| Guide | What it covers |
|---|---|
| [Dashboard and widgets](dashboard.md) | Tabs, the widget grid, the topic tree, layouts, automatic tab switching, and shortcuts. |
| [Widget reference](widgets.md) | Every widget and what it is for. |
| [Drive Station](drive-station.md) | Choosing, INIT, START, and STOP of OpModes; the match timer; the laptop gamepad. |
| [Tuning](tuning.md) | Live constants, saving them on the robot, writing them back into the code, and the PID tuner. |
| [Shooter and vision](shooter-vision.md) | Limelight view, shot table builder, flywheel tuning, and the trajectory estimate. |
| [Autos and the field](autos-field.md) | The 2D field, odometry checks, picking and running autos. |
| [Hardware](hardware.md) | Configured devices, the name check, live readings, and the device tester. |
| [Code and deploy](code-deploy.md) | Getting code from GitHub, a folder, or the robot; building; deploying over Wi-Fi or USB. |
| [Logs and replay](logs-replay.md) | Robot logs, recordings, and replaying a recording through every widget. |
| [Robot web apps](integrations.md) | The robot controller console, Pedro Pathing tuner, Limelight UI, Android Studio, and VS Code. |

## Reference

| Guide | What it covers |
|---|---|
| [Robot API](robot-api.md) | The Java calls your robot code can make (`Kinetic.put`, `Kinetic.chooser`, `Kinetic.tunables`, and more). |
| [Protocol](protocol.md) | How the app and the robot talk (for people extending Kinetic). |
| [Troubleshooting](troubleshooting.md) | What to do when something does not connect, build, or deploy. |
| [Team 38063 notes](team-38063.md) | What was added to the BIOBUZZ robot code and how Kinetic maps to `TEST_DAY.md`. |

## Safety, always

- **The Driver Station stays the emergency stop.** Keep it in someone's hands whenever the robot can move. Kinetic's STOP buttons are a convenience, not a replacement.
- Put the robot **on blocks** before using the device tester or spinning mechanisms from the laptop.
- Kinetic changes the robot only when you ask it to: tuned values, OpMode commands, the laptop gamepad, and the device tester.
