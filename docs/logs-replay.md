# Logs and replay

The **Logs & Recordings** page has three parts.

## Kinetic log

Messages from the robot as they happen: Kinetic's own messages, `telemetry.log()` lines, OpMode starts and stops, and notifications. Filter by level (debug, info, warn, error) and source, search, pause, clear, and export to a text file.

## Robot Controller log

The end of the Robot Controller's own log file (`robotControllerLog.txt`): crashes, hardware errors, and SDK messages. Search it, refresh it, or save it to share with a mentor.

## Recordings

Click **Record** to save everything the robot sends (values, telemetry, OpModes, logs) to a file on the laptop, then **Stop**. Recordings are listed with their date and size.

### Replay

Open a recording and choose **Replay**. Kinetic disconnects from the robot and plays the recording through the whole app: the dashboard tabs, graphs, the field, telemetry, and every other page show the recorded data as if it were live.

The replay bar at the bottom has **play / pause**, the **speed** (0.25× to 4×), a **timeline** you can drag to jump anywhere, the current time, and **Exit replay** (which reconnects to the robot). Commands to the robot are disabled while replaying.

Use it to look again at a run that went wrong, to tune a graph's settings without the robot, or to show the team what happened.

### Graph and export

The recording viewer can also plot any numeric topics of a recording over time and export them as CSV (time plus one column per topic) for a spreadsheet.
