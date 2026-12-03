# Logs and replay

The **Logs & Recordings** page has three tabs: **Kinetic log**, **Robot log**, and **Recordings**.

## Kinetic log

Messages from the robot as they happen: Kinetic's own messages, `telemetry.log()` lines, OpMode starts and stops, and notifications. Filter by level (debug, info, warn, error) and source, search, pause, clear, and export to a text file. Each new hub warning from the FTC SDK is written here too, with Kinetic's suggested fix (see [Faults and the status bar](hardware.md#faults-and-the-status-bar)).

## Robot log

The Robot Controller's own log file (`robotControllerLog.txt`) and the robot's other log files: crashes, hardware errors, and SDK messages. Kinetic's own log lines are in it too, in competition mode as well.

### Where the log comes from

Pick the source in the list at the left of the toolbar, then click **Refresh** to load it again:

| Source | What it reads |
|---|---|
| **Wi-Fi: last 512 KB** | The end of the robot log, over Wi-Fi. Quick. |
| **Wi-Fi: whole log** | The whole robot log, up to 32 MB (the last 32 MB of a larger file). |
| **Wi-Fi: robot files** | A list of the robot's log files: the robot log, its older copies, and the match logs. **Open** shows one in the viewer; **Save as…** saves a copy on this computer. |
| **USB: device files** | The files of a robot or Driver Station on a USB cable (desktop app only). See below. |

The whole log and the robot files need the Kinetic robot library that ships with this app; with an older library, only the last 512 KB comes over Wi-Fi. The robot log is not available during a replay; exit the replay first, or click **Read a device over USB**.

### USB: device files

With a USB cable, Kinetic reads the logs without the robot's Wi-Fi, through adb. It lists each device on the cable and its log files (the robot log and other `Log` files, and the match logs in `FIRST/matchlogs`). **Open** copies a file to this computer and shows it in the viewer; **Save as…** copies it where you choose; **Pull configuration files** copies the robot's hardware configurations (`FIRST/*.xml`). Nothing on the device changes.

The device must allow USB debugging. In competition mode, Kinetic asks first (**Pull logs over USB?**): only in the pit, with a cable, never while queued or on the field. It then lists USB devices only and never uses adb over Wi-Fi.

### Search and filters

- **Search the log**: type to highlight matches, with a count. **Enter** or **F3** goes to the next match; **Shift+Enter** or **Shift+F3** to the previous one.
- **Saved searches**: one click runs a search you use often. The starting list is `lynx`, `not responding`, `battery`, `voltage`, `i2c`, `sda_stuck`, `Exception`, and `[opmode]`. The button next to the search box adds the current search or removes it (up to 30). **Restore the starting list** puts the starting list back.
- **Levels**: show or hide error, warning, info, and debug lines, with a count for each. Debug lines are hidden at first.
- **OpMode run**: show the lines of one OpMode run, from INIT to stop. Kinetic finds the runs from its `[opmode]` lines, so this needs the Kinetic library on the robot.
- **From** and **To**: show only the lines in a time window. Type `14:02`, `14:02:30`, or a full log time such as `12-03 14:02:30.125`.
- **Only matching lines** hides the lines that do not match the search. **Wrap lines** wraps long lines (on at first).
- **Save** saves what the viewer holds to a file, to share with a mentor.

## Recordings

Click **Record** to save everything the robot sends (values, telemetry, OpModes, logs) to a file on the laptop, then **Stop**. Recordings are listed with their date and size. Kinetic also records the laptop link's round trip, and marks each new fault, lost link, and restored link while it records.

### Replay

Open a recording and choose **Replay**. Kinetic disconnects from the robot and plays the recording through the whole app: the dashboard tabs, graphs, the field, telemetry, and every other page show the recorded data as if it were live.

The replay bar at the bottom has **play / pause**, the **speed** (0.25× to 4×), a **timeline** you can drag to jump anywhere, the current time, and **Exit replay** (which reconnects to the robot). Commands to the robot are disabled while replaying.

Use it to look again at a run that went wrong, to tune a graph's settings without the robot, or to show the team what happened.

### Graph and export

The recording viewer plots any numeric topics of a recording over time. Drag across the chart to zoom in; double-click to see the whole recording again. **Export CSV** saves the plotted topics (time plus one column per topic) for a spreadsheet. **Laptop link (ms)** is the round trip of Kinetic's own Wi-Fi link, as the [Link and power card](hardware.md#link-and-power-card) showed it.

**Show in robot log** opens the **Robot log** tab at the time the recording started. It needs a robot library that sends the robot's clock time.

### Events

Under the plot, the **Events** list shows what happened during the recording, in time order, each with its time, an icon, and words:

- Marks: practice matches, cues, shots, notes, gain changes, tests, and marks your robot code sent.
- **Link or fault**: a fault Kinetic latched (for example **Possible brownout: Control Hub**), **Link lost**, and **Link back after 3.2 s**.
- **Hub warning**: a warning the SDK raised about a hub, with Kinetic's suggested fix.
- **Low hub input**: a hub's lowest input fell to 9 V or less.
- **Device Tester fault**: the device tester's guard stopped a test.

Click an event (or press **Enter** or **Space** on it) to zoom the plot to 5 seconds either side of it; double-click the plot to see the whole recording again. The robot-log button on an event opens the **Robot log** at that time.
