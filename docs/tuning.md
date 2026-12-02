# Tuning

Change constants **while the robot runs**, keep the good values on the robot, and write them back into the code: no redeploy for every try.

## Tunables page

Kinetic lists every registered constants class (see [Put Kinetic in your robot code](robot-setup.md#recommended-make-your-constants-tunable)) as groups, for example `MyConstants.Arm` for a nested class `Arm` inside `MyConstants`.

| You see | Meaning |
|---|---|
| A value field | The value on the robot right now. Edit it and press **Enter** (or use the step buttons): the robot gets it at once. |
| **default** | The value compiled into the code. |
| A purple dot | Changed from the code's value. |
| **Saved** badge | Saved on the robot: applied at every robot start. |
| Gray, read-only | `static final` in the code (Java copies those values when it compiles, so they cannot change live). |
| FIXED / ADD / VERIFY / TUNE badge and text | The field's comment from the code (when a project folder is chosen). |

Every type works: numbers, true/false switches, text, enum dropdowns, lists, and tables (for example a shot table with one row per distance).

Use the search box and the filters (**Changed**, **Saved on robot**, **Read-only**) to find values fast.

## When a change takes effect

- Values read **every loop** change the robot's behavior at once.
- Values read **once at INIT** (objects built in `init()`) take effect at the **next INIT**. Stop and INIT again.

## Keep or undo

| Button | What it does |
|---|---|
| **Revert** (per field) | Back to the code's value; forgets the saved value. |
| **Save to robot** | Saves the changed values on the robot (`/sdcard/FIRST/kinetic/tunables.json`). They are applied at every start until reverted. |
| **Revert all** | Every field back to the code's values. |
| **Write to code…** | Shows each change as before/after, then writes the new values into the `.java` files of your project folder. Only the values change; comments and formatting stay. Build and deploy afterward. |

> Saved values make the robot differ from the code. The Driver Station shows a line at INIT while that is true. Before an event, write them into the code and revert the saved values.

## Tuning widgets on the dashboard

- **Number slider / number input / toggle / tunable** widgets edit one tunable or one robot input right on a dashboard tab.
- **PID tuner**: pick a setpoint topic and a measurement topic, then the gains (kP, kI, kD, kF). It graphs setpoint, measurement, and error, measures rise time, overshoot, settling time, and steady-state error, and keeps a history of the gain sets you tried (click one to restore it). Quick buttons halve, double, or nudge a gain by 10%.
- **Flywheel tuner**: target vs. measured speed, the at-speed band, the dip when a ball is fed, and the flywheel PIDF gains.

## A good tuning loop

1. Put the graph of the thing you tune next to its gains (a dashboard tab or the PID tuner).
2. Change one value at a time; note what happened (the Test Day page has notes).
3. **Save to robot** when it is good, so a restart does not lose it.
4. At the end: **Write to code**, build, deploy, commit, and revert the saved values.
