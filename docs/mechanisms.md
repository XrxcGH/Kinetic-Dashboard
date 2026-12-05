# Mechanisms

The **Mechanisms** page (in the **Tune** part of the side menu) sets up, checks, and tunes one mechanism at a time, step by step: a lift or slide, an arm, a turret, a flywheel, a roller (an intake, a conveyor, or a feeder), or a servo that moves between named positions (a claw, a wrist, or a gate). It measures where the mechanism's ends are, confirms that every motor and encoder turns the right way, finds starting gains with short robot tests, lets you tune them live, and writes one Java class for your code.

Kinetic is a practice and pit tool. Mechanism tests run only from a laptop on the robot's Wi-Fi, never in a match: in competition mode Kinetic sends no robot requests and the robot refuses every test (see [Match rules](controllers.md#match-rules)). The Driver Station stays the emergency stop.

## What you need

- The Kinetic robot library that ships with this app, deployed to the robot. It adds the OpMode **Kinetic Mechanism Tuning** (TeleOp, group "Kinetic"). Tests run only while that OpMode is in INIT or running; the page has an **INIT Mechanism Tuning** button for it. With an older library, the Safety card says the robot code does not list it.
- The robot's configuration names for the mechanism's motors (and its limit switch or servo, if any). The [Hardware](hardware.md) page lists them and can check each motor first.
- A charged battery: tests do not start below 12.0 V, and the robot warns below 12.5 V.
- The mechanism free to move through its whole travel, the robot on blocks for anything that spins, and one person at the laptop with a hand near **STOP** or **Esc**.
- The desktop app and your project folder, to write the class into your code. In a web browser you can run every step and copy the class instead.

To try it without a robot, run the simulator with its mechanisms (`--profile mechanisms`; see **Simulator** in the Kinetic repository's `robot/README.md`). It has a two-motor lift with a limit switch, an arm, a wrist servo, and a launcher flywheel.

## One session, start to finish

A plan for one practice session per mechanism. Do the first mechanism you need to score with first.

1. **Before power.** Charge the battery. Check by hand that the mechanism moves freely end to end, with nothing rubbing, and that cables reach.
2. **Names and wiring.** On [Hardware](hardware.md), start the device tester and run a **Sign check** on each motor, and the **Paired motors** nudge for two motors on one mechanism. Stop the device tester when you are done.
3. **Type and Devices.** On **Mechanisms**, click **New mechanism**, pick the type, give it a Java name, then pick its motors, encoder, followers, and limit switch.
4. **INIT Mechanism Tuning**, check **Robot on blocks / mechanism free to move**, and work down the steps on the left: **Calibrate**, **Check**, **Tune**, and **Save**.
5. **Deploy and try it.** Build and deploy, run an OpMode of yours that uses the new class, and watch the **Live** card settle at each named position.
6. **Retune with the game piece loaded.** Every value the page fills in is a starting point.

The page keeps each mechanism's setup in the Auto Builder project (`kinetic.project.json`, under `robot.mechanisms`), so the next session picks up where this one stopped. Save it with **Save** in the project bar at the top of the page.

## The page

| Part | What it shows |
|---|---|
| Project bar | Where the mechanisms are kept (`kinetic.project.json` in your project folder or on the robot), **Unsaved changes**, and **Save**. |
| Mechanism cards | One card per mechanism with its type and status (calibrated, checked, tuned, saved), plus **New mechanism**. |
| Steps (left) | **Type**, **Devices**, **Calibrate**, **Check**, **Tune**, and **Save**, each with an icon and words: done, needs attention, blocked, to do, not needed for this type, or locked. |
| Step body (middle) | The step's cards. A robot test is a card: what will move and how far, the power cap, the inputs with their limits, a hold-to-run button, then the result with the values it found, or the reason it stopped and a fix. |
| Safety (right) | Competition mode, the robot connection, whether **Kinetic Mechanism Tuning** is ready, the battery, the power cap, the soft limits, and **Robot on blocks / mechanism free to move**. |
| STOP and status | **STOP** is always on screen, with what the robot is doing and any fault (with **Clear**). |
| Live | The mechanism's position, velocity, and applied volts, from the running test or from the hardware monitor. |

## Safety

Every guard is enforced on the robot; the page only shows it.

- **Hold to run.** Every powered test runs only while you hold its button (or hold **Enter** on it). Letting go, **STOP**, or **Esc** anywhere on the page stops it. Space never stops a test.
- **Heartbeat.** The app tells the robot every 100 ms that it is still there. With no word for 250 ms, the robot sets every output to zero.
- **Power cap.** Tests use at most 40% of full power (or the lower **Max power in your code** from Calibrate). The nudge uses at most 35%, and jogging at most 20%.
- **Soft limits.** A lift, arm, or turret needs soft limits before it is driven under closed-loop control, and no test drives past them. A limit switch blocks its end too.
- **Stall.** A motor that pushes but does not move for 0.3 s stops the test.
- **Tracking.** A closed-loop run stops when the mechanism falls far behind its target and keeps falling behind, or moves the wrong way.
- **Battery and faults.** A test does not start below 12.0 V. A brownout, an unresponsive hub, or a hub reset stops the test and latches a fault; new tests wait until you press **Clear**.
- **Time cap.** Every test has one; a step on a mechanism with hard stops gets 4 s.
- **Restore.** Each test records every motor's run mode, direction, and zero-power behavior, sets RUN_WITHOUT_ENCODER and BRAKE (FLOAT while the mechanism is moved by hand), and puts all three back when the test ends, faults, or the OpMode stops. Nothing on the robot changes for good.

The page also refuses to start a test while it is not connected to the live robot (a replay does not count), while competition mode is on, while **Kinetic Mechanism Tuning** is not in INIT or running, or while **Robot on blocks / mechanism free to move** is not checked.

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

## Devices

Names come from the robot's configuration while it is connected (you can always type a name).

- **Motors** (motors or continuous-rotation servos for a roller): each with its **Direction** as your code sets it. Mark the one motor whose **Encoder** measures the mechanism; other motors on the same mechanism are **Followers** and get the same power. The direction is only a starting point: **Check** confirms it on the robot.
- **Limit switch** (optional; lift, arm, turret): a digital device, and whether it reads pressed at the zero end or the far end. With one, the code finds zero at every start.
- **Servo** (servo positions): the servo's name.
- **Feed device** (optional; flywheel): the motor or servo that pushes game pieces in.
- **Motor model**: pick the motor from Kinetic's motor list, or **Other** to type its free speed and encoder counts.

A device that another mechanism already uses is warned about, never refused.

## Calibrate

Calibrate finds where zero and the far end are, so positions can be in inches or degrees. Flywheels and rollers skip it: their speed is measured in encoder ticks per second.

| Card | What you do |
|---|---|
| **Sweep by hand** | Nothing is powered: the motors float while you move the mechanism from end stop to end stop. Press **Mark zero** at the bottom (or start), **Mark top** at the far end (**Mark far end** on a turret), and, on an arm, **Mark horizontal** with the arm level and pointing forward. The marks come from the encoder's live reading. |
| **Can't move it by hand: jog it with the motors at low power** | Hold to jog it slowly up or down (at most 20% power) and mark zero and the top as you reach them. Until both are marked, it stays inside a window of 300 ticks either side of where the first jog started (you can widen it). |
| **Marks and travel** | Type how far it moved from Zero to Top (for example 27 in, or 120°). Kinetic works out the ticks per unit. Sweep twice: the two sweeps must agree within 3%. |
| **Soft limits** | The lower and upper limits, and **Max power in your code**. Kinetic proposes limits 3% inside each end stop (**Use the proposal**). Tests and the generated code never drive past them. |

A lift or arm under gravity falls when its power is cut: hold it while you sweep.

For **servo positions**, Calibrate uses the **Kinetic Device Tester** OpMode instead (the card has the button that INITs it): find the servo's safe range with the [servo range finder](hardware.md#servo-range-finder), and name the positions your code uses (they become the class's setpoints). You can also type the range.

## Check

Check confirms every direction before any tuning. Directions are never flipped for you: **Reverse** is a button you press.

1. **Run mode**: nothing moves. Kinetic reads the run mode your code left on each motor. Kinetic's gains need RUN_WITHOUT_ENCODER (see [Run mode](#run-mode)). Run your own OpMode once first to see the mode it leaves, then INIT **Kinetic Mechanism Tuning**.
2. **Nudge**: each motor alone, then all of them together, until the encoder moves a little (at most 35% power and 5% of the travel). A lift or arm starts at its lower stop, records half a second of drift, and nudges upward only. Then answer the question (for example **Did the lift move up?**). When your eyes and the encoder disagree, the card shows both and asks for a new nudge after you fix it. A follower that turns the other way alone is named, with **Reverse**.
3. **Checks**: the self-test suite, about 20 to 40 seconds of holding. Each line is pass, warning, fail, or skipped, with a fix:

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

## Save

**Ready to save** lists what is done and what is missing: problems to fix, whether the directions were checked this session, whether the gains are tuned (with every gain 0 the class can be written, but the mechanism does not move under its own control until you tune it and save again), and which named positions ran this session.

For a lift, arm, or turret, **How it finds zero** picks the homing (see [Homing and the carryover from autonomous](#homing-and-the-carryover-from-autonomous)).

- **First save**: Kinetic writes one new class, `<Name>Mechanism.java`, in `TeamCode/src/main/java/org/firstinspires/ftc/teamcode/mechanisms/` (or a folder you choose). You see the whole file first, and an existing file is never replaced.
- **Later saves**: Kinetic changes only the values in the class's constants block. It shows each change as before and after, keeps a backup copy of the file, checks that the file did not change since you looked, and warns when the file has uncommitted changes. When a value on the robot differs from Kinetic's, you pick which one to keep.
- **In a web browser**: **Copy the class**, or **Copy the values** for your own class.

Kinetic never commits, never deletes a file, and never adds code to a file you wrote. Then the checklist shows **Applied on robot**, **Written**, and **Deployed**, with a link to **Code & Deploy**, and **Try it** lists each `goTo(<Name>Mechanism.Setpoint.<NAME>)` to try. Leaving the page with applied values that are not saved asks first.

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
- **Shot tables**: the [Shooter & Vision](shooter-vision.md) page builds a table of speeds by distance.

**Hub PIDF (legacy).** Many flywheels use the hub's own velocity loop: `setVelocity` in RUN_USING_ENCODER with `setVelocityPIDFCoefficients`. That keeps working, and the **Flywheel tuner** widget tunes it (see [Tuning](tuning.md#tuning-widgets-on-the-dashboard)). Kinetic's flywheel path uses volt gains in RUN_WITHOUT_ENCODER instead: its units are known and it is compensated for the battery. Do not mix the two on one motor.

## The velocity wrap

A REV hub reports a motor's velocity as a 16-bit number, so a very fast, high-resolution encoder can read wrong past 32,767 counts per second. `KineticMechanismControl` compares the reading with the change in position and corrects one that is off by a multiple of 65,536. Most FTC motor encoders never get near it; an external encoder on a fast flywheel can.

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
| A test stops with "released" | You let go of the hold button. | Keep holding the button (or **Enter**) until the test finishes. |
| A test does not start | See the Safety card: the robot is not connected, **Kinetic Mechanism Tuning** is not in INIT, the battery is below 12.0 V, or the on-blocks box is not checked. | Fix what the card names. |

For the robot's own messages, see [Troubleshooting](troubleshooting.md).
