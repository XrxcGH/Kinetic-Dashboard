# Drive Tuning

The **Drive Tuning** page (in the **Tune** part of the side menu) measures your drivetrain and tunes its constants step by step, for the drive library your code uses: which way each motor and encoder turns, inches per encoder tick, the track width, feedforward, top speed, braking, and the follower's gains. It applies each value on the running robot, writes it into your code with a backup, and checks the result with short validation runs.

Drive Tuning is a practice and pit tool. It sends nothing in competition mode, and the robot refuses every test command then (see [Match rules](controllers.md#match-rules)). The Driver Station stays the emergency stop.

## What you need

- The Kinetic robot library that ships with this app, deployed to the robot. It adds the OpMode **Kinetic Drive Tuning** (TeleOp, group "Kinetic"). Tests run only while that OpMode is in INIT or running; the page has an **INIT** button for it.
- The desktop app and your project folder, to read and write your code. In a web browser you can still pick a drive library, run tests, and update values on the robot.
- A charged battery: tests do not start below 12.0 V, and the page warns below 12.5 V that results are less repeatable.
- Clear floor space (each test says how much), and one person at the laptop with a hand near **STOP** or **Esc**.

To try it without a robot, run the simulator with its drive robot (`--profile drive`; see **Simulator** in the Kinetic repository's `robot/README.md`).

## The four steps

The page has four steps. Each one unlocks when the one before it is done; a locked step says why.

| Step | What you do |
|---|---|
| **Setup** | Pick the drive library, check the code, the hardware names, and the safety card. |
| **Run tests** | Run the tests in order; each one says what it needs and how much space. |
| **Apply** | Update the values on the robot, write them to the code, then build and deploy. |
| **Confirm and try it** | Check that the new values are in use, then drive the validation runs. |

The column at the right always shows **STOP** (also **Esc**), what the robot is doing, and any fault. Leaving the page while a test runs asks first and stops the test.

## Setup

### Drive library

Kinetic reads your project and marks the library it found as **Detected**, with **What Kinetic found** (the files and lines it based that on). Pick one:

| Library | What Kinetic writes |
|---|---|
| **Pedro Pathing 3 (Foresight)** | Your `Constants` (Foresight, drivetrain, and localizer configs). |
| **Road Runner 1.0** | `MecanumDrive.Params` and your localizer, the way Road Runner tuners do. |
| **Kinetic follower** | `kinetic.project.json` through the Auto Builder, plus your pose source calls. |
| **Measure only** | Nothing: it runs every test and shows the numbers. |

Pedro Pathing 2.x, Kinetic's starter template, Road Runner 0.5.x, and NextFTC come in later versions. Until then, use **Measure only**: it works with any library.

### Drive and localizer

- **Drive**: **Mecanum** (four wheels, strafes) or **Tank** (left and right sides).
- **Localizer**: drive motor encoders, two dead wheels (with the IMU), three dead wheels, goBILDA Pinpoint, SparkFun OTOS, OctoQuad, or your team's own localizer.
- **The localizer uses the hub IMU for heading**: check it when it does.
- **What your code holds now**: each value Kinetic can tune, with the value in your code and when a change takes effect.

### Hardware names

Use the names from the robot's configuration. For each drive motor, set the name and the direction your code sets. Then the localizer's devices (for example the parallel and perpendicular pods), or for your team's own localizer, the method that builds it (`package.Class#method`). For the IMU: its name and which way the hub's logo and USB port face. The name check shows whether each name is in the active configuration.

### Safety card

The card lists what must be true before the robot moves: competition mode off, the Drive Tuning OpMode ready, the battery, the hub firmware (older than 1.8.2, or different on two hubs, gives wrong encoder speeds; update it with the REV Hardware Client), clear floor space, one person at **STOP** or **Esc**, and that powered tests run only while someone holds the run button. Check **I read the safety card, and a teammate knows where STOP is.**, then **Next: Run tests**.

## Run tests

The list shows the tests in the order your library needs them. Each test says what it needs first (for example, **Forward ramp** needs the directions and inches per tick). Optional tests are marked.

Before a test starts:

- The **Space** card shows the floor it needs, in tiles and inches, drawn to scale. Clear it and confirm, once per test each session.
- **Top speed**, **Coast deceleration**, and **Heading braking** run at full power: allow full power once per session.
- **Powered tests** run only while you hold **Hold to run** (or **Enter**). Letting go stops the robot. Push tests (you push the robot) stop when the robot is still.
- **Space** never stops a test. **STOP** and **Esc** always do.

The robot also stops a test by itself when the laptop's link drops for 250 ms, at the test's time and distance limits, and when its guard trips (a brownout sign, an over-current or stalled motor, a hub that stops responding or resets, or no battery). A fault stays until you fix the cause and press **Clear**; new tests stay blocked until then.

### The tests

| Test | What it does | Space |
|---|---|---|
| **IMU orientation** | Turns slowly on the spot and checks which way the hub IMU reads the turn, to confirm the logo and USB directions. | 36 × 36 in |
| **Directions** | Spins each wheel briefly, one at a time and then in patterns, and checks which way each motor and encoder turns. On the floor, or on a block. | 36 × 36 in |
| **Forward push** | You push the robot straight forward along a tape measure; Kinetic compares the ticks with the distance you type (inches per tick). | 72 × 24 in |
| **Lateral push** | The same to the robot's left (mecanum). | 24 × 72 in |
| **Spin for offsets** | Turns half a turn (powered or by hand) and solves where the localizer's pods sit from the center. | 36 × 36 in |
| **OTOS calibration** | The OTOS angular scalar from turns, and the linear scalar from a push along a tape measure. | 36 × 36 in, plus a lane for the push |
| **Forward ramp** | Slowly raises the power while the robot drives forward, then fits the static power (kS) and the velocity gain (kV). | 96 × 24 in |
| **Lateral ramp** | The same while strafing left, to measure how much slower the robot strafes (mecanum). | 24 × 96 in |
| **Angular ramp** | The same while turning on the spot; the turn rate against the wheel speed gives the track width. | 36 × 36 in |
| **Feedforward check** | Drives a speed profile with the feedforward so far and fits the acceleration gain (kA). | 84 × 24 in |
| **Top speed** | Full power forward, then left, to measure the top speeds. | 96 × 96 in |
| **Coast deceleration** | Full power, then the power is cut, to measure how fast the robot coasts to a stop. | 96 × 24 in |
| **Heading braking** | Spins at several powers and brakes, to fit how far it turns while braking. | 36 × 36 in |
| **Heading response** | A short turn burst, for Pedro Pathing's heading gain. | 36 × 36 in |
| **Braking distance** | Drives at several powers and brakes, to fit the braking distance against the speed. | 96 × 24 in |
| **Translational response** | Short bursts forward and left, for Pedro Pathing's translational gains. | 72 × 72 in |
| **Feedback tuning** | Follows a straight path out and back with the Kinetic follower and the gains you set, and reports the tracking error of each pass. | 84 × 24 in |
| **Odometry check** | Short moves and turns, then a rest: checks the pose reads each move in the right direction and holds still at rest. | 84 × 84 in |
| **Localization test** | A teammate drives with gamepad 1 at half power while the field view shows the pose; press A each time the robot is back on a floor mark. | 96 × 96 in |

Which tests your library runs, in order:

| Library | Tests |
|---|---|
| **Road Runner 1.0**, drive encoders | IMU orientation, Directions, Forward push, Lateral push (mecanum), Angular ramp (kS, kV, and the track width), Feedforward check, the two checks (optional), Feedback tuning, then **Confirm and try it**. |
| **Road Runner 1.0**, other localizers | OTOS calibration (OTOS), IMU orientation, Directions, Forward push (not OTOS), Forward ramp, Lateral ramp (mecanum), Angular ramp (the track width, and the dead-wheel positions), Feedforward check, the two checks (optional), Feedback tuning, then **Confirm and try it**. |
| **Pedro Pathing 3** | Directions, the localizer's steps (Pinpoint: Forward push, optional, and Spin for offsets; OTOS: OTOS calibration; dead wheels: IMU orientation when used, Forward push, Lateral push, and Spin for offsets), the two checks (optional), Top speed, Coast deceleration, Heading braking, Heading response, Braking distance, Translational response, then **Confirm and try it**. On mecanum, Coast deceleration and Braking distance need both forward and left. |
| **Kinetic follower** | IMU orientation (when used), Directions, OTOS calibration or the pushes and Spin for offsets, the two checks (optional), Forward ramp, Angular ramp (optional), Feedforward check, Top speed, Feedback tuning, then **Confirm and try it**. |
| **Measure only** | Every test, in any order. |

Road Runner's feedback gains are a manual step for now: run Road Runner's own **ManualFeedbackTuner** OpMode from the Driver Station, then type the gains on the page. Kinetic shows the current values with their file and line, and writes yours through **Apply**. Until the dead-wheel positions are measured (they still hold Road Runner's defaults), the feedback step stays blocked.

### Results

After a test, the result card shows each value: the measured value, the value before, the change, and how sure the fit is (R², the spread, and the number of samples), with a scatter plot of the fit where there is one. The label under each value says where it came from, for example **Road Runner's fit, written**, **Pedro's estimator, written**, **Kinetic's fit, written**, **Kinetic's suggestion**, or **SparkFun's formula, written**. Notes and warnings explain anything unusual, and **Stop reason** says why the test ended.

**Accept values** keeps the values for **Apply** (**Mark done** for a test that only checks). **Export CSV** saves the test's samples.

## Apply

**Accepted values** lists what you kept. Then:

1. **Update on the robot**: sets each value live and reads it back. Each says when it takes effect: now, at the next OpMode INIT, after **Rebuild now** (Pedro Pathing: rebuilds your follower on the robot), or only after you write it to your code and build and deploy. Values your library builds from several numbers at once (in Pedro Pathing 3, the follower gains, the braking coefficients, and some localizer settings) are written to your code only, so build and deploy to try them. **Not saved** means the value is live on the robot but not written to your code yet. **Changed outside Kinetic** means the robot now holds a different value than the one Kinetic applied last (see [A value says "Changed outside Kinetic"](troubleshooting.md#a-value-says-changed-outside-kinetic)).
2. **Write to your code**: one diff of every change. Kinetic copies each file first (to `<file>.kinetic-bak`, or to Kinetic's own `source-backups` folder when the project folder is read-only; add `*.kinetic-bak` to your `.gitignore` so the backups stay out of git), checks that the file has not changed since the preview, and keeps a dated comment above each value, such as `// Kinetic: Drive Tuning, 2026-12-03: Forward ramp, R² 0.993`. For the Kinetic follower, the values go into `kinetic.project.json` through the Auto Builder, marked as measured. Each value shows **Ready to write**, **Already in your code**, **Changed in your code since Kinetic wrote it** (Kinetic keeps yours unless you pick **Use Kinetic's value**), **Edit by hand**, **Uses another constant: not written**, **Not found in your code**, or **The file changed since the preview** (preview again).
3. **Build and deploy** on the **Code & Deploy** page, for the values that take effect only from your code. The simulator builds your code itself when it starts.

## Confirm and try it

The checklist says, each with an icon and words, whether the values are **Updated on the robot**, **Written to your code**, and **Deployed**.

The validation runs drive the Kinetic follower over your localizer, whatever your drive library:

| Run | What the robot does |
|---|---|
| **Line** | 48 in forward and back. |
| **Strafe** | 48 in left and back (mecanum). |
| **Square** | A square with 24 in sides (mecanum). |
| **Turn** | A quarter, a half, and a whole turn on the spot, each and back. |

The table compares the last run before the latest apply with the last run after it (the error along the path, off the path, and in heading), with a verdict, and the graph lays both runs' errors over each other.

**Revert** puts back the values the robot and your code had before Drive Tuning changed them, after showing the diff. Each file is copied first.

## Notes for each library

### Road Runner 1.0

- Road Runner keeps many values in encoder ticks. Kinetic shows ticks, with inches beside them.
- With an OTOS, `inPerTick` is 1.0: the OTOS reports inches.
- **Track width**: Kinetic reports the track width Road Runner's own math turns the robot with. For dead wheels, Pinpoint, or OTOS, Road Runner's own tuning page shows twice this value on a mecanum drive and half of it on a tank drive; the result card says so. Kinetic's value matches how Road Runner turns the robot.
- With drive encoders, the angular ramp also gives kS and kV.
- **OTOS linear scalar**: Kinetic writes actual distance / measured distance, as SparkFun and Pedro Pathing do. Road Runner's docs state the inverse ratio. A scalar outside 0.872 to 1.127 gets a warning: measure again.

### Pedro Pathing 3

- **Spin for offsets** solves the pod offsets for the turn the localizer actually measured. Pedro's own tuner assumes exactly 180°, so the result card also shows what it would give, as a check.
- Values that the follower reads only when it is built take effect after **Rebuild now**.

### Kinetic follower

- The feedforward is in power units unless the project says volts (see [Tune the controller live](auto-builder.md#tune-the-controller-live)).
- **Track width**: the angular ramp measures the turn radius (shown in the result card's notes). On a tank drive, the track width is twice the turn radius. On a mecanum drive, Kinetic turns the robot with (track width + wheelbase) / 2, so the track width is twice the turn radius minus the wheelbase: set the **Wheelbase** in the Auto Builder's **Project settings** (**Robot** tab) first, or the result is refused. A wheelbase of twice the turn radius or more is refused as wrong. **Measure only** works out the track width the same way.
- The values go into `kinetic.project.json`, where `KineticMecanum.fromProject` reads them (see [The drivetrain interface](robot-api.md#the-drivetrain-interface)).

### Heading without the IMU

When the IMU cannot be read, the robot works out the heading from the encoders: for drive encoders, from the difference between the right and left sides' travel and the turn diameter; for three dead wheels, from the two parallel pods and the distance between them. Kinetic sends those lengths with each test: the measured turn radius once the angular ramp has run, otherwise the track width as your library means it (for the Kinetic follower on mecanum, the track width plus the wheelbase). Without them, a test that needs the robot's pose refuses with a message. See [Drive tests](protocol.md#drive-tests).

### Other tools

Your library's own tuning OpModes and dashboards keep working next to Kinetic. Run one tuner at a time, and stop the **Kinetic Drive Tuning** OpMode before you INIT another OpMode. See [Running alongside other tools](integrations.md#running-alongside-other-tools).

## When something goes wrong

- The page says what blocks the robot and what to do: see [Drive Tuning will not start](troubleshooting.md#drive-tuning-will-not-start).
- A fault card names what tripped (a brownout sign, an over-current or stalled motor, a hub that stopped responding or reset). Fix the cause, then press **Clear**. The Hubs card on the **Hardware** page helps (see [Robot health](hardware.md#robot-health)).
- A result that looks wrong: check **Directions** first, then run the test again. The warnings on the result card say what to check.
