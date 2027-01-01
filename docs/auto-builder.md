# Auto Builder

The **Auto Builder** page is where you make autonomous routines without writing path code. You draw **paths** on the field, chain them with **named commands**, **waits**, and **groups** into an **auto**, and send the files to the robot. The robot runs them with `KineticAutoOpMode`, and you can change an auto at practice, or in the pit where the event allows the robot's Wi-Fi, without rebuilding the robot app.

If you know PathPlanner from FRC, the ideas are the same: waypoints with Bezier handles, rotation targets, event markers, constraint zones, point-towards zones, linked waypoints, and autos built from sequential, parallel, race, and deadline groups. Kinetic uses inches, degrees, and the FTC field.

It works for any FTC robot:

- **Drivetrains:** mecanum, X-drive, and swerve drive holonomic paths (strafe and turn freely). Tank drives use non-holonomic paths, which face the direction of travel and can be driven in reverse. On the robot, the `KineticDrivetrains.tank` adapter steers the sideways correction back onto the path (see [The drivetrain interface](robot-api.md#the-drivetrain-interface)). Tank tracking is approximate: the path follower is holonomic, and there is no Ramsete-style follower yet.
- **Localizers:** anything that can report the robot's position, such as a goBILDA Pinpoint, SparkFun OTOS, dead wheels, Pedro Pathing, or Road Runner.
- **Code:** Android Studio projects. The robot side is part of the Kinetic library (`com.kinetic.auto`), so there is nothing else to install. OnBot Java and Blocks teams build the library and one auto OpMode from Android Studio once (see [OnBot Java and Blocks](robot-setup.md#onbot-java-and-blocks)); after that, every path and auto lives on the robot and changes with **Send to robot**, with no rebuild.

> **Safety.** An auto drives the robot by itself. Keep the Driver Station in someone's hands, and try a new auto first with the robot on blocks or at a low speed (see [Constraints](#constraints)).

## Contents

- [Concepts](#concepts)
- [The page](#the-page)
- [Open or create a project](#open-or-create-a-project)
- [Robot configuration](#robot-configuration)
- [Make a path](#make-a-path)
- [Rotation](#rotation)
- [Event markers](#event-markers)
- [Constraint zones and point-towards zones](#constraint-zones-and-point-towards-zones)
- [Constraints](#constraints)
- [No-go areas and collision warnings](#no-go-areas-and-collision-warnings)
- [Route around](#route-around)
- [Build an auto](#build-an-auto)
- [Optimize a path or an auto](#optimize-a-path-or-an-auto)
- [Preview and the AUTO limit](#preview-and-the-auto-limit)
- [Save to the project or send to the robot](#save-to-the-project-or-send-to-the-robot)
- [Export autos as images](#export-autos-as-images)
- [Choreo and PathPlanner imports](#choreo-and-pathplanner-imports)
- [Export for PathPlanner](#export-for-pathplanner)
- [Run it on the robot](#run-it-on-the-robot)
- [Tune the controller live](#tune-the-controller-live)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Troubleshooting](#troubleshooting)

## Concepts

| Term | What it is |
|---|---|
| **Project** | The file `kinetic.project.json`: your robot's size and drivetrain, the default speed limits, the field and its coordinate frame, the no-go areas, how the other alliance's version is made, and the controller gains. One per robot. |
| **Path** | One drive from a start pose to an end pose (`paths/<name>.kpath`). A path is made of waypoints joined by smooth curves, plus everything that happens along it: rotation targets, event markers, and zones. |
| **Waypoint** | A point the path passes through (the **anchor**), with two **control points** (handles) that set the direction of travel and how wide the curve is. |
| **Auto** | A whole autonomous routine (`autos/<name>.kauto`): a list of steps that run paths, named commands, and waits, one after another or together in groups. Many autos can reuse the same path. |
| **Named command** | Something the robot does that is not driving, such as `intake` or `score`. Your robot code registers the name and what it does; the auto only uses the name. |
| **Trajectory** | What the robot will actually do on a path: position, speed, and rotation at every moment. Kinetic computes it from the path and the speed limits, the same way in the app and on the robot. |
| **Position along a path** | Rotation targets, markers, and zones sit at a position measured in waypoints: `0` is the first waypoint, `1` the second, and `1.5` halfway between the second and the third. They stay in place on the curve when you move waypoints. |
| **Drawn alliance** | The alliance the files are drawn for (Project settings, **Field**, **Paths are drawn for**). The robot flips every path for the other alliance using the project's flip rule (**The other alliance's version**). The BIOBUZZ field repeats by a half turn, so it needs **Rotate 180°**: a new project uses it, and an older project on that field with a mirror rule shows a warning with a button that sets it; save the project and send or deploy it again afterward. On **Plain tiles**, set the rule yourself. |

### Field coordinates

Positions are in inches and rotations in degrees, counter-clockwise positive. Number fields also take other units and convert them: type `104 mm`, `10.4 cm`, `0.5 m`, `1.2 m/s`, `2 m/s²`, `1.57 rad`, or `14 kg`. Hover a field's unit to see its value in metric units. The project's **Coordinate frame** (Project settings, **Field**) decides which numbers you see and which numbers the robot's localizer must report:

| Frame | Origin and range | Pick it when your localizer is |
|---|---|---|
| **Pedro** | The corner where the red alliance wall meets the audience side; 0 to the field size | Pedro Pathing, or anything you reset to the start pose (Pinpoint, OTOS, dead wheels) |
| **FTC** | The field center (the official FTC field coordinate system); minus half to plus half the field size | Road Runner, the SDK's AprilTag localization, or anything already in FTC coordinates |

Changing the frame later converts the no-go areas and linked waypoints. Each path keeps the frame it was drawn in and is converted when it runs. See [Field frames](robot-api.md#field-frames) for the exact relation between the two frames.

## The page

Open it from **Auto Builder** in the left menu (under **Autos & Field**, after the **Autos & Field** page), or with the **Auto Builder** button on the **Planned route** card of the Autos & Field page.

| Area | What it holds |
|---|---|
| **Toolbar** (top) | Where the files come from (project folder, another folder, or the robot), the open file's name with an **Unsaved** chip and a robot-sync chip, undo and redo, the editing tools, **Optimize**, the **Red** / **Blue** preview switch, **View**, **Project settings**, **Save**, and **Send to robot**. In a narrow window, the buttons show only their icons; hover for the name. **Save** and **Send to robot** keep their words down to a window 1366 px wide, or 1280 px with the side menu closed. |
| **File list** (left) | **Paths** and **Autos** tabs with counts, search, folders that fold, and a **Project settings** row. **+** makes a new file. Right-click a file (or use its menu) to rename (F2), duplicate, move to a folder, export, or delete it. A dot marks unsaved files. Below 1180 px wide the list becomes a drawer: open it with the **File list** button. |
| **Field** (center) | The field drawing with the open path or auto. You edit directly on it. |
| **Inspector** (right) | Numbers and settings for what you selected: a waypoint, a marker, a zone, the path, the auto's steps, or the no-go areas, plus an **Issues** list. |
| **Timeline** (bottom) | Play, pause, restart, scrub, and speed (0.5×, 1×, 2×) for the preview, with the time, the total, and the AUTO-length check. |

## Open or create a project

The first time you open the page it offers:

| Choice | Use it when |
|---|---|
| **Create a project here** / **Open the project** | Your FTC project folder is set on the **Code & Deploy** page. The files go in `TeamCode/src/main/assets/kinetic/`, so they are built into the robot app and kept in Git with your code. This is the best place. |
| **Open from the robot** | You want to edit the copies on the connected robot directly, for example at a competition without the project folder, or with OnBot Java. |
| **Start with example autos** | You want to try the editor. You get four paths and two autos for the red alliance; save them somewhere to keep them. |
| **Open another folder** | Any other folder (for example a copy on a USB stick). |
| **Start without saving yet** | You want to sketch first and choose where to save later. |

In a web browser, the project folder choices are not offered, and a line under the choices says why: saving autos into your project folder needs the Kinetic desktop app. In the browser, open your autos from the robot, or start without saving.

A new project starts with the field preset, frame, and robot size from **Settings > Project > Field and robot**, and with the field preset's structures as no-go areas (turned on or off as the preset suggests).

The location menu (the first toolbar button) switches between these at any time, and it also has **Compare with the robot**, **Import a file**, **Export** (the open file, or the project settings), and the PNG exports (see [Export autos as images](#export-autos-as-images)).

## Robot configuration

Open **Project settings** (gear button), tab **Robot**. A top view of the robot next to the fields redraws as you type, with warnings when the numbers do not fit together.

| Setting | What it is for |
|---|---|
| **Frame width** and **Frame length** | The robot's frame, side to side and front to back, in inches. |
| **Bumper thickness** (or **Bumpers or perimeter same as the frame**) | Added on every side. The outline with bumpers is what the collision checks use and what the field draws. |
| Drivetrain **Type** | Mecanum, X-drive, swerve, or tank. Tank turns off holonomic paths by default. |
| **Holonomic paths by default** | On: paths can strafe and turn freely. Off: the robot faces its direction of travel. One path can override it. |
| **Track width** and **Wheelbase** | The distance between the left and right wheels, and between the front and back wheels, where they touch the floor. They set how fast the robot can turn. |
| **Wheel diameter** | In inches (a goBILDA 104 mm mecanum wheel is 4.094 in). |
| **Max wheel speed from** | Compute it from **Motor speed** (free speed in RPM, for example 312) and **Gear ratio** (motor turns per wheel turn), or type a measured **Max wheel speed** in in/s. This is the physical top speed: no constraint can go above it. A mecanum robot is slower on a diagonal, where two wheels need up to 1.41 times the robot's speed: the **Issues** list warns when a path needs more than the wheels can do. |
| **Mass** and **Moment of inertia** | For your records and later tools; the moment of inertia is optional. |
| **Tracking point** (**Forward offset**, **Left offset**) | Where your localizer measures the robot's position, from the frame center. If your odometry reports the center of the robot, leave both at 0. |
| **Mechanism points** | Named points on the robot, such as Intake, Shooter, or Camera, with a position (**Forward**, **Left**) and the direction they face (**Facing**). They are drawn on the robot, and a point-towards zone can aim one of them instead of the robot's front. The 3D Field page can fill them from the points measured on your robot's CAD model (**Publish mechanism points**, see [Export points](field-3d.md#export-points)). |

The robot's outline is used everywhere in the Auto Builder: on the field, in the preview, and in the collision checks.

## Make a path

1. Open the **Paths** tab and click **+** (**New path**). A new path has two waypoints.
2. Drag the **anchors** (numbered circles) to move waypoints, and drag the **handles** (small circles on thin lines) to change the direction and the curve. The two handles of a waypoint stay in a straight line; hold **Alt** (**Option** on a Mac) while dragging to move one alone and make a sharp turn.
3. Add waypoints: double-click empty field to add one at the end (or use the **Add waypoint** tool, W), or double-click on the curve to insert one there without changing its shape.
4. Delete a waypoint with **Delete**, **Backspace**, or a right-click. A path always keeps at least two.
5. Hold **Shift** while dragging to snap: to a 0.5 in grid, the tile seams, and the x or y of other waypoints (dashed guide lines show what it snapped to), and headings to 15-degree steps.
6. Use the inspector for exact numbers: **X**, **Y**, **Heading of travel**, the **Incoming control** and **Outgoing control** lengths, **Lock** (the waypoint cannot be dragged by accident), and **Linked waypoint**.

The curve is drawn colored by speed (a legend shows slow to fast), with small ticks that show which way the robot faces. Hover the trajectory to read the speed and time at that point, for example "v 32.1 in/s · t 1.42 s".

**Linked waypoints.** Give waypoints in different paths the same link name (**Linked waypoint**, then **New linked waypoint…**), and moving one moves all of them. Use it where one path ends and the next begins, so the auto stays connected.

**Path settings** (inspector, with no waypoint selected):

| Setting | Meaning |
|---|---|
| **Start velocity** and **Start rotation** | How fast the robot is already going and which way it faces at the start. Usually 0 and the rotation the previous path ended with. |
| **End velocity** and **End rotation** | The goal at the end. An end velocity above 0 lets the robot keep moving into the next path without stopping. |
| **Drive style** | Project default, holonomic, or non-holonomic. |
| **Reversed** | Non-holonomic paths only: drive the path backward. |
| **Use the project defaults** | On: the project's speed limits apply. Turning it off copies them into the path so you can change them for this path only. |
| **Folder** | Groups files in the list. It is only for display; files are stored flat. |

**Sudden curve changes.** Where two curves meet at a waypoint and the robot's sideways acceleration would jump, the **Issues** list says so. **Smooth join** changes the length of one handle so the curves match (one undo step); when one handle cannot do it, the row says what to do instead. Above the timeline, a strip plots sideways acceleration and curvature along the path, with the turn radius, the sideways limit, and a warning sign at each sudden change.

## Rotation

A holonomic robot can face any direction while it drives. Its rotation along a path comes from, in order:

1. the **Start rotation**;
2. **rotation targets**, placed at positions along the path;
3. the **End rotation**.

Between them, the robot turns the short way around, spread over the distance driven. **Point-towards zones** override this inside their stretch (see below).

To add a rotation target, pick the **Rotation target** tool (R) and click the path. A ghost robot appears there: drag its knob to turn it, and drag its diamond along the path to move it. In the inspector, **Rotation** sets the angle exactly. With a rotation target selected, the left and right arrow keys move it along the path, and up and down turn it.

Turning takes wheel speed, so a path with a lot of turning drives slower. Non-holonomic paths ignore rotation targets and always face the direction of travel (or the opposite direction when reversed).

## Event markers

An event marker runs a command when the robot reaches a position on the path, while the robot keeps driving.

1. Pick the **Event marker** tool (E) and click the path. A pin appears; drag it along the path.
2. In the inspector, give it a **Name**. Suggestions come from the robot's registered commands and the names your autos already use; a name the robot does not know is flagged as unknown.
3. Under **When it is reached**, choose to run the named command with the marker's name, or build a small command tree of its own (named commands, waits, and groups; no paths).
4. Turn on **Zoned** to give the marker an end position. The command is interrupted when the robot reaches the end, for example to run the intake only over one stretch.

Every marker command still running is interrupted when its path ends. A marker whose name the robot does not know and that has no command of its own is just a label: nothing runs.

## Constraint zones and point-towards zones

| Zone | Tool | What it does |
|---|---|---|
| **Constraint zone** | Z: drag along the path | Different speed limits between two positions, for example slow near a scoring spot. When zones overlap, the first one in the list wins; the inspector shows which. |
| **Point-towards zone** | P: drag along the path, then place the aim point | Between two positions, the robot (or a mechanism, chosen in **Aim with**) faces a point on the field, plus a **Rotation offset**. It blends in and out over 6 in on each side. Holonomic paths only. |

Drag a zone's end handles to change its stretch, and drag the crosshair to move the aim point.

## Constraints

Speed limits come from three places: the **project defaults** (Project settings, **Constraints**), a path's own limits (when **Use the project defaults** is off), and constraint zones.

| Limit | Unit | Meaning |
|---|---|---|
| **Max velocity** | in/s | Top driving speed. |
| **Max acceleration** | in/s² | How quickly it speeds up. |
| **Max deceleration** | in/s² | How quickly it slows down. Empty means the same as acceleration. |
| **Max angular velocity** | deg/s | Top turning speed. |
| **Max angular acceleration** | deg/s² | How quickly it starts and stops turning. |
| **Max centripetal acceleration** | in/s² | How hard it can take curves (it slows down in tight turns). Empty means the same as acceleration. |

Presets fill in all six at once:

| Preset | Max velocity | Max acceleration | Max angular velocity | Max angular acceleration |
|---|---|---|---|---|
| **Gentle** | half the physical top speed | 30 in/s² | 180 deg/s | 360 deg/s² |
| **Normal** | 75% of the physical top speed | 60 in/s² | 270 deg/s | 540 deg/s² |
| **Aggressive** | the physical top speed | 100 in/s² | 360 deg/s | 720 deg/s² |
| **Unlimited** | only the robot's physical limits apply | | | |

When the values match no preset, the editor says **Custom values**.

- **Physical limits.** The robot's top speed and top turning speed come from the **Robot** tab. A limit above them has no effect, and the editor says so ("Max velocity is limited to N in/s by the wheel speed"). Driving and turning share the wheels, so turning while driving lowers the top speed.
- **Effective turning radius** (Constraints tab, under **Physical limits**) shows the distance that sets the top turning speed, measured for your drivetrain: half the track width plus half the wheelbase for mecanum, from the center to a wheel for X-drive and swerve, and half the track width for tank. The hint under it names the rule for the project's drivetrain.
- **Battery-safe scale** (Constraints tab) lowers the physical top speed, for example to 85%, so paths still work on a tired battery.
- Start a new auto with **Gentle**, check it on the field, then speed it up.

The trajectory, the time, and the AUTO-length check update as you type.

## No-go areas and collision warnings

No-go areas are places the robot must not enter: field structures, the other alliance's side during AUTO, or anything else you choose. They belong to the project, so every path and auto is checked against them.

**Add one** with the toolbar's **No-go rectangle**, **No-go circle**, or **No-go polygon** tool (drag on the field; for a polygon, click the corners and double-click to finish), or from **Project settings > No-go areas** or the inspector's **No-go areas** section with **Add a no-go area**, which can also add the field preset's structures.

| Setting | Meaning |
|---|---|
| **Name** | Shown on the field and in warnings. |
| **Shape** and its numbers | Rectangle (**Center X**, **Center Y**, **Width**, **Height**, **Rotation**), circle (**Radius**), or polygon (corners you can add and remove). Drag corners, the center, or the rotate handle on the field. |
| **Margin** | Extra clearance in inches around the area. |
| **Robots that must avoid it** | Both alliances, red only, or blue only. |
| **AUTO only** | Only during the autonomous period, for example the other alliance's side. |
| **Enabled** | Turn it off without deleting it. |
| **Mirror for the other alliance** | Makes a mirrored copy for the other alliance that follows the original when you change it. |

No-go areas stay where they are on the real field: they are not flipped with the paths. Use **Robots that must avoid it** and **Mirror for the other alliance** to say which alliance avoids which copy.

On the field they are hatched and outlined, with their name. Areas that are off, or that apply only to the other alliance, are dashed and muted, and the label says so ("red only", "off", "AUTO").

**Collision checks.** The editor sweeps the robot's whole outline (with bumpers and the area's margin) along the trajectory and checks it against every active no-go area and the field walls (plus the **Wall margin** from the **Field** tab). When the project flips paths, it checks both alliances.

- Colliding stretches are drawn dashed in amber with a **!** badge.
- The inspector's **Issues** list says what happened, for example "Path 2 enters “HIVE” for 0.4 s near (60, 52)". Click a row to jump the preview to that moment (and to the alliance it happens on).
- You can still save. **Send to robot** warns first.
- On the robot, the project's **When an auto hits a no-go area on the robot** setting decides: **Warn and run** (the default) lists the warnings and runs, **Refuse to start** keeps the robot still.

**On the Field card and the Autos & Field page.** Turn on **No-go areas** (off by default) to see the project's no-go areas on the field: use the **No-go areas** tool on the field, or the **No-go areas** check box under **Show** in the field's settings (the Field card's settings, or **Field settings** on the Autos & Field page). They are hatched where they apply now, and dashed for the other alliance and for AUTO-only areas during TeleOp. The open Auto Builder project wins, then the project in your project folder, then the robot's `kinetic.project.json`. The settings hint says which one it found, and the areas are skipped when the project is for a field of another size. The same project also gives the field its robot size (with bumpers) when the robot code does not send one.

## Route around

When a path crosses a no-go area, select the waypoint before the problem and click **Route around to next** in the inspector. Kinetic finds a way around every active no-go area to the next waypoint and replaces the curve between them with new waypoints you can keep editing. It is one undo step.

If there is no way through, it says so ("No route around the no-go areas"). If the way is tight, it adds the route but warns "The route is tight; check it on the field". Your robot code can do the same at run time with `KineticAuto.pathfindTo` (see [Robot API](robot-api.md#autos-from-the-auto-builder)).

## Build an auto

1. Open the **Autos** tab and click **+** (**New auto**). An auto is a list of steps that run one after another.
2. Click **Add step** in the inspector's steps list and pick a step. It goes into the selected group, or after the selected step:

   | Step | Does |
   |---|---|
   | **Path** | Drives a path. |
   | **Pathfind to waypoint** | The robot plans its own path when the step starts, from wherever it is to a linked waypoint, around the no-go areas, and drives it. Pick the waypoint and the rotation to end at (**Facing**). The goal is flipped for the other alliance like the paths. See [Pathfind to a waypoint](#pathfind-to-a-waypoint). |
   | **Named command** | Runs a command your robot code registered, such as `score`. Type the name; suggestions come from the robot and from your other autos, and unknown names are flagged. When your robot code registers a command from another command library, its row in the command tree carries a badge with the library's name (**FTCLib**, **SolversLib**, **Ivy**, or **NextFTC 1**; hover it for "Registered from ...", and a screen reader reads "from ..."). Commands that Kinetic registers itself have no badge, and a library name Kinetic does not know shows as the robot sent it. The badges come from the robot's `Kinetic/Auto/CommandSources` topic, so they appear after you INIT the auto OpMode while connected (see [Protocol](protocol.md#runtime-topics)). |
   | **Wait** | Pauses for a number of seconds. |
   | **Sequential group** | Runs its steps one after another. |
   | **Parallel group** | Runs its steps together and ends when all of them end. |
   | **Race group** | Runs its steps together and ends when the first one ends. |
   | **Deadline group** | Runs its steps together and ends when the first step, the deadline, ends; the others are interrupted. |

3. Reorder by dragging a step by its grip, before or after another step or into a group. With the keyboard, **Alt+Up** and **Alt+Down** move a step, **Alt+Right** moves it into the group above, and **Alt+Left** moves it out of its group. **Shift+F10** opens the step menu (move, change the group type, wrap in a group, duplicate, and delete).
4. Set the **starting pose** if the robot does not start where the first path starts: turn off **Start where the first path starts** in the inspector and type **Start X**, **Start Y**, and the rotation, or drag the start robot and its knob on the field.

Common patterns:

- **Drive and intake at once:** a **Deadline group** with the path first and `intake` second. The intake stops when the path ends.
- **Spin up while driving:** a **Parallel group** with the path and `spinUp`.
- **Give up waiting after a while:** a **Race group** with `waitForPiece` and a **Wait** of 1.5 s.

Two paths (or a path and a **Pathfind to waypoint** step) can never run at the same time; the editor marks that as an error. Each step shows its time, and the field shows the auto's paths in order with numbered steps.

Named commands have no length the app can know. To make the preview time realistic, give each one a preview time in **Project settings > Controller and commands**.

### Pathfind to a waypoint

Use a **Pathfind to waypoint** step when the robot may not be exactly where a drawn path would start, for example after a pickup that can end anywhere along a wall. The goal is a linked waypoint (make one with **Linked waypoint**, then **New linked waypoint…**, on any waypoint), so moving that waypoint moves the goal too.

- **Preview.** The field draws the step as a dashed line (the route legend calls it **Approximate**) from where the step before it ends, or from the starting pose, to the goal. The robot plans again from its real pose when the step starts, so its path can differ. A step with nothing before it and no starting pose has no preview and counts 0 s; the Issues list says so.
- **Checks.** "Choose a waypoint for this step" and "Waypoint “X” does not exist" are errors, so the auto cannot start until they are fixed. A goal the preview cannot reach ("No route around the no-go areas") is a warning, because the robot plans from its real pose.
- **On the robot.** The step uses the project's no-go areas, including the AUTO-only ones. When no route exists, the robot reports it and goes on with the next step without moving. A goal the robot is already at is skipped.
- **Live.** While the robot runs the step, the Field card, the Autos & Field page, and the Auto Builder field show the path it planned, the goal (a ring with a heading tick and the waypoint's name), and the trail it drove since the step started. When planning fails, the goal shows a cross, and the field says why until the next step plans or the next OpMode starts. The same view appears for `KineticAuto.pathfindTo` in your own code (see [Robot API](robot-api.md#compose-commands-and-pathfindto)).

## Optimize a path or an auto

**Optimize** looks for a route that takes less time. Open a path or an auto, click **Optimize** (the stopwatch) in the toolbar, and click **Start**. In an auto, it works on every path the auto drives. The search takes a few seconds for each path, and longer on a slow computer. Your files stay as they are until you click **Use this route**.

**What may change:**

| Choice | What it does |
|---|---|
| **Curves** | Moves the handles, so the path is shorter or can be driven faster. |
| **Middle waypoints** | Moves the waypoints between the start and the end. Locked and linked waypoints stay. |
| **When the robot turns** | Moves rotation targets along the path. Their angles stay the same. |
| **Stretches with zones and running commands** | Off at first: a stretch with a point-towards zone, or with a command that runs along it (such as an intake), keeps its exact shape. So does a path from its start for as long as a named command can run beside it in a parallel, race, or deadline group of any auto. A stretch with a constraint zone always does. |
| **Extra room beside obstacles** | 2 in at first, from 0 to 12 in: the new route stays this much farther from obstacles and the wall than their margins ask for, because a real robot drifts. Where your route is already closer, the new one may be as close there, but not closer. Close is measured in place: beside the same obstacle, a new route can be as close at another spot, a few inches away, as yours was. Less room can save more time. |

Speed limits, zones, event markers, and wait times never change. Commands keep running, too: a faster path can end a race or deadline group early, before a delayed command in it is done. The search looks for the fastest route where every named command of your autos runs as long as before, by the preview times, and no event marker is left out. It can take twice as long for that. The points for where the robot ends (**LEAVE** and **PARK**, as in **Estimated AUTO**) stay, too, on both alliances. When it finds no such route, but one that takes something from a command or loses points, the result shows **What the auto loses**, and **Use this route** works only after you check **Use the route anyway**. A route that touches a no-go area or the wall for longer than before, or reaches deeper into it, is never offered. A difference too small for the planner to see, about a hundredth of a second, is listed under **Check these**.

**How long a command runs** comes from its preview time (**Project settings > Controller and commands**). A command without one can run until its group ends, so it holds the whole path beside it, and **Check these** says when its group ends sooner. For a command that is short or does not need the drawn way, such as spinning up a flywheel, set a preview time, and the rest of the path can change. A command that an event marker starts holds the route only when the marker has an end (**Zoned**). Without one, **Check these** says how far the route moved while the command can run. For an intake, turn on **Zoned**, or lock the waypoints it needs.

> **Lock the waypoints where the robot picks something up.** The optimizer knows the time, not your game pieces. A locked waypoint keeps its place and its handles.

**Poses that may move.** A pose is where a path starts or ends, such as the place you shoot from or where you park. Every pose stays unless you turn it on. Then choose how far it may move (up to 24 in) and what the heading does:

- **Keep the heading.**
- **Keep aiming at a point:** the robot turns as the pose moves, so it still points at the goal. Pick a point that the project already names (the target of a named command, or the point of a point-towards zone), or type one.
- **May turn** up to an angle you set.

Every path and auto that shares the pose changes with it, and the panel names them. A pose does not go where another auto would get slower, or where one of its pathfind steps would touch a no-go area or the wall for longer than before. When that leaves no faster route, the panel says which auto it is. The start of an auto that has no start warning in **Issues** keeps to those rules, on both alliances: at the field wall, on your half, and outside your loading zone, as far as the season has them. When a pose cannot move, for example because its waypoint is locked, the panel says why.

**The result** shows the old and the new time, each path and auto that changes, the poses that move, and things to check, such as a route that passes closer to an obstacle, a path that keeps its shape for a command beside it, a command of an auto that starts at another place, or a flywheel that gets less time to spin up. When the start of an auto moved, the panel gives the new place: put the robot there before the match, and correct any start marks on the field. The number of things to check is also above **Use this route**; click it to read them. On the field, the old route is dashed (dotted in an auto), a square marks where a moved waypoint was (in an auto, only the starts and ends), and the old start has its name. Play the preview to see the new route. **Estimated AUTO** shows its points.

- **Use this route** changes all the files as one step: **Undo** in any of them brings all of them back. If you edited one of them since, **Undo** changes nothing and names the file to undo first. Renaming a file or changing project settings does not get in the way. Nothing is saved or sent by itself, and **Save** and **Send to robot** leave the new route out until you use it.
- **Discard** goes back to the settings.
- **Escape**, or opening another file, puts the result aside: open **Optimize** on the same file to see it again. **Discard** or a new search drops it.
- If any file changes, the result is discarded, because it no longer fits.

You cannot edit on the field while the panel is open. Close it with **Escape**; while an OpMode runs, **Escape** also stops the robot, as everywhere in Kinetic. If a later edit makes an optimized path slower, **Path settings** says by how much. The times are estimates of the planner. Drive a new route at low speed first, with room around the robot: it can pass closer to things than the old one.

## Preview and the AUTO limit

The timeline plays the open path or auto with the robot drawn on the field.

- **Space** plays and pauses, **Home** goes back to the start, and you can drag along the timeline to scrub. Speeds are 0.5×, 1×, and 2×.
- The chip says **Fits in 30 s** or how many seconds the auto is **over 30 s**, and a dashed line marks the end of the AUTO period on the timeline. The length is the AUTO period of the [season rules](settings.md#season-rules): 30 s for BIOBUZZ and with **None**. The issues list uses it too ("longer than the 30 s AUTO period").
- The **Red** / **Blue** switch shows the auto as the other alliance will drive it. You can keep editing while it is flipped.
- In an auto, click a step's bar in the timeline to select it.

When the robot runs the open auto, the field also shows the live robot pose and the pose it is trying to reach.

## Save to the project or send to the robot

| Action | Where the files go | When to use it |
|---|---|---|
| **Save** (Ctrl+S) | The open location: usually `TeamCode/src/main/assets/kinetic/` in your project | Always. The files are built into the robot app at the next deploy and kept in Git with your code. |
| **Send to robot** | The robot's SD card, `/sdcard/FIRST/kinetic/autos/` | Changing an auto without rebuilding: at practice, or in the pit where the event allows the robot's Wi-Fi. The robot reloads it during the next INIT. |

- **Send to robot** saves the files first (when a folder is open) and sends the project file, the auto, and every path it uses.
- **It asks before it changes other autos.** The robot has one project file for all its autos, so sending yours can change autos you did not send. Kinetic reads the robot's files first. If another auto would change, or the robot has a copy of these files that was not open or sent in this session, one dialog lists the affected autos and what changes. A robot that has autos but no project file runs them with the library's defaults, so Kinetic compares your project file with those. Nothing is written until you answer:
  - **Keep the robot's project file** sends only the auto and its paths. It is offered when your auto needs nothing that is different in the robot's project file; otherwise the dialog says what it needs.
  - **Send anyway** replaces the robot's project file too.
  - **Cancel** (Esc) sends nothing.
- **If the robot cannot be read**, nothing is sent: choose **Try again** or **Cancel**. If the connection drops during a send, the message names the files that were sent. The project file goes last, so the robot's other autos keep theirs until the end.
- **Saving on the robot** (**Open from the robot**, or the browser version, which saves there) is checked the same way, on this page and on the **Mechanisms** page. Your own edits to the files you opened are saved without a question. Kinetic asks when someone else changed a file since you opened it, or when the robot has an auto that is not open here and would change. **Send this copy** asks too.
- **Deleting or renaming a path on the robot** names the autos on the robot that would lose it, also those that are not open here.
- **Which copy runs?** The robot uses the newer of the two: the SD card copy, or the copy built into the app. After a deploy, the app's copies are newer, so save before you deploy.
- **Robot copy differs.** The toolbar and the file list mark files whose robot copy is different. Kinetic compares them when you open the page or a folder, after each connection, save, and send, when **Send to robot** reads the robot, and when you choose **Compare with the robot**. It does not watch the robot in between, so after someone else sends a file, compare again. The marks go away when the connection ends. Open the comparison to see the lines that differ, then **Use robot copy** or **Send this copy**. Files that are only on the robot are listed under **Only on the robot**, with **Get**.
- **Following the folder.** When you come back to the Kinetic window, or open the **Auto Builder**, it takes over what another program, such as a `git pull`, did in the project folder. Files you did not edit are loaded again (**Undo** brings the old version back), and new files appear. A file with unsaved changes stays as it is, with a folder mark in the file list and a warning sign on **Save**: click the mark, or save, to choose a version. A file that was deleted from the folder stays open with the same mark, and **Save** asks before it writes it back. Kinetic waits while you drag, type, answer a dialog, preview, or optimize.
- **Changed on disk.** If another program, such as Git or the Code Editor, changed or deleted a file in the project folder after you opened it here, **Save** writes nothing and asks. **Load from disk** takes that version (**Undo** brings yours back), and **Keep mine** replaces it. **Send to robot** checks every file that it sends the same way, also those you did not edit. **Rename** checks the file and the autos that use it, and **Delete** checks the file. All of them, **Save** too, write nothing after **Load from disk**, so you can check that your other changes still fit. Then save again. New paths that a loaded auto uses are loaded with it. Project settings that Kinetic has not read yet can only be loaded, never replaced. A file that another program holds open is left alone: close it there, then try again. Other line endings alone are no change.
- **The folder is gone.** When none of your files are in the project folder any more, because it was moved, renamed, or deleted, **Save** asks first, also when nothing is unsaved: cancel and put the folder back, choose the folder where the files are now, or save all of them again.
- **Files are missing.** **Save** compares every file with the folder, also those you did not edit. It names the missing ones once and asks: **Leave out** when somebody deleted them on purpose, or **Save again** to write them back. What you leave out stays open and marked, and each **Save** says that it is not in the folder. **Everything is saved** means that every file is in the folder as you see it.
- **Rename** keeps unsaved changes unsaved. The file in the folder gets its new name with its saved content, so a new route from **Optimize** goes to the folder as a whole with the next **Save**.
- **Unsaved work** survives leaving the page. If the window closes with unsaved changes, Kinetic keeps a recovery draft and offers **Restore** the next time you open that location. If a file changed there in the meantime, **Save** asks as above.
- **OnBot Java and Blocks** teams have no project folder: use **Open from the robot** and **Send to robot**. Only the auto OpMode (the drivetrain and the named commands) is Java code, built once from Android Studio with the library; the paths and autos never need a rebuild.

## Export autos as images

The location menu (the first toolbar button) has two image exports, to print an auto for the drive team or share it with scouts:

| Item | What it saves |
|---|---|
| **Export \<auto\> as PNG…** (for example **Export Near 3 as PNG…**) | A route sheet of the open auto (or path): the field with the route, its numbered steps with times, the legend, and the start pose. It opens the options (**Export auto PNG**), with a preview, **Copy**, and **Save PNG…**. **Alliance** picks **As shown**, **Red**, or **Blue**. |
| **Export all autos as PNG…** | One route sheet per auto of the open location (and, with **Include paths**, per path), for **Red**, **Blue**, or **Both**, with an optional contact sheet (`index.png`). |

Both draw the files as they are in the editor, unsaved changes included. The options and the folder they go to are described in [Export the field as a PNG](autos-field.md#export-the-field-as-a-png).

## Choreo and PathPlanner imports

**Import a file…** in the location menu takes PathPlanner `.path`, `.auto`, `settings.json`, and `navgrid.json` files and Choreo `.chor` and `.traj` files, as well as Kinetic's own. Pick the files together: an auto that runs Choreo trajectories needs their `.traj` files.

The dialog asks for the source field size and which corner its origin sits on, then lists what each file becomes, with what was approximated or dropped. Nothing changes until **Import**, and imported files stay unsaved until you save.

| Choreo trajectories | What you get |
|---|---|
| **Sampled, read-only** (the default) | Choreo's samples as locked waypoints, so the robot follows the trajectory as solved. **Make editable (re-fit)** in the inspector changes it later. |
| **Re-fit to editable anchors** | The fewest waypoints that stay within 0.5 in of the samples, which you can edit. |

The dialog shows the largest distance from Choreo's samples. Choreo plans for swerve and differential drives, so on a mecanum or X-drive robot, try imported paths in the simulator and at low speed first.

## Export for PathPlanner

**Export for PathPlanner…** in the location menu writes robot settings (`settings.json`), one file per path, and the no-go areas (`navgrid.json`) into the PathPlanner folder you pick, from the project as it is in the editor, unsaved changes included. Choose what to write and how PathPlanner's field sits, and Kinetic asks before it replaces a file. Autos are not exported, and neither are read-only Choreo paths. Writing the folder needs the desktop app.

## Run it on the robot

For how autos, routes, and OpModes relate, see [How autos fit together](autos-field.md#how-autos-fit-together).

Your robot code needs one small OpMode that tells Kinetic how to read the robot's position and how to drive, and registers your named commands. The [Robot API](robot-api.md#autos-from-the-auto-builder) has a complete example; `robot/examples/KineticAutoExample.java` is a copy-ready version for a mecanum robot with a goBILDA Pinpoint. The same section shows how to drive through Pedro Pathing, Road Runner, a tank drive (`KineticDrivetrains.tank`), or your own drive code.

Then, on the robot:

1. **INIT** the auto OpMode (for example **Kinetic Auto**). During INIT, the dashboard shows the **Auto/Routine** chooser with every auto on the robot and, when the project flips paths, **Auto/Alliance** (Red or Blue). Pick them on the dashboard (the **Auto choices** card, or the **Choosers** panel of the Autos & Field page). Your pick also counts for the next runs, until the robot app restarts. Without a pick, the OpMode's own [`defaultAuto`](robot-api.md#your-own-opmode-linearopmode) runs, or the first auto by name, for its own `defaultAlliance`.
2. Check the field: the chosen auto's route is drawn, and the Driver Station shows the auto, the alliance, the status, and any warnings.
3. Put the robot at the starting pose. At START, Kinetic resets the robot's position to the auto's starting pose, so place the robot carefully.
4. **START**. The robot follows the paths and runs the commands. The route's steps light up as they run on the Autos & Field page. While a path runs in a group with other steps (for example a deadline group with `intake`), its drive step stays lit until the path ends.

Files sent during INIT are picked up within about a second. Nothing reloads while the auto runs.

## Tune the controller live

The robot follows each trajectory with feedforward (the planned speed) plus a PID correction on position and on rotation. The starting gains are in **Project settings > Controller and commands**; while the robot runs, these dashboard numbers override them (find them in the Topics panel and drop them on a tab):

| Topic | Default | Meaning |
|---|---|---|
| `Auto/Controller/Translation/kP`, `kI`, `kD` | 3, 0, 0 | Position correction, (in/s) per inch of error. |
| `Auto/Controller/Rotation/kP`, `kI`, `kD` | 3, 0, 0 | Rotation correction, (rad/s) per radian of error. |
| `Auto/Controller/End tolerance in` | 1.0 | How close the robot must be to the end of a path. |
| `Auto/Controller/End tolerance deg` | 2.0 | How close its rotation must be. |
| `Auto/Controller/End timeout s` | 0.5 | How long it may take after the planned end to get there before the auto moves on. |
| `Auto/Controller/Feedforward/kV`, `kA`, `kStatic` | The project's values | `KineticMecanum.fromProject` feedforward (see [The drivetrain interface](robot-api.md#the-drivetrain-interface)). |

The feedforward is in power units unless the project says volts (`controller.feedforward.units` is `volts` in `kinetic.project.json`). In volts, **Controller and commands** says so under the gains, `kStatic` can go up to 12 (instead of 1), and the robot divides by the battery voltage, so it drives the same on a fresh or a tired battery. **Drive Tuning** can measure `kV`, `kA`, and `kStatic` and write them into the project for you (see [Drive Tuning](drive-tuning.md)).

A path finishes when its planned time is up and the robot is within both end tolerances, or when the end timeout passes, or at once if the path ends with a velocity above 0.

How to tune:

1. Put `Kinetic/Auto/Error/Distance` and `Kinetic/Auto/Error/Rotation` on a graph.
2. Run a simple straight path. If the error grows steadily, the robot is slower than planned: check **Max wheel speed** and lower the speed limits or the **Battery-safe scale**. If you use `KineticMecanum` feedforward, raise `kV`.
3. Raise translation **kP** until the robot holds the path, and back off when it wobbles. Do the same for rotation.
4. Write the good values into **Project settings > Controller and commands** and save, so they are the defaults next time. A dashboard value that nobody changed follows the project file.

## Keyboard shortcuts

On a Mac, press **Command (⌘)** where this table says **Ctrl**.

| Keys | Does |
|---|---|
| **V**, **W**, **R**, **E**, **Z**, **P**, **M** | Select, add waypoint, rotation target, event marker, constraint zone, point-towards zone, measure. |
| Arrow keys | Nudge the selection 0.5 in; with **Shift**, one tile. |
| **[** and **]** | Select the previous or next item on the field. |
| **Delete** or **Backspace** | Delete the selection. |
| **Enter** | Finish a polygon. |
| **Escape** | Cancel a drag or a drawing, or close **Optimize**. |
| **Ctrl+Z**, **Ctrl+Y** (or **Ctrl+Shift+Z**) | Undo and redo, per file. With a no-go area selected or Project settings open, they undo project changes. |
| **Ctrl+S** | Save. |
| **Ctrl+D** | Duplicate the open file. |
| **Space**, **Home** | Play or pause the preview; back to the start. |
| **F2** | Rename the selected file in the file list. |

## Troubleshooting

| Problem | What to check |
|---|---|
| The **Auto/Routine** chooser is empty, or the Driver Station says "(none: send one from the Auto Builder)" | No autos on the robot. Click **Send to robot**, or save into the project folder and deploy. |
| The Driver Station says "(none: pick one)" | The auto you picked, or the OpMode's `defaultAuto`, is not on the robot under that name; the warning says which. START runs nothing. Pick another auto, or send the missing one again. |
| "There is no auto “X” on the robot" or "Path “X” does not exist" | The auto uses a path that was renamed or never sent. **Send to robot** sends every path the open auto uses. |
| An old version of the auto runs | The robot reloads only during INIT: stop and INIT again. After a deploy, the app's built-in copy wins if it is newer than the SD card copy; send again, or save before you deploy. |
| The robot drives the wrong way, spins, or drives in a curve when it should go straight | The localizer and the project disagree. Check the project's **Coordinate frame**, that the pose is in inches and **radians**, counter-clockwise positive, and that power 1 on all four motors drives forward. |
| The robot starts in the wrong place on the field drawing | The robot was not placed at the auto's starting pose, or the alliance is wrong. Check **Auto/Alliance**. |
| The robot lags behind and then rushes | The planned speed is faster than the robot can drive. Lower **Max wheel speed** to a measured value, use a slower preset, or lower the **Battery-safe scale**. |
| The robot wobbles or overshoots the end | Translation or rotation **kP** is too high, or `kD` is 0 on a heavy robot. See [Tune the controller live](#tune-the-controller-live). |
| A path ends but the robot waits before the next step | It is settling within the end tolerances. Loosen `End tolerance in` or `End tolerance deg`, or set an **End velocity** above 0 to flow into the next path. |
| "Unknown command “X”" | No named command with that exact name (names are case-sensitive) is registered in `registerCommands()`. Nothing runs. INIT the auto OpMode once while connected so the editor learns the robot's names. |
| An event marker does nothing | Its name is not registered and it has no command of its own. |
| The auto does not start and the status is **error** | Read the warnings on the Driver Station or the `Kinetic/Auto/Warnings` topic. With **Refuse to start**, any collision stops the auto: fix the path or use **Route around**. |
| The auto is over the AUTO period (30 s for BIOBUZZ) | Shorten waits, raise the speed limits, or set realistic preview times for named commands so the estimate is right. |
| **Open the project folder** is not available | Folders open only in the desktop app. Choose your project folder on the **Code & Deploy** page first. |
| **Send to robot** fails with "This robot has no storage folder for autos" | The robot app could not create `/sdcard/FIRST/kinetic/`. Check the Robot Controller's storage permission, or save into the project and deploy. |
