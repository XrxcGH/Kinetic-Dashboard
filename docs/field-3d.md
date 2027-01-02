# 3D Field

The **3D Field** page (under **Autos & Field** in the side menu) draws the field, your robot, its routes, and what the robot reports in 3D: live from the robot or the simulator, or from a recording. It also turns your robot's CAD model into measured points that your robot code can read, so camera and intake offsets come from the model instead of a tape measure.

The page is for practice, test days, and the pit only: no laptop on robot Wi-Fi during matches (see [Match rules](controllers.md#match-rules)). The note at the bottom of the page and the page's **Help** say so too.

## What you need

| To | You need |
|---|---|
| See the field, the robot, and its routes | A computer whose graphics can run WebGL 2. The robot, the simulator, or a recording gives the poses. |
| Import STEP or IGES files, run the simulator, save a model into the project, or import the official field | The Kinetic desktop app. In a browser, STL, OBJ, glTF, and 3MF imports still work. |
| Read the measured points in robot code | The Kinetic robot library (`KineticRobot`, see [For robot code](#for-robot-code)). |

## The page

| Part | What it is |
|---|---|
| Header | The data sources (**Robot**, **Sim**, **Log…**, and **Hub logs…**), **Run sim**, and **Help** (the camera keys and the competition note). See [Sources](#sources-robot-sim-or-a-recording). |
| **3D view** card (left) | The camera toolbar, the render mode row, the **Main pose** button and its legend, and the view itself. |
| Side column (right) | The **Robot model** card, then the panels below, in this order. |

| Panel | What it does |
|---|---|
| **Layers** | Shows or hides each kind of thing in the view. See [Layers](#layers). |
| **Points of interest** | Points on the robot (a camera, an intake, a shooter exit, ...) that robot code reads by name. See [Points of interest](#points-of-interest). |
| **Import CAD** | Brings in your robot's CAD model. See [Import a robot model](#import-a-robot-model). |
| **Official field** | Uses FIRST's field CAD in place of Kinetic's drawn field, and moves field parts from robot values. See [Official field](#official-field). |
| **Align and save** | Sets the model's front, origin, and floor, hides parts, and saves the model into the project. See [Align and save](#align-and-save). |
| **Objects** | Draws more robot values: other robots, game pieces, shot paths, vision lines, and more. See [Objects](#objects). |
| **Camera check** | Compares what a camera should see with what the robot reports. See [Camera check](#camera-check). |
| **Components** | Moving parts of the model (a turret, an arm, a lift) that follow a robot value. See [Components](#components). |
| **Camera view** | What a camera on the robot sees, alone or over the live camera feed. See [Camera view](#camera-view). |
| **Measure** | Distance, bearing, and elevation from a point on the robot to targets on the field. See [Measure](#measure). |
| **Export points** | The points as Java constants, tunables, or Auto Builder mechanism points. See [Export points](#export-points). |
| **AdvantageScope** | Imports an AdvantageScope robot folder, or exports this robot for AdvantageScope. See [AdvantageScope](#advantagescope). |

Until a pose arrives, the robot stands at the field center, and a note above the view says to connect to the robot or play a recording. In a replay, the note reads **Replay: the view follows the recording.**

If the computer cannot run the 3D view, the card says **The 3D view cannot start on this laptop**, with the steps to try: update the graphics driver and restart Kinetic, or, in a browser, turn on hardware acceleration. Every other page works without it.

**Score topic** under the view shows the match score. Pick a topic with two numbers, red then blue (a `double[]`), and the view shows them as **Red** and **Blue**, live or at the replay time. A dash means that there is no number: the topic is missing, does not have exactly two entries, or that entry is not a number. It is **None** until you pick one, and the choice is kept on this computer.

## Move the camera

The **Camera** buttons above the view pick a view:

| View | Key | What it shows |
|---|---|---|
| **Orbit field** | 1 | Circles the field. Key 1 goes back to the default view from the audience side. |
| **Orbit robot** | | Circles the robot as it drives. |
| **Top** | 4 | Straight down, with the red alliance wall on the left. |
| **Alliance station** | 2 (red), 3 (blue) | The field from where a drive team stands. **Alliance** picks **Auto (from the alliance)**, **Red alliance**, or **Blue alliance**, and **Station** picks **Station 1 (audience end)** or **Station 2 (far end)**. |
| **Follow** | 5 | Rides behind the robot and turns with it. |
| **Robot camera** | 6 | What a camera on the robot sees. It needs a camera [point of interest](#points-of-interest). |

The number keys work anywhere on the page except while you type in a field, and the page remembers the last view. The views that follow the robot need a robot pose; until one arrives, the view says so.

Click the view, or move to it with **Tab**, before you use these keys:

| Keys | What they do |
|---|---|
| Drag | Turn around the field, or around the robot |
| Right-drag or Shift+drag | Pan across the field |
| Scroll | Zoom in or out |
| W, A, S, D | Move forward, left, back, or right (zoom and circle in the robot views) |
| Q, E | Move down or up |
| I, J, K, L | Look up, left, down, or right |
| Shift | Hold to move faster |

More controls on the camera toolbar:

- **Field of view**: 10 to 120 degrees.
- **View cone** (off by default, kept per project folder): draws each camera's view out to its range (144 in unless `robot3d.json` gives the camera a `maxRangeIn`) and outlines the AprilTags it reports.
- **Saved views**: **Save view** names the camera's place (up to 40 characters, and up to 20 views), **Choose a view** goes back to one, and **Delete view** removes it. **Reset view** goes back to the default.

### Render mode

**Render mode** sets how much work the view does:

| Mode | What it does |
|---|---|
| **Cinematic** | Soft shadows at the highest detail, as fast as the display allows. |
| **Standard** (default) | Sharp shadows, at most 60 frames a second. |
| **Low power** | No shadows, and at most 30 frames a second. |

While the computer runs on battery, the view uses Low power by itself and the row says **On battery**. The readout beside it shows the frame rate and the time between frames (for example **58 fps · 17 ms**), or **Idle** while nothing changes and the view waits.

### Layers

**Layers** has a switch for each kind of thing in the view: **Field**, **Robot**, **Ghosts**, **Trails**, **Trajectories**, **No-go areas**, **Points of interest**, **Measurements**, and **Labels**.

## Sources: robot, sim, or a recording

The header's **Data source** chips say their state in words:

| Chip | What it does | States |
|---|---|---|
| **Robot** | Connects to the robot address (the one in the connection bar, else the last robot, else the hub's address). | Connected, Not responding, Connecting, Using the simulator, Not found, Not connected |
| **Sim** | Connects to a simulator running on this laptop. It finds one by itself. | Connected, Not responding, Connecting, Found, Looking, Not found |
| **Log…** | Opens a `.wpilog` file or a Kinetic recording (`.jsonl`) and plays it on this page. Nothing else closes, and the camera stays where it is. After a sim run, its menu has **Open a file…** and **Last sim run**. | Playing |
| **Hub logs…** | Lists the hub's data logs over a USB cable, newest first, with a match's AUTO and TELEOP files as one row, and plays the one you open on this page (see [USB: device files](logs-replay.md#usb-device-files)). | |

The chips go by what answered, not by the address, so a robot over USB reads as the robot. While Kinetic is connected to a simulator, **Robot** reads **Using the simulator**, and clicking it switches to the robot.

While the robot is not responding, or after the connection is lost, the header says how old the values are, such as **Last values, 0:20 ago**. The robot stays where it was last seen, and the legend leaves out the error.

In competition mode, **Robot** and **Sim** read **Competition mode** and are off.

You can also drop a `.wpilog` or `.jsonl` file anywhere on the window while the page is open: **Drop the .wpilog or .jsonl file to play it here**. Files over 256 MB are refused with their size.

**Hub logs…** opens **Logs > Robot log** with its **USB** list showing (USB needs the desktop app; the browser says so). Plug the Control Hub into this computer with a USB data cable; with no device, the list says so, and **Refresh** looks again. Open a match or a data log and Kinetic comes back to **3D Field** and plays it here. A data log opened from **Logs > Robot log** any other way opens in **Logs > Recordings** instead.

When a recording or the robot code names a season other than the one Kinetic is set to, a banner says so (the field and the match timing may not match), with **Change season**, which opens the season rules in Settings. The season comes from a `Kinetic/View` entry's JSON `season` (under any folder), else from any topic's `season` metadata.

### Run sim

In the desktop app, **Run sim** runs your project's simulator command and plays the result here:

1. Set the command once in **Settings > Project** (**Sim command**, for example `gradlew :TeamCode:sim`, and **Sim log folder**, for example `build/sim-runs`, inside the project folder). Both are kept per project folder. Without a command, the button reads **Set a sim command** and opens that setting.
2. The first time, and after any change to the command, Kinetic shows the exact command and folder and asks **Run this sim command?** Run it only if you trust the project.
3. While it runs, the header shows **Sim running** with the time, and **Stop** (which ends everything the command started). Kinetic connects to the simulator when it answers.
4. When it ends, a message says **Sim run finished** or **Sim run stopped**, with **Play it**. The newest `.wpilog` in the log folder becomes **Last sim run** under **Log…**.

If the command fails, the message says **The sim run failed** with its exit code. Kinetic runs one command at a time, without a shell; a Gradle wrapper runs with the JDK Kinetic builds with.

## Main pose and ghost

The **Main pose** button above the view picks which pose the main robot follows. Its menu lists:

- **Automatic**, which says what it picked: **Actual, with the estimate as a ghost**, **Actual**, the name of the pose it uses, or **No pose yet**.
- Each pose topic, with an **Actual** or **Estimate** tag.

When you pick a pose, the pose **Automatic** would use becomes the ghost: a dimmed copy of the robot model. A choice the source does not have reads **Not in this source, so Automatic applies**. The choice is kept per project folder.

A ghost's name label is left out while it lies on the robot (within 2 in and 3 degrees). While a ghost is drawn, the **Robot poses** legend says which is which in words. When the true pose is the main robot, it shows **Actual** and **Estimate** with the error (for example **Error: 2.4 in, 3.1°**); otherwise it shows **Main** and **Ghost**, each with the pose it follows. The same rule draws the actual and estimated position on every field view: see [Actual and estimated position](widgets.md#actual-and-estimated-position).

## Logs and playback

Open a robot log, a sim log, or a live simulator, and the view fills itself: Kinetic binds the entries below by their names, with no drag and drop and nothing to set up. Nothing is saved, so every source binds from scratch. Objects you add in the [Objects](#objects) panel win over these on the same topic.

### Log names

| Name | Value | Draws |
|---|---|---|
| `Field/Robot` | A pose | The robot's own estimate: the main robot, or the ghost when `Field/Truth` exists |
| `Field/Truth` | A pose | The true pose (in a simulator, for example): the solid main robot |
| `Field/Pieces/<elementId>`, `Field/Pieces/<elementId>/Red`, `Field/Pieces/<elementId>/Blue` | 3 numbers per piece (x, y, z of its center), or 7 (x, y, z, then a quaternion w, x, y, z) | Game pieces of that season pack element, in the pack's color and size (tinted for the alliance with a `/Red` or `/Blue` suffix). They replace only the staged pieces of the same kind. |
| `Field/Elements/<componentId>` | A number, or a pose | Moves a field component (see [Field components](#field-components)) |
| `Field/Shots/<name>` | 3 numbers per point | A shot's flight, as a 3D arc |
| `Field/Paths/<name>` | A path | A ribbon on the floor |
| `Match/Phase` | Text: `auto`, `transition`, `teleop`, `endgame`, or `ended` | The match phase bands and the phase jumps of the replay bar |

`<elementId>` is the id of an element in the active [season pack](seasons.md#the-format) (`elements`), in any case. A WPILOG file and a live robot use the same names.

### Units and frames

| Where | Units | Frame |
|---|---|---|
| WPILib structs in a `.wpilog` file (`Pose2d`, `Pose3d`, `Translation2d`, `Translation3d`, `Rotation2d`, `Rotation3d`, `Quaternion`, and their arrays) | Meters and radians, as WPILib writes them. Kinetic converts them to inches. | The FTC field-center frame (`ftc`, AdvantageScope's FTC field), unless the entry's JSON metadata says `{"frame":"pedro"}` |
| Other WPILOG entries, and Kinetic's own `.jsonl` recordings | Read as inches and radians (poses Kinetic exported in meters come back in inches) | The entry's `frame` metadata, else the field frame in Settings |
| Live values from the robot (`Kinetic.pose`, `double[]` topics) | Inches and radians | The topic's frame (see [Field frames](robot-api.md#field-frames)) |

How the structs become Kinetic values:

| Struct | Becomes |
|---|---|
| `Pose2d`, `Pose3d` | A pose `[x, y, heading]`. A `Pose3d`'s heading is its yaw; its height, pitch, and roll are not drawn yet. |
| `Pose2d[]`, `Translation2d[]` | A path |
| `Pose3d[]` | 7 numbers per value: x, y, z, then the quaternion |
| `Translation2d` | 2 numbers: x, y |
| `Translation3d`, `Translation3d[]` | 3 numbers per value: x, y, z |
| `Rotation2d`, `Rotation2d[]` | An angle in radians, or a list of them |
| `Rotation3d`, `Quaternion`, and their arrays | 4 numbers per value: the quaternion w, x, y, z |

Kinetic checks each file's `.schema/struct:` entries against these layouts. Other structs (a swerve module state, for example) are skipped, with the reason. The same import runs for **Open file…** on the Logs page's **Recordings** tab.

### Roles instead of names

A writer can keep its own names and tag each entry's JSON metadata with a role instead. A role wins over a name:

| Role | Extra keys | Same as |
|---|---|---|
| `truthPose` | | `Field/Truth` |
| `gamePieces` | `element` (an element id), `alliance` (`red` or `blue`, optional) | `Field/Pieces/<elementId>` |
| `fieldComponent` | `component` (a component id) | `Field/Elements/<componentId>` |
| `shotPath` | | `Field/Shots/<name>` |
| `matchPhase` | | `Match/Phase` |

For example, `{"role":"gamePieces","element":"<elementId>","alliance":"red"}`.

### Log prefix

The names may sit under one folder of your own, such as `Logs/Field/Robot`. Kinetic finds the folder by itself: the one that holds `Field/Robot` or `Field/Truth`. With several, it reads the one with the most of these names, then the one whose poses are WPILib structs, then the shortest. The **Main pose** menu shows **Log prefix:** and the folder, and a note names the other folders it did not read.

### What was not found

For a source that uses these names, a note above the view (**Dismiss the note** hides it) lists what is missing, in words, such as **Field/Truth (no ghost)** or **Field/Pieces (the staged pieces stay)**, and each entry it skipped with the reason. A robot that never sends these names gets no note.

### Replay on this page

A recording opened with **Log…**, a drop, **Play it**, or **Last sim run** plays here, with the replay bar at the bottom (the bar is the same on every page: see [Replay](logs-replay.md#replay)).

When the recording has match phases, the bar has **Auto**, **TeleOp**, and **Endgame** buttons. Each jumps to the start of the next such phase after the playhead, so a recording of several matches steps through them. On this page, the keys **A**, **T**, and **E** do the same, except while you type in a field or while the 3D view has the focus (there, A and E move the camera). The phases come from the first of these that the recording has:

1. A practice match's phase marks.
2. A `Match/Phase` entry (or the `matchPhase` role).
3. The OpMode runs (Autonomous and TeleOp), timed with the season pack's periods.

With the first and third, Endgame starts at the season pack's endgame cue.

## Robot model

The **Robot model** card says which robot the view draws:

- **The box**: Kinetic draws your robot as a box the size of the robot configuration. **Use the demo robot** swaps it for the demo.
- **Demo robot**: a sample model that ships with Kinetic, with camera, intake, and shooter exit points. **Use the box** goes back.
- **Your model**: a model you imported (see below), or the one saved in the project.

### Import a robot model

**Import CAD…** in the **Import CAD** panel opens the import:

| Format | Where |
|---|---|
| STEP (`.step`, `.stp`), IGES (`.iges`, `.igs`) | Desktop app only |
| STL, OBJ (with its `.mtl`), glTF (`.gltf` with its `.bin`, or `.glb`), 3MF | Anywhere |

**How to export a STEP file** has the steps for Onshape, SolidWorks, and Fusion. A STEP export of the whole robot is usually the best start; leave out fasteners and small hardware if the file is large.

Pick a **Quality** (the number of triangles the view keeps):

| Quality | Triangles |
|---|---|
| **Low** | Up to 50,000. The fastest view on an older laptop. |
| **Medium** (default) | Up to 150,000. Right for most robots. |
| **High** | Up to 400,000. More detail on a fast laptop. |
| **Original** | Every triangle in the file, up to 2 million. Slow on most laptops. |

The import shows its stages (reading the file, building parts, simplifying, writing the model, and showing it in the view) and has **Cancel import**. When a STEP or IGES file may need more memory than the computer has free, it asks first, with **Import anyway**. A STEP or IGES file over 200 MB is refused.

The result lists **Triangles in the file**, **Triangles shown**, and the parts. **Apply quality** imports again at another quality, and **Import another file…** starts over. Kinetic keeps a cache of imported files in its app data folder (`cad-cache`), so importing the same file again, or at another quality, skips the slow read (**Read from the cache, so it was quick.**). The cache holds at most 2 GB, and the entries used longest ago go first. The page has no button to clear it yet: to free the space sooner, close Kinetic and delete the `cad-cache` folder (**Open the app data folder** in **Settings > Developer** shows where it is).

### Align and save

After an import, **Align and save** sets up the model:

1. **Units** and **Up axis**: Kinetic reads them from the model's size. When it cannot tell, it asks: pick **Inches**, **Millimeters**, or **Meters** and **Z up** or **Y up**, then **These are right**.
2. **Front of the robot**: an axis (**+X**, **−X**, **+Y**, or **−Y**), or **Click a face** in the preview.
3. **Origin**: **Tracking point** (where your odometry measures the robot's position) or **Model center**.
4. **Floor above the lowest point**, in inches.
5. **Size**: Kinetic checks the model against the robot configuration (within 1 in), or against an 18 in square when there is no configuration.

**Parts** groups the model's parts by color, each with a show switch. **Hide parts smaller than** drops small hardware from the view, and **Show all parts** brings everything back. A part whose name contains `NOSIMPLIFY` is never simplified (**Kept as is (NOSIMPLIFY)**), and a part on a moving component says **Moves with** and the component's name.

**Save model** writes `robot.glb` and `robot3d.json` into `TeamCode/src/main/assets/kinetic/robot/` in your project folder (or into Kinetic's app data folder without a project), so the model and its points are built into the robot app. When another model is saved there, or a `robot3d.json` with points of your own and no model, Kinetic asks before it replaces it. Points of interest save in the same `robot3d.json`. A model over 5 MB gets a warning: it ships inside the robot app, which gets bigger and slower to install, so import it again at Low quality and save. **Open the saved model** opens it again later. Saving needs the desktop app.

## Points of interest

A point of interest is a named point on the robot, with a direction: a camera, an intake, a shooter exit, a sensor, a wheel, the center of mass, or anything else. Robot code reads it with `KineticRobot.poi("Name")` (see [For robot code](#for-robot-code)).

1. Pick the type in **Type of the new point** (**Camera**, **Intake**, **Shooter exit**, **Sensor**, **Wheel**, **Center of mass**, or **Custom**), then **Add point**.
2. Turn on **Place on the model** and click the robot where the point is. Hold Shift to snap to the nearest vertex, edge midpoint, or face center (**Always snap (Shift snaps too)** snaps every click). Drag along the robot to slide the point, and drag the arrow tip to aim it.
3. Nudge it with the buttons, the arrow keys, or **Page Up** and **Page Down**: 0.25 in a step, or 1 in with Shift.

Click a point in the list to edit it:

| Field | What it is |
|---|---|
| **Name** | What robot code asks for. |
| **Label** | The text in the view (the name when empty). |
| Color | The marker color, with **Label contrast** kept at 4.5:1 or better. |
| Position **X**, **Y**, **Z** | Inches from the tracking point: +X forward, +Y left, +Z up from the floor. |
| Direction **Yaw**, **Pitch**, **Roll** | Degrees: yaw left positive, pitch up positive. |
| Camera | For a camera: the **Limelight 3A** preset (54.5° × 42°, 640 × 480) or **Custom**, with the horizontal and vertical field of view and the image size. |
| **Show in the 3D view**, **Notes** | |

**Undo** takes back the last change, and **Delete point** removes the point. The points are kept on this computer for each model until you save the model.

**Export robot3d.json** saves the points as a file. Put it in your project at `TeamCode/src/main/assets/kinetic/robot/robot3d.json` (built into the robot app), or on the robot at `/sdcard/FIRST/kinetic/robot/robot3d.json`, where a newer copy is used.

Two `robot3d.json` keys have no control on the page yet, so set them in the file: a camera's `maxRangeIn` (how far its view cone reaches), and a point's `component` (the moving component it rides on, such as a camera on a turret).

## Components

**Components** are parts of the model that move with a robot value, like a turret, an arm, or a lift. The box robot has none; the demo robot's edits last until the page closes, and an imported model must be saved under **Align and save** first.

**Add component**, then set:

| Field | What it is |
|---|---|
| Name, **Moves** | The name, and **Turns** or **Slides**. |
| Parts | The model parts that move. A part moves with one component. |
| **Rides on** | Another component this one sits on (an arm on a turret), or **None**. |
| **Robot value** | The topic that moves it: mechanism values first, then other numbers. |
| Units, **Scale**, **Offset** | **Degrees** or **Radians** (turns), **Inches**, **Millimeters**, or **Meters** (slides). Model value = robot value × scale + offset. **Reverse direction** flips it. |
| **Limits** | **Lowest** and **Highest**: the view never moves the parts past a limit. |
| **Pivot and axis**, or **Direction** | Where it turns and about which axis, or which way it slides, in the robot frame. |

**The topic is a speed** is for a part whose code sends only how fast it moves, such as a flywheel or an intake. The units are then per second (degrees or radians for a part that turns), and Kinetic adds the speed up over time: speed × scale, plus the offset, held inside the limits. In a recording, the part stands where the samples up to the replay time put it, so a pause, a seek in either direction, and any replay speed agree. The part starts at its offset at the first sample. A speed counts until the next one, because the robot sends a value only when it changes. The part moves only while an OpMode runs, not in INIT or after STOP, and it stands still while the link is lost or after the topic is removed. The list and **Test** read a turning part within half a turn of zero, unless it has a limit. A speed component has no target copy. In `robot3d.json`, the key is `"speed": true`.

**Test** moves a component with a slider without saving anything; **Use the robot value** goes back to the robot. The list says what each component follows (**Turns with** or **Slides with** a topic), and **At its lowest value**, **At its highest value**, or **No robot value yet**. **Smooth live motion** (off by default) smooths live values; it never applies to a replay. A component held at a limit is tinted amber in the view.

A component can also show a see-through copy of its parts at a target value: set its `targetTopic` key in `robot3d.json` (the page has no control for it yet).

A camera that moves on the robot can also report where it is now: a topic with the role `cameraPose` (see [For robot code](#for-robot-code)) places the camera for the **Robot camera** view and the [Camera check](#camera-check).

## Objects

**Objects** draws more robot values on top of the layers. Each object reads one topic, live or from a recording. Pick a type and a topic under **Add object**, or drop a topic from a topics list onto the panel.

| Type | Topic it expects |
|---|---|
| **Robot**, **Ghost**, **Heatmap** | A pose `[x, y, heading]` in inches and radians |
| **Trajectory** | A path (`[x0, y0, x1, y1, …]` in inches) or a route plan topic |
| **Component set** | 4 numbers per part: x forward, y left, and z up in inches from the tracking point, then yaw in radians |
| **Vision target lines** | The ids of the AprilTags a camera sees, such as `[12, 14]` |
| **AprilTags** | 8 numbers per tag: the id, x, y, z in inches, then the quaternion of the FTC SDK tag frame |
| **Game pieces** | 3 numbers per piece (x, y, z of its center, inches) or 7 (with a quaternion) |
| **Axes** | A pose, or a 3D pose of 7 numbers |
| **3D trajectory** | 3 numbers per point, inches (a shot's flight, for example) |

Poses use the topic's frame (Pedro or FTC), else the field frame in Settings; the **?** in the panel says the same. Each row has a show switch, **Move up**, **Move down**, **Edit** (the name, the color and its label contrast, the icon; a game-pieces object adds **Game piece** and its diameter, and a component set adds **Moves with**, which robot it rides on), and **Delete**. Drag rows to reorder them. **Clear all** asks first. The list is kept on this computer and draws on this page only, not in the [3D Field card](#3d-field-card).

## Camera check

**Camera check** compares the `tx` and `ty` a camera should report for each AprilTag in view with what the robot reports, to catch a camera offset or angle that is wrong.

1. Pick the **Camera point** (or **Add a camera point** in Points of interest).
2. Drive or place the robot where the camera sees a tag.
3. Read the table: **Tag**, **Predicted**, **Measured**, and **Difference**. A difference over 1° reads **Large**, with a hint in words about which angle (roll, pitch, or yaw) is likely off.

The measured values come from `Kinetic.vision` or from `Limelight/tx` and `Limelight/ty`. The angles use the simulator's convention: tx positive to the right, ty positive up, in degrees. This check has not yet been tried against a real Limelight.

## Camera view

**Camera view** shows what a camera point on the robot sees from the robot's pose, with its field of view and image size. Turn on **Overlay on the camera feed** to draw the model over the live picture, with **Model opacity**, and pick the **Camera feed** when the robot has several. Outlines mark the tags and field elements; a dashed tag is one the camera cannot read from there. The panel says why it cannot show the feed: in a replay, in competition mode, while not connected, with no camera, with no answer (it tries again every 5 s), or when the image size does not match the camera point.

## Measure

**Measure** gives the distance along the floor, the bearing from the robot's heading, and the elevation from level, from a point on the robot to targets on the field.

- **From**: a point of interest, or the **Tracking point**.
- **Pose**: **Live**, **Replay**, or **Manual** (type X, Y, and Heading, or drag the ring in the view; its round handle turns it).

The table lists **Target**, **Distance**, **Bearing**, and **Elevation** for each alliance's aim point (your alliance's first, which is the line drawn until you pick another), the nearest tag and each tag, the nearest edge of a no-go area, and your other points. Each row can show its line in the view (the **Measurements** layer).

## Export points

**Export points** puts the points into team code:

| Option | What it does |
|---|---|
| **Copy as Java** | Shows the points as Java constants, then copies them. |
| **Write to tunables** | Matches points to your robot's tunables (named with the point and an axis, such as `CAMERA_X_IN`), with **Flip sign** and the units per row. Rows start unticked. The next step shows the code change before anything is written. It needs the robot and the desktop app. |
| **Publish mechanism points** | Writes the points into the open [Auto Builder](auto-builder.md#robot-configuration) project as mechanism points: **Open the last project**, **Open project folder**, **Choose a folder**, or **Open from the robot**. Points there are flat (forward, left, and heading); height, pitch, and roll are dropped. The table shows each point **Before** and **After** (**No change**, **Not in the project**, or **Added when ticked**). |

Points on a moving part export their offset with that part at its zero, and `KineticRobot.poi` returns that fixed offset too.

## AdvantageScope

**AdvantageScope** moves robot models between Kinetic and AdvantageScope (desktop app only):

- **Import folder…** opens an AdvantageScope robot folder (`config.json` and its models). The summary lists the parts, cameras, and moving parts, and the `config.json` defaults it used. Each moving part still needs a robot value under [Components](#components), and the model is kept only after **Save model** under [Align and save](#align-and-save).
- **Export for AdvantageScope…** writes a `Robot_<Name>` folder from the saved model: `config.json`, `model.glb`, and one model file per moving part. If the folder exists, Kinetic asks before it replaces it. **Show in folder** opens it.

## Official field

By default the view draws Kinetic's own field from the season pack. **Official field** imports FIRST's field CAD instead (desktop app only):

1. **Open the FIRST download page** and download the STEP version of the field. The zip works as it is.
2. **Import the official field**, and pick the zip, the STEP file, or a `.glb` or `.gltf` model. The import shows its stages and can be canceled (**Import canceled. Nothing was saved.**). It takes about 1.5 minutes and 2 GB of memory, and asks first when memory is short.
3. Turn on **Use the official field in the 3D view** (or **Use this field model in the 3D view** for your own model).

The model stays on this computer, in Kinetic's app data folder (`field-cad`). **Clear** removes it after a question; your own file is not changed. For a `.glb` or `.gltf` model, **Omit game pieces named** hides parts whose names contain any of the words you list (separated by commas), and says how many it hid.

### Field components

Field components are parts of the field that turn or slide, such as a gate or a tipping goal, moved by a `Field/Elements/<componentId>` value (or the `fieldComponent` role). The **Field components** section of the panel lists each one with its value now, or **No data**, or **Not in this field model**, and **Reload components** reads them again.

They come from the season pack's `fieldComponents` block (which moves Kinetic's own field shapes), and from a sidecar file next to a local `.glb` or `.gltf` field model (`field3d.local.json`, or `<model>.field3d.json`), whose components win over the pack's with the same id:

```json
{
  "format": "kinetic.fieldComponents/1",
  "modelUnits": "m",
  "fieldComponents": {
    "gateLeft": {
      "label": "Left gate",
      "parts": ["Gate_Left", "Gate_Left_Latch"],
      "kind": "rotate",
      "pivotIn": [0, -12.75, 43.95],
      "axis": [0, 1, 0],
      "units": "rad",
      "min": -0.5236,
      "max": 0.5236,
      "drawnAt": -0.5236
    }
  }
}
```

| Key | Meaning |
|---|---|
| `modelUnits` | The model file's length unit: `m` (default), `mm`, or `in`. |
| `parts` | The names of the model's nodes that move (spaces may be written as `_`). |
| `kind` | `rotate` (default) about `axis` through `pivotIn`, or `slide` along `axis`. |
| `pivotIn`, `axis`, `frame` | The pivot in inches and the axis (right-hand rule), in `frame`: `ftc` (default) or `pedro`. |
| `units` | `rad` (default) or `deg` to turn; `in` (default), `mm`, or `m` to slide. |
| `scale`, `offset` | Model value = topic value × scale + offset (1 and 0 by default). |
| `min`, `max` | Limits on the model value. |
| `drawnAt` | The value at which the file draws the parts (0 by default), for a model drawn in its match-start position. |
| `topic`, `parent`, `label` | A topic other than `Field/Elements/<id>`, another component this one rides on, and the name to show. |

A number moves the component through `scale`, `offset`, and the limits. A pose (7 numbers, or `[x, y, heading]`) places its pivot on the field.

## 3D Field card

The dashboard has a **3D Field** card (under **Field & vision** on the **Cards** tab that **Add card** opens) with the same view: the robot, its ghosts and trail, the planned routes, and the no-go areas. See [Card reference](widgets.md#field--vision).

## For robot code

`KineticRobot` reads the points of interest from `robot3d.json`, so your code uses the measured offsets:

```java
KineticRobot.Poi cam = KineticRobot.poi("Camera");
if (cam != null) {
    cameraForwardIn = cam.xIn;
    cameraLeftIn = cam.yIn;
    cameraHeightIn = cam.zIn;
    cameraPitchDeg = cam.pitchDeg;
}
```

The calls, the file rules, and a desktop test with `KineticRobot.parse` are in [Points of interest: KineticRobot](robot-api.md#points-of-interest-kineticrobot). In short:

- Units are inches and degrees in the robot frame: the origin at the tracking point, +X forward, +Y left, +Z up from the floor; yaw left positive and pitch up positive.
- The robot app reads the copy built into it (from `TeamCode/src/main/assets/kinetic/robot/`), or the copy on the robot's storage when that one is newer.
- The offsets are fixed: a point on a moving part gives its place with the part at its zero. A camera that moves (on a turret, for example) can publish its pose relative to the robot with the role `cameraPose` (`KineticRoles.CAMERA_POSE`) for the 3D view.

To draw more in 3D, send the [log names](#log-names) above from your code (as `Kinetic.pose` and `double[]` topics, in inches) or write them to your own WPILOG file.

## Troubleshooting

See [The 3D view or a CAD import does not work](troubleshooting.md#the-3d-view-or-a-cad-import-does-not-work).
