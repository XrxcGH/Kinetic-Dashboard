# Shooter & Vision

The **Shooter & Vision** page puts everything for aiming and shooting on one screen: the camera and aim readout, the shot table, the flywheel, and a trajectory estimate. It is for robots that launch game pieces or have a camera.

## When the page appears

The page is in the menu only when the robot (or the last robot this laptop connected to) has something for it: a camera, vision topics (such as `Limelight/tx`), a shot table tunable, or flywheel topics or gains. On the page, each panel shows only when the robot has what it needs. A robot with none of them gets one card that says so, with **Show the panels anyway** and **Open the shooter and vision guide**; after showing them anyway, **Show only what this robot has** goes back.

To always or never list the page, use **Settings > Appearance > Shooter & Vision page in the menu** (**Automatic**, **Always**, or **Never**).

Every panel reads topics your code sends, and finds them by role first, so your own names work. The flywheel tuner, shot table, and trajectory read your shooter mechanism (a `Kinetic.mechanism` group your code describes as a `"flywheel"`, under any name, or one named like shoot, flywheel, launch, outtake, cannon, or catapult), and the vision readout reads a camera group (`Kinetic.vision`, or the Limelight or AprilTag adapter, under any name). Without roles, they use the usual names (`Limelight/tx`, `Shooter/VelocityTps`, a tunable named `SHOT_TABLE`, and so on), and then shooter or flywheel topics they find by name. A topic you choose in a panel's settings always wins. See [How cards find your data](robot-api.md#how-cards-find-your-data).

**OpModes** in the page header opens a small menu with **INIT**, **START**, and **STOP** for two OpModes: a shooter tuner and a vision check. **START** runs at once, as on the Driver Station. While one of them is in INIT or running, its name, its state, and **STOP** stay in the header outside the menu. **Choose OpModes…** in the menu picks the two. When the robot has no OpMode with the stored name, the page picks the first one whose name fits, such as one with "tuner" and "flywheel" in it.

While the robot is not responding, or after the connection is lost, the page header says how old the values are, such as **Last values, 0:20 ago**.

## Vision

The panel is titled **Limelight** when the robot has one, and **Vision** otherwise.

- **Camera**: the live image through the robot, with a crosshair. The camera's **Automatic** choice shows a camera your code registers first and the Limelight after it; pick another in the camera settings, or use a **Robot port** or **Custom URL** source. The robot library serves the Limelight while a Limelight 3A is in the active hardware configuration. If it stays black, check that the configuration lists the Limelight, its green light, and the blue USB 3 port, then **Reconnect**. A USB webcam has no stream Kinetic can show yet (no webcam image yet): see [Streams and bandwidth](vision.md#streams-and-bandwidth) and [Cameras](robot-api.md#cameras).
- **Readout**: target found (✓ / ✕), **tx** with an aim bar that turns green when the target is centered, **ty**, **ta**, the tag IDs it sees, the tag distance (camera to tag), the frame rate, and the latency. With no target, the angles, the area, and the distance show a dash, and the aim bar has no marker. These come from your code, not from the camera stream: `KineticAdapters.limelight(limelight, "Limelight")`, `Kinetic.vision("Front")...send()`, or the AprilTag adapter send them with their roles, under any camera name. Older code that sends `Kinetic.put("Limelight/tx", result.getTx())` and the other `Limelight/` names works too. When the robot sends two or more cameras, a **Source** switch above the readout picks the one to show. A robot with a camera but no readout topics shows **No aim readout** in its place.
- **Limelight UI**: the full Limelight web page (pipelines, exposure, tag filters) opens on **Robot Web Apps**, forwarded through the robot. Download the pipeline afterward and keep it with your code. The **Vision** page also lists the pipelines and switches them for practice, and compares the MegaTag poses with odometry: see [Vision](vision.md#the-vision-page).

## Shot table

The shot table is the list of flywheel speeds per distance that the robot interpolates between: a tunable `double[][]` of `{distance, speed}` rows. Kinetic finds it by itself when it is named `SHOT_TABLE`, when another `double[][]` has SHOT, SHOOT, FLYWHEEL, or LAUNCH in its name, or when a TABLE or LOOKUP `double[][]` sits in a shooter group (such as `Constants.Shooter`). An arm's or a lift's lookup table does not count. Otherwise choose it in the panel's settings. Other columns, such as a hood angle, are kept unchanged. A new row gets values between its neighbors, which follow its distance until you send the table; past the ends it gets the nearest row's. You edit these columns in your code.

| You can | How |
|---|---|
| See it | The chart shows each row as a point and the line the robot follows between rows, with a marker at the current goal distance and speed. |
| Edit it | Change a row, add one, delete one, sort by distance. Kinetic warns when rows are out of order. Other columns of your table, such as a hood angle, show as **Column 3** and so on; change them in your code. |
| Record a row | Drive (or carry) the robot to a spot, find the lowest speed that scores, and click **Record row**: it takes the live goal distance and target speed. When the camera has no target, there is no live distance, so nothing is recorded. |
| Try it live | **Try (live)**. Most code reads the table at INIT, so INIT again. |
| Keep it | **Keep on robot** (survives restarts), then **Write to code** at the end of the day (shows the change to `SHOT_TABLE` first). |
| Go back | **Restore rows** shows when the robot uses other rows than its code. It removes the rows you tried live or kept on the robot. **Revert** only throws away rows you have not sent. |
| Check a row | The **Shots** column shows how many shots near the row scored, such as 8/10, from the [shot session](#shot-session) (each shot counts for the nearest row within 3 in). It is a dash when no shot with a result is near the row. |
| Name the setup | **Hardware** opens **Hardware setup**: the compression, the wheel, and the hood the rows were captured on. See [Rows from an older setup](#rows-from-an-older-setup). |
| See the trend | **Fit** draws a straight line (**Line**) or a **Curve** over the rows. It is a guide only: the robot follows the rows, not the fit. See [Fit](#fit). |
| Add a row from the log | **Shot log by distance** (below) turns a distance that scores into a row. See [Promote a distance](#promote-a-distance). |

The table warns when its rows were captured at very different battery voltages (a spread of more than 1.0 V): a flywheel's top speed drops with the battery, so check the rows from the lowest battery again on a charged one.

### Rows from an older setup

**Hardware** (a button on the shot table) opens **Hardware setup**, which names the **Compression** (how far the wheel squeezes the game piece), the **Wheel** (its tread or part name), and the **Hood** (its angle or position), as free text kept on this laptop. New and promoted rows are tagged with the setup. After you change the setup, rows from the old one show a **Stale** tag, and shots logged before the change no longer count toward promoting a distance, because a table captured on a different setup may not still be right. Retake a stale row, or leave it if nothing that matters changed. The dialog can tag rows that have no setup yet.

### Fit

**Fit** is off by default. **Line** and **Curve** (a quadratic) draw the fit over the chart as a dashed line, and the bar says **Guide only** with the RMS error in the unit of the speeds and a leave-one-out error (how well the fit predicts a row it did not see, shown once there are enough rows). When one predicts unseen rows better, the bar says so. Use it to spot a row that does not fit the trend, then check that row on the field.

### Promote a distance

**Shot log by distance** (under the shot table) groups the shot session's shots into distance bins. For each bin it shows the shots that scored of those with a result since the setup last changed (and how many older shots there are), the speed, the battery, and a status:

| Status | Meaning |
|---|---|
| **Ready** | At least 10 shots, and at least 80% scored. The button reads **Add as row**, or **Replace row N** when the table already has a row near that distance. |
| **More shots needed** | Fewer than 10 shots with a result since the setup changed. |
| **Scores too low** | Under 80% scored. |
| **No speed recorded** | The scoring shots did not record a target speed. |
| **Stale** | Only shots from before the last setup change. |
| **In the table** | The table already has that speed at that distance. |

The row it adds is the median distance and target speed of the scoring shots. The numbers 10 and 80% are Kinetic design values chosen so a promoted row is very rarely a lucky streak, not a rule from FIRST. Promoting changes the draft only: press **Try (live)** to use it, **Keep on robot** to keep it, and **Write to code** to put it in your source.

### Shot session

The **Shot session** panel is the shot log for a tuning session. **Record shot** takes the live range and target speed, adds a row to the session, and adds a row to the shot table. Each row then gets the taped distance and the result (with a **Diff** between the taped and the robot's range) and a note. **How to run a shot session** above the table opens the steps; it starts closed, and stays open or closed the way you leave it.

To shoot from a few set spots, type them once in **Distances (in)**, such as 36, 48, and 60. Each new row starts with the current distance as its taped distance, and **Next distance** moves to the next one. The large **Made (M)** and **Missed (N)** buttons, readable from across the room, rate the oldest shot with no result; its row is highlighted and scrolled into view in the table. The M and N keys do the same when the cursor is not in a field. To say where a shot missed, press **Short**, **Long**, **Left**, or **Right** instead of Missed; each counts as a miss.

Each row's **Result** menu lists the words of the [season rules](settings.md#season-rules) with their symbols: for BIOBUZZ, **Into CELL** (✓), **Bounced out** (↺), **Missed HIVE** (✕), and **Wrong CELL** (⚠). With **None** (no season pack), they are **Score** (✓), **High** (↑), **Low** (↓), and **Miss** (✕). Every menu also has **Short** (−), **Long** (+), **Left** (←), and **Right** (→). Shots saved by older versions keep their words.

Each row also keeps what the robot reported when the shot was recorded. A column stays empty when the robot does not send it.

| Column | What it shows |
|---|---|
| **Speed** and **Dip** | The target speed, and how far the flywheel speed dipped while feeding. |
| **Battery** | The battery volts (the `batteryVolts` role, else `Robot/Battery`). |
| **Pose** | The robot's position in inches and its heading, from the Field card's main pose topic. |
| **Match** | While a [practice match](practice-match.md) runs: the period and the match time, such as **AUTO 0:12**. The column appears once a shot has one. |
| **Status** | **Scored**; **Scored but penalized** or **Not scored: outside the launch area** (with the rule and the foul) for a hit launched from outside the season's launch area; or a miss's own word. |

In a window 1024 px wide or narrower, the table hides **Dip**, **Battery**, and **Pose** so it fits without scrolling sideways. The Markdown and CSV exports keep them.

**Launch areas.** When the season pack has a launch-area rule, Kinetic checks the robot's outline at the shot's pose against the rule's launch areas (for the alliance chosen on the Practice Match page), and says why when it cannot: **No launch-area rule**, **Not checked: no robot pose**, **Not checked: no robot size**, **Not checked: no alliance chosen**, or **Not checked: a launch area is not on this field**. The BIOBUZZ pack has no launch-area rule, so its shots are never penalized here.

**During a practice match.** When a result counts toward a scoring achievement of the pack, the row offers **+1** with the achievement's name to count the shot on the [practice scorer](practice-match.md#score-the-match), and then says **Counted on the scorer**. A result that only feeds an estimate gets no button: BIOBUZZ **Into CELL** feeds the HIVE TIP estimate, and you count the tip itself on the scorer.

**Add a row per launch** (shown, and on by default, when the robot sends a launch count, see [Game counts](robot-api.md#game-counts)) adds a row each time the count goes up, such as "Launch detected at 1:12, choose a result". You choose the result; Kinetic never fills it in.

**Make rate** in the toolbar is the shots that hit out of the shots with a result.

When the robot sends a held count (see [Game counts](robot-api.md#game-counts)), the page header shows how many game pieces the robot holds, such as "Held 3 of 4 (rule)" against the season's possession limit, with "risk of" and the rule above the limit. It is hidden in competition mode.

Export the session as **Markdown** or **CSV**, or copy it as Markdown. The CSV has the columns `n`, `time`, `robot_range_in`, `taped_in`, `target_tps`, `actual_tps`, `dip_pct`, `result`, `note`, `x`, `y`, `heading`, `frame`, `battery_v`, `legal`, `status`, `match_id`, `match_s`, `period`, `piece`, `predicted_miss`, and `speed_unit`. `speed_unit` is the unit your robot sent, such as `rpm`: it applies to `target_tps` and `actual_tps`, which keep their names whatever the unit. It is empty for shots recorded before version 1.9.26. The Markdown adds the make rate and the scoring rows as Java to paste into the shot table. While a recording runs, each shot also writes a **Shot** mark into it (see [Marks and match phases](logs-replay.md#marks-and-match-phases)).

For a robot with a shooter tuning OpMode wired to Kinetic, the speed, the range, flywheel on/off, and **Record row** work from the laptop, and the recorded rows appear in the list. [Example: team 38063's robot](examples/team-38063.md) shows one such wiring.

### Shot analytics

The **Shot analytics** panel reads the shot session: the make rate, cycle time, and pieces per burst, then make rates by distance, battery, game piece, and result, and by distance and battery together. To see where on the field the shots came from, turn on **Shot map** on the [Autos & Field](autos-field.md) page: each square shows made of taken, such as 3/5, with a circle for makes and a cross for misses.

## Flywheel tuning

The **Flywheel tuner** (default topics `Shooter/TargetTps`, `Shooter/VelocityTps`, and `Shooter/AtSpeed`, or your own shooter topics, marked **Found automatically**) graphs the target and the measured speed with the at-speed band, measures how fast the wheel gets to speed and how deep it dips when a ball goes through, and edits the flywheel PIDF gains next to the graph. The band is a share of the target, but at least a floor that fits the unit your robot sends (25 ticks/s, 50 rpm, or 1 rev/s); you can type another floor in the settings. Gains applied at INIT need an INIT to take effect. It also shows the RMS speed error over its window, and **Suggest kV and kA** fits the feedforward from the speed and applied volts it graphs.

To measure a flywheel with guided robot tests (a first-order speed-up and spin-down, a burst of game pieces with the dip and recovery of each, a suggested at-speed band, a shot counter check, and the hub's PIDF starting point), use the [flywheel tools](mechanisms.md#flywheel-tools) on the Mechanisms page.

## Trajectory estimate

Enter the wheel size, encoder ticks per turn (not needed when your robot sends the speed in rpm, rev/s, rad/s, or deg/s), a slip factor, the launch angle, and the exit and target heights. Kinetic draws the ball's path for the current speed and finds the speed needed for a distance. While the camera has no target, the card uses the distance typed in its settings and marks it **typed**. **Needed** says **Not reachable** when no speed works at that launch angle: a **Basket** opening needs a ball that comes down into it, so it also shows when the robot is too close. Use it to pick starting speeds; the shot table measured on the field is the truth.
