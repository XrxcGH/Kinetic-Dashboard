# Drive Tuning

The **Drive Tuning** page (under **Robot** in the side menu) measures your drivetrain and tunes its constants step by step, for the drive library your code uses: which way each motor and encoder turns, inches per encoder tick, the track width, feedforward, top speed, braking, and the follower's gains. It applies each value on the running robot, writes it into your code with a backup, and checks the result with short validation runs.

Drive Tuning is a practice and pit tool. It sends nothing in competition mode, and the robot refuses every test command then (see [Match rules](controllers.md#match-rules)). The Driver Station stays the emergency stop.

## What you need

- The Kinetic robot library that ships with this app, deployed to the robot. It adds the OpMode **Kinetic Drive Tuning** (TeleOp, group "Kinetic"). Tests run only while that OpMode is in INIT or running; the page has an **INIT** button for it.
- The desktop app and your project folder, to read and write your code. In a web browser you can still pick a drive library, run tests, and update values on the robot.
- A charged battery: tests do not start below 12.0 V, and the page warns below 12.5 V that results are less repeatable. From 12.5 V up to 12.6 V the battery is **OK for tests**, though below the 12.6 V the rest of Kinetic calls **Good** for a match. While an OpMode is in INIT or running, the page says **under load**, like the rest of Kinetic.
- Clear floor space (each test says how much) and a tape measure for the push tests. Keep the Driver Hub in your hand while tests run; a gamepad registered on the Driver Station lets you start and stop tests from the robot (see [Working alone](#working-alone)).

To try it without a robot, run the simulator from Kinetic's source code with its drive robot: add `--profile drive` to the command in [Try it without a robot](getting-started.md#5-try-it-without-a-robot). The simulator that **Start the simulator** runs is a demo robot with no drive tests.

## The four steps

The page has four steps. Each one unlocks when the one before it is done; a locked step says why.

| Step | What you do |
|---|---|
| **Setup** | Pick the drive library, check the code and the hardware names, read the safety card, and practice stopping once. |
| **Run tests** | Run the tests in order; each card says what it needs and how much space, and has its own **Start**. |
| **Apply** | Update the values on the robot, write them to the code, then build and deploy. |
| **Confirm and try it** | Check that the new values are in use, then drive the validation runs. |

At the top, one line says when the robot is ready; otherwise a banner says what to fix. The **Status** column at the right shows whether tests can run, the battery, the gamepad remote, and **STOP** (also **Esc**) with what the robot is doing and any fault. A test card shows its own **STOP** only while its countdown or run is going. Leaving the page while a test runs asks first and stops the test.

## Working alone

One person can run every test. The general rules are in [Starting and stopping a test](tuning.md#starting-and-stopping-a-test); for Drive Tuning:

- Turn the laptop screen toward the test area and keep the Driver Hub in your hand. While a test runs, the run view shows the countdown, the time used, and a large **STOP**, readable from across the room. In the desktop app, the laptop's display stays awake while it does.
- **Practice stopping** is on the Setup step's safety card, once per app session.
- **To stop:** any key, a click, **STOP**, or gamepad **X**. If it does not stop, press **STOP** on the Driver Station. If that fails, turn off the robot's main power switch if you can reach it safely. Keep clear of a raised lift or arm: it can drop when the power goes off. **Feedback tuning**, where you change the gains while it runs, stops only with **Esc**, **STOP**, or gamepad **X**. **Esc** also ends the Drive Tuning OpMode; the results and gains stay, and **INIT Drive Tuning** starts it again. The other keys, a click, **STOP** in the run view, and gamepad **X** end only the test.
- **Gamepad remote**: **LB** and **RB** together start the test you picked on the laptop, and **X** stops it. The **Status** column says whether it is ready.
- **Time limits**: **Feedback tuning** and **PIDF loops** stop after 45 seconds, **Feedforward check** and **Centripetal scaling** after 60, and **Localization test** after 2 minutes. The other tests use the robot's own limits.
- **Sounds**: the countdown ticks and a sound marks the end. Turn them off, or have the steps said out loud, in **Run options** on any test card.
- **Require holding the button** in **Run options** brings back hold-to-run: every test that moves runs only while you hold its button (or **Enter**), and letting go stops it. The Space card then has its own **The space is clear** button for every test, the ones by hand included, results wait for **Accept**, and the time limits above are not sent.

### Solo rules on the robot

With robot library 1.9.3 or later, the robot applies these rules itself to every test one person starts (not to a run you hold):

- **A before each trial**: **Top speed**, **Coast deceleration**, **Braking distance**, and **Heading braking** wait with the motors off until you press **A** on the gamepad, and the prompt names the power. With no **A** in 30 s, the test ends. A loop test longer than 30 s asks for **A** at least every 30 s.
- **Stops**: **X**, **B**, or **BACK** on either gamepad stops a test, and the legend reads "gamepad X or B".
- **Push tests** end when you press **A** at the mark, or when the robot holds still for 2 s within 90% of the lane, or for 10 s anywhere. **D-pad up** and **down** change the tape length by 0.5 in.
- **Review**: after a result, **A** keeps it and the next ready test becomes the gamepad remote's target, **X** runs the same test again, and **B** discards it (the page drops it, with **Undo**). With no answer in 20 s, the result stands.
- **Gamepad cues**: a blip and an amber light while the robot waits for **A**, a rumble when a run starts, two blips when it ends, and a long rumble when it stops.
- **Output cap**: the tuning OpMode's INIT line shows the cap from `Kinetic.tuning.maxPower` (see [Output cap and hold to run](robot-api.md#output-cap-and-hold-to-run)).

While the robot waits for **A** or a review, the run view shows its prompt, and the time shown stands still. In the simulator, small **A**, **X**, and **B** buttons beside the prompt press them on the simulated gamepad. These rules are not yet hub-tested, and the Driver Hub does not show the prompt yet.

## Setup

Setup is one screen. With a project Kinetic can read, a new profile reaches **Run tests** in at most five decisions: check the drive library, pick how much clear floor you have, fix any hardware names it lists, practice stopping, and press **Next: Run tests** (it stays at the bottom of the view while you scroll).

### Drive library

Kinetic reads your project, picks the library it found, and marks it **Detected**. Each library is one line; **More** under them says what each one writes and shows **What Kinetic found** (the files and lines it based that on). Pick another one if that is wrong:

| Library | What Kinetic writes |
|---|---|
| **Pedro Pathing 3 (Foresight)** | Your `Constants` (Foresight, drivetrain, and localizer configs). |
| **Pedro Pathing 2.x** | Shows the builder calls in your `Constants` (follower, drivetrain, and localizer) with their file and line, and measures the loops. Every value is edited by hand for now: see [Pedro Pathing 2.x](#pedro-pathing-2x). |
| **Road Runner 1.0** | `MecanumDrive.Params` and your localizer, the way Road Runner tuners do. |
| **Road Runner 0.5.x (legacy)** | The `public static` fields of the quickstart's `DriveConstants`, `SampleMecanumDrive`, and `StandardTrackingWheelLocalizer`. The motor velocity PID and the `final` fields stay edits you make by hand: see [Road Runner 0.5.x](#road-runner-05x). |
| **Kinetic follower** | `kinetic.project.json` through the Auto Builder, plus your pose source calls. |
| **Kinetic starter template** | `RobotConstants.java` at the places the template's map names, and `kinetic.project.json`. It shows only when the project has the template's map. |
| **Measure only** | Nothing: it runs every test and shows the numbers. |

**Measure only** is the last line. NextFTC drive config comes in a later version. Until then, use **Measure only**: it works with any library.

### Clear floor

**How much clear floor ahead?** **4 ft**, **6 ft**, or **8 ft** sets the lane distance of every test once. A test whose space already fits runs its usual distance. A test that needs more room runs a shorter lane, shortened by the difference (the distance field on its card shows it), and never a longer one. When even a lane half its usual length does not fit, the test card says how much floor it needs, and the test does not start until you pick more floor or type a distance. A distance you type on a test card still wins.

### Drive and localizer

- **Drive**: **Mecanum** (four wheels, strafes), **X-drive** (omni wheels at 45°, strafes; with the Kinetic follower or **Measure only**), or **Tank** (left and right sides).
- **Localizer**: drive motor encoders, two dead wheels (with the IMU), three dead wheels, goBILDA Pinpoint, SparkFun OTOS, OctoQuad, or your team's own localizer.
- **The localizer uses the hub IMU for heading**: Kinetic sets it for the localizer you pick. Change it when your code differs.
- **What your code holds now** (open it to see the list): each value Kinetic can tune, with the value in your code and when a change takes effect.

### Pedro Pathing 2.x setup

With **Pedro Pathing 2.x**, Setup adds a card with two fields:

- **Version and loop**: **PIDF loops (Pedro Pathing 2.0)** or **Predictive braking (Pedro Pathing 2.1)**. Kinetic picks it from your code: if it finds `PredictiveBrakingCoefficients`, it picks predictive braking, and otherwise the PIDF loops. Change it if that is wrong. Run tests follows your pick.
- **Robot mass (kg)**: Pedro Pathing reads `FollowerConstants.mass` in kilograms (1 lb is 0.45359237 kg). Kinetic starts it from the Auto Builder's robot mass when the project has one. Leave it empty to keep the value in your code. The mass is typed here, not measured, and goes to **Apply** when you press **Next: Run tests**.

### Hardware names

Kinetic fills in the names from the robot's configuration and shows only the ones that need a fix: an empty name, one used twice, or one the configuration does not have or has as another kind of device. Use the names from the robot's configuration. When every name is found, the card says so in one line. A tank drive with one motor on each side, such as a starter kit's robot, uses only the two front names: leave both back names empty.

**More** has the full list: each drive motor's name and direction, the localizer's devices (for example the parallel and perpendicular pods), or for your team's own localizer, the method that builds it (`package.Class#method`), and the IMU's name and which way the hub's logo and USB port face, with the name check for each. The **Directions** test on **Run tests** finds which way each motor turns, so the directions can stay as they are. Until Kinetic reads your code (a web browser cannot read it), every direction starts as **Forward** and the card says so.

### Safety card

The card lists what must be true before the robot moves: competition mode off, the Drive Tuning OpMode ready, the battery, clear floor space, and how to stop a test. The hub firmware line under the card says whether a hub runs firmware older than 1.8.2 or different firmware from another hub (either gives wrong encoder speeds), with **Update with REV Hardware Client 2**. Press **Practice stopping**: a 5 s countdown starts and nothing moves. Stop it the way you would stop a real test (for example with **Space**; **Esc** also ends the OpMode), and the card says you are ready. Then press **Next: Run tests**. The drill counts once per app session, on every page.

With **Require holding the button** on (see [Working alone](#working-alone)), the card asks instead for **I read the safety card, and a teammate knows where STOP is.**

## Run tests

The list shows the tests in the order your library needs them. Each test says what it needs first (for example, **Forward ramp** needs the directions and inches per tick). Optional tests are marked.

Before a test starts:

- The **Space** card shows the floor it needs, in tiles and inches, drawn to scale. The first time you run a test in a session, its Start reads **Space is clear: start**: clear the space, then press it.
- **Top speed**, **Coast deceleration**, **Heading braking**, and (Pedro Pathing 2.x) **Predictive braking** run at full power: press **Allow full power this session** on the Space card once per session.
- **Start, countdown, and stops.** A test that moves starts after a short countdown, then runs until it ends. **To stop:** any key, a click, **STOP**, or gamepad **X**. If it does not stop, press **STOP** on the Driver Station. If that fails, turn off the robot's main power switch if you can reach it safely. Keep clear of a raised lift or arm: it can drop when the power goes off. **Feedback tuning**, where you change the gains while it runs, stops only with **Esc**, **STOP**, or gamepad **X**. A push or turn by hand starts at once and ends by itself when the robot has been still for a few seconds; **Esc**, **STOP**, or gamepad **X** stops it sooner. **Esc** also ends the Drive Tuning OpMode. See [Starting and stopping a test](tuning.md#starting-and-stopping-a-test).

The robot also stops a test by itself when the laptop's link drops for 250 ms, at the test's time and distance limits, and when its guard trips (a brownout sign, an over-current or stalled motor, a hub that stops responding or resets, or no battery). Kinetic stops a test when the wheels turn but the robot's position does not change, and when the robot stops sending test data; Kinetic cannot check the position in the Directions test, in a test you do by hand, or in a test through your own follower when it cannot read the drive encoders: watch the robot and stop it yourself. A test through your own follower without this check says **No frozen-position check on this run.** A fault stays until you fix the cause and press **Clear**; new tests stay blocked until then.

### The tests

| Test | What it does | Space |
|---|---|---|
| **IMU orientation** | Turns slowly on the spot and checks which way the hub IMU reads the turn, to confirm the logo and USB directions. | 36 × 36 in |
| **Directions** | Spins each wheel briefly, one at a time and then in patterns, and checks which way each motor and encoder turns. On the floor, or on a block. | 36 × 36 in |
| **Forward push** | You push the robot straight forward along a tape measure; Kinetic compares the ticks with the distance you type (inches per tick). | 72 × 24 in |
| **Lateral push** | The same to the robot's left (mecanum). | 24 × 72 in |
| **Spin for offsets** | Turns half a turn (by hand, the default, or powered) and solves where the localizer's pods sit from the center. | 36 × 36 in |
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
| **PIDF loops** | Pedro Pathing 2.x. Turns off every loop in your follower but one and measures it: the translational and heading loops hold the robot still while you push or twist it, and the drive loop drives 40 in out and back. For the hold loops, press **Start** and walk over during the countdown; they run at most 0.5 power and stop after 45 seconds. If your follower cannot limit the power, the robot refuses the run and the card offers **Run without the 0.5 limit**. | 64 × 36 in |
| **Predictive braking** | Pedro Pathing 2.x. Drives forward and back at powers from full down to 0.2, brakes each time, and fits the braking distance against the speed (kLinear and kQuadratic). Runs at full power. | 120 × 24 in |
| **Centripetal scaling** | Pedro Pathing 2.x. Your follower drives a 20 in curve out and back, over and over, and Kinetic measures whether the robot runs wide or cuts inside the turn. | 44 × 44 in |
| **Feedback tuning** | Follows a straight path 64 in out and back, over and over, with the feedback gains you type, and reports the tracking error of each pass. With the Kinetic follower it drives Kinetic's own follower; with Road Runner 1.0 it drives your Road Runner drive. | 84 × 24 in |
| **Odometry check** | Short moves and turns, then a rest: checks the pose reads each move in the right direction and holds still at rest. | 84 × 84 in |
| **Localization test** | You drive with gamepad 1 at half power while the field view shows the pose. Start it with **LB** and **RB** together (or **Start** on the laptop, then walk over), press A each time the robot is back on a floor mark, and X when you are done. It stops by itself after 2 minutes. | 96 × 96 in |

Which tests your library runs, in order:

| Library | Tests |
|---|---|
| **Road Runner 1.0**, drive encoders | IMU orientation, Directions, Forward push, Lateral push (mecanum), Angular ramp (kS, kV, and the track width), Feedforward check, the two checks (optional), Feedback tuning, then **Confirm and try it**. |
| **Road Runner 1.0**, other localizers | OTOS calibration (OTOS), IMU orientation, Directions, Forward push (not OTOS), Forward ramp, Lateral ramp (mecanum), Angular ramp (the track width, and the dead-wheel positions), Feedforward check, the two checks (optional), Feedback tuning, then **Confirm and try it**. |
| **Pedro Pathing 3** | Directions, the localizer's steps (Pinpoint: Forward push, optional, and Spin for offsets; OTOS: OTOS calibration; dead wheels: IMU orientation when used, Forward push, Lateral push, and Spin for offsets), the two checks (optional), Top speed, Coast deceleration, Heading braking, Heading response, Braking distance, Translational response, then **Confirm and try it**. On mecanum, Coast deceleration and Braking distance need both forward and left. |
| **Pedro Pathing 2.x** | Directions, the localizer's steps (as for Pedro Pathing 3, except that a Pinpoint takes its pod type or resolution as set, so it has only Spin for offsets, and there is no OctoQuad step), the two checks (optional), Top speed, Coast deceleration, then **PIDF loops** (PIDF mode) or **Predictive braking** (Predictive Braking mode), **Centripetal scaling**, and **Confirm and try it**. |
| **Kinetic follower** | IMU orientation (when used), Directions, OTOS calibration or the pushes and Spin for offsets (drive motor encoders have no pods, so they need only the pushes), the two checks (optional), Forward ramp, Angular ramp (optional), Feedforward check, Top speed, Feedback tuning, then **Confirm and try it**. |
| **Measure only** | Every test, in any order. |

For Road Runner 1.0, **Feedback tuning** drives your own Road Runner drive 64 in out and back and applies the gains you type (six for mecanum, four for tank) on the running robot, as Road Runner's own **ManualFeedbackTuner** does: type them, press **Send these gains to the robot**, then run. Kinetic shows the current values with their file and line, and writes yours through **Apply**. Until the dead-wheel positions are measured (they still hold Road Runner's defaults), the run is refused.

### Results

After a test, the result card opens with a one-line verdict (**Good** or **Check it**, with the reason), then each value: the measured value, the value before, and the change. Warnings explain anything unusual, and **Stop reason** says why the test ended. **Details** shows how sure each fit is (R², the spread, and the number of samples), where each value came from (for example **Road Runner's fit, written**, **Pedro's estimator, written**, **Kinetic's fit, written**, **Kinetic's suggestion**, or **SparkFun's formula, written**), the notes, and a scatter plot of the fit where there is one.

A good result of a test that moves (except **Feedback tuning**, which you accept yourself) is kept for **Apply** by itself: the card says **Accepted.** with **Undo**. With **Require holding the button** on, every result waits for **Accept** instead. A result marked **Check it** asks **Accept anyway**. A test you do by hand is never accepted by itself: for a push, check **Pushed to (in)** (it starts at the lane length; change it if you stopped short of the tape), then press **Accept**. A short push says so and offers **Run again**. **Mark done** is for a test that only checks, and **Export CSV** saves the test's samples.

### Gain history and refine

**Feedback tuning** keeps every run of the session in **Gain history**, newest first: the gains it ran with and, for each pass, the overshoot, the settling time, and the peak and RMS cross-track, heading, and along-track errors. A metric the follower does not send reads **Not measured**, never 0: Road Runner's drive sends no along-track error, so Kinetic cannot measure it there. **Restore** puts a past set of gains back in the gain fields; then press **Start** on the card.

**Refine (optional)** is off until you press **Start refining**, and it needs two Feedback tuning runs first. It suggests the next gains to try, changing one gain per trial to lower the overshoot plus the settling time, and it stays inside bounds shown on the card (inside every limit Road Runner's drive checks). **Use the proposed gains** fills the gain fields; you start each trial yourself. It stops when no change helps or after 12 trials, with the reason in words, and **Restore the best set** puts the best gains back.

## Apply

**Accepted values** lists what you kept. Then:

1. **Update on the robot**: sets each value live and reads it back. Each says when it takes effect: now, at the next OpMode INIT, after **Rebuild now** (Pedro Pathing: rebuilds your follower on the robot), or only after you write it to your code and build and deploy. Values your library builds from several numbers at once (in Pedro Pathing 3, the follower gains, the braking coefficients, and some localizer settings) are written to your code only, so build and deploy to try them. **Not saved** means the value is live on the robot but not written to your code yet. **Changed outside Kinetic** means the robot now holds a different value than the one Kinetic applied last (see [A value says "Changed outside Kinetic"](troubleshooting.md#a-value-says-changed-outside-kinetic)).
2. **Write to your code**: one diff of every change. Kinetic copies each file first (to `<file>.kinetic-bak`, or to Kinetic's own `source-backups` folder when the project folder is read-only; add `*.kinetic-bak` to your `.gitignore` so the backups stay out of git), checks that the file has not changed since the preview, and keeps a dated comment above each value, such as `// Kinetic: Drive Tuning, 2026-12-03: Forward ramp, R² 0.993`. For the Kinetic follower, the values go into `kinetic.project.json` through the Auto Builder, marked as measured. Each value shows **Ready to write**, **Already in your code**, **Changed in your code since Kinetic wrote it** (Kinetic keeps yours unless you pick **Use Kinetic's value**), **Edit by hand**, **Uses another constant: not written**, **Not found in your code**, or **The file changed since the preview** (preview again).
3. **Build and deploy** on the **Code & Deploy** page, for the values that take effect only from your code. The simulator builds your code itself when it starts.

## Confirm and try it

The checklist says, each with an icon and words, whether the values are **Updated on the robot**, **Written to your code**, and **Deployed**.

The validation runs drive the Kinetic follower over your localizer, whatever your drive library. With Pedro Pathing 3, Pedro Pathing 2.x, or Road Runner 1.0 selected, a **Follower** choice lets you run the same kind of check through your own follower instead (see [Your own follower](#your-own-follower)).

| Run | What the robot does |
|---|---|
| **Line** | 48 in forward and back. |
| **Strafe** | 48 in left and back (mecanum). |
| **Square** | A square with 24 in sides (mecanum). |
| **Turn** | A quarter, a half, and a whole turn on the spot, each and back. |

Pick a path under **Path**, then press **Run route** (it names the path, for example **Run route: Line**): the run starts after a short countdown and ends by itself. **Hold** (with your own follower) counts down longer, so you can walk over and push the robot.

The table compares the last run before the latest apply with the last run after it (the error along the path, off the path, and in heading), with a verdict, and the graph lays both runs' errors over each other.

### Your own follower

With **Pedro Pathing 3**, **Pedro Pathing 2.x**, or **Road Runner 1.0**, **Follower** offers your own follower first (**Your Pedro Pathing 3 follower**, **Your Pedro Pathing 2.x follower**, or **Your Road Runner 1.0 drive**) and **The Kinetic follower over your localizer (a localizer check)**. The **Path** list then shows the shapes your follower takes:

| Follower | Paths |
|---|---|
| Pedro Pathing 3 | Line (48 in out and back), Curve, Interpolation, and Hold |
| Pedro Pathing 2.x | Line, Hold, Circle (20 in across), and Triangle |
| Road Runner 1.0 | Line and RR spline |

Kinetic hands the path to the follower the robot built (after **Rebuild now** on **Apply**; if the robot has not built it yet, the run stops and says so) and measures it with your localizer. The before and after table shows, for each path, the end pose error, the peak and RMS cross-track error, the overshoot, the settling time, and the move time; for Hold, the peak offset, the overshoot, the settling time, and the heading. Along-track and heading tracking errors are not measured for your own follower, because Road Runner follows a time-based reference Kinetic cannot see and Pedro Pathing has no timed target: those rows read **Not measured**. The Kinetic follower's runs do measure them.

**Revert** puts back the values the robot and your code had before Drive Tuning changed them, after showing the diff. Each file is copied first.

## Notes for each library

### Road Runner 1.0

- Road Runner keeps many values in encoder ticks. Kinetic shows ticks, with inches beside them.
- With an OTOS, `inPerTick` is 1.0: the OTOS reports inches.
- **Track width**: Kinetic reports the track width Road Runner's own math turns the robot with. For dead wheels, Pinpoint, or OTOS, Road Runner's own tuning page shows twice this value on a mecanum drive and half of it on a tank drive; the result card says so. Kinetic's value matches how Road Runner turns the robot.
- With drive encoders, the angular ramp also gives kS and kV.
- **OTOS linear scalar**: Kinetic writes actual distance / measured distance, as SparkFun and Pedro Pathing do. Road Runner's docs state the inverse ratio. A scalar outside 0.872 to 1.127 gets a warning: measure again.

### Road Runner 0.5.x

- Kinetic finds `DriveConstants`, `SampleMecanumDrive`, and `StandardTrackingWheelLocalizer` in your own package and writes their `public static` fields.
- The values are in Road Runner 0.5.x's units: kV, kA, and kStatic in motor power, lengths in inches, and `GEAR_RATIO` as wheel speed over motor speed (the inverse of the gear ratio in Kinetic's project settings). The feedforward is used when `RUN_USING_ENCODER` is false; with it true, keep the quickstart's default, because the motor velocity PID holds the speed.
- **Track width**: `TRACK_WIDTH` is the turn radius on a mecanum drive and twice it on a tank drive, so it needs no wheelbase.
- **Lateral multiplier** (mecanum): inches per tick forward over inches per tick sideways.
- `TICKS_PER_REV`, `MAX_RPM`, `RUN_USING_ENCODER`, and `MOTOR_VELO_PID` are shown but never written. Change them in `DriveConstants` by hand, then build and deploy. Road Runner tunes the motor velocity PID with its own tuner.
- The path follower's PID gains take effect at once. The path limits (`MAX_VEL` and the others) are suggestions that take effect after you build and deploy.

### Pedro Pathing 3

- **Spin for offsets** solves the pod offsets for the turn the localizer actually measured. Pedro's own tuner assumes exactly 180°, so the result card also shows what it would give, as a check.
- Values that the follower reads only when it is built take effect after **Rebuild now**.

### Pedro Pathing 2.x

Pedro Pathing 2.x's documentation is not available offline, so Kinetic has not checked its members against the 2.x library yet (a held check, until it runs on a robot).

- Values are found by the type of their builder (for example `FollowerConstants` or `PinpointConstants`), wherever your code builds it, not by variable name.
- Every value is source only for now: **Apply** shows the exact builder call as **Edit by hand**, and **Update on the robot** does not change it live. Members Kinetic could not confirm are marked as not yet checked against the library and shown read-only with their file and line.
- The three loop tests, **PIDF loops**, **Predictive braking** (`PREDICTIVE_BRAKE`), and **Centripetal scaling** (`CENTRIPETAL`), run and show their measurements, but the values they measure stay read-only: copy them into your code by hand. See [Drive tests](protocol.md#drive-tests).
- The validation runs and **Rebuild now** go through the follower your code builds. Kinetic suggests `package.Class#createFollower`, as the Pedro Pathing quickstart names it; change it if your code differs.

### Kinetic follower

- The feedforward is in power units unless the project says volts (see [Tune the controller live](auto-builder.md#tune-the-controller-live)).
- **Track width**: the angular ramp measures the turn radius (shown in the result card's notes). On a tank drive, the track width is twice the turn radius. On a mecanum drive, Kinetic turns the robot with (track width + wheelbase) / 2, so the track width is twice the turn radius minus the wheelbase: set the **Wheelbase** in the Auto Builder's **Project settings** (**Robot** tab) first, or the result is refused. A wheelbase of twice the turn radius or more is refused as wrong. An X-drive turns about its half diagonal, so its track width is √((2 × turn radius)² − wheelbase²), with the same **Wheelbase** first. **Measure only** works out the track width the same way.
- The values go into `kinetic.project.json`, where `KineticMecanum.fromProject` reads them (see [The drivetrain interface](robot-api.md#the-drivetrain-interface)).

### Pedro Pathing 3 AutoTune bridge

Under **Run tests** with Pedro Pathing 3 selected, **Pedro's own AutoTune** offers **Open the AutoTune bridge**. Kinetic's own tests stay the default; the bridge runs Pedro Pathing's own tuning procedures on the robot and brings their results to **Apply**. It is **not yet tested on a robot** (a held check): treat the first run with extra care.

- It is in the desktop app only, and the robot code with Pedro's tuning library must be running. Type the **Robot address** and press **List procedures**, then choose one under **Procedures on the robot**. Kinetic finds each procedure by its name.
- Each step appears as a card: a confirmation first (**Continue** starts the step's OpMode 3 seconds later; any key or a click cancels it before then), then inputs with their type and bounds and the error next to the field, then the running step. Pedro sends no samples, so there are no graphs.
- **STOP** ends the running step and then the procedure. Kinetic cannot stop every step: a step whose `canStop` is false (every Foresight step, and any step Pedro reports as one it cannot stop) first shows a red card, **Kinetic cannot stop this step**. Check **I will keep a hand on the Driver Station STOP during this step.** before **Continue** works, and keep your hand there: **STOP** in the bridge does not end that step, only the Driver Station STOP does. The card also offers Kinetic's own **Top speed** and **Coast deceleration** tests, which STOP does end.
- Results appear mapped onto your library's values; **Accept** sends them to **Apply** with Kinetic's own results, and each is written through the normal writer, with a diff and a backup. Pedro's generated code is shown read-only and never pasted. A result Kinetic does not know can be bound to a field with **Bind to a field**.
- In competition mode the bridge sends nothing, and **STOP** is disabled with every other send, as Drive Tuning sends nothing at all in competition mode. Use the Driver Station STOP.

If the bridge says Pedro's tuning page is open somewhere else, see [The Pedro AutoTune bridge says Pedro's tuning page is open somewhere else](troubleshooting.md#the-pedro-autotune-bridge-says-pedros-tuning-page-is-open-somewhere-else).

### Road Runner import

Under **Run tests** with Road Runner 1.0 selected, **Road Runner's own ramp files** offers **Import Road Runner files**. If you already ran Road Runner's `ForwardRampLogger`, `LateralRampLogger`, and `AngularRampLogger`, Kinetic reads their files, fits each one the way Road Runner's tuning page does, and shows every plot and fit on one screen. Pick which logger wrote the file, then either **Open a file** or, in the desktop app, **Fetch the forward ramp from the robot** (or the lateral or angular ramp). The angular file may hold both encoder groups: pick **Drive encoders** or **Dead wheels**, whichever your localizer uses. The lateral and dead-wheel fits carry kS and kV from the forward ramp. kA does not come from a ramp: run **Feedforward check** for it. The values go to **Apply** the way a Kinetic run's do.

The robot fetch asks the Robot Controller's web server at port 8080 for `/tuning/<kind>/latest.json`. Both come from Road Runner's documentation and have not been checked on a robot, so the fetch fails soft: any failure shows **Download the file from the robot's /tuning page and open it here.** and **Open a file** still works. In competition mode Kinetic does not fetch; opening a file is local. See [Fetching a Road Runner file from the robot fails](troubleshooting.md#fetching-a-road-runner-file-from-the-robot-fails).

### Heading without the IMU

When the IMU cannot be read, the robot works out the heading from the encoders: for drive encoders, from the difference between the right and left sides' travel and the turn diameter; for three dead wheels, from the two parallel pods and the distance between them. Kinetic sends those lengths with each test: the measured turn radius once the angular ramp has run, otherwise the track width as your library means it (for the Kinetic follower on mecanum, the track width plus the wheelbase). Without them, a test that needs the robot's pose refuses with a message. See [Drive tests](protocol.md#drive-tests).

### Other tools

Your library's own tuning OpModes and dashboards keep working next to Kinetic. Run one tuner at a time, and stop the **Kinetic Drive Tuning** OpMode before you INIT another OpMode. See [Running alongside other tools](integrations.md#running-alongside-other-tools).

## When something goes wrong

- The page says what blocks the robot and what to do: see [Drive Tuning will not start](troubleshooting.md#drive-tuning-will-not-start).
- A fault card names what tripped (a brownout sign, an over-current or stalled motor, a hub that stopped responding or reset). Fix the cause, then press **Clear**. The Hubs card on the **Hardware** page helps (see [Robot health](hardware.md#robot-health)).
- A result that looks wrong: check **Directions** first, then run the test again. The warnings on the result card say what to check.
