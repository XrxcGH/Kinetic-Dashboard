<img src="assets/kinetic-icon.svg" width="64" height="64" alt="Kinetic logo">

# Kinetic help

Kinetic is a real-time dashboard for FTC robots, built for the shop. It runs on your laptop, connects to the robot over the robot's Wi-Fi, and shows on a big screen what the small Driver Station cannot: live telemetry and graphs, tuning without redeploying, OpMode control, the robot's camera, the field with the robot on it, a test-day checklist, and code deploys. **The Driver Station stays the emergency stop: keep it in someone's hands whenever the robot can move.** Kinetic works with any FTC robot: Limelight, shooter, and Pedro Pathing tools are optional extras for robots that have them.

Its center is the Dashboard: tabs of widget cards that you drag, resize from any edge, and bind to live robot values, with tabs that follow the OpMode from Setup to Autonomous to TeleOp. Teams that know Elastic from FRC will find the same ideas here, built around FTC: OpModes, INIT / START / STOP, the Driver Station's telemetry, and the Control Hub.

## Start here

| Guide | Read it when |
|---|---|
| [Getting started](getting-started.md) | You are opening Kinetic for the first time: install, connect, and a tour of the window and Kinetic's title bar. |
| [Put Kinetic in your robot code](robot-setup.md) | Your robot code does not have the Kinetic library yet (any Android Studio FTC project; [OnBot Java and Blocks](robot-setup.md#onbot-java-and-blocks) too). |
| [Without the Kinetic library](getting-started.md#without-the-kinetic-library) | You want to try Kinetic before changing your robot code. |
| [Coming from FTC Dashboard or Panels](coming-from-dashboard-or-panels.md) | Your code already uses FTC Dashboard or Panels. |
| [Test Day](test-day.md) | You are about to run a checklist such as `docs/TEST_DAY.md`. |

## Using Kinetic

| Guide | What it covers |
|---|---|
| [Dashboard and widgets](dashboard.md) | The Dashboard's menus in Kinetic's title bar, the default tabs and how their cards find your robot's data, the widget grid (drag, resize, and lock), the Topics and Widgets side panel, layouts on the laptop and the robot, automatic tab switching, and shortcuts. |
| [Widget reference](widgets.md) | Every widget and what it is for, what a card says when it has no data, and how widgets find their data by themselves. |
| [OpMode Control](opmode-control.md) | How to choose an OpMode, then INIT, START, and STOP it. Also the match timer and the laptop gamepad. |
| [Practice Match](practice-match.md) | Running and scoring a practice match with your season rules: the AUTO, transition, and TELEOP clock, following the robot's OpMode, the scorer and its review, robot events, saving, exporting, and the practice log. |
| [Controllers](controllers.md) | Testing controllers (a button checklist, stick drift, and the Driver Station path to the robot), labeling what each button does, sharing the labels with your team, exporting a controller sheet as a PNG, and the match rules for controllers and Kinetic. |
| [Tuning](tuning.md) | Live constants with their labels, units, and ranges, saving them on the robot, a snapshot of tuned values, writing them back into the code, and the PID and flywheel tuners. |
| [Shooter & Vision](shooter-vision.md) | For robots with a shooter or a Limelight: the Limelight view, shot table builder, flywheel tuning, and the trajectory estimate. |
| [Vision](vision.md) | For a Limelight 3A or a USB webcam: what the rules allow, the Vision page's cards, streams and bandwidth, MegaTag 1 and 2, AprilTag frames, camera pose, calibration, exposure, and competition mode. |
| [Vision-driven mechanisms](vision-mechanisms.md) | Aiming a turret or the drivetrain at what the camera sees, and lining up an intake on a game piece, with the controllers you already tuned: the signs, the angle at capture time, and a complete turret example. |
| [Autos & Field](autos-field.md) | The 2D field, the planned route and how to read it, a tag fix versus odometry, odometry checks, picking and running autos, and exporting routes as PNG images. |
| [Auto Builder](auto-builder.md) | Drawing paths on the field, robot size and speed limits, no-go areas and collision warnings, building autos from paths, waits, named commands, and groups, sending them to the robot without a redeploy, and tuning the path follower. |
| [Drive Tuning](drive-tuning.md) | Measuring your drivetrain step by step (directions, encoders, track width, feedforward, and more) for Pedro Pathing, Road Runner, or Kinetic's follower, applying the values live, writing them into your code, and checking the result. |
| [3D Field](field-3d.md) | The field, the robot, and its routes in 3D, live, from the simulator, or from a recording: camera views, the log names Kinetic draws by itself, replay with phase jumps, importing the robot's CAD model, points of interest your code reads with `KineticRobot`, moving parts, the camera check, measurements, exporting points, AdvantageScope folders, and the official field CAD. |
| [Mechanisms](mechanisms.md) | Setting up and tuning a lift, arm, turret, flywheel, roller, or servo one step at a time (type and devices, calibrate, check, tune, and save), with safety limits, volt gains, the feedforward forms, run mode, homing, and troubleshooting. |
| [Hardware](hardware.md) | Robot health (hub voltage, current, and temperature, hub LED codes, faults, the laptop link and power, and the loop time), configured devices, the name check, live readings, the Device Tester with its current limit, and its sign check, paired-motor nudge, and servo range finder. |
| [Code Editor](code-editor.md) | Editing Java, Markdown, and images in Kinetic; suggestions, error checks, and a compile Check. |
| [Code & Deploy](code-deploy.md) | Getting code from GitHub, a folder, or the robot; branches and older versions; building; deploying over Wi-Fi or USB. |
| [Logs & Recordings](logs-replay.md) | The Kinetic log, the robot's logs over Wi-Fi or USB with saved searches, recordings with their events and marks, and replaying a recording through every widget, with match phases. |
| [Robot Web Apps](integrations.md) | The Robot Controller console, FTC Dashboard and Panels, the Pedro Pathing tuner and Limelight UI if your robot uses them, Android Studio, and VS Code. |
| [Settings](settings.md) | Your team number and name, the robot address, connecting over Wi-Fi or a USB cable (and two networks at once), competition mode, robot health, the mode (dark or light), update rates, the window and its title bar (including fitting beside the FTC Driver Station), the theme colors (presets, or your own primary and accent), corners, grid, named layouts, the project folder, season rules, and advanced options. |
| [Season packs](seasons.md) | How season rules work: where packs come from, which one is active, the format, how to update one after a Team Update, and how to add a season. |

## Reference

| Guide | What it covers |
|---|---|
| [Robot API](robot-api.md) | The Java calls your robot code can make (`Kinetic.put`, `Kinetic.chooser`, `Kinetic.tunables`, `Kinetic.route`, `Kinetic.controls`, and more), `KineticRobot` points of interest, cameras, field frames, roles, and how widgets and the default tabs find your data. |
| [Protocol](protocol.md) | How the app and the robot talk (for people extending Kinetic). |
| [Troubleshooting](troubleshooting.md) | What to do when something does not connect (over Wi-Fi or USB, or with two networks), build, or deploy. |
| [Changelog](changelog.md) | What changed in each version of the app and the robot library. |

## Example

| Guide | What it covers |
|---|---|
| [Example: team 38063's robot](examples/team-38063.md) | One real team's robot code with Kinetic, as a worked example: what the team added, the topics it sends, and how Kinetic maps to its test-day checklist. Your robot does not need any of it. |

## Safety, always

- **The Driver Station stays the emergency stop.** Keep it in someone's hands whenever the robot can move. Kinetic's STOP buttons are a convenience, not a replacement.
- Put the robot **on blocks** before using the Device Tester or spinning mechanisms from the laptop.
- Kinetic changes the robot only when you ask it to: tuned values, OpMode commands, the laptop gamepad, and the Device Tester.
- Kinetic is for practice, test days, and the pit, never during matches: turn on competition mode before an event, on the robot and in the app (**Settings > Network**). See [At competitions](getting-started.md#at-competitions) and [Match rules](controllers.md#match-rules).

<p align="center"><a href="https://groundworkrobotics.org"><img src="assets/groundwork-mark.svg" width="28" height="28" alt="Groundwork Robotics"></a><br><sub>A GROUNDWORK ROBOTICS PROJECT</sub></p>
