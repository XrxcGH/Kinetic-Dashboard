# Mechanisms

The **Mechanisms** page (under **Robot** in the side menu) sets up, checks, and tunes one mechanism at a time, step by step: a lift or slide, an arm, a turret, a flywheel, a roller (an intake, a conveyor, or a feeder), or a servo that moves between named positions (a claw, a wrist, or a gate). It measures where the mechanism's ends are, confirms that every motor and encoder turns the right way, finds starting gains with short robot tests, lets you tune them live, and writes one Java class for your code.

Kinetic is a practice and pit tool. Mechanism tests run only from a laptop on the robot's Wi-Fi, never in a match: in competition mode Kinetic sends no robot requests and the robot refuses every test (see [Match rules](controllers.md#match-rules)). The Driver Station stays the emergency stop.

## What you need

- The Kinetic robot library that ships with this app, deployed to the robot. It adds the OpMode **Kinetic Mechanism Tuning** (TeleOp, group "Kinetic"). Tests run only while that OpMode is in INIT or running; the page has an **INIT Mechanism Tuning** button for it. With an older library, the Safety card says the robot code does not list it.
- The robot's configuration names for the mechanism's motors (and its limit switch or servo, if any). The [Hardware](hardware.md) page lists them and can check each motor first.
- A charged battery: tests do not start below 12.0 V, and the robot warns below 12.5 V.
- The mechanism free to move through its whole travel, the robot on blocks for anything that spins, and the Driver Hub in your hand while tests run.
- The desktop app and your project folder, to write the class into your code. In a web browser you can run every step and copy the class instead.

To try it without a robot, run the simulator from Kinetic's source code with its mechanisms: add `--profile mechanisms` to the command in [Try it without a robot](getting-started.md#5-try-it-without-a-robot). The simulator that **Start the simulator** runs has none. With them, it has a two-motor lift with a limit switch, an arm, a wrist servo, a launcher flywheel, and a turret on a slip ring. Add `--physics-flywheel` and the launcher takes a game-piece load, so a burst shows speed dips.

## One session, start to finish

A plan for one practice session per mechanism. Do the first mechanism you need to score with first.

1. **Before power.** Charge the battery. Check by hand that the mechanism moves freely end to end, with nothing rubbing, and that cables reach.
2. **Names and wiring.** On [Hardware](hardware.md), start the Device Tester and run a **Sign check** on each motor, and the **Paired motors** nudge for two motors on one mechanism. Stop the Device Tester when you are done.
3. **Type and Devices.** On **Mechanisms**, click **New mechanism**, pick the type, give it a Java name, then pick its motors, encoder, followers, and limit switch.
4. **INIT Mechanism Tuning**, check **Robot on blocks / mechanism free to move**, and work down the steps on the left: **Calibrate**, **Check**, **Tune**, and **Save**.
5. **Deploy and try it.** Build and deploy, run an OpMode of yours that uses the new class, and watch the **Live** card settle at each named position.
6. **Retune with the game piece loaded.** Every value the page fills in is a starting point.

The page keeps each mechanism's setup in the Auto Builder project (`kinetic.project.json`, under `robot.mechanisms`), so the next session picks up where this one stopped. Save it with **Save** in the project bar at the top of the page.

## The page

| Part | What it shows |
|---|---|
| Project bar | Where the mechanisms are kept (`kinetic.project.json` in your project folder or on the robot), **Unsaved changes**, and **Save**. With nothing open yet, **Open project folder** (desktop app only) and **Open from the robot** (while a robot is connected) open the project with the mechanisms set up before. With nothing open and no mechanism yet, it reads **No project open** and **Save** is off. **Auto Builder** goes to the autos in the same project. |
| Mechanism cards | One card per mechanism with its type and status (calibrated, checked, tuned, saved), plus **New mechanism**. With no mechanisms yet, the page shows the six steps and a **New mechanism** button instead. |
| Steps (left) | **Type**, **Devices**, **Calibrate**, **Check**, **Tune**, and **Save**, each with an icon and words: done, needs attention, blocked, to do, not needed for this type, or locked. |
| Step body (middle) | The step's cards. A robot test is a card: what will move and how far, the power cap, the inputs with their limits, its **Start** (and its own **STOP** while its countdown or run is going), then the result with the values it found, or the reason it stopped and a fix. |
| Safety (right) | Competition mode, the robot connection, whether **Kinetic Mechanism Tuning** is ready, the battery, the gamepad remote, the power cap, the soft limits, and **Robot on blocks / mechanism free to move**. |
| STOP and status | **STOP** is always on screen, with what the robot is doing and any fault (with **Clear**). |
| Live | The mechanism's position, velocity, and applied volts, from the running test or from the hardware monitor. |
| Live view (Calibrate) | A drawing of the mechanism that follows the robot (see [The mechanism view](#the-mechanism-view)). |

While the robot is not responding, or after the connection is lost, the page says how old the live readings are, such as **Last values, 0:20 ago**, and shows them in gray (see [Kinetic does not connect](troubleshooting.md#kinetic-does-not-connect)).

## Safety

Every guard is enforced on the robot; the page only shows it.

- **Start and stop.** One click starts a test. A test that moves starts after a short countdown, then runs until it ends. **To stop:** any key, a click, **STOP**, or gamepad **X**. If it does not stop, press **STOP** on the Driver Station. If that fails, turn off the robot's main power switch if you can reach it safely. Keep clear of a raised lift or arm: it can drop when the power goes off. **Esc** also ends the Mechanism Tuning OpMode; the marks, results, and gains stay, and **INIT Mechanism Tuning** starts it again. The other keys, a click, **STOP** in the run view, and gamepad **X** end only the test. The sweep stops with **Esc**, **STOP**, or gamepad **X**, so its Mark buttons stay usable, and **Jog** still runs only while you hold it. The first test that moves in each app session asks you to practice stopping once. See [Starting and stopping a test](tuning.md#starting-and-stopping-a-test). With **Require holding the button** on in **Run options**, every powered test runs only while you hold its button (or **Enter**).
- **Heartbeat.** The app tells the robot every 100 ms that it is still there. With no word for 250 ms, the robot sets every output to zero.
- **Power cap.** Tests use at most 40% of full power (or the lower **Max power in your code** from Calibrate). The nudge uses at most 35%, and jogging at most 20%.
- **Soft limits.** A lift, arm, or turret needs soft limits before it is driven under closed-loop control, and no test drives past them. A limit switch blocks its end too.
- **Stall.** A motor that pushes but does not move for 0.3 s stops the test.
- **Tracking.** A closed-loop run stops when the mechanism falls far behind its target and keeps falling behind, or moves the wrong way.
- **Battery and faults.** A test does not start below 12.0 V. A brownout, an unresponsive hub, or a hub reset stops the test and latches a fault; new tests wait until you press **Clear**.
- **Time cap.** Every test has one; a step on a mechanism with hard stops gets 4 s.
- **Restore.** Each test records every motor's run mode, direction, and zero-power behavior, sets RUN_WITHOUT_ENCODER and BRAKE (FLOAT while the mechanism is moved by hand), and puts all three back when the test ends, faults, or the OpMode stops. Nothing on the robot changes for good.

The page also refuses to start a test while it is not connected to the live robot (a replay does not count), while competition mode is on, or while **Kinetic Mechanism Tuning** is not in INIT or running. While **Robot on blocks / mechanism free to move** is not checked, a powered test's Start reads **Free to move: start**: pressing it checks the box and starts the test (with **Require holding the button**, check the box first). A run above the test power cap (**Max speed** at 100%, or a burst with a raised power limit) needs the box checked first, then reads **Allow full power: start** once per app session, and its countdown says **Full power**.

### Solo rules on the robot

With robot library 1.9.7 or later, the robot applies these rules itself to every test one person starts (not to **Jog** or a run you hold):

- **Stall**: 0.3 power or more for 0.75 s while the mechanism turns slower than 2% of the motor's top speed stops the test. The robot reads the top speed from the motor model you picked in Kinetic (or the free speed you typed for Other), or from the motor type in its configuration; without any of them, it refuses the test and says so.
- **A before Max speed**: it waits with the motor off until you press **A**, and the prompt names the power. With no **A** in 30 s, the test ends.
- **Stops**: **X**, **B**, or **BACK** on either gamepad stops a test.
- **Review**: after a result of a test you stand back or walk up for, **A** keeps it, **X** runs it again, and **B** discards it (the card shows its previous result, with **Undo**). With no answer in 20 s, the result stands. The sweep, **Jog**, and **Setpoint run** have no review.
- **Output cap**: no test, the **Burst** feeder included, drives a motor above `Kinetic.tuning.maxPower` (0.6 by default; **Max speed** is exempt from the default only). The tuning OpMode's INIT line shows the cap, and the Device Tester keeps every power within it and says so in its reply.

The run view shows the robot's prompt while it waits, and in the simulator small **A**, **X**, and **B** buttons answer it. These rules are not yet hub-tested.

## Type

The mechanism's name becomes its Java class, `<Name>Mechanism.java`, so it has no spaces. Then pick its type and units:

| Type | Units | Gravity |
|---|---|---|
| **Lift** | inches or ticks | **Vertical: gravity pulls it down**, or **Horizontal slide: no gravity**. |
| **Arm** | degrees, revolutions, or ticks | **Gravity pulls it down (most when level)**, or **Counterbalanced or on a vertical axis: no gravity**. |
| **Turret** | degrees, revolutions, or ticks | None. |
| **Flywheel**, **Roller** | ticks or revolutions per second | None. |
| **Servo positions** | 0 to 1 (the servo's position) | None. |

Changing the units later clears the soft limits, setpoints, and tuned gains, because they were measured in the old units. Changing the type asks first and clears what was measured for the old type.

### Mounted on

For a wrist that rides on another arm, **Mounted on** (optional) picks that arm from the project's arms; **None (on the robot)** clears it. Only an arm or a servo can be mounted, never on itself, and the chain of arms must end on the robot.

- **A motor wrist** (an arm with **Gravity pulls it down (most when level)**, cosine gravity): gravity depends on the wrist's real angle, its own plus the arm's. The generated class gets `parentAngle(radians)`: call it every loop, before `update()`, with the arm's angle from level in radians, and `update()` passes it to the gains as `gravityAngleOffset` (see [Gains in volts](robot-api.md#gains-in-volts)). In Calibrate, **Mark horizontal** with the wrist in line with its arm.
- **A servo wrist**, or an arm with no gravity: it only records which arm carries it; the generated code is the same.

```java
// every loop, with the arm in degrees
wrist.parentAngle(Math.toRadians(arm.position() - ArmMechanism.HORIZONTAL_DEG));
wrist.update();
```

## Devices

Names come from the robot's configuration while it is connected (you can always type a name).

- **Motors** (motors or continuous-rotation servos for a roller): each with its **Direction** as your code sets it. Mark the one motor whose **Encoder** measures the mechanism; other motors on the same mechanism are **Followers** and get the same power. The direction is only a starting point: **Check** confirms it on the robot. In a starter template project, **Use these names** takes each direction from `RobotConstants.java` when it can read it.
- **Limit switch** (optional; lift, arm, turret): a digital device, and whether it reads pressed at the zero end or the far end. With one, the code finds zero at every start.
- **Servo** (servo positions): the servo's name.
- **Feed device** (optional; flywheel): the motor or servo that pushes game pieces in.
- **Motor model**: pick the motor from Kinetic's motor list, or **Other** to type its free speed and encoder counts.

A device that another mechanism already uses is warned about, never refused.

### Position feedback for a servo

A servo with a fourth wire (analog position feedback) can report where it really is. For a **Servo positions** mechanism, turn on **Has position feedback** and type the **Feedback analog input** the wire is plugged into. The generated class then reads the feedback: `position()` is the measured position, `atTarget()` is true within `TOLERANCE_POSITION` of the target, and `stuck()` says a move took longer than `MOVE_S` (blocked, or the feedback is not wired), so its auto command finishes at the target or when stuck. Measure `VOLTS_AT_0` and `VOLTS_AT_1` (the feedback volts at positions 0 and 1; 0 and 3.3 V to start) with the [feedback servo readout](hardware.md#servo-range-finder) on the Hardware page.

## Calibrate

Calibrate finds where zero and the far end are, so positions can be in inches or degrees. Flywheels and rollers skip it: their speed is measured in encoder ticks per second.

| Card | What you do |
|---|---|
| **Sweep by hand** | Nothing is powered: press **Start the sweep**, and the motors float while you move the mechanism from end stop to end stop. Press **Mark zero** at the bottom (or start), **Mark top** at the far end (**Mark far end** on a turret), and, on an arm, **Mark horizontal** with the arm level and pointing forward. Each Mark button has a timed twin, such as **Mark zero in 5 s**, that marks after a countdown so you can get to the mechanism first. You can also let Kinetic mark them: once the mechanism has moved, hold it still for 1.5 s and Kinetic sets the next mark (zero, then the far end, then horizontal on an arm), with a chime and **Undo**. It marks only after the mechanism has moved, and never twice at the same spot. **A** on the gamepad sets the next mark too, while the sweep runs. The marks come from the encoder's live reading. The sweep shows as a band at the top, so the page stays usable; press **STOP** when you are done. |
| **Can't move it by hand: jog it with the motors at low power** | Hold to jog it slowly up or down (at most 20% power) and mark zero and the top as you reach them. Until both are marked, it stays inside a window of 300 ticks either side of where the first jog started (you can widen it). |
| **Marks and travel** | Type how far it moved from Zero to Top (for example 27 in, or 120°). Kinetic works out the ticks per unit. Sweep twice: the two sweeps must agree within 3%. |
| **Soft limits** | The lower and upper limits, and **Max power in your code**. Kinetic proposes limits 3% inside each end stop (**Use the proposal**). Tests and the generated code never drive past them. |

A lift or arm under gravity falls when its power is cut: hold it while you sweep, and let the automatic marks, gamepad **A**, or the timed Mark buttons mark it while your hands stay on it.

For **servo positions**, Calibrate uses the **Kinetic Device Tester** OpMode instead (the card has the button that INITs it): find the servo's safe range with the [servo range finder](hardware.md#servo-range-finder), and name the positions your code uses (they become the class's setpoints). You can also type the range.

## Check

Check confirms every direction before any tuning. Directions are never flipped for you: **Reverse** is a button you press.

Check tests the directions in **Devices**, and passing it does not change your code. In a starter template project, **Check** and **Save** show a warning while a direction constant in `RobotConstants.java` differs or cannot be read. Save the values with **Write the values** on the **Save** step (or type what the warning names; Kinetic never writes a turret's direction), then build and deploy, before the first START.

1. **Run mode**: **Read the modes** starts at once, and nothing moves. Kinetic reads the run mode your code left on each motor. Kinetic's gains need RUN_WITHOUT_ENCODER (see [Run mode](#run-mode)). Run your own OpMode once first to see the mode it leaves, then INIT **Kinetic Mechanism Tuning**.
2. **Nudge**: press **Nudge**, and it moves each motor alone, then all of them together, until the encoder moves a little (at most 35% power and 5% of the travel). A lift or arm starts at its lower stop, records half a second of drift, and nudges upward only. Then answer the question (for example **Did the lift move up?**). When your eyes and the encoder disagree, the card shows both and asks for a new nudge after you fix it. A follower that turns the other way alone is named, with **Reverse**.
3. **Checks**: **Run the checks** runs the self-test suite, about 20 to 40 seconds. Each line is pass, warning, fail, or skipped, with a fix:

| Check | What it checks |
|---|---|
| **Run mode** | Every motor was in RUN_WITHOUT_ENCODER. |
| **Encoder alive** | The encoder counts when the mechanism moves. |
| **Direction** | Positive power moves the mechanism up (or forward). |
| **Follower direction** | Each motor alone moves the encoder the same way. |
| **Follower agreement** | Two encoders on one mechanism agree within 5% of the move. |
| **Soft limits** | A slow move toward each limit stops inside it. |
| **Stall** | Nothing stalls during the powered moves (a flywheel or roller spins briefly). |
| **Homing** | The limit switch trips at the expected end, or stall homing stops within 2% of Zero. |
| **Servo** | The servo's range is set (servo positions). |
| **Zero-power FLOAT** | A flywheel that uses bang-bang control had every motor in FLOAT. Bang-bang control needs FLOAT, because BRAKE fights the pulses. Skipped for any other mechanism. |
| **Counted versus fed** | After a [burst](#flywheel-tools), your shot counter counted every game piece that was fed. Skipped until a burst has run. |

The mechanism is **Checked** when the directions are confirmed and no check failed. For servo positions, you move the servo and say which way it went, and the **Servo check** reads the range from Calibrate.

## Tune

Feedforward first, then kP, then kD, then kI only if it is needed. Each gain shows its units, and the page labels which [feedforward form](#volts-power-and-feedforward-forms) the gains use. Live gains go to the robot's tuning session at once and are read back before the graph is trusted; each one stays badged **Not saved** until the Save step writes it.

| Type | Cards |
|---|---|
| **Lift**, **Arm** | **Hold probe (kG and kS)**: Kinetic raises the volts at mid-travel (an arm: near horizontal) until it starts to rise, then lowers them until it starts to fall. The middle of that band is kG and half its width is a starting kS. The first probe finds each point twice, the second time more slowly, to get a steadier kS, so it takes about 3 seconds longer than the repeats. **Repeat at 25% and 75% of the travel** finds a spring or surgical tubing (the hold volts change along the travel). An optional **step** estimates kV. Then **Live gains**, and **Step between two positions (kP, then kD)**: raise kP until it overshoots, then add kD until the overshoot is gone. Then the motion profile (a suggested maximum velocity and acceleration from what the motor can reach at 10 V) and the setpoints. kI only if it settles short under load. |
| **Turret** | **Static friction (kS)** from a nudge, then kP and kD with steps between two angles, and the setpoints. |
| **Flywheel** | **Ramp (kS and kV)**: the volts ramp up slowly, forward then reverse, and a line through speed against volts gives kS (where it starts turning) and kV (the slope). Then **Speed steps (kP)**: raise kP until the speed recovers quickly. Then the named speeds. |
| **Roller** | No gains: a **Stall check** runs it briefly at low power. |
| **Servo positions** | Named positions inside the range from Calibrate. |

The graph of each run shows the setpoint dashed and the measured value solid. Each named setpoint has its own **Run** card: it moves there with the live gains and holds it for a second.

A lift, arm, turret, or flywheel also gets **Measure automatically** and a flywheel gets **Flywheel tools**, both optional and described below. Their values are starting points: retune with the game piece loaded.

### Measure automatically

**Measure automatically (optional)** finds kS, kV, and kA together from three short runs, and kG too for a lift with a constant gravity term or an arm with a cosine gravity term (an arm needs its **Horizontal** mark from Calibrate first). It is an alternative to the hold probe and the ramp, and it can use the hold probe's values as a check on its own.

| Run | What moves | What it gives |
|---|---|---|
| **Run 1 of 3: slow ramp each way (quasistatic)** | The volts rise slowly in one direction, the mechanism coasts, then they rise slowly the other way. **Ramp rate** is 1 V/s by default (0.25 to 4). It stops near a soft limit or at the power cap. | Speed at each volt: kS and kV, and gravity gives kG. |
| **Run 2 of 3: quick step up (dynamic)** | A sudden constant push. **Volts** (4 V for a flywheel, 3.5 V for a lift or an arm, and 2 V for a turret) and **Duration** (1 s, 2 s for a flywheel). On a lift, arm, or turret, Kinetic lowers the volts so it travels less than 40% of the way to the soft limit. | How fast it gathers speed: kA. |
| **Run 3 of 3: quick step down (dynamic)** | The same push the other way. A turret or flywheel says "forward" and "in reverse". | Both directions in the fit, so friction and gravity can be told apart. |

**Start all three** (**Free to move: start all three** while the box is not checked) runs them in order, with a short countdown before each. After each run, press **A** on the gamepad to keep its result, or the next run waits 20 s: about 30 seconds in all with **A**, and about 90 seconds without. Each run also has its own Start (**Slow ramp** and the two **Quick step** buttons). Any key, a click, **STOP**, or gamepad **X** ends a run, and every [safety guard](#safety) applies. On an arm under gravity, which falls back to its lower soft limit after the quick step up, the sequence pauses before run 3: raise the arm, then press **Continue**, and run 3 starts after its countdown. **STOP** or **Esc** during the pause ends the sequence. **Esc**, in a run or in the pause, also ends the OpMode, and the runs that finished are kept. Each run waits for the one before it ("Run the slow ramp first."), and each runs once until you press **Reset**, which forgets the runs so each can run again. The list under the title says, for each of the four parts, **Not run yet**, how many samples were used ("120 of 150 samples used"), or **No usable samples**.

**Measured values** appears when a run has samples:

- **The plot.** Each point is one sample: its speed, and the volts that went to speed (less what sped it up, and less what held it against gravity), with both directions on one line. The line's height at zero speed is about kS and its slope is about kV. Drag a box over points that look wrong, then press **E** to exclude them or **I** to include them again. The values update at once.
- **Verdicts.** Each is an icon plus words: whether the data was rich enough to tell every term apart, whether replaying the volts through the fitted model matches the run (the simulated-velocity R²), which gains are uncertain ("kS uncertain by 30%. Run the tests again over more travel."), whether kA is unreliable (for example when the mechanism reaches speed too fast to see its acceleration), and whether only slow ramp data was used. A run that shows the encoder did not move, or counted the other way, is refused with the fix.
- **The table.** **Hold probe and fit** (or **Fitted values** with no hold probe) lists each gain with the hold probe's value, the fitted value, the difference, and the **New value** the button would write. When the travel was too short for a fit, kS and kG come from the hold probe, and the verdicts say so.
- **Use these values** sets the gains now (the live gains go to the robot, like the other Tune cards) and **Save** writes them into the class. It reads **In use** when the mechanism already has them. It writes nothing when the run was refused, or when the fit is not usable and there is no hold probe.
- **Export CSV** saves every sample with the part it belongs to and whether it was used, excluded, or dropped (with the reason).
- **Export for SysId** saves one `.wpilog` of every sample, in meters or radians, for WPILib's SysId analysis. It needs the mechanism's units to become SI (for a lift in ticks, the spool diameter from Devices; for a turning mechanism in ticks, the motor and gearing). **Not yet checked in SysId**: nobody has loaded the file in the SysId app, so treat it as untested until that is done. The entry names in the file are not documented here for the same reason.

A recording that is running marks each test's start and end. Later, the [Model check](logs-replay.md#model-check) on the Logs & Recordings page tells you whether the measured gains still describe the mechanism.

#### Flywheel speed-up and spin-down

For a flywheel, two more cards sit under the panel.

**Flywheel speed-up (first order)** reads a finished quick step (Run 2 or 3, or a max speed run from [Flywheel tools](#flywheel-tools)). How fast the wheel gathers speed after a sudden constant push gives **K** (the steady speed per volt above kS), **τ** (the time to get about two thirds of the way there), **kV = 1/K**, and **kA = τ/K**. **Run to read** picks the run when there is more than one. A 5 s step duration lets the wheel reach steady speed; a verdict says when it did not ("Not at steady speed yet": K reads low, so kV reads high and kA is off), and when kS is 0 (kV reads high). **Use kV and kA** sets both.

**kP starting point (heuristic)** is kP = τ·α²/K for a **Speed-up α** you type (a range is shown; the default is the middle). It is a heuristic to start from, not a measured value: tune kP live with a game piece loaded. **Use this kP** sets it.

**Spin-down (coast)** spins the wheel up (**Spin-up volts**, **Spin-up time**), cuts the power with the motors floating, and records the spin-down (**Coast time**). Press **Spin up and coast**, and keep hands and game pieces clear of the wheel until it reads **Done**. The **Spin-down** card then fits slowing = a·v + b·v² and says how long the wheel takes to reach half speed and a tenth of its speed, and how many turns it makes on the way, next to the times it measured. A verdict flags a poor fit, or a run that ended before a tenth of the speed.

## Save

**Ready to save** lists what is done and what is missing: problems to fix, whether the directions were checked this session, whether the gains are tuned (with every gain 0 the class can be written, but the mechanism does not move under its own control until you tune it and save again), and which named positions ran this session.

For a lift, arm, or turret, **How it finds zero** picks the homing (see [Homing and the carryover from autonomous](#homing-and-the-carryover-from-autonomous)).

- **First save**: Kinetic writes one new class, `<Name>Mechanism.java`, in `TeamCode/src/main/java/org/firstinspires/ftc/teamcode/mechanisms/` (or a folder you choose). You see the whole file first, and an existing file is never replaced.
- **Later saves**: Kinetic changes only the values in the class's constants block. It shows each change as before and after, keeps a backup copy of the file, checks that the file did not change since you looked, and warns when the file has uncommitted changes. When a value on the robot differs from Kinetic's, you pick which one to keep.
- **In a web browser**: **Copy the class**, or **Copy the values** for your own class.

Kinetic never commits, never deletes a file, and never adds code to a file you wrote. Then the checklist shows **Applied on robot**, **Written**, and **Deployed**, with a link to **Code & Deploy**, and **Try it** lists each `goTo(<Name>Mechanism.Setpoint.<NAME>)` to try. Leaving the page with applied values that are not saved asks first.

### When your code already uses the hub's velocity control

A flywheel or roller class from Kinetic runs its motors in RUN_WITHOUT_ENCODER with volts gains. If your code already runs one of those motors with the hub's own velocity loop, the two controllers pull against each other. Before you save a flywheel or roller, the desktop app reads the Java and Kotlin files under `TeamCode/src/main` (not the Kinetic library copy in `com/kinetic`, and not the class Kinetic saved before) and looks for these calls on the mechanism's motors:

| Call | Counts when |
|---|---|
| `setVelocity(...)` | Always: it is the hub's velocity control. |
| `setVelocityPIDFCoefficients(...)` | Always. |
| `setPIDFCoefficients(RunMode.RUN_USING_ENCODER, ...)` | The run mode is RUN_USING_ENCODER (RUN_TO_POSITION does not count). |
| `setMode(RunMode.RUN_USING_ENCODER)` | The run mode is RUN_USING_ENCODER. |

A call counts for a motor when the variable it is on was assigned from `hardwareMap.get(DcMotorEx.class, "<name>")` or `hardwareMap.dcMotor.get("<name>")` in the same file (a `String` constant for the name works too), when the variable has the motor's name, or when the call is right on such a `get(...)`. When the variable cannot be tied to a name (for example, the motor came in as a constructor parameter), the call counts if the same file names the motor in a string, and the card says "may already use". Comments and strings are ignored, and a variable assigned to a different device never counts. The **Run mode** card of the [Check step](#check) counts too: a motor your code left in RUN_USING_ENCODER. Kinetic reads nothing new from the robot for this. Kotlin property forms such as `motor.velocity = ...`, motors held in arrays or lists, and names built while the code runs are not recognized. Creating the mechanism class or writing its values waits until the read finishes.

When it finds one, **Ready to save** says so, and the card **Your code already uses the hub's velocity control** lists each place, such as "shooter already uses the hub's velocity control in Shooter.java:42. A Kinetic flywheel class would fight it.", with the call as written. **Read my code again** reads the files again after you change them. Pick one:

- **Save the values for the hub's PIDF** (recommended): a small class, `<Name>HubPidf.java`, in the same folder as the mechanism class. Your velocity code does not change. It holds:
  - `HUB_P`, `HUB_I`, `HUB_D`, and `HUB_F`: the hub PIDF starting values in hub units from this session's **Max speed** run (F = 32,767 ÷ the max ticks per second, P = F ÷ 10, I = P ÷ 10, and D = 0, with the caveats under [Flywheel tools](#flywheel-tools)), and `MAX_TICKS_PER_SECOND` with that run's power and battery volts. Without a Max speed run, the class leaves them out and says to run it.
  - `SPEED_<NAME>`: each named speed in ticks per second, for `setVelocity` (left out when the ticks per unit are not known).
  - `KS`, `KV`, `KA`, `KP`, `KI`, and `KD`: Kinetic's volts gains with their units (V, V per (tick/s), and so on), for reference. Kinetic does not convert volts gains into the hub's units, because the hub's units and loop rate are not measured.

  **Preview `<Name>HubPidf.java`** shows the whole file, and **Create `<Name>HubPidf.java`** writes it only when no file of that name exists (the robot's values are read back first, as for the other saves). **Copy the values class** puts the same text on the clipboard. The checklist's **Written** line names the file.
- **Save `<Name>Mechanism.java` anyway**: only if you take the hub's velocity control off those motors first (no `setVelocity`, no velocity PIDF, and RUN_WITHOUT_ENCODER). The preview, create, write, and **Copy the class** buttons wait until you tick "I will take the hub's velocity control off ... before I use ...".

### Values only, in your library's form

For teams with their own mechanism code, the Save step also has **Values only, in your library's form** (every type except servo positions). Kinetic writes numbers only, in the form your code already uses, and never adds code to your file. For `@KineticTunable` fields, use **Copy the values** above.

| Pick | Choices |
|---|---|
| **Library** | **SolversLib** or **FTCLib**. FTCLib has had no release since 2.1.1, and SolversLib keeps the same class and method names. NextFTC is not offered yet: its builder names have not been checked against a released version. |
| **Form** | **Elevator feedforward**, **Arm feedforward (radians)**, **Simple motor feedforward**, **PIDF controller**, **Motor velocity control (MotorEx)**, or **Motor position control (MotorEx)**, as many as fit this mechanism. |
| **Values in** | **Motor power (at 12 V)** (volts ÷ 12) or **Volts**, for the forms that take either. |
| **Position your code passes** | **Encoder ticks** or the mechanism's unit, for the forms that depend on it. The arm form is always in radians, and the card converts. |
| **Max ticks/s of your MotorEx** | For velocity control only: type it, or press **Read it from my code** (desktop app). The card says where the number came from; a catalog default is a guess, so check it against your MotorEx. |

The card then shows the form's call, a table of each argument with the Kinetic gain it takes, its value, and its units, and a sample line. **Copy the line** puts the sample on the clipboard. Notes say how the numbers convert (for example, kF in a PIDF controller multiplies the setpoint, so it is not kV, and kG in the arm form is the library's kCos). A flywheel also gets a note on putting a shot table into an `InterpLUT`: one `lut.add(x, y)` per row, then `lut.createLUT()`, and keep every lookup strictly inside the first and last rows.

In the desktop app, **Write it into your code** writes the numbers into your own file: name the file, the class, and the variable that holds the controller (and, optionally, the method that assigns it), press **Preview the changes** to see each line before and after, then **Write the values**. It keeps a backup, checks that the file did not change since the preview, and keeps a value you changed in code unless you pick Kinetic's. When it cannot write a value, it says why and you type that one yourself.

### The generated class

The class runs the library's `KineticMechanismControl` (see [Mechanism control](robot-api.md#mechanism-control)). Call `init(hardwareMap)` once and `update()` every loop:

| Call | Does |
|---|---|
| `init(hardwareMap)` | Gets the motors, sets their directions (the ones **Check** confirmed), RUN_WITHOUT_ENCODER, and BRAKE (FLOAT for a flywheel or roller). |
| `update()` | Finds zero first when it is not known (lift, arm, turret), then runs the controller and sets the motor power. |
| `goTo(Setpoint)`, `goTo(value)` | Moves to a named position, or to a value kept inside the soft limits. A flywheel or roller spins at a named speed, or `velocity(value)`. |
| `atTarget()`, `position()` | At the target (the move finished, or at speed); where it is now. |
| `command(Setpoint)` | A `KineticCommand` for autos that finishes at the target (register it with `KineticNamedCommands`). |
| `stop()`, `zeroHere()`, `rehome()`, `homingFailed()` | Stop driving; set zero here; forget zero so the next `update()` homes again; homing gave up. |

The gains and limits are `@KineticTunable` constants, so they show on the [Tunables](tuning.md) page too.

## Volts, power, and feedforward forms

Kinetic's gains are **volts**, not power. The controller turns volts into power by dividing by the battery voltage, so the same gains work on a fresh battery and a tired one. The page shows each gain's "power at 12 V" (volts ÷ 12) next to it.

| Gain | Units ("unit" is the mechanism's unit: in, deg, rev, or ticks) |
|---|---|
| kS, kG | V |
| kV | V per (unit/s) |
| kA | V per (unit/s²) |
| kP | V per unit (a flywheel or roller: V per (unit/s)) |
| kI | V per (unit·s) (a flywheel or roller: V per unit) |
| kD | V per (unit/s) (a flywheel or roller: V per (unit/s²)) |

Student guides mix feedforward forms, so the page names the one a gain set uses:

| Form | Formula | Used for |
|---|---|---|
| Elevator feedforward | kG + kS·sign(v) + kV·v + kA·a | A vertical lift. |
| Arm feedforward | kG·cos θ + kS·sign(v) + kV·v + kA·a | An arm; θ is the measured angle from horizontal. FTCLib and SolversLib call this kG **kCos**, and the page labels it **kG (kCos)**. |
| Simple feedforward | kS·sign(v) + kV·v + kA·a | Turrets, flywheels, rollers, and horizontal slides. |

kS and kG are constants; kV multiplies the reference velocity, not the target position. FTCLib's kF multiplies the setpoint instead, so kF values do not carry over to kV.

## Run mode

Run every motor of a mechanism in **RUN_WITHOUT_ENCODER**. In RUN_USING_ENCODER or RUN_TO_POSITION, `setPower` is a request to the hub's own speed or position loop, which then runs under Kinetic's: the two loops stack, and the gains no longer fit. The generated `init()` sets RUN_WITHOUT_ENCODER, and the **Run mode** check reports the mode your code left. If a mechanism worked on the Mechanisms page but not in your code, look for a `setMode` call elsewhere in your code first.

## Homing and the carryover from autonomous

A lift, arm, or turret has to know where zero is. The Save step's **How it finds zero**:

| Choice | What the class does at each start |
|---|---|
| **Limit switch** (the default with a switch) | Moves slowly toward the switch until it reads pressed. |
| **Stall homing** (recommended without a switch) | Moves slowly toward its end stop until the encoder stops. |
| **Zero here** | Trusts that the mechanism rests on its end stop when the robot starts. If it does not, every position is off, so the page warns. |

Homing drives at 1.5 V; stall homing stops when the encoder moves no faster than 20 ticks/s for 0.3 s. The generated class waits `HOME_TIMEOUT_S` before it gives up: 3 to 10 seconds, sized from the travel you calibrated and how fast the mechanism moves at 1.5 V (a tall lift needs more than a short arm). The class writes that number, with a comment on how it was found, when the file is saved, so if you change the travel or gains later, save again to refresh it. When homing gives up, `homingFailed()` is true and the motors stay off until you check the mechanism and call `rehome()`.

**Zero carries over from autonomous.** The class never resets the encoder and keeps zero in a static field, so TeleOp keeps the zero that autonomous found and does not home again, even if the mechanism ended autonomous up in the air. After the robot is power cycled, it homes on the first `update()`.

## Flywheels

- **Spin-up**: the ramp gives kS and kV, so most of the voltage comes from feedforward, and kP only fixes what is left.
- **Recovery**: raise kP until the speed comes back quickly after each shot without swinging above and below the target. Watch the graph while you feed game pieces.
- **Wait for it**: in your code, feed a game piece only when `atTarget()` is true.
- **Ramp, band, and bang-bang**: `KineticMechanismControl` can limit how fast the speed target climbs (`velocityRamp`), define "at speed" as a band that is wider above the target than below it (`atSpeedBand`), and run bang-bang control (`bangBang`, which needs FLOAT). See [Speed controls](robot-api.md#speed-and-turret-controls). The burst below suggests the band.
- **Shot tables**: the [Shooter & Vision](shooter-vision.md) page builds a table of speeds by distance.

**Hub PIDF (legacy).** Many flywheels use the hub's own velocity loop: `setVelocity` in RUN_USING_ENCODER with `setVelocityPIDFCoefficients`. That keeps working, and the **Flywheel tuner** card tunes it (see [Tuning](tuning.md#tuning-cards-on-the-dashboard)). Kinetic's flywheel path uses volt gains in RUN_WITHOUT_ENCODER instead: its units are known and it is compensated for the battery. Do not mix the two on one motor: the Save step warns when your code already uses the hub's loop (see [When your code already uses the hub's velocity control](#when-your-code-already-uses-the-hubs-velocity-control)).

## Flywheel tools

**Flywheel tools (optional)** is a group of cards at the bottom of a flywheel's Tune step. They shoot a burst of game pieces and show how far the wheel dips and how fast it recovers, check that your shot counter counted every piece, watch the wheel move between speeds, and find the hub's PIDF starting point from its top speed. The burst and max speed spin the wheel fast: put the robot on blocks or aim the wheel into a net, and start with a low **Power limit**. A run above the 40% test cap asks for **Allow full power: start** once per app session. Every card needs the motors and the encoder ticks per wheel turn, and most need kV or kP from the ramp first.

| Card | What it does |
|---|---|
| **Burst (dip, recovery, and shot detection)** | **Run the burst** holds the **Shot speed**, feeds the **Game pieces** (3 by default) one every **Time between feeds** (1 s), and measures each dip and recovery. A wheel that shoots in reverse takes a negative **Shot speed**. **At-speed band** (±5%) is what counts as at speed, and **Feeder push** is how long the feeder runs for each piece. The **Feeder** is its motor, its servo, or **By hand (the progress line says when)**; fed by hand, the countdown is longer so you can walk to the robot. |
| **Counted versus fed** | **Check the count**, after a burst, compares what you fed with your shot counter (a topic with the `launchCount` role). Nothing moves. The same check is **Counted versus fed** in the [Check step](#check). |
| **Exercise (the scripted pattern)** | **Exercise** ramps up to the **Top speed** you type, coasts, ramps down, then steps among 60%, 80%, and 100% of it (**Hold at each**), timing every move. It takes about 20 seconds and uses the live gains, so change a gain between runs and compare the tables. |
| **Two targets (near and far shot)** | **Switch between them** switches the wheel between a **Near shot speed** and a **Far shot speed** you type, so you see how fast it recovers between a near and a far shot. |
| **Max speed (hub PIDF starting point)** | **Find max speed** runs at the **Power (start low)** you type (100% by default) until the speed is steady (at most 5 s), then coasts. |

**Burst results.** The card lists the time to the at-speed band, the time to the first shot, the mean and worst dip, the mean recovery, shots per second, the first-shot overshoot, and the shot speed, then a table, **Each dip the encoder saw**, with how long the wheel took to get back in band after each piece. Two cards follow:

- **Suggested at-speed band** gives the band below and above the target, and a floor in the mechanism's units per second, as twice the ripple the wheel showed while it held the speed before the first feed, kept between 2% and 15%. These are Kinetic design values, not sourced. **Copy** puts a line such as `.atSpeedBand(0.05, 0.1, 20)` on the clipboard to add to your `KineticMechanismControl` setup.
- **Shot detection (dip calibration)** suggests a **Dip threshold** (about half the median dip), a **Time between shots** (about 0.7 × the time between feeds), and a window to **Ignore shots while it spins up** (1.5 × the time to the band), for a shot counter that counts dips. These too are Kinetic design values. The card says what a counter with these values would have counted on this burst. **Write into your code** shows the `@KineticTunable` number fields the robot sends, lets you pick the field that holds each value, and then writes through [Write to code](tuning.md#keep-or-undo), which shows each line first and keeps a backup. Without such fields it says to mark your counter's values `@KineticTunable`.

**Max speed** shows **Hub PIDF starting point (hub units, not Kinetic volts gains)**: **F**, **P** (F ÷ 10), **I** (P ÷ 10), **D** (0), the max speed used, and the battery volts. F is 32,767 ÷ the max ticks per second, as inferred from FIRST Global's worked example, not verified as a formula, and whether the hub's F compensates for the battery voltage is not verified either. A run below full power says F comes out too high. Hub PIDF changes do not last through a hub power cycle: set them in every OpMode. Kinetic never turns its volts gains into these.

## The mechanism view

**Live view** in the Calibrate step draws the mechanism as it moves: a lift bar, an arm angle, a turret pointer, a flywheel speed arc, a roller arrow, or a servo, with the target as a dashed ghost, the error in units, and the soft limits hatched. On the Dashboard, the **Mechanism view** card draws every mechanism the robot sends (see [Cards](widgets.md#mechanism-view)). Your robot code can also draw its own mechanism, such as a lift with a wrist on it, with `KineticMechanismView` (see [Drawing a mechanism](robot-api.md#drawing-a-mechanism)).

## The velocity wrap

A REV hub reports a motor's velocity as a 16-bit number, so a very fast, high-resolution encoder can read wrong past 32,767 counts per second. `KineticMechanismControl` compares the reading with the change in position and corrects one that is off by a multiple of 65,536. Most FTC motor encoders never get near it; an external encoder on a fast flywheel can.

## Test Day checks

On the [Test Day](test-day.md) page, the **Mechanism checks** card runs the same **Checks** suite on any mechanism set up in your project, then adds the report and the mechanism's gains to a checklist step as evidence. Test Day can also write a **Mechanism bring-up** starter checklist with one section per mechanism, in the order this page uses. The robot's burst, exercise, max speed, and coast-down tests are on this page, in the Tune step.

## Troubleshooting

| You see | Usually | Do this |
|---|---|---|
| One motor gets hot | Two motors on the mechanism fight each other. | Run **Check**: **Follower direction** names the reversed one. Reverse it, then nudge again. |
| It falls when stopped | kG is too low, or the motors are not in BRAKE. | Run the hold probe again with the game piece loaded; make sure the code sets BRAKE. |
| It oscillates | kP is too high. | Lower kP, or add kD. |
| It worked on the Mechanisms page but not in my code | Your code sets RUN_USING_ENCODER (or RUN_TO_POSITION) somewhere. | Remove that `setMode` call; see [Run mode](#run-mode). |
| The direction answer and the encoder disagree | A motor or the encoder is reversed. | Reverse the motor in Devices (or fix the encoder cable), then nudge again. |
| **Encoder alive** fails | The encoder cable is unplugged, or the wrong motor is marked **Encoder**. | Check the cable is in the same port number as the motor, and mark the motor whose encoder measures the mechanism. |
| The hold probe says it never drifted down | Friction, a spring, or surgical tubing holds it up. | Check it moves freely by hand, then probe again. |
| The hold volts change along the travel | A spring or surgical tubing pulls on it. | Tune at the height you score from, or remove the spring and probe again. |
| A test stops with "released" | You let go of the hold button (**Jog**, or any test with **Require holding the button** on). | Keep holding the button (or **Enter**) until the test finishes. |
| Measure automatically says kA is unreliable | The mechanism reaches speed too fast for the 50 ms velocity windows, or a belt or string is loose. | Check for a loose belt or string, then run the three runs again. |
| Measure automatically says the travel was too short | Fewer than 30 samples could be fitted. | Run the three runs again with more travel; until then, kS and kG come from the hold probe. |
| A test does not start | See the Safety card: the robot is not connected, **Kinetic Mechanism Tuning** is not in INIT, the battery is below 12.0 V, or (with **Require holding the button** on) the on-blocks box is not checked. | Fix what the card names. |

For the robot's own messages, see [Troubleshooting](troubleshooting.md).
