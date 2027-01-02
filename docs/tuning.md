# Tuning

Change constants **while the robot runs**, keep the good values on the robot, and write them back into the code: no redeploy for every try.

To measure a drivetrain's constants (directions, encoder scale, track width, feedforward, and the follower's gains) with guided tests instead of trying values by hand, use [Drive Tuning](drive-tuning.md).

To set up and tune a lift, arm, turret, flywheel, roller, or servo the same way, use the [Mechanisms guide](mechanisms.md). It finds the gains with short robot tests (in volts), lets you tune them live, and writes them into one class of your code. A mechanism's gains also show here as `@KineticTunable` constants.

## Starting and stopping a test

Drive Tuning, Mechanisms, and the Test Day **Mechanism checks** card start and stop robot tests the same way, so one person can run them.

- **Start** is one click. A test that moves starts after a countdown (3 s by default), and a test where your hands go on the powered robot counts down longer (10 s) so you can walk over. Nothing reaches the robot before 0, and any key or a click cancels the countdown. If the computer pauses for more than about a second and a half during a countdown, or the connection is lost, the countdown stops and nothing is sent: start it again.
- **To stop:** any key, a click, **STOP**, or gamepad **X**. If it does not stop, press **STOP** on the Driver Station. If that fails, turn off the robot's main power switch if you can reach it safely. Keep clear of a raised lift or arm: it can drop when the power goes off. Gamepad **X** works in Drive Tuning and Mechanisms. A test you move by hand, and a run whose values you edit while it runs, stop with **Esc**, **STOP**, or gamepad **X** instead, so you can still type and click. **Esc** also ends the OpMode, on every page and during a countdown or **Practice stopping** too: what the test measured stays, and the page has the button that starts the OpMode again. Any other key, a click, and **STOP** in the run view end only the test. The **STOP** beside the status line ends the OpMode too when no test is running, also during a countdown. Switching to another window or leaving the page stops a test too.
- **STOP** is always on the page, beside the status line, and in the title bar while an OpMode runs. A test card shows its own **STOP** only while its countdown or run is going.
- If the robot refuses a test, or the page cannot start it when you press Start, the run view says **Not started** with the reason. A countdown you cancel says **Canceled**, and nothing was sent to the robot.
- A test runs until it ends, you stop it, or its time limit runs out. Walking away does not stop it, so stay where you can see the robot.
- In the desktop app, the laptop's display stays awake while a run view counts down or runs with the robot connected. It can sleep again once the run ends, the run view closes, or the robot disconnects.
- **Practice stopping**: the first robot test in each app session (even one that only reads the robot), and the first **Start in 5 s**, ask you to practice once. A 5 s countdown starts and nothing moves; stop it the way you would stop a real test. It counts for every page.
- **Gamepad remote** (Drive Tuning and Mechanisms): **LB** and **RB** together on gamepad 1 or 2 start the test you last picked on the laptop, and **X** stops it. It needs a gamepad registered on the Driver Station. The page's status column says whether it is ready. Without it, a hands-on test asks you once per session to confirm that the Driver Hub is in your hand.
- **Run options**, on each test card, apply to every page: **Require holding the button** (tests that move run only while you hold Start, and letting go stops them), **Someone is at the laptop**, **Countdown before a test that moves**, **Countdown before a hands-on test**, **Sounds**, **Volume**, **Say the steps out loud**, and **Use the gamepad remote**.

Some tools outside the tests also start on a timer: **Record in 5 s** in the Vision page's [Accuracy test](vision.md#accuracy-test), **Freeze in 3 s** in the [Color tuner](vision.md#color-tuner), and **Start in 5 s** under **More** in the Autos & Field page's OpMode runner, which sends START after the countdown and STOP when the autonomous period ends. Any key or a click cancels each countdown; after **Start in 5 s**, it also stops the OpMode.

### When the robot runs the solo rules

With robot library 1.9.3 or later (drive tests) and 1.9.7 or later (mechanism tests), the robot enforces the one-person rules itself, and the app follows it:

- **X**, **B**, or **BACK** on either gamepad stops a test, and the legend reads "gamepad X or B".
- Before each trial of a fast test (**Top speed** or **Max speed**, for example), the robot waits for **A** on the gamepad. After a result, **A** keeps it, **X** runs it again, and **B** discards it (with **Undo** on the page); with no answer in 20 s the result stands. A run you hold has neither.
- While the robot waits, the run view shows its prompt, the state reads **Waiting**, and the time shown stands still.
- In the simulator, small **A**, **X**, and **B** buttons beside the prompt press them on the simulated gamepad.
- When the robot code calls `Kinetic.tuning.requireHold(true)`, **Require holding the button** shows on and locked. Your own setting stays as you left it.

The details are in [Drive Tuning](drive-tuning.md#solo-rules-on-the-robot) and [Mechanisms](mechanisms.md#solo-rules-on-the-robot). These rules are not yet hub-tested.

## Tunables page

Kinetic lists every registered constants class (see [Put Kinetic in your robot code](robot-setup.md#recommended-make-your-constants-tunable)) as groups, for example `MyConstants.Arm` for a nested class `Arm` inside `MyConstants`.

| You see | Meaning |
|---|---|
| A value field | The value on the robot right now. Edit it and press **Enter** (or use the step buttons): the robot gets it at once. |
| **Default** | The value compiled into the code, shown with at most 6 significant digits (hover it for the exact value). |
| A purple dot | Changed from the code's value. |
| **Saved** badge | Saved on the robot: applied at every robot start. |
| A lock and a plain value | Read-only: `static final` in the code (Java copies those values when it compiles, so they cannot change live). The group header says why once, for example **All read-only: static final**, and a group whose fields are all read-only starts closed (click its header or pick it in the group tree to open it). |
| FIXED / ADD / VERIFY / TUNE badge and text | The field's comment from the code. The desktop app reads it from your project folder. Without one (and in a browser), Kinetic reads it from the copy of your code that `kinetic.gradle` packs into the robot app (see [By hand](robot-setup.md#by-hand)). A long comment shows its start and **More**. One comment above several fields shows on the first of them, and the others say **Shared note: see** that field. |
| A label, with the Java name under it | The field's `@KineticTunable(label = ...)`. Its `description` shows with the field. |
| Units and range chips | `units`, and the range the robot enforces (`min` and `max`). A number shows its units next to its box instead of in a chip. Kinetic refuses a typed value outside the range before it sends anything. **Range ignored (see the robot log)** means the declared range is not valid, so the robot does not enforce it. A dashed chip is a unit read from the field name (for example `_SEC` or `_IN`) when the code declares none. |
| **Locked while running** | `@KineticTunable(whileRunning = false)`: the robot refuses a change while an OpMode is running (for example a gear ratio or a zero). Change it between OpModes. |

Every type works: numbers, true/false switches, text, enum dropdowns, lists, and tables (for example a shot table with one row per distance).

A list that must keep its length shows **Fixed length: N values** where the add and remove buttons would be, and you edit its values only. The robot says a list has a fixed length for an OpenCV `Scalar` (4 values) or `Rect` (x, y, width, and height: 4 values), and for a `public static final` array, at its length. A `final` array stays editable for that reason, though other `static final` values are read-only. A value of another length is refused with a message that names the length. To change the length, remove `final` in your code. See [OpenCV values and fixed-length arrays](robot-api.md#opencv-values-and-fixed-length-arrays) and the [Color tuner](vision.md#color-tuner), which writes bounds and regions to such fields.

Use the search box and the filters (**Modified**, **Saved on robot**, **Read-only**) to find values fast. The search box looks in names and groups, and in the comments and descriptions when there are any.

When the robot code locks live tuning (`Kinetic.liveTuning(false)`), the page still shows the values, and a note says the robot refuses changes until its code unlocks them. See [Tunable constants](robot-api.md#tunable-constants) for `@KineticTunable`.

While the robot is not responding, or after the connection is lost, the page says how old its values are, such as **Last values, 0:20 ago**. Read-only values, defaults, and badges turn gray. The value fields keep their colors (see [Kinetic does not connect](troubleshooting.md#kinetic-does-not-connect)).

**Live gains.** Gains your code sends with `Kinetic.pidf` are listed under **Live gains from robot code**. The robot does not save them, so **Started at** is the value each had when Kinetic connected. A gain that differs reads **Modified**, and **Revert** (on the row, or **Revert all**) puts the starting value back. After a reconnect, the starting values are taken again, so a gain you changed before no longer reads **Modified**. The section then says so, with the time.

## Where a value comes from

When the page lists fields from more than one source, each field shows a badge with where the robot found it. A field from FTC Dashboard or Panels always shows its badge:

| Badge | Meaning |
|---|---|
| **Kinetic** | Registered with Kinetic in your robot code (`Kinetic.tunables` or `Kinetic.tunableField`). |
| **FTC Dashboard @Config** | Found in a class with FTC Dashboard's `@Config` annotation by `Kinetic.tunablesFromAnnotations()`. Under the field, a note says: "Also editable in FTC Dashboard. The last change wins." |
| **Panels @Configurable** | Found in a class with the Panels `@Configurable` annotation by `KineticPanels.configurables()`. |

FTC Dashboard and Panels write the same fields Kinetic does, and nothing arbitrates between the tools: the last change wins, whichever tool made it. Tune in one tool at a time, and look at the value here after a change in the other tool. Kinetic asks Panels to re-read a class after Kinetic changes one of its fields, so Panels shows the new value too. Finding `@Config` classes has not been tested on a Control Hub yet, and neither has finding Panels' fields (see [Objects, single fields, and other tools' annotations](robot-api.md#objects-single-fields-and-other-tools-annotations)).

A field whose type is a plain class (a `PARAMS`-style object, as in a Road Runner drive class) shows as a nested group named `Owner.FIELD`, for example `MyDrive.PARAMS`, up to three levels deep.

## When a change takes effect

- Values read **every loop** change the robot's behavior at once.
- Values read **once at INIT** (objects built in `init()`) take effect at the **next INIT**. Stop and INIT again.
- A **saved** value of an object that your code creates or replaces after the robot starts (`PARAMS = new Params()` in `init()`) is applied when the OpMode starts (**START**), or, before START, at once when your code calls `Kinetic.tunables(...)` again after it creates the object. If `init()` already uses the value, make that call, or create the object where you declare it. A value that you change after your code made the object stays, also when an older one is saved. When your code makes a new object at the next INIT, that object gets the saved value, so save the values you want to keep. While an OpMode runs, a saved value is applied only to a field that your code registers then for the first time or on a new object (a subsystem that is created late). An object that your code replaced during the run, or that Kinetic finds only because your code registers another class during the run, gets its saved values at the next **INIT**, also when you call `Kinetic.tunables(...)` again. When the object still does not exist at START, the robot log says that the value was not applied.

## Keep or undo

Kinetic uses the same three steps everywhere, left to right: **Try (live)**, **Keep on robot**, and **Write to code**. On this page a value is tried live as soon as you press **Enter**.

| Button | What it does |
|---|---|
| **Revert** (per field, the arrow at the end of the row) | Back to the code's value; forgets the saved value. It shows only on a field that is changed or saved. |
| **Keep on robot** | Saves the changed values on the robot (`/sdcard/FIRST/kinetic/tunables.json`). They are applied at every start until reverted. When your code creates the object that holds a value later, see [When a change takes effect](#when-a-change-takes-effect). |
| **Revert all** | Every field back to the code's values. |
| **Write to code…** | Shows each change as before/after, then writes the new values into the `.java` and `.kt` files of your project folder (Kotlin too: see the note under this table). Only the values change; comments and formatting stay. Build and deploy afterward. In the desktop app only. |
| **Snapshot…** | Lists every value on the robot that differs from your code, one line each (`<id> = <value>   (code <default>)`), with **Copy** and **Write to code…**. Use it to copy tuned values by hand, for example on a laptop without the project folder or for an OnBot Java team. |

**Kotlin.** **Write to code** also edits Kotlin files. It writes `@JvmField var NAME = value` and `var NAME = value` when the property is in an `object`, a `companion object`, or at the top of a file. Each change in the before/after list says whether it goes into a **Java** or a **Kotlin** file. It does not write a `const val` (a compile-time constant), a `val` (read-only), or a property of a class that is not in an object or companion object (it is not static on the JVM); the list says why, and the fix is to make it a `@JvmField var` in an object. As in Java, only the value changes, comments and formatting stay, and a second run changes nothing.

> Saved values make the robot differ from the code. The Driver Station shows a line at INIT while that is true. Before an event, write them into the code and revert the saved values.

## Tuning cards on the dashboard

- **Number slider / number input / toggle / tunable** cards edit one tunable or one robot input right on a dashboard tab. A slider takes its range from `@KineticTunable` when you set none.
- **Tunables**: every tunable constant in one card, with search, **Changed only**, **Revert all**, and a button that opens this page. The default **Testing** tab has one.
- **PID tuner**: pick a mechanism in **Mechanism** (its topics and live `Kinetic.pidf` gains follow), or pick a setpoint topic and a measurement topic, then the gains (kP, kI, kD, kF). It graphs setpoint, measurement, and error, measures rise time, overshoot, settling time, and steady-state error (and more: see [Step response numbers](#step-response-numbers)), and keeps a history of the gain sets you tried (click one to restore it). Quick buttons halve, double, or nudge a gain by 10%.
- **Flywheel tuner**: target vs. measured speed, the at-speed band, the dip when a ball is fed, the flywheel PIDF gains, the RMS speed error over the graph's window, and **Suggest kV and kA**, which fits the feedforward from the speed and applied volts the graph shows and says how far each gain is from the one in use (it needs the `appliedVolts` role). **Mechanism** is **Automatic** (your shooter group) or any other mechanism. Its gains are the live gains your code sends with `Kinetic.pidf` until you pick others; **Back to automatic** returns to them. See [How cards find your data](robot-api.md#how-cards-find-your-data).

## Step response numbers

A tuner measures the **last setpoint step** (a change of at least 5% of the new setpoint) from the data on its graph:

| Shown | Meaning |
|---|---|
| **Rise to 90%** | Time from the step to 90% of the change. |
| **Overshoot** | How far it went past the new setpoint, as a percent of the step. Over 10% is marked with a warning triangle. |
| **Settling** | Time until it stays inside the band for 0.3 s. |
| **Steady error** | Average error once settled (measured minus setpoint). |
| **Dip on feed**, **Recovery**, **Dips** | Flywheel tuner only: the deepest drop below the band in the last dip, the time to get back in, and the dips counted since the last step (game pieces fed). |

**More stats** adds **Rise 10–90%**, **Dead time** (from the step until the measurement starts to move), **Peak time**, **Settle to 5%** and **Settle to 2%** (until it stays within that share of the step), **ITAE** (the integral of time × absolute error after the step: lower is better for the same step size, and it grows with the step size), and **Steps** (the steps found in the last 60 seconds, when there is more than one; the numbers are the last step's).

**Add to tried sets** adds the current gains to **Tried gain sets** together with the numbers they gave, such as "rise 0.32 s, overshoot 4.1%, settle 0.80 s", so you can compare the gain sets you tried and click one to restore it. A set added by an older version of Kinetic shows only its note.

While you tune, a graph marks each gain you send from Kinetic ("kP 0.010 → 0.020"), the start and end of a test, and any [mark your robot code makes](robot-api.md#marks) with a labeled tick, so you can see what changed before a step. A recording keeps them too.

### Compare runs

The same numbers, worked out for a recording instead of live data, are on the Logs & Recordings page: **Analyze step** lists every setpoint step of a mechanism, and **Compare runs** overlays 2 to 4 runs, aligned at their step or at START, with a table whose best value in each row is marked "(best)". See [Step response and compare runs](logs-replay.md#step-response-and-compare-runs).

## A good tuning loop

1. Put the graph of the thing you tune next to its gains (a dashboard tab or the PID tuner).
2. Change one value at a time; note what happened (the Test Day page has notes).
3. **Keep on robot** when it is good, so a restart does not lose it.
4. At the end: **Write to code**, build, deploy, commit, and revert the saved values.
