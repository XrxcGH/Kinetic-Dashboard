# Widget reference

Add a widget with **Add widget** on the Dashboard page, or drag a topic from the topic tree onto the grid: Kinetic picks the widget that fits the topic best and asks when several fit. Drop more topics on a graph to add lines. Open a widget's settings with its gear (⚙) button.

Every widget shows **No data** (in gray) when its topic has no value yet, and the whole widget grays out while the robot is disconnected.

## Values

| Widget | Shows | Good for |
|---|---|---|
| **Text display** | Any value as text, with units. | States, short strings, any topic. |
| **Large text** | One value in the biggest font that fits. | A number you read from across the shop. |
| **Number** | A number with units and amber/red thresholds. | Speeds, distances, counts. |
| **Boolean box** | Green with ✓ when true, red with ✕ when false (labels and colors are yours). | At speed, target seen, connected. |
| **Indicator grid** | Several true/false topics as green ✓ and red ✕ cells. | A pre-match or pre-test checklist. |
| **List** | An array topic as a numbered list. | Recorded shot rows, seen tag ids. |
| **Single color view** / **Multi color view** | A `#RRGGBB` string, or a list of them as a gradient. | Color sensors, LEDs. |
| **Number bar** | A filled bar from a minimum to a maximum, horizontal or vertical. | Power, fill levels. |
| **Radial gauge** | A dial with a needle. | Flywheel speed. |

## Graphs

| Widget | Shows |
|---|---|
| **Graph** | Numbers over time (10 s by default). Several lines, live values in the legend, hover to read any moment, pause to freeze. It uses every sample the robot recorded, even faster than the screen updates. |
| **Value with sparkline** | The current value large, with the last 30 s as a small line. |

## Robot

| Widget | Shows |
|---|---|
| **Match timer** | 0:30 for Autonomous OpModes and 2:00 for TeleOp, counting down from START; amber in the endgame (last 20 s, adjustable), red at the end. Or a stopwatch. |
| **OpMode control** | Choose an OpMode, then INIT, START, and STOP. |
| **Telemetry** | The Driver Station telemetry screen, larger. |
| **Log** | Robot messages with a level filter. |
| **Alerts** | Notifications the robot sent (`Kinetic.notify`), kept until dismissed. |
| **Battery** | Voltage with Good / Low / Replace and a 5-minute trend. |
| **Voltage view** | A voltage bar (amber below 12.6 V, red below 12 V). |
| **Gyro** | A compass dial for the heading (degrees, radians, or a pose). |
| **Encoder** | Position and speed of an encoder. |
| **Mecanum drive** | The robot with an arrow per wheel sized by its power, and the resulting drive direction; flags a wheel that disagrees. |
| **Odometry** | x, y, and heading from a pose, the distance traveled since you reset it, and the speed. |
| **Hardware monitor** | Live motor and servo readings (turn the monitor on in the Hardware page). |

## Inputs

Inputs control a **robot input** (from `Kinetic.number`, `toggle`, `text`, `chooser`, or `button` in the robot code) or a **tunable constant** directly.

| Widget | Does |
|---|---|
| **Number slider** | Drag to set a number (sends on release, or while dragging). |
| **Number input** | Type a number and press Enter, or step with − / + and the arrow keys. |
| **Toggle switch** / **Toggle button** | Turn something on or off. |
| **Text input** | Type text; Enter or **Send** applies it. |
| **Chooser (dropdown)** / **Chooser (buttons)** | Pick one option, such as the autonomous route or the alliance. |
| **Chooser group** | Every chooser the robot offers, in one card. |
| **Button** | Presses a robot button once. |
| **Preset button** | One click sets an input or a constant to a preset value. |
| **Tunable** | Edits one constant of any type, with its default and saved state. |

## Field and vision

| Widget | Shows |
|---|---|
| **Field** | The season field (BIOBUZZ 2026-27, from the robot code's field model; or plain tiles of any size) with the robot, paths, the target, the start pose, a fading trail colored by speed, and anything the robot draws. Turn it to look from either alliance's side, hover for coordinates, measure between two clicks, and drop labeled markers. |
| **Camera** | The Limelight stream (or any MJPEG URL), with a crosshair and the aim numbers. |
| **Limelight** | Target found or not, tx with an aim bar (green when centered), ty, ta, tag ids, range, and frame rate. |

## Tuning

| Widget | Does |
|---|---|
| **PID tuner** | Setpoint vs. measurement vs. error, step-response numbers (rise time, overshoot, settling time, steady-state error), gain editors with quick ×0.5, ×2, and ±10% buttons, and a history of gain sets. |
| **Flywheel tuner** | Target vs. measured speed with the at-speed band, the dip when a ball is fed, and the flywheel PIDF gains. |
| **Shot table** | Edit distance → speed rows, see the curve the robot interpolates, record a row from the live range and speed, send it to the robot, save it, and write it into the code. |
| **Trajectory** | An estimate of the ball's path from wheel speed, angle, and heights; finds the speed needed for a distance. The shot table measured on the field is the truth. |
