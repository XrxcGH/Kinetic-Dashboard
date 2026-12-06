# Shooter & Vision

The **Shooter & Vision** page puts everything for aiming and shooting on one screen: the camera and aim readout, the shot table, the flywheel, and a trajectory estimate. It is for robots that launch game pieces or have a camera.

## When the page appears

The page is in the menu only when the robot (or the last robot this laptop connected to) has something for it: a camera, vision topics (such as `Limelight/tx`), a shot table tunable, or flywheel topics or gains. On the page, each panel shows only when the robot has what it needs. A robot with none of them gets one card that says so, with **Show the panels anyway** and **Open the shooter and vision guide**; after showing them anyway, **Show only what this robot has** goes back.

To always or never list the page, use **Settings > Appearance > Shooter & Vision page in the menu** (**Automatic**, **Always**, or **Never**).

Every panel reads topics your code sends, and finds them by role first, so your own names work. The flywheel tuner, shot table, and trajectory read your shooter mechanism (a `Kinetic.mechanism` group named like shoot, flywheel, launch, outtake, cannon, or catapult), and the vision readout reads a camera group (`Kinetic.vision`, or the Limelight or AprilTag adapter, under any name). Without roles, they use the usual names (`Limelight/tx`, `Shooter/VelocityTps`, a tunable named `SHOT_TABLE`, and so on), and then shooter or flywheel topics they find by name. A topic you choose in a panel's settings always wins. See [How widgets find your data](robot-api.md#how-widgets-find-your-data).

**Quick-run OpModes** in the page header chooses the two OpModes the header's INIT, START, and STOP buttons run (a shooter tuner and a vision check). When the robot has no OpMode with the stored name, the page picks the first one whose name fits, such as one with "tuner" and "flywheel" in it.

## Vision

The panel is titled **Limelight** when the robot has one, and **Vision** otherwise.

- **Camera**: the live image through the robot, with a crosshair. The camera's **Automatic** choice shows a camera your code registers first and the Limelight after it; pick another in the camera settings, or use a **Robot port** or **Custom URL** source. The robot library serves the Limelight while a Limelight 3A is in the active hardware configuration. If it stays black, check that the configuration lists the Limelight, its green light, and the blue USB 3 port, then **Reconnect**. A USB webcam has no stream Kinetic can show yet (no webcam image yet): see [Streams and bandwidth](vision.md#streams-and-bandwidth) and [Cameras](robot-api.md#cameras).
- **Readout**: target found (✓ / ✕), **tx** with an aim bar that turns green when the target is centered, **ty**, **ta**, the tag IDs it sees, the range, the frame rate, and the latency. These come from your code, not from the camera stream: `KineticAdapters.limelight(limelight, "Limelight")`, `Kinetic.vision("Front")...send()`, or the AprilTag adapter send them with their roles, under any camera name. Older code that sends `Kinetic.put("Limelight/tx", result.getTx())` and the other `Limelight/` names works too. When the robot sends two or more cameras, a **Source** switch above the readout picks the one to show. A robot with a camera but no readout topics shows **No aim readout** in its place.
- **Limelight UI**: the full Limelight web page (pipelines, exposure, tag filters) opens on **Robot Web Apps**, forwarded through the robot. Download the pipeline afterward and keep it with your code. The **Vision** page also lists the pipelines and switches them for practice, and compares the MegaTag poses with odometry: see [Vision](vision.md#the-vision-page).

## Shot table

The shot table is the list of flywheel speeds per distance that the robot interpolates between: a tunable `double[][]` of `{distance, speed}` rows. Kinetic finds it by itself when it is named `SHOT_TABLE`, when another `double[][]` has SHOT, SHOOT, FLYWHEEL, or LAUNCH in its name, or when a TABLE or LOOKUP `double[][]` sits in a shooter group (such as `Constants.Shooter`). An arm's or a lift's lookup table does not count. Otherwise choose it in the panel's settings.

| You can | How |
|---|---|
| See it | The chart shows each row as a point and the line the robot follows between rows, with a marker at the current range and speed. |
| Edit it | Change a row, add one, delete one, sort by distance. Kinetic warns when rows are out of order. |
| Record a row | Drive (or carry) the robot to a spot, find the lowest speed that scores, and click **Record row**: it takes the live range and target speed. |
| Try it live | **Send to robot**. Most code reads the table at INIT, so INIT again. |
| Keep it | **Save on robot** (survives restarts), then **Write to code** at the end of the day (shows the change to `SHOT_TABLE` first). |

### Shot session

The **Shot session** panel is the shot log for a tuning session. **Record shot** takes the live range and target speed, adds a row to the session, and adds a row to the shot table. Each row then gets the taped distance and the result (with a **Diff** between the taped and the robot's range) and a note.

The result buttons use the words of the [season rules](settings.md#season-rules): for BIOBUZZ, **Into CELL** (✓), **Bounced out** (↺), **Missed HIVE** (✕), and **Wrong CELL** (⚠). With **None** (no season pack), they are **Score**, **High**, **Low**, and **Miss**. Shots saved by older versions keep their words.

Each row also keeps what the robot reported when the shot was recorded. A column stays empty when the robot does not send it.

| Column | What it shows |
|---|---|
| **Speed** and **Dip** | The target speed, and how far the flywheel speed dipped while feeding. |
| **Battery** | The battery volts (the `batteryVolts` role, else `Robot/Battery`). |
| **Pose** | The robot's position in inches and its heading, from the Field widget's main pose topic. |
| **Match** | While a [practice match](practice-match.md) runs: the period and the match time, such as **AUTO 0:12**. The column appears once a shot has one. |
| **Status** | **Scored**; **Scored but penalized** or **Not scored: outside the launch area** (with the rule and the foul) for a hit launched from outside the season's launch area; or a miss's own word. |

**Launch areas.** When the season pack has a launch-area rule, Kinetic checks the robot's outline at the shot's pose against the rule's launch areas (for the alliance chosen on the Practice Match page), and says why when it cannot: **No launch-area rule**, **Not checked: no robot pose**, **Not checked: no robot size**, **Not checked: no alliance chosen**, or **Not checked: a launch area is not on this field**. The BIOBUZZ pack has no launch-area rule, so its shots are never penalized here.

**During a practice match.** When a result counts toward a scoring achievement of the pack, the row offers **+1** with the achievement's name to count the shot on the [practice scorer](practice-match.md#score-the-match), and then says **Counted on the scorer**. A result that only feeds an estimate gets no button: BIOBUZZ **Into CELL** feeds the HIVE TIP estimate, and you count the tip itself on the scorer.

**Add a row per launch** (shown when the robot sends a launch count, see [Game counts](robot-api.md#game-counts)) adds a row each time the count goes up, such as "Launch detected at 1:12, choose a result". You choose the result; Kinetic never fills it in.

**Make rate** in the toolbar is the shots that hit out of the shots with a result.

When the robot sends a held count (see [Game counts](robot-api.md#game-counts)), the page header shows how many game pieces the robot holds, such as "Held 3 of 4 (rule)" against the season's possession limit, with "risk of" and the rule above the limit. It is hidden in competition mode.

Export the session as **Markdown** or **CSV**, or copy it as Markdown. The CSV has the columns `n`, `time`, `robot_range_in`, `taped_in`, `target_tps`, `actual_tps`, `dip_pct`, `result`, `note`, `x`, `y`, `heading`, `frame`, `battery_v`, `legal`, `status`, `match_id`, `match_s`, and `period`; the Markdown adds the make rate and the scoring rows as Java to paste into the shot table. While a recording runs, each shot also writes a **Shot** mark into it (see [Marks and match phases](logs-replay.md#marks-and-match-phases)).

For a robot with a shooter tuning OpMode wired to Kinetic, the speed, the range, flywheel on/off, and **Record row** work from the laptop, and the recorded rows appear in the list. [Example: team 38063's robot](examples/team-38063.md) shows one such wiring.

## Flywheel tuning

The **Flywheel tuner** (default topics `Shooter/TargetTps`, `Shooter/VelocityTps`, and `Shooter/AtSpeed`, or your own shooter topics, marked **Found automatically**) graphs the target and the measured speed with the at-speed band, measures how fast the wheel gets to speed and how deep it dips when a ball goes through, and edits the flywheel PIDF gains next to the graph. Gains applied at INIT need an INIT to take effect.

## Trajectory estimate

Enter the wheel size, encoder ticks per turn, a slip factor, the launch angle, and the exit and target heights. Kinetic draws the ball's path for the current speed and finds the speed needed for a distance. Use it to pick starting speeds; the shot table measured on the field is the truth.
