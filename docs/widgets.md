# Widget reference

Click **Add widget** in Kinetic's title bar (or press **A**) on the Dashboard page to open the **Widgets** tab of the side panel, then drag a card onto the grid or click it. Or drag a topic from the **Topics** tab onto the grid: Kinetic picks the widget that fits the topic best and asks when several fit. Drop more topics on a graph to add lines. Open a widget's settings with the gear (⚙) in its title bar. See [Dashboard and widgets](dashboard.md) for moving, resizing, and locking.

A widget that has nothing to show says why, with an icon and a short line (and a hint and a button when the card is large enough). See [Empty and waiting widgets](#empty-and-waiting-widgets).

Many widgets find their data by themselves, by what the data means (its role), so they work on any robot without picking topics. A topic you pick in the settings always wins. See [Found automatically](#found-automatically) and [How widgets find your data](robot-api.md#how-widgets-find-your-data).

The names below are the ones in the Widgets tab, grouped by its categories. Type part of a name in the tab's search box to find a widget.

## Values

| Widget | Shows | Good for |
|---|---|---|
| **Text display** | Any value as text over a thin rule, with units. | States, short strings, any topic. |
| **Large text** | One value in the biggest font that fits. | A number you read from across the shop. |
| **Number** | A number with units and optional amber and red thresholds. | Speeds, distances, counts. |
| **Boolean box** | Green with ✓ when true, red with ✕ when false (labels and colors are yours). The at-target value of a flywheel or roller reads **Off**, in a neutral color, while its target speed is 0. A negative target is a mechanism running in reverse, not **Off**. | At speed, target seen, connected. |
| **Indicator grid** | Several true/false topics as green ✓ and red ✕ cells. | A pre-match or pre-test checklist. |
| **List** | An array topic as a numbered list. | Recorded shot rows, seen tag IDs. |
| **Single color view** / **Multicolor view** | A `#RRGGBB` string, or a list of them as a gradient. | Color sensors, LEDs. |
| **Number bar** | A filled bar from a minimum to a maximum, horizontal or vertical, with a labeled scale and optional amber and red thresholds. | Power, fill levels. |
| **Radial gauge** | A dial with a needle, for a value with a known range. **Scale**: **Even** labels, or **Nice numbers** on round steps (such as 4, 6, 8, 10, and 12). Optional amber and red limits (below or above a value) color the value and say so in words. An optional **Target topic** draws a notch outside the dial, such as a setpoint. | Flywheel speed, loop time, battery. |
| **Readouts** | A short list of labeled values: numbers, yes or no, text, and positions. Each row can find its data by role on any robot. Each row's **Look** puts the value **Beside the label** (the default) or **Under the label**, centered, for a long status line. Numbers and positions use a fixed-width font; words use the normal one. | Loop time, position, a few key numbers at once. |

## Graphs

| Widget | Shows |
|---|---|
| **Graph** | Numbers over time (10 s by default). Several lines, live values in the legend, hover to read any moment, and **Freeze** to hold the plot while the robot keeps running (**Unfreeze** goes back to the live plot). It uses every sample the robot recorded, even faster than the screen updates. A value that stands still is a level line up to now, and a jump after it is a step. The line stops where the connection was lost. Legend values use decimals that fit their units, and the time axis has at most 8 labels. A line with no topic draws nothing and has no legend row, so a graph such as **Target vs. actual** shows only the lines your robot sends. |
| **Value with sparkline** | The current value large, with the last 30 s as a small line. |

## Inputs

Inputs control a **robot input** (from `Kinetic.number`, `toggle`, `text`, `chooser`, or `button` in the robot code) or a **tunable constant** directly.

| Widget | Does |
|---|---|
| **Number slider** | Drag to set a number (sends on release, or while dragging). The scale underneath shows the range, from the widget's settings, the tunable's `@KineticTunable` range, or the range the robot code declares. With no range anywhere, it says **No range for this setpoint**; **Open settings** sets one. |
| **Number input** | Type a number and press Enter, or step with − / + and the arrow keys. |
| **Toggle switch** / **Toggle button** | Turn something on or off. |
| **Text input** | Type text; Enter or **Send** applies it. **Send** shows all the time, or only while you have unsent text when **Always show a Send button on text inputs** is off (**Settings > Appearance > Dashboard**). |
| **Robot inputs** | The robot's buttons, toggles, and numbers in one scrolling card: press, flip, or slide them. Setpoint tunables can join as sliders, marked with a **Tunable** chip. A wide card with more than four toggles or sliders and short names shows them in two columns, without the chip. The default tabs use it for **Robot buttons**, **Commands**, and **Setpoints**. Off while competition mode is on. |
| **Chooser (dropdown)** / **Chooser (buttons)** | Pick one option, such as the autonomous route or the alliance. A ✓ shows that the robot confirmed the choice. |
| **Drive mode** | Field-centric or robot-centric, as the robot reports it, and **Reset heading**. A press asks the robot code for the mode, and the option waits with a dashed outline until the code applies it. Needs `Kinetic.driveMode()` in the TeleOp (see [Drive mode](robot-api.md#drive-mode)). The default **TeleOp** tab has one. Off while competition mode is on. |
| **Chooser group** | Every chooser the robot offers (route, alliance, and so on), in one card, as buttons or dropdowns. The default **Setup** tab has one, titled **Auto choices**. |
| **Button** | Presses a robot button once. |
| **Preset button** | One click sets an input or a constant to a preset value. It shows a ✓ while that value is set. |

## Robot

| Widget | Shows |
|---|---|
| **Robot status** | The connection, the OpMode, the loop time, Kinetic's link to the laptop, and the robot's status line in one card, with the one next step to take. On the default tabs it also counts the data they found ("Dashboard data: 9 of 13 found") and offers **What's missing?**. |
| **Mechanisms** | A dial for each mechanism the robot sends (`Kinetic.mechanism`): its measured value, a notch at its target, and the same status as the **Mechanism view** card, in words. The dial uses the mechanism's range or soft limits when the robot sends them; otherwise it grows to fit the values. As many dials as fit, with a pager for the rest. |
| **Mechanism view** | Draws each mechanism the robot sends: a lift bar, an arm angle, a turret pointer, a flywheel speed arc, a roller arrow, or a servo, with the target as a dashed ghost, the error in units, and the soft limits hatched. The status is an icon plus words, not just color: **✓ At target** or **… Moving** (from the robot's AtTarget), **– Idle** when it sends AtTarget but no target, **– Off** when a wheel is stopped with a zero target, and **⏸ No new values for 12 s** (with the time) when it was moving or spinning and nothing new has come for 3 seconds (the robot stopped sending it, for example after a test ended). A standard servo reports the position it was told to go to, so it carries a **Commanded** badge. A mechanism drawing your robot code makes with `KineticMechanismView` (a lift with a wrist on it, for example) is drawn too. See [Mechanism view settings](#mechanism-view). |
| **Robot speed** | How fast the robot drives and turns, from its velocities or worked out from its pose, on a dial with round numbers. |
| **Match timer** | Three modes. **Match countdown** counts down the Autonomous or TeleOp period from START, with the lengths of the [season rules](settings.md#season-rules) (0:30 and 2:00 for BIOBUZZ and for **None**). While no OpMode runs it shows the length of the card's **Period while no OpMode runs** (**None**, **Autonomous**, or **TeleOp**, in its settings), or 0:00 with **None**; the default **Autonomous** and **TeleOp** tabs set it, and on a layout you already have you set it on the card. It turns amber in the endgame (the season's endgame cue, such as **Final 20 seconds**, or **Endgame** at 20 s with **None**) and red in the last 10 seconds. **Stopwatch** counts up while an OpMode runs. While the robot is not responding, or after the connection is lost, both hold the time of the last contact. **Practice match** shows the whole [practice match](practice-match.md) clock (AUTO, the transition, and TELEOP) with the Practice Match page's Setup, countdown, sounds, and STOPs. Start the match there; with **Follow the robot** on (it is off by default), an Autonomous OpMode start also starts it while the timer is on screen, unless competition mode is on. In the settings, the **Autonomous**, **TeleOp**, and **Endgame** numbers override the season; leave one empty to follow it (a timer saved with the old 30, 120, and 20 follows the season too). |
| **OpMode control** | Choose an OpMode, then INIT, START, and STOP. |
| **Telemetry** | The Driver Station telemetry screen, larger. |
| **Log** | Robot messages with a level filter. |
| **Alerts** | Notifications the robot sent (`Kinetic.notify`), kept until dismissed. |
| **Battery** | The voltage with **Good**, **Getting low**, or **Low: charge it** over a bar with a scale (11 to 13.5 V; amber below 12.6 V, red below 12 V). While an OpMode is in INIT or running it reads **Under load**; a battery that was low before INIT keeps its warning. At 9 V or less it reads **Possible brownout**. A reading that is no longer live reads **Not live**, or keeps its warning. A card tall enough adds the last 5 minutes as a trend, with a dashed red line at the Low level (a red band when the voltage comes within 1 V of it). The default Setup and TeleOp tabs use it. |
| **Voltage view** | A voltage bar with a labeled scale (11 to 13.5 V by default; amber below 12.6 V, red below 12 V), without the words or the trend. |
| **Hub health** | Each REV hub: its input voltage with a plain verdict (such as **✓ Good** or **✕ Possible brownout**), current, temperature, and state, as on the Hardware page's Hubs card. Its one control, **Live hub readings**, reads the hubs once a second while it is on screen; it covers the hubs only and starts from **Settings > Network > Robot health > Read hub health automatically**. Motor current needs the Hardware page's **Live readings** at 5 Hz or slower; a **Turn on live readings (5 Hz)** button turns them on. **Show each motor's current under the hubs** (in its settings, off by default) adds the motor current bars. A hub that stopped responding gets an **LED codes** button. See [Hubs card](hardware.md#hubs-card). |
| **Link and power** | The round trip of the laptop link (Kinetic's own connection to the robot, not the Driver Station's link), with missed replies and lost links, and the battery and hub input voltage, on one time axis. A short card shows one plot (the round trip, or the power in a replay). **Time window** (in its settings): 2, 5, or 10 minutes. See [Link and power card](hardware.md#link-and-power-card). |
| **Gyro (heading dial)** | A compass dial for the heading (degrees, radians, or a pose). |
| **Encoder** | Position and speed of an encoder. |
| **Mecanum drive** | A robot outline with an arrow per wheel sized by its power, and a bold chassis arrow for the resulting drive direction; flags a wheel that disagrees. It finds the four wheels by role first (the wheel power or velocity topics of your drive group, such as `Kinetic.drive(...)` sends), then the drive motors by their names (such as `frontLeft`, `leftFront`, `front_left`, or `lf`); if nothing matches, it asks you to choose them. A tank or other two-sided drive (`l` and `r` wheels, or two motors named like `left_drive` and `right_drive`) gets one arrow per side, like **Wheel vectors**. Your robot code can declare the drive's type (`Kinetic.drive(...).type(...)`, see [Drivetrain](robot-api.md#drivetrain)): an X-drive gets its wheels at 45 degrees, and a tank or swerve drive shows each wheel's value without a direction or a check. Without a declared type, the card reads four wheels as a mecanum drive and says so. When it finds more drive motors by their names than the four it shows (such as `leftMid` and `rightMid`), it names them. **Drive type** in the card's settings wins over the declared type: **Mecanum or X-drive**, or **Tank or swerve**. |
| **Wheel vectors** | What your code asks each drive wheel for, next to what each wheel really does, on a robot outline (mecanum, or one arrow per side for a tank drive). When your robot code declares the drive's type, four wheels are drawn as that drive: an X-drive with its wheels at 45 degrees, a tank with each wheel straight ahead, or a swerve drive with each value along its wheel and no chassis arrow or table, because the robot does not send the module angles. The solid arrow with a filled head is the **Commanded** power (-1 to 1); the dashed arrow with an open head is the **Measured** velocity, scaled to the fastest wheel seen or to the units' maximum. A bold chassis arrow and a small table (forward, left, and turn left) show what the wheels add up to, commanded and measured. When a wheel keeps turning against its command (a command of at least 0.15 power, a measured speed of at least a tenth of full length, for 0.4 s), the card flags it with "risk of a reversed motor" and tells you to check that motor's and its encoder's direction: it is a hint, not a verdict, and the **Directions** test on [Drive Tuning](drive-tuning.md) settles it. When the robot sends each wheel's power but no wheel speed, the card draws the commanded power alone (one arrow per wheel, -1 to 1 at full length) and says **Commanded power only: the robot sends no wheel speed**; it goes back to commanded against measured as soon as a wheel speed arrives (send it with `wheelVelocities(...)` on `Kinetic.drive`, see [Drivetrain](robot-api.md#drivetrain)). It finds the wheels the way the **Mecanum drive** card does (by role first, then by motor names), and also names the drive motors it does not show. It keeps the last values it saw after the robot disconnects, like the **Mecanum drive** card, and it sends nothing to the robot. |
| **Odometry** | x, y, and heading from a pose, the distance traveled since you pressed **Zero here** (it asks first when it would replace a reference point, and moves only the card's reference point, never the robot's pose), and the speed. |
| **Hardware monitor** | Live motor and servo readings (turn on **Live readings** on the card or at the top right of the Hardware page, or press **Turn on readings** on the empty card). |

## Field & vision

| Widget | Shows |
|---|---|
| **Field** | The season field (a built-in drawing of the 2026-27 BIOBUZZ field, or plain tiles of any size; pick one in the widget's settings) with the robot, paths, the target, the start pose, a fading trail colored by speed, the planned autonomous route with a shape for each step, whether the pose is a tag fix or an odometry estimate, and anything the robot draws. Turn it to look from either alliance's side, hover for coordinates, measure between two clicks, drop labeled markers, and save the field with its route as an image (**Export PNG**, see [Export the field as a PNG](autos-field.md#export-the-field-as-a-png)). |
| **3D Field** | The [3D Field](field-3d.md) page's view in a card: the field, the same robot as the page (the box from the robot configuration, the demo robot, or your model), its ghosts and trail, the planned routes, the no-go areas, and the shot arc, live or from a recording. **Camera view** picks one of the page's views, and **Layers** (**Show in this 3D view**) shows or hides each kind of thing. It finds the robot's pose by itself, and when a true pose and an estimate both exist, it draws both (see [Actual and estimated position](#actual-and-estimated-position)). The view starts only when the card is on screen, and pauses when it scrolls away or the window is hidden. The page's **Objects** list is not drawn here. Practice and pit use only (see [Match rules](controllers.md#match-rules)). |
| **Camera** | A camera stream with a crosshair and an aim marker from `tx` and `ty` topics. **Source**: **Robot camera** (a camera the robot code registers: a Limelight 3A, or any MJPEG camera your code adds with `Kinetic.camera`), **Robot port** (a port on the robot address, such as 5800), or **Custom URL** (any MJPEG or image URL). With **Robot camera**, the **Camera** choice **Automatic** shows the camera your **tx** topic belongs to, then your own cameras, then the Limelight. A USB webcam used with VisionPortal has no stream Kinetic can show yet (no webcam image yet): see [Cameras](robot-api.md#cameras). **Camera overlays**: over the picture, the widget draws the AprilTags the camera detects (an outline and the tag id, or a center mark and the id when the tag's size is not known) and the color blobs it finds (dashed boxes), from the camera's `det/` and `box/` values; the crosshair; and, when you turn it on, a region of interest you can size. The tags and boxes are hidden while the camera sees no target and once its data is more than a second old. Choose what to draw with **Detections**, **Detections from**, and **Tag layout** in the widget's settings. See [Vision](vision.md#apriltag-frames). **In a replay**, the widget plays the recording's camera video instead of a live stream, when the recording was made with **Record camera video** on (see [Camera video](logs-replay.md#camera-video)): it shows the frame nearest the replay position, for the camera the widget is set to, or the closest match among the recorded cameras, and says **No camera video in this recording** when there is none. **Data rate**: a robot camera on a dashboard card asks for at most 10 frames per second (the Vision page shows the full rate), the stream stops while the Kinetic window is hidden or minimized, and the status dot in the picture's bottom-right corner turns amber when the robot's streams use more than 2 Mbps in total (hover it for the rate). |
| **Vision target (Limelight)** | Target found or not, tx with an aim bar (green when centered), ty, ta, AprilTag IDs (sent as numbers or text), tag distance (from the camera to the tag, not to the goal), and frame rate, with the latency beside it when the card is wide enough. It reads a camera group by role (`Kinetic.vision("Name")`, any name), else the topics under its prefix (`Limelight/valid`, `Limelight/tx`, and so on, or another prefix you set), and says **Found automatically: Name** when it picked the camera itself. Where the card has room it also shows a row for each camera pose the robot sends, labeled **MegaTag 2** and **MegaTag 1** (or **Pose** and **Other pose** when the names say neither), and a **Std devs** row (x and y in inches, heading in degrees). The poses are in the field frame the dashboard shows, named in a **Frame** row, with the pose as the camera sent it in each row's tooltip; the rows dim when the camera sees no target. Its settings list the cameras the robot sends under **Sources**. See [How widgets find your data](robot-api.md#how-widgets-find-your-data) and [MegaTag 1 and MegaTag 2](vision.md#megatag-1-and-megatag-2). |

Drag a route topic (such as `Field/Auto`) from the Topics tab onto the grid to get a Field widget that shows it.

### Actual and estimated position

When the robot or a recording sends its true position as well as its own estimate, every field view shows both the same way: the Field widget, the Autos page field, the Auto Builder live view, the 3D Field page, and the 3D Field card. The **actual** pose is the solid robot. The **estimate** (the robot's own pose, for example `Field/Robot`) is see-through with a dashed outline. The vision pose stays the fading dashed ghost (**measured**). A small legend says which is which, in words, while both are drawn (in the Field widget, under **Details**), with the error: the distance in inches and the heading difference in degrees. The Field widget has the distance in the line under the field, and screen readers read the whole error out.

The actual pose is a pose topic named `Field/Truth` (under any log folder, such as `Logs/Field/Truth`), or any pose topic whose metadata has the role `truthPose`. The Kinetic simulator sends `Field/Truth` when it runs with a simulated camera. A real robot has no true position unless your team adds one (an external tracker, for example), so on a real robot the estimate stays the solid robot, as before.

On the 3D Field page, **Main pose** can make another pose the main robot, and the one before it becomes the ghost (see [Main pose and ghost](field-3d.md#main-pose-and-ghost)).

### Field settings

Besides the topics to draw (robots, paths, and overlays), the frame, the view, the robot size, the field drawing, the trail, and the markers, the Field widget has these settings for routes, the pose source, and the Auto Builder project's no-go areas. See [Autos & Field](autos-field.md) for what each shape and color means.

| Setting | Default | Does |
|---|---|---|
| **Routes** | Every route topic | Which planned routes to draw. |
| **Route display: Show routes** | On | Draws the planned route: dashed drive legs, the step shapes, and the numbered badges. |
| **Route display: Step labels** | On | Step labels next to the shapes, when the field is large enough to read them. |
| **Route display: Legend** | On | The legend in a field corner (also the **Legend** tool on the field). It is left out when the field is too small for it. |
| **Pose source** | Show | Draws the main robot green and solid for a tag fix, or amber and dashed with an uncertainty ring for an odometry estimate. **Off** draws it in its usual color. |
| **Pose source: tags topic** | Empty ("Tags topic: automatic") | Where to read the tag count when the pose has no 4th number. Empty uses a topic with the `poseSource` or `tagCount` role, else `Limelight/tagCount`, else a topic with the `visionValid` role, else `Limelight/valid`. |
| **Vision ghost** | Automatic | The vision pose, drawn as a dashed ghost of the robot with its distance to the main robot. It fades as it ages and hides 1 second after the last vision pose, or when the camera sees no target. **Automatic** finds the vision pose by role, **Topic** names one, and **Off** hides it. |
| **View** | **Alliance side** (a card whose view nobody turned) | **Alliance side** turns the field to the drivers' side of the alliance chosen in the connection bar, so it swaps when the alliance does. **Fixed** keeps the rotation and mirror you set. Rotate or Mirror on the field also fixes the view. Only on a dashboard card. |
| **Tools** | **Tools button** | Where the tools are: in the menu of the field's **Tools** button (**Tools button**), always in view (**Always**), in view only while the layout is unlocked (**While unlocked**), or nowhere (**Off**). A card saved in an earlier version keeps its setting. Rotate, Mirror, Legend, No-go areas, and the overlay layers are in the settings too, so **Off** loses only Measure, Marker, Zero here, Clear, and Export PNG. Only on a dashboard card. |
| **Show: Text readout** | On | The line under the field on a large card: the robot's pose, where it comes from, and its error. **Details** beside it shows the other poses, the vision ghost, the follower errors, and the routes. Screen readers still get all of it when it is off. |
| **Show: Pose box** | On | The box in a field corner with how far the robot is from the reference point. While the text readout is not shown, it also has the pose source, the vision ghost, and how far the estimate is from the actual pose. Turn it off when it covers the tiles on a small card. Measure and hover lines still show there while you use them. |
| **Show: No-go areas** | Off | Draws the no-go areas of your [Auto Builder](auto-builder.md#no-go-areas-and-collision-warnings) project, hatched and named (also the **No-go areas** tool on the field). The hint says where the project came from: the open Auto Builder project, the project folder, or the robot. A project made for a field of another size is not drawn. |

The field stays usable at the smallest widget size: when there is no room, it hides labels and decorations instead of cutting them off.

## Tuning

| Widget | Does |
|---|---|
| **Tunable** | Edits one constant of any type, with its default and saved state. |
| **Tunables** | Every tunable constant in one card: search, **Changed only**, edit, **Revert** a row or **Revert all**, and a button to open the **Tunables** page. The default **Testing** tab has one. |
| **PID tuner** | Setpoint vs. measurement vs. error, step-response numbers (rise time, overshoot, settling time, steady-state error), gain editors with quick ×0.5, ×2, and ±10% buttons, and a history of gain sets. **Mechanism** (in its settings) picks any mechanism group your robot sends, such as an arm or a lift, and its topics and gains follow; With nothing chosen, it follows your robot's mechanism when there is only one with a setpoint and a measurement (**Automatic**); otherwise the setting says **None: choose the topics below**. |
| **Flywheel tuner** | Target vs. measured speed with the at-speed band (hidden, with the error, and marked **Off** while the target is 0), the dip when a ball is fed, and the flywheel PIDF gains. A tall card puts the numbers and the gains under the graph. **Mechanism** is **Automatic** (the group your code describes as a `"flywheel"`, else one named like a shooter, flywheel, or launcher) or any other mechanism group. It reads the group's topics by role, then `Shooter/TargetTps`, `Shooter/VelocityTps`, and `Shooter/AtSpeed`, and, while connected, guesses shooter or flywheel topics by name and says **Found automatically**. A name you type yourself is never replaced. Speeds have the unit your robot sends with them, such as rpm, or the one you type in **Units**. |
| **Shot table** | For a `double[][]` tunable of `{distance, speed}` rows (found by itself when it is named `SHOT_TABLE`, or named like a shooter's, such as `FLYWHEEL_TABLE`). Edit the distance and speed rows, see the curve the robot interpolates, record a row from the live goal distance and target speed, try it live, keep it on the robot, and write it into the code. Each row shows how many shots near it scored (**Shots**) and a **Stale** tag when it was captured on an older hardware setup (**Hardware**). **Fit** draws a **Line** or a **Curve** over the rows as a guide, and a battery spread of more than 1.0 V between rows gets a warning. On the Shooter & Vision page, **Shot log by distance** turns a distance that scores into a row. See [Shot table](shooter-vision.md#shot-table). |
| **Trajectory** | An estimate of the ball's path from wheel speed, angle, and heights; finds the speed needed for a distance. The shot table measured on the field is the truth. |

The tuners use the live gains your code sends with `Kinetic.pidf` for the chosen mechanism; **Back to automatic** returns to them after you pick gains yourself. Each tuner also has **More stats** and **Add to tried sets** (see [Step response numbers](tuning.md#step-response-numbers)), and the Flywheel tuner has **Suggest kV and kA**.

### Mechanism view

| Setting | Default | Does |
|---|---|---|
| **Show** | **Every mechanism** | **Every mechanism** follows the robot: a new mechanism or view in the robot code is drawn by itself. **Chosen ones** lets you hide, reorder, or remove them in the list below. |
| **Mechanisms** | Every one the robot sends | The list: an eye to show or hide each, arrows to move it, and a button to remove it. |
| **Add a drawn bar** | None | Draws any number topic in this card only, as topic × scale + offset. Nothing is sent to the robot. |
| **Details strip** | On | The value, target, error, and **At target**, an error histogram, and the mean, RMS, and maximum error, when the card is big enough. Pick a mechanism with **Details for**. |
| **Error statistics over** | **Visible** | **Visible** (since the card came on screen), **AUTO** (the last autonomous run), **TELEOP** (the last driver run), **10 s**, or **30 s**. |
| **Java** (**Copy as Java**) | | Copies `KineticMechanismView` builder code that draws these mechanisms, to paste into your OpMode, with comments where you set the live values. |

A card with more mechanisms than fit has a pager. Dragging a lift, arm, or turret in the drawing to move it, as a hand would, works on the simulator only. The Mechanisms page's Calibrate step shows one mechanism in a **Live view** card. To draw your own mechanism from robot code, see [Drawing a mechanism](robot-api.md#drawing-a-mechanism).

## Layout

| Widget | Does |
|---|---|
| **List layout** | A card that stacks several widgets in one column. Drop widgets or topics onto it; drag them out to remove them. |

## Empty and waiting widgets

Instead of a blank card or a made-up value, a widget with nothing to draw shows one of these states. Each has its own icon and words, so color is never the only sign. On the smallest cards only the icon shows; hover it for the full text.

| State | What it says | What it means | What to do |
|---|---|---|---|
| Offline | **Waiting for the robot** | The app is not connected and no recording is replaying. | Connect from the connection bar (or **Robot > Connect**), or replay a recording. If it never connects, see [Troubleshooting](troubleshooting.md#kinetic-does-not-connect). When the robot answers but its code has no Kinetic library, cards say **Kinetic isn't in the robot's code** instead: install the library from **Code & Deploy** (see [Put Kinetic in your robot code](robot-setup.md)). |
| Waiting | **No value yet** | Connected; the topic exists or may still come, but no value has arrived. It appears only after a short moment, so values that arrive right away cause no flicker. | Usually nothing: many values are sent only while an OpMode runs, so INIT or START one. |
| Not sent | **"LoopMs" isn't sent yet** with the topic's own name (neutral), then **No ... from the robot yet** (amber), named after the card, row, or line, or with the topic in quotes | Connected, the robot sent its full list of topics, and the one this card shows is not in it. The first wording shows until an OpMode has run on this connection, because the value may still appear. The tooltip has the full topic name. | Run the OpMode that sends it. If it never appears, the robot code does not send that name: click **Choose topic** to pick one it does send, or delete the card. On an unlocked dashboard, after an OpMode has run, a card with room for the name offers **Use** and a topic name when exactly one topic of the same mechanism clearly stands in (the same last name part, or the same kind of value). It never offers another mechanism's topic. The card then takes its title, units, and range from the new topic. Check the spelling, including capitals: `Arm/angle` and `Arm/Angle` are different topics. A **Topic** field in the settings says when the robot does not send the name in it, and suggests names that look like it. |
| No topic | **Choose a topic** | The card has no topic yet. | Drop a topic from the **Topics** tab on it, or click **Choose topic**. |
| Empty | For example **No telemetry yet** or **No messages yet** | A list, log, or telemetry card with nothing in it so far. | Nothing: it fills as the robot sends lines. |
| All clear | **All clear** | Alerts with nothing to report. | Nothing. |
| Problem | For example **Not a number**, **Not a true/false value**, or **Something went wrong** | The value has the wrong type for this widget, or the widget failed. | Choose a topic of the right type, or click **Try again**. |

A topic name your robot does not send usually comes from a card made for another robot: a shared layout file, or a card for a mechanism your robot does not have, such as a shooter or a Limelight. Every widget can be pointed at any topic, so you never need to rename things in your code to match a card. To see what your robot does send, open the **Topics** tab of the side panel. For the roles and names the built-in widgets look for, see [How widgets find your data](robot-api.md#how-widgets-find-your-data).

While the robot is disconnected, a card with no value to show says **Waiting for the robot**. A card that still shows a value then, or while a connected robot is not responding, turns gray with a dashed edge, and its title bar says how old the value is, such as **Last value, 0:20 ago** (a narrow card shows only the clock and the age). The mark goes away when the robot sends one of the card's values again, which can be a moment after it reconnects. Recordings are never marked.

While the layout is locked, an empty, all clear, or no-topic card shows only its icon and title (point at it for the rest), and setup buttons such as **Choose topic** and **Show me how** are hidden. Offline, waiting, and not sent cards keep their hint, since it says what to do. See [Locked layout](dashboard.md#locked-layout).

### Cards on the default tabs

The cards on the default **Setup**, **Autonomous**, **TeleOp**, and **Testing** tabs look for their data by role, so until you choose a topic yourself they say what data they need instead of naming a topic:

| State | What it says | What to do |
|---|---|---|
| Offline | **Waiting for the robot**, and "Connect to the robot to see" what the card shows | Connect to the robot. |
| Looking | **No value yet**: connected, and still looking | Wait a moment. |
| Not sent yet | For example **The loop time isn't sent yet**: "Many robots send this only while an OpMode runs." | INIT an OpMode, or click **Show me how**. |
| Not found | For example **No loop time from the robot yet**, with what the card needs and why, after an OpMode has run | Click **Show me how**. |

**Show me how** opens a dialog with the few lines of Java to add to your OpMode, **Copy**, and **Open the guide** (the part of the [robot API guide](robot-api.md#how-the-default-tabs-find-your-data) for that value). When your robot already sends the value under another name, **Choose topic** in the same dialog picks it. The **Robot status** card's **What's missing?** opens the same dialog as a list: every value the dashboard is still waiting for, each with **Show me how** and a button that goes to its card.

## Found automatically

A widget finds each of its topics in this order (see [How widgets find your data](robot-api.md#how-widgets-find-your-data)):

1. The topic you chose in its settings.
2. A topic your robot code marks with the role the widget needs (for example `batteryVolts` or `heading`), in the right group when the widget shows one mechanism or camera.
3. The usual name for that value, such as `Robot/Battery` or `Shooter/VelocityTps`.
4. For a few widgets, a guess by name (such as a topic named like a flywheel speed) or the robot's main pose.

A widget that found a topic by a guess shows a small **Found automatically** icon in its title bar; point at it to see which topic. The widget's settings show where each topic comes from under **Data source**: "Automatic: Robot/Battery (found by role batteryVolts)", "found by its usual name", "found automatically by its name", "from the robot's main pose", "Automatic: nothing found yet", or "Your choice", with **Use automatic** to go back.
