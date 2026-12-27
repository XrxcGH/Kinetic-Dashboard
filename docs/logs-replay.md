# Logs & Recordings

The **Logs & Recordings** page has three tabs: **Kinetic log**, **Robot log**, and **Recordings**.

## Kinetic log

Messages from the robot as they happen: Kinetic's own messages, `telemetry.log()` lines, OpMode starts and stops, and notifications. Filter by level (debug, info, warn, error; debug lines are hidden until you turn them on) and source, search, **Freeze** the list (it reads **Frozen**; **Unfreeze** shows new messages again), clear, and export to a text file. Each new hub warning from the FTC SDK is written here too, with Kinetic's suggested fix (see [Faults and the status bar](hardware.md#faults-and-the-status-bar)).

The time column shows this laptop's clock (hours, minutes, seconds, and milliseconds), and the export uses the same times. Point at a time to see the robot's own time: seconds since Kinetic's server started on the robot. During a replay, the list shows the robot's time.

## Robot log

The Robot Controller's own log file (`robotControllerLog.txt`) and the robot's other log files: crashes, hardware errors, and SDK messages. Kinetic's own log lines are in it too, in competition mode as well.

### Where the log comes from

Pick the source in the list at the left of the toolbar, then click **Refresh** to load it again:

| Source | What it reads |
|---|---|
| **Wi-Fi: last 512 KB** | The end of the robot log, over Wi-Fi. Quick. |
| **Wi-Fi: whole log** | The whole robot log, up to 32 MB (the last 32 MB of a larger file). |
| **Wi-Fi: robot files** | A list of the robot's log files: the robot log, its older copies (`robotControllerLog*.txt` and `robotControllerLog.txt.1` and so on, next to the robot log), and the match logs in `FIRST/matchlogs` (newest first). **Open** shows one in the viewer; **Save as…** saves a copy on this computer. A file over 32 MB comes as its last 32 MB. |
| **USB: device files** | The files of a robot or Driver Station on a USB cable (desktop app only). See below. |

The whole log and the robot files need the Kinetic robot library that ships with this app; with an older library, only the last 512 KB comes over Wi-Fi. While a file list is open, **Files** and **Show the log** switch between the list and the viewer. The robot log is not available during a replay; exit the replay first, or click **Read a device over USB**.

### USB: device files

With a USB cable, Kinetic reads the files without the robot's Wi-Fi, through adb. Pick the device in the list (the Control Hub, a Driver Hub, or a phone), and Kinetic lists its files with their dates and sizes:

| Kind | Which files |
|---|---|
| **Log** | Text files with `Log` in the name (and their numbered copies, such as `.txt.1`) at the top of the device's storage and in its `FIRST` folder: the Robot Controller log on a robot, and the Driver Station's logs on a Driver Hub or Driver Station phone. |
| **Match log** | Every file in `FIRST/matchlogs`. |
| **Configuration** | The hardware configurations in `FIRST` (`*.xml`). |
| **Data log**, **AUTO + TELEOP** | Every `.wpilog` file on the device, newest first. The two files of a match (AUTO, then TELEOP) are one row that opens on one timeline. |

A data log may name its kind in its WPILOG header (`kind` set to `auto`, `teleop`, `pit`, or `tuning`, as JSON or `kind=auto`): each AUTO log then pairs with the last TELEOP log that starts before the next AUTO log and within 15 minutes of it, and pit and tuning logs never pair. Logs without a kind pair by their names and times.

- **Open** copies the file to this computer (in the `robot-logs` folder of Kinetic's app data folder, one folder per device) and shows it in the viewer.
- **Save as…** copies the file where you choose.
- **Pull configuration files** copies every configuration file to the same app data folder, to keep with your Test Day records.

Nothing on the device changes. The device must allow USB debugging: when it asks, allow it on the device's screen, then press **Refresh**. In the web browser, this source only says that it needs the Kinetic desktop app.

In competition mode, Kinetic asks first (**Pull logs over USB?**): only in the pit, with a cable, never while queued or on the field. It then lists USB devices only and never uses adb over Wi-Fi. The Wi-Fi sources are not offered.

### Review a match

Review a match over USB, never over the robot Wi-Fi during a match: the FTC rules allow only the Driver Station on the robot's network then (see [Match rules](controllers.md#match-rules)). The match logs and the robot log stay on the Control Hub, so after the match:

1. In the pit, plug the Control Hub into the laptop with a USB data cable (some cables only charge).
2. Open **Logs & Recordings > Robot log**, choose **USB: device files**, and pick the Control Hub.
3. **Open** the match log from `FIRST/matchlogs`, or the robot log.
4. Narrow it down with **OpMode run**, **From** and **To**, or the saved searches (`battery`, `not responding`, `lynx`, and the others).
5. For the Driver Station's side, plug in the Driver Hub or Driver Station phone the same way and open its log.

### Device clocks

Each device stamps its log with its own clock: the robot log and the match logs carry the robot's time, the Driver Station's logs carry the Driver Station's time, and recordings carry this laptop's time. The stamps have no year and no time zone, so:

- Type **From** and **To** as the log writes its times, in the clock of the device that wrote it.
- **Show in robot log** on a recording uses the robot's own clock, which the robot sends when Kinetic connects and again when the Driver Station sets it (robot libraries that serve the whole log send it; with an older library the button is hidden). Kinetic reads that time in this laptop's time zone, so the robot and the laptop must use the same time zone. When no line is within a minute of that time, Kinetic says how far the nearest line is: the log may not cover that time, or a clock was off.
- Keep the date, time, and time zone right on the Driver Station, the robot, and the laptop, so the times of different logs line up.

### Search and filters

- **Search the log**: type to highlight matches, with a count. **Enter** or **F3** goes to the next match; **Shift+Enter** or **Shift+F3** to the previous one.
- **Saved searches**: one click runs a search you use often. The starting list is `lynx`, `not responding`, `battery`, `voltage`, `i2c`, `sda_stuck`, `Exception`, and `[opmode]`. The button next to the search box adds the current search or removes it (up to 30). **Restore the starting list** puts the starting list back.
- **Levels**: show or hide error, warning, info, and debug lines, with a count for each. Debug lines are hidden at first.
- **OpMode run**: show the lines of one OpMode run, from INIT to stop. Kinetic finds the runs from its `[opmode]` lines, so this needs the Kinetic library on the robot.
- **From** and **To**: show only the lines in a time window. Type `14:02`, `14:02:30`, or a full log time such as `12-03 14:02:30.125`; **To** keeps its whole minute or second. The times are the device's own (see [Device clocks](#device-clocks)).
- **Only matching lines** hides the lines that do not match the search. **Wrap lines** wraps long lines (on at first).
- **Save** saves what the viewer holds to a file, to share with a mentor.

## Recordings

Click **Record** to save everything the robot sends (values, telemetry, OpModes, logs) to a file on the laptop, then **Stop**. Recordings are listed with their date and size. Kinetic also records the laptop link's round trip, and marks each new fault, lost link, and restored link while it records.

In the desktop app the file grows while you record. If Kinetic's page stops and restarts by itself, the recording ends there: Kinetic says **Recording ended early** and names the file with everything up to that moment. If Kinetic cannot write the file, for example because the disk is full, it records in memory and saves the rest when you press **Stop**. If that fails too, open the recording and choose **Export to WPILOG** before you close Kinetic, which asks first. In a browser the recording is only in memory until you press **Stop**, so the browser asks before you close or reload the page.

### Replay

Open a recording and choose **Replay**. Kinetic disconnects from the robot and plays the recording through the whole app: the dashboard tabs, graphs, the field, telemetry, and every other page show the recorded data as if it were live.

The replay bar at the bottom has **play / pause**, the **speed** (0.25× to 4×), a **timeline** you can drag to jump anywhere, the current time, and **Exit replay** (which reconnects to the robot). Commands to the robot are disabled while replaying.

**Zoom and range.** The timeline can show part of the recording:

| To | Do |
|---|---|
| Zoom around the pointer | Turn the wheel over the timeline, or pinch on a trackpad. **Zoom in** and **Zoom out** do the same. |
| Pan | Shift+wheel (or a sideways wheel). |
| See the whole recording again | **Whole recording**. |
| Keep the playhead in view while zoomed | **Follow playback** (it reads **Following playback** while on). Panning or zooming with the wheel turns it off. |
| Select a range | Shift-drag on the timeline. The range shows its start, end, and length, with **Zoom to range**; **Clear range** (the ×) or **Escape** clears it. |

With the timeline focused, its keys are: **+** and **-** zoom, **0** shows the whole recording, **,** and **.** pan, **[** and **]** set the range's start and end at the playhead, and **Escape** clears the range. The arrow keys, **Page Up**, **Page Down**, **Home**, and **End** move the playhead.

**Match phases and jumps.** When the recording has match phases, they show as bands under the timeline, and **Auto**, **TeleOp**, and **Endgame** jump to the start of the next such phase after the playhead. The phases come from a practice match's marks, else from a `Match/Phase` entry in the recording, else from the OpMode runs timed with the season pack (see [Replay on this page](field-3d.md#replay-on-this-page)). On the 3D Field page, the keys **A**, **T**, and **E** jump too.

**In 3D.** The [3D Field](field-3d.md) page plays a recording or a `.wpilog` file on the page itself, and draws the robot, its estimate, game pieces, and shots from the [log names](field-3d.md#log-names) it knows.

Use it to look again at a run that went wrong, to tune a graph's settings without the robot, or to show the team what happened.

### Camera video

Turn on **Record camera video** (the switch under the recorder, off by default, desktop app only) before you click **Record**, and Kinetic also saves each camera the robot lists. It samples a camera at most 5 times a second, scales the picture to at most 640 pixels wide, and writes JPEG frames next to the recording: `<recording>.<camera>.mjpeg` and `<recording>.<camera>.frames.jsonl` (an index with the time of each frame). The recorder shows the frames so far while it runs.

- The frames stay on this laptop, and nothing changes on the robot. Recording JSONL files are unchanged.
- All cameras of one recording stop at **200 MB**. The recording goes on without video, with a note in it, and the list shows **Video (cap reached)**.
- Competition mode stops the video, because the app reads no camera from the robot then.
- A camera server that does not let the app read its picture gives no frames. The viewer says so.
- The list shows a **Video** badge on a recording that has camera video, with the cameras, the frame count, and the size in its tooltip. The index files are not listed as recordings.

**In the recording viewer.** A **Camera video** section shows the frame nearest the plot's cursor, or the **Time** slider. With several cameras, choose one. The **Sync offset** slider (plus or minus 500 ms, **Reset** puts it back to 0) shifts which frame goes with the telemetry: a positive offset shows a later frame, for video that arrives behind the data. Each camera keeps its own offset. If no frame is within a second of the time, the section says how far away the nearest one is. **Add to frame library** keeps the frame, with the telemetry at its time, in the [Frame library](vision.md#camera-video-and-the-frame-library) on the Vision page.

**In a replay.** A **Camera** card plays the recorded video instead of a live stream (see [Cards](widgets.md)), at a sync offset of 0: the offset slider is in the recording viewer only. A recording with no video says so in the card.

The Vision page's **Frame library** can also add several frames at once from a recording: **Add frames** spreads the number you choose evenly over the recording's camera video.

### Graph and export

The recording viewer plots any numeric topics of a recording over time. The robot sends a value only when it changes, so the plot draws a value level until the next one, as the Dashboard graphs do. Drag across the chart to zoom in; double-click to see the whole recording again. **Export CSV** saves the plotted topics (time plus one column per topic) for a spreadsheet. **Laptop link (ms)** is the round trip of Kinetic's own Wi-Fi link, as the [Link and power card](hardware.md#link-and-power-card) showed it.

**Show in robot log** opens the **Robot log** tab at the time the recording started. It needs a robot library that sends the robot's clock time (see [Device clocks](#device-clocks)).

### WPILOG export and import

A WPILOG file is the data log format of WPILib. **Export to WPILOG…**, beside **Export CSV**, saves the open recording (its topics and its marks) as a `.wpilog` file for tools that read the format. Opening the exported file in AdvantageScope has not been checked yet.

In the export dialog, **Pose units** is **Meters** (the default, what WPILib tools expect) or **Inches** (the units Kinetic uses); headings are in radians either way. The dialog counts the topics, marks, and records, and lists any topic it leaves out with the reason. Then **Save WPILOG…** saves the file.

| In the file | From the recording |
|---|---|
| An entry named `/` plus the topic name (`/Shooter/Velocity`) | Each topic. Numbers become numbers, true/false values booleans, text text, lists lists of the same kind, and JSON topics (field drawings and routes) JSON. A topic whose values have no WPILOG type is left out, with the reason. |
| `[x, y, heading]` | Each pose topic, in the units you picked and in radians. The fourth number (AprilTags in view) is not exported. |
| The entry **Kinetic/Marks** | Every mark, one record each at its time, as the mark's JSON (`kind`, `label`, and `data`). |
| Entry metadata | A small JSON object: `source` is `kinetic`, plus the topic's kind, role, group, units, and frame when it has them. |

**Opening a WPILOG file.** **Open file…** on the **Recordings** tab takes a `.jsonl` recording or a `.wpilog` file. A file that Kinetic exported comes back as it was: poses in inches again, and the marks as marks. A file from another tool is read as well as it can be: each entry becomes a topic, with one leading `/` taken off its name. WPILib geometry structs (`Pose2d`, `Pose3d`, `Translation2d`, `Translation3d`, `Rotation2d`, `Rotation3d`, `Quaternion`, and their arrays) become poses, paths, and number lists in inches (see [Units and frames](field-3d.md#units-and-frames)). Entries of a type Kinetic does not read (raw data and other structs, for example) are skipped. The viewer then shows a button such as **12 entries kept, 2 skipped**, which opens the full list with the reason for each skipped entry. A file that ends partway through a record opens up to its last complete record, and the import details say so.

**Open in AdvantageScope.** In the desktop app, each recording in the list has an **Open in AdvantageScope** button. It writes the recording as a temporary `.wpilog` file (poses in meters) and opens it, or shows the file in its folder when AdvantageScope is not found. Kinetic deletes the temporary file when you close Kinetic, so use **Export to WPILOG…** to keep one. A WPILOG file also records the robot code's commit, branch, and build time when the robot sent them.

### Events

Under the plot, the **Events** list shows what happened during the recording, in time order, each with its time, an icon, and words:

- [Marks](#marks-and-match-phases): practice match phases, cues, shots, and marks your robot code sent.
- **Link or fault**: a fault Kinetic latched (for example **Possible brownout: Control Hub**), **Link lost**, and **Link back after 3.2 s**.
- **Hub warning**: a warning the SDK raised about a hub, with Kinetic's suggested fix.
- **Low hub input**: a hub's lowest input fell to 9 V or less.
- **Device Tester fault**: the Device Tester's guard stopped a test.

Click an event (or press **Enter** or **Space** on it) to zoom the plot to 5 seconds either side of it; double-click the plot to see the whole recording again. The robot-log button on an event opens the **Robot log** at that time.

### Marks and match phases

While it records, Kinetic writes marks into the recording as things happen, and the viewer draws each one as a tick on the plot in its kind's color, with its label:

| Kind | Written when |
|---|---|
| **Practice match** | A [practice match](practice-match.md) starts (by hand, or from an Autonomous OpMode, as in "Practice match started by the Autonomous OpMode"), enters AUTO, the transition, or TELEOP, sees an Autonomous or TeleOp OpMode start early or late ("TeleOp OpMode started 1.4 s after TELEOP began"), gets one of Kinetic's own marks (a STOP it sent, an OpMode running or the robot moving in the transition, an OpMode still running after 0:00), ends (**Match ended**), or is stopped early (**Match aborted**). |
| **Cue** | A timer cue of the season rules, such as the endgame, with the time left. |
| **Shot** | A shot is logged on the [Shooter & Vision](shooter-vision.md#shot-session) page. |
| **Robot mark** | Your robot code calls `Kinetic.mark("label")` (see [Marks](robot-api.md#marks)). |
| **Link or fault** | A fault Kinetic latched, a lost link, or a restored link. |
| **Gain change** | Kinetic sends a gain to the robot, with its name and both values ("kP 0.010 → 0.020"). |
| **Test** | A Mechanism or Drive Tuning test starts, finishes, is stopped, faults, or is refused ("Test start: Lift step"). |

The recording format also has the kind **Note**; nothing in Kinetic writes it yet.

**Legend.** Above the Events list, one button per kind in the recording shows its icon, its name, and how many there are. Click a button (or Tab to it and press **Enter** or **Space**) to hide that kind on the plot and in the list, and again to show it.

**Match phases.** A recording of a practice match shows its phases (AUTO, the transition, and TELEOP) as shaded bands on the plot, with each phase's name written in the band, so they never rely on color alone. **Match phases** in the legend shows or hides the bands. In a replay, the same bands sit under the timeline, and the phase at the replay position is written beside the time (**Pre-match** before the match starts and **Post-match** after it ends). In a replay, a recording that is not a practice match gets its bands from a `Match/Phase` entry or its OpMode runs instead (see [Replay](#replay)).

**Export marks** (in the Events heading, when the recording has marks) saves them as `<recording>-marks.csv` with the columns `time_s`, `kind`, `label`, and `data` (seconds from the start of the recording, and the mark's extra data as JSON).

A practice match that records names its recording `practice-<date and time>`, so it is easy to find in the list. Older versions of Kinetic counted the mark lines of a recording as bad lines and skipped them, so they still open these recordings, without the marks.

### Marks from your robot code

`Kinetic.mark("label")` in your robot code marks that moment: a game piece taken in, a state machine step, a path segment starting. It is one log line with the source `mark`, so call it when something happens, not every loop, and keep the label short (the plot shows about 32 characters). The viewer draws it as a **Robot mark**, and a live tuning graph draws it too. It does nothing in competition mode. See [Marks](robot-api.md#marks).

## Model check

**Model check** appears in the recording viewer when the recording has a mechanism with a measured value and an applied volts topic, as `KineticMechanismControl` publishes them. For each one, Kinetic replays the recorded volts through the mechanism's measured model (a speed mechanism's speed is replayed from the volts; a position mechanism's speed is predicted one step ahead) and says how well the model still describes it. Time the Wi-Fi link was lost, or too slow to trust, is left out, and the row says how many gaps and seconds.

Each row shows the mechanism, **R²** (a number from 0 to 1; "below 0" means the model is worse than the average), and a verdict in an icon and words:

| Verdict | Meaning |
|---|---|
| **The model matches** | R² of 0.9 or more, and no gain is far off: the measured gains still describe how the mechanism moved. The row names a gain that is only a little off, and says when the recording is too short to check the gains. |
| **kG looks off** (or another gain) | R² of 0.9 or more, but the error of this gain makes up a tenth or more of the volts the mechanism used. If the mechanism moved freely, run **Measure automatically** again. |
| **The model fits loosely** | R² from 0.5 to 0.9. Hard hits, game pieces, or a hand on the mechanism lower the match. If it moved freely, run **Measure automatically** again. |
| **The model does not match** | R² under 0.5. Run **Measure automatically** again. |
| **Something changed: re-run "Measure automatically"** | R² fell by 0.1 or more from the median of the newest three earlier sessions with the same gains. Check for a loose belt, encoder, or gear, then measure again. **Open Mechanisms** goes to that page. |

The model is the entry of the same name in your [Mechanisms](mechanisms.md#measure-automatically) project when it has kV and kA, and otherwise the gains the robot published in the recording. With neither, the row says to run Measure automatically for the mechanism. Under the verdict, the row lists the samples compared, the model's gains and where they came from, and the R² of earlier sessions with the same gains (kept on this laptop, one per recording), or says it is the first session checked. **Show the replay** plots the measured speed and the model's speed.

**Show why** names each gain that looks off and by about how much, when the recording can tell. When it cannot, it says so, and lists the gains it could not check with what to record to check each one.

## Statistics

The **Statistics** view compares one topic (**Measured**) with another (**Reference**), sample by sample, leaving out Wi-Fi gaps. It shows the number of samples, the mean, RMS, standard deviation, peak, median, and 95th percentile of the error, and a histogram. Choose **Error** (with its sign) or **|Error|**, and wrap angle differences so 179° against -179° is 2°.

## Step response and compare runs

For a mechanism whose group has a setpoint and a measured topic (as `Kinetic.mechanism` and `Kinetic.pidf` publish them), the viewer has a **Step response** section with two buttons. A mechanism picker appears when the recording has more than one.

**Analyze step** lists every setpoint step of the mechanism, one row each: the time of the step, the change, **Rise 10–90%**, **Dead time**, **Overshoot**, **Peak time**, **Settle 5%**, **Settle 2%**, and **ITAE**, the same numbers the tuner cards show live (see [Step response numbers](tuning.md#step-response-numbers)). A step is a setpoint change of at least 2% of its range. When the group also has a goal topic (`KineticMechanismControl` with a motion profile, whose setpoint moves along the profile), the steps are the goal's changes. Pick a row's time to plot that step, with marks for the step, 90%, and settled, and the recording's gain and test marks. A recording with no steps says so.

**Compare runs** overlays 2 to 4 runs, and needs at least 2. **Align at** has two choices:

- **The step**: each setpoint step of the mechanism, drawn as a percent of its step (100% is the new setpoint), so steps of any size line up.
- **START**: each OpMode run from its START, in the mechanism's units. The statistics are each run's first step.

Pick the runs (**Pick 2 to 4 runs**). The table has one column per run and a row each for **Rise 10–90%**, **Dead time**, **Overshoot**, **Settle to 5%**, **Settle to 2%**, **ITAE**, **Steady error**, and **RMS error**. The best value in each row is marked "(best)" in words, never by color alone.

## Vision fusion what-if

**Vision fusion what-if** appears in the recording viewer when the recording has a camera pose (role `visionPose`, such as `Field/Limelight`) and an odometry pose. It reruns the pose estimator (see [Fusing vision with odometry](vision.md#fusing-vision-with-odometry)) on the recording with the std devs and gates you change, and compares the result with the settings the recording started with. Use it to try a gate before you change your code. Nothing is sent to the robot.

Click **Open the what-if**. With more than one camera pose, pick the camera. A note says how many frames and odometry poses the recording has: it keeps the newest value the app received, so the replay sees fewer loops and frames than the robot did.

**Settings.** **Vision std devs** (for one tag up close; the estimator scales them with the range and the tag count) and **Odometry std devs**, each for x, y, and heading. Under **Gates**, the **Chi-square gate**, **Max jump (in)**, and **Recover after (frames)**. **More settings** adds the other gates and scales: max age, max range for one tag, max spin, max speed, min area, min interval, the multi-tag scale, the distance scale, and the buffer. A gate set to 0 is off. **Reset to starting settings** puts them back.

The starting settings are `KineticPoseEstimator`'s defaults, with the std devs and gates the recording holds (and, for the simulator's estimator, its field bounds). A recording rarely holds the base vision std devs, because the robot publishes the latest accepted frame's, scaled by its range: if your code sets other values, enter them here.

**Chi-square gate.** It refuses a frame that is too far from the fused pose for the std devs to explain: its d² (the difference over x, y, and heading, weighted by the std devs) is over a limit for 3 degrees of freedom. Choose **Off** or a share: **90% (6.251)**, **95% (7.815)**, **99% (11.345)**, or **99.9% (16.266)**, the share of frames a right model keeps. Start with 99%. Tune the std devs with the [Accuracy test](vision.md#accuracy-test) first: with untuned std devs the gate rarely fires. A frame that the jump gate's recovery lets through is never refused. This gate runs only in the app: the robot's estimator does not have it yet.

**Results.**

- A summary. When the recording has the actual pose (`Field/Truth`, from the simulator with `--sim-camera`), it gives the position error (RMS) of odometry alone, the starting settings, and the what-if. Otherwise it says how far the what-if path moves from the starting path.
- **NEES** (simulator recordings only): how sure the estimator is of its pose compared with its real error, averaged over the run. About 3 is right for x, y, and heading. Much higher means it is surer than its error shows, so try larger odometry std devs; much lower means it is less sure than it needs to be, so try smaller ones. The actual pose of a real robot is not known exactly, so it is not computed there.
- A table of the frames per decision for **Starting** and **What-if**, with the **Change**. **By JUMP recovery** counts the accepted frames that the jump gate's recovery let through.
- The field, with the odometry only, the actual pose when there is one, and the starting and what-if paths, and a plot over time: the position error when there is an actual pose, else each path's distance from odometry.

The replay always runs in Shadow, and its paths turn with the fused heading, so they show what Apply would do. When the robot's estimator was in Apply, its odometry already holds the robot's corrections, and the what-if adds its own on top, so the section warns you: record in Shadow for a clean comparison. A simulator recording uses each camera frame at the loop it was made in. A robot recording places each frame at its capture time when it has one, else at the time it arrived; a frame's tag range is the nearest tag's, the one range the camera publishes.

To try it with no robot, record a simulator run (see [Try it with no robot](vision.md#try-it-with-no-robot)). Start the simulator with `--sim-camera --odometry-error typical`, or raise `Sim/odometryDrift`, so the odometry has errors for vision to correct.
