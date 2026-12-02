# Widget reference

Click **Add widget** (or press **A**) on the Dashboard page to open the **Widgets** tab of the side panel, then drag a card onto the grid or click it. Or drag a topic from the **Topics** tab onto the grid: Kinetic picks the widget that fits the topic best and asks when several fit. Drop more topics on a graph to add lines. Open a widget's settings with the gear (⚙) in its title bar. See [Dashboard and widgets](dashboard.md) for moving, resizing, and locking.

A widget that has nothing to show says why, with an icon and a short line (and a hint and a button when the card is large enough). See [Empty and waiting widgets](#empty-and-waiting-widgets).

The names below are the ones in the Widgets tab, grouped by its categories. Type part of a name in the tab's search box to find a widget.

## Values

| Widget | Shows | Good for |
|---|---|---|
| **Text display** | Any value as text over a thin rule, with units. | States, short strings, any topic. |
| **Large text** | One value in the biggest font that fits. | A number you read from across the shop. |
| **Number** | A number with units and optional amber and red thresholds. | Speeds, distances, counts. |
| **Boolean box** | Green with ✓ when true, red with ✕ when false (labels and colors are yours). | At speed, target seen, connected. |
| **Indicator grid** | Several true/false topics as green ✓ and red ✕ cells. | A pre-match or pre-test checklist. |
| **List** | An array topic as a numbered list. | Recorded shot rows, seen tag IDs. |
| **Single color view** / **Multi color view** | A `#RRGGBB` string, or a list of them as a gradient. | Color sensors, LEDs. |
| **Number bar** | A filled bar from a minimum to a maximum, horizontal or vertical, with a labeled scale and optional amber and red thresholds. | Power, fill levels. |
| **Radial gauge** | A dial with a needle. | Flywheel speed. |

## Graphs

| Widget | Shows |
|---|---|
| **Graph** | Numbers over time (10 s by default). Several lines, live values in the legend, hover to read any moment, pause to freeze. It uses every sample the robot recorded, even faster than the screen updates. |
| **Value with sparkline** | The current value large, with the last 30 s as a small line. |

## Inputs

Inputs control a **robot input** (from `Kinetic.number`, `toggle`, `text`, `chooser`, or `button` in the robot code) or a **tunable constant** directly.

| Widget | Does |
|---|---|
| **Number slider** | Drag to set a number (sends on release, or while dragging). The scale underneath shows the range. |
| **Number input** | Type a number and press Enter, or step with − / + and the arrow keys. |
| **Toggle switch** / **Toggle button** | Turn something on or off. |
| **Text input** | Type text; Enter or **Send** applies it. |
| **Chooser (dropdown)** / **Chooser (buttons)** | Pick one option, such as the autonomous route or the alliance. A ✓ shows that the robot confirmed the choice. |
| **Chooser group** | Every chooser the robot offers (route, alliance, and so on), in one card, as buttons or dropdowns. The default layout adds one, titled **Auto choices**, when the robot has choosers. |
| **Button** | Presses a robot button once. |
| **Preset button** | One click sets an input or a constant to a preset value. It shows a ✓ while that value is set. |

## Robot

| Widget | Shows |
|---|---|
| **Match timer** | 0:30 for Autonomous OpModes and 2:00 for TeleOp, counting down from START; amber in the endgame (last 20 s of TeleOp, adjustable) and red in the last 10 seconds. Or a stopwatch. |
| **OpMode control** | Choose an OpMode, then INIT, START, and STOP. |
| **Telemetry** | The Driver Station telemetry screen, larger. |
| **Log** | Robot messages with a level filter. |
| **Alerts** | Notifications the robot sent (`Kinetic.notify`), kept until dismissed. |
| **Battery** | Voltage with Good / Low / Replace and a 5-minute trend. |
| **Voltage view** | A voltage bar with a labeled scale (amber below 12.6 V, red below 12 V). |
| **Gyro (heading dial)** | A compass dial for the heading (degrees, radians, or a pose). |
| **Encoder** | Position and speed of an encoder. |
| **Mecanum drive** | A robot outline with an arrow per wheel sized by its power, and a bold chassis arrow for the resulting drive direction; flags a wheel that disagrees. It finds the four drive motors by their names (such as `frontLeft`, `leftFront`, `front_left`, or `lf`); if your names do not match, it asks you to choose them. |
| **Odometry** | x, y, and heading from a pose, the distance traveled since you reset it, and the speed. |
| **Hardware monitor** | Live motor and servo readings (turn the monitor on in the Hardware page, or with **Turn on readings** on the card). |

## Field & Vision

| Widget | Shows |
|---|---|
| **Field** | The season field (a built-in drawing of the 2026-27 BIOBUZZ field, or plain tiles of any size; pick one in the widget's settings) with the robot, paths, the target, the start pose, a fading trail colored by speed, the planned autonomous route with a shape for each step, whether the pose is a tag fix or an odometry estimate, and anything the robot draws. Turn it to look from either alliance's side, hover for coordinates, measure between two clicks, drop labeled markers, and save the field with its route as an image (**Export PNG**, see [Export the field as a PNG](autos-field.md#export-the-field-as-a-png)). |
| **Camera** | A camera stream with a crosshair and an aim marker from `tx` and `ty` topics. **Source**: **Robot camera** (a camera the robot code registers: a Limelight 3A, or any MJPEG camera your code adds with `Kinetic.camera`), **Robot port** (a port on the robot address, such as 5800), or **Custom URL** (any MJPEG or image URL). With **Robot camera**, the **Camera** choice **Automatic** shows your own camera first and the Limelight after it. A USB webcam used with VisionPortal has no stream Kinetic can show yet: see [Cameras](robot-api.md#cameras). |
| **Vision target (Limelight)** | Target found or not, tx with an aim bar (green when centered), ty, ta, AprilTag IDs, range, and frame rate, read from topics your code sends (`Limelight/valid`, `Limelight/tx`, and so on, or another prefix you set). The library does not send them by itself: see [Topic names the built-in widgets look for](robot-api.md#topic-names-the-built-in-widgets-look-for). |

Drag a route topic (such as `Field/Auto`) from the Topics tab onto the grid to get a Field widget that shows it.

### Field settings

Besides the topics to draw (robots, paths, and overlays), the frame, the view, the robot size, the field drawing, the trail, and the markers, the Field widget has these settings for routes, the pose source, and the Auto Builder project's no-go areas. See [Autos and the field](autos-field.md) for what each shape and color means.

| Setting | Default | Does |
|---|---|---|
| **Routes** | Every route topic | Which planned routes to draw. |
| **Route display: Show routes** | On | Draws the planned route: dashed drive legs, the step shapes, and the numbered badges. |
| **Route display: Step labels** | On | Step labels next to the shapes, when the field is large enough to read them. |
| **Route display: Legend** | On | The legend in a field corner (also the **Legend** tool on the field). It is left out when the field is too small for it. |
| **Pose source** | Show | Draws the main robot green and solid for a tag fix, or amber and dashed with an uncertainty ring for an odometry estimate. **Off** draws it in its usual color. |
| **Pose source: tags topic** | Empty ("Tags topic: automatic") | Where to read the tag count when the pose has no 4th number. Empty uses `Limelight/tagCount` if the robot sends it, else `Limelight/valid`. |
| **Show: No-go areas** | Off | Draws the no-go areas of your [Auto Builder](auto-builder.md#no-go-areas-and-collision-warnings) project, hatched and named (also the **No-go areas** tool on the field). The hint says where the project came from: the open Auto Builder project, the project folder, or the robot. A project made for a field of another size is not drawn. |

The field stays usable at the smallest widget size: when there is no room, it hides labels and decorations instead of cutting them off.

## Tuning

| Widget | Does |
|---|---|
| **Tunable** | Edits one constant of any type, with its default and saved state. |
| **PID tuner** | Setpoint vs. measurement vs. error, step-response numbers (rise time, overshoot, settling time, steady-state error), gain editors with quick ×0.5, ×2, and ±10% buttons, and a history of gain sets. |
| **Flywheel tuner** | Target vs. measured speed with the at-speed band, the dip when a ball is fed, and the flywheel PIDF gains. It starts on `Shooter/TargetTps`, `Shooter/VelocityTps`, and `Shooter/AtSpeed`. When your robot does not send those names, it looks for shooter or flywheel topics of its own and says **Found automatically**; choose other topics in its settings. A name you type yourself is never replaced. |
| **Shot table** | For a `double[][]` tunable of `{distance, speed}` rows (found by itself when it is named `SHOT_TABLE`, or named like a shooter's, such as `FLYWHEEL_TABLE`). Edit distance → speed rows, see the curve the robot interpolates, record a row from the live range and speed, send it to the robot, save it, and write it into the code. |
| **Trajectory** | An estimate of the ball's path from wheel speed, angle, and heights; finds the speed needed for a distance. The shot table measured on the field is the truth. |

## Layout

| Widget | Does |
|---|---|
| **List layout** | A card that stacks several widgets in one column. Drop widgets or topics onto it; drag them out to remove them. |

## Empty and waiting widgets

Instead of a blank card or a made-up value, a widget with nothing to draw shows one of these states. Each has its own icon and words, so color is never the only sign. On the smallest cards only the icon shows; hover it for the full text.

| State | What it says | What it means | What to do |
|---|---|---|---|
| Offline | **Waiting for the robot** | The app is not connected and no recording is replaying. | Connect from the top bar, or replay a recording. If it never connects, see [Troubleshooting](troubleshooting.md#kinetic-does-not-connect). When the robot answers but its code has no Kinetic library, cards say **Kinetic isn't in the robot's code** instead: install the library from **Code & Deploy** (see [Put Kinetic in your robot code](robot-setup.md)). |
| Waiting | **No value yet** | Connected; the topic exists or may still come, but no value has arrived. It appears only after a short moment, so values that arrive right away cause no flicker. | Usually nothing: many values are sent only while an OpMode runs, so INIT or START one. |
| Not published | **Heading isn't published yet** for `Drive/Heading` (or **isn't published**; a graph with several lines says **These topics aren't published yet** or **These topics aren't published**) | Connected, the robot sent its full list of topics, and the one this card shows is not in it. "Yet" means no OpMode has run on this connection, so it may still appear once one does. | Run the OpMode that sends it. If it never appears, the robot code does not send that name: click **Choose topic** to pick one it does send, or delete the card. Check the spelling, including capitals: `Arm/angle` and `Arm/Angle` are different topics. |
| No topic | **Choose a topic** | The card has no topic yet. | Drop a topic from the **Topics** tab on it, or click **Choose topic**. |
| Empty | For example **No telemetry yet** or **No messages yet** | A list, log, or telemetry card with nothing in it so far. | Nothing: it fills as the robot sends lines. |
| All clear | **All clear** | Alerts with nothing to report. | Nothing. |
| Problem | For example **Not a number**, **Not a true/false value**, or **Something went wrong** | The value has the wrong type for this widget, or the widget failed. | Choose a topic of the right type, or click **Try again**. |

A topic name your robot "doesn't publish" usually comes from a card made for another robot: a shared layout file, or a card for a mechanism your robot does not have, such as a shooter or a Limelight. Every widget can be pointed at any topic, so you never need to rename things in your code to match a card. To see what your robot does send, open the **Topics** tab of the side panel. For the names some built-in widgets look for by default, see [Topic names the built-in widgets look for](robot-api.md#topic-names-the-built-in-widgets-look-for).

While the robot is disconnected, cards dim slightly, and a card with no value to show says **Waiting for the robot**. Values come back on their own when it reconnects.
