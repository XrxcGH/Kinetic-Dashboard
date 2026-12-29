# Autos & Field

The **Autos & Field** page is for running and checking autonomous routes and odometry.

## The field

The robot code sends its pose (`Kinetic.pose("Robot", x, y, heading)`) and the path it is following. The field view shows:

- the robot outline with its heading, and a fading **trail** colored by speed;
- where the pose comes from: a **tag fix** (checked against AprilTags) or an **odometry estimate** (see [Pose source](#pose-source-tag-fix-or-odometry));
- the **planned route** of the chosen auto, step by step: the drive legs, where the robot intakes and scores, waits, parks, and ends (see [The planned route](#the-planned-route));
- the **path** being driven, the **target** pose it holds, and the chosen route's **start pose** as a ghost;
- the **target pose** of a path follower: where it is driving the robot right now, as a long-dashed outline with a cross at its center, in the color of the robot's pose and labeled "Target" (or "Drive target" for a group named Drive), with a **Target** entry under the route legend. Pedro Pathing's `KineticAdapters.pedro(follower)` sends it while the follower has a path, and Road Runner's `KineticAdapters.roadRunnerPacket(packet)` sends it with the pose error. When the code sends the error too, the line under the field has it, and its **Details** has a row such as "Drive pose error: 2.4 in (x 2.0 in, y -1.3 in, robot frame), heading 3.1°";
- **overlays**: drawings your code already makes for FTC Dashboard (`packet.fieldOverlay()`), when it sends them with `KineticAdapters.ftcDashboardPacket(packet)` (see [FTC Dashboard packets and Road Runner](robot-api.md#ftc-dashboard-packets-and-road-runner)). The **Overlays** tool lists each source as a layer (**FTC Dashboard drawing**, or the name of the source followed by "drawing" for another prefix); check or uncheck a layer to show or hide it. The tool shows only when the robot sends at least one overlay layer, and each Field card keeps its own choices;
- the **vision ghost**: the pose your camera computes, drawn dashed beside the robot with the distance between the two. It fades as it ages and hides 1 second after the last vision pose, or when the camera sees no target. The field's **Vision ghost** setting is **Automatic** (the vision pose your code sends, found by role), **Topic** (one you name), or **Off**;
- the **BIOBUZZ 2026-27 field** (141.35 in square, 23.5 in tiles): the HIVE frame, its feet and keep-out, both alliances' UP and DOWN cells with their tag IDs and aim points, the FLOWERs, GARDENs, and LOADING ZONEs. This is a built-in drawing measured from the official field CAD (dimensions only; the CAD is not distributed). Kinetic does not read your code's field constants: your code's coordinates place the robot, so check a known pose, such as a start position, against the drawing. For a practice field, choose **Plain tiles** (see [Field and robot settings](#field-and-robot-settings));
- anything else the robot draws (`Kinetic.field(...)`), such as the aim line.

Tools (on a dashboard Field card, in the menu of its **Tools** button; the tool in use also shows beside the button, and a click there or **Esc** stops it; **Esc** also stops a running OpMode, so click while the robot runs): turn the view to look from the RED or the BLUE side (until you do, the field follows the alliance chosen in the connection bar), hover for coordinates, **measure** (click two points for the distance and angle), drop labeled **markers**, set a **reference point** to read drift, show or hide the route **legend**, show or hide the **No-go areas**, clear the trail, and save the field as an image (**Export PNG**, see [Export the field as a PNG](#export-the-field-as-a-png); on the Autos & Field page it is in the Field card's title bar, not among the tools).

**No-go areas.** The **No-go areas** tool (off by default) draws the no-go areas of your [Auto Builder](auto-builder.md#no-go-areas-and-collision-warnings) project on the field, with their names: hatched where they apply now, and dashed for the other alliance and for AUTO-only areas during TeleOp. The tool shows when the project has at least one area turned on; the same switch is the **No-go areas** check box under **Show** in the field's settings, whose hint says where the project came from. The open Auto Builder project wins, then the project in your project folder, then the robot's `kinetic.project.json`. A project made for a field of another size is not drawn.

Until the robot sends a pose, a small note at the top of the field says why: **Waiting for the robot** (not connected), or **No robot pose yet** (connected; poses usually appear once an OpMode runs). If an OpMode ran and still no pose arrived, it says **This robot publishes no pose** and how to add one: call `Kinetic.pose("Robot", x, y, headingRadians)` in the OpMode loop. On a large field the note shows that hint under it; on a small one, hover the note. On the Autos & Field page the note keeps to one short line, because the page's **Robot pose** card gives the full hint.

While the robot is not responding, or after the connection is lost, the page says **Last values, 0:20 ago**. The robot stays where it was last seen, as a gray outline, without its pose source or its error. A Field card on the **Dashboard** draws it the same way.

On a small field (under about 220 px), the info box in the bottom-right corner shrinks to one short line in small type, and it shows only while you hover, measure, or point at a route step, so it never covers much of the field.

## Field and robot settings

**Settings > Project > Field and robot** sets the defaults for every Field card and the Autos & Field page:

- **Field drawing**: BIOBUZZ 2026-27 or **Plain tiles**. Until you choose one, it is the field of the active [season rules](settings.md#season-rules): BIOBUZZ 2026-27 for this season and with no season rules, and Plain tiles for a season that Kinetic has no drawing for. Plain tiles is a plain 12 ft field of 6 × 6 tiles; a field's own settings can change its size and tile count.
- **Field frame**: how to read poses whose robot code does not name a frame (see [Field frames](#field-frames)). **Automatic** (the default) uses Pedro for them.
- **Robot size**: **Automatic** (the default) uses the size the robot code publishes (`Kinetic.setRobotSize(width, length)`, or the robot size of a planned route), else the Auto Builder project's robot (with bumpers), else 18 × 18 in, the FTC maximum. **Custom** sets your robot's width and length for when the code does not publish them and there is no Auto Builder project.

Each Field card, and the Autos & Field page (the **Field settings** button), can override any of these; **Use the app defaults** clears the overrides. Fields saved by an older version of Kinetic keep the values they saved.

## Field frames

Poses, paths, overlays, and routes are in one of two frames:

| Frame | Origin | Axes | Range |
|---|---|---|---|
| `pedro` | The corner where the red alliance wall meets the audience side | +x from the red wall toward blue, +y away from the audience | 0 to 144 in |
| `ftc` | The field center | +y from the red wall toward blue; +x at right angles to it (here, toward the audience). This is the FTC field coordinate system of the DECODE season; poses from the CENTERSTAGE and INTO THE DEEP seasons are turned 180 degrees from it | -72 to 72 in |

Headings are radians, counter-clockwise, 0 along the frame's +x, and the two frames are turned 90 degrees from each other. Hover readouts, the measure tool, and the reference readout use the frame of the main robot, shown by the small x and y arrows on the field (in a corner for Pedro, at the center for FTC). How to name the frame in your code, and what the field does when the code names none, is in [Field frames](robot-api.md#field-frames).

## How to read the field

A quick guide for drivers and anyone watching an auto:

1. **The dashed line is the plan.** It shows where the robot is supposed to drive, in its alliance color, with arrowheads pointing the way it goes. The numbered badges (1, 2, 3, ...) give the order of the steps.
2. **Shapes say what happens there.** A diamond is an intake (a dashed ring next to it marks the game pieces it picks up, with `+3` for three pieces). A star is a shot (the dashed arrow points at what it aims for, with `×3` for three shots). A square with a clock is a wait. A flag is the park spot. A checkered flag marks where the route ends. The **legend** in a corner of the field names every shape.
3. **Faded steps are done; the ringed one is happening now.** While the auto runs, finished steps dim, the current step's marker gets a double ring (it pulses for a moment when the step starts, and stays still if your computer is set to reduce motion), and upcoming steps look normal.
4. **The robot outline with the heading arrow and the trail is the live robot.** Compare it with the plan: if the robot is far from the dashed line, the auto or the odometry needs a look.
5. **Green and solid means the camera confirms the position.** The robot sees AprilTags, so its position is a **tag fix** (the true location).
6. **Amber and dashed, with a ring, means it is an estimate.** No tags are in view, so the position comes from odometry alone. The dashed ring around the robot shows how far off it might be; it grows the longer and farther the robot drives without seeing a tag, and snaps back when a tag is seen again.
7. **An amber outline with a "!" is a problem the robot code found** in that step (for example, a step its own route checker refuses). Hover it for the step, and read its note in the **Planned route** list for why.

Hover any step's marker for the details in the info box, for example "Step 4 · Score 3 at the UP cell · t 6.2–8.0 s" (the step number, what it does, and its planned start and end time in seconds from the start of autonomous).

## The planned route

When the robot code sends a planned route (`Kinetic.route(...)`, see the [Robot API](robot-api.md#planned-autonomous-routes)), the field draws it above the field drawing and any overlays, and below the trail and the live robots. Each step has its own shape, so no step depends on color alone:

| Step | Shape on the field | Color | What it means | Fields it needs |
|---|---|---|---|---|
| **Start** | Robot footprint (lightly filled, solid outline) with a heading arrow and an **S** badge | Path color | Where the robot starts. | `pose` |
| **Drive** | Dashed line with arrowheads (at the end of each leg, and in the middle of legs longer than 24 in) | Path color | A planned move. | `path` |
| **Intake** | **Diamond** at the stance pose, a faint dashed footprint, and a dashed ring around the pieces, with `+count` | Green | The robot stands here and picks up pieces at the ring. | `pose`, `target`, `count` |
| **Score** | **Star** at the stance pose, a faint footprint, and a dashed arrow to the aim point, with `×count` | Amber (gold) | The robot shoots from here at the arrow's tip. | `pose`, `target`, `count` |
| **Wait** | Rounded **square with a clock**, with the time (for example `2.0 s`) | Gray | The robot waits here. | `pose`, `seconds` |
| **Park** | Bold dashed footprint with a **flag** badge (**P**) | Path color | Where the robot parks. | `pose` |
| **End** | Bold dashed footprint with a **checkered flag** and an **End** tag | Path color | Where the route ends. Without an end step, the route ends at the last pose of the last step that has one (markers do not count). | `pose` |
| **Marker** | Small **triangle pin** with its label | Path color | A labeled point of interest; it has no heading. | `pose`, `label` |

- The **path color** is the alliance's red or blue, or the color the plan names. The step colors are chosen to stand out from the field tiles in both the dark and the light theme.
- A step whose pose is decided at run time (**nominal**, for example a shooting spot the robot picks on the field) is drawn **dashed**.
- A step the robot code's own checker flagged (**error**) gets an **amber outline and a "!" badge**.
- Every step has a numbered badge (a drive's badge sits at the middle of its leg); badges that would overlap are nudged apart.
- Step labels are drawn only when the field is large enough to read them, with an outline behind the text so it reads in both themes. Turn them off with **Step labels** under **Route display** in the card's settings.

### Progress

While the auto runs, the robot sends the number of the step it is on (`Field/AutoStep` for the route `Field/Auto`):

| Step state | How it looks |
|---|---|
| Finished | Dimmed (about 40% strength). |
| Now | Normal, with a double ring around its marker that pulses for about 2 s when the step starts (no pulse when the computer asks for reduced motion). |
| Coming up | Normal. |
| Not running (`-1`, or no progress topic) | Every step normal. |

The **Planned route** card on the Autos & Field page lists the same steps: one row per step with the same shape icon as the field, its number, its label, and its planned time. Its header shows the route's name, the alliance, the number of steps, the planned seconds, and the status ("Not running", "Running step 3", or "Finished"). The current step is highlighted with a **Now** tag, finished steps get a check mark and dim, and a flagged step says "! Checker error" with its note. Below the list, "Ends at (x, y), heading h°" gives the end pose ("Ends at about" when the plan has no end step). When the robot publishes more than one route, a **Route topic** picker chooses which one to list. Before an OpMode runs, the card says **No planned route yet**, since most robot code sends its route once an Autonomous OpMode is in INIT; after an OpMode has run without one, it says how to send it. In a window 1800 px wide or wider, the card gets a full-height column of its own once there is a route to list.

### Legend

The legend names each shape: Drive (dashed line), Start (S), Intake (diamond), Score (star), Wait (clock), Park (flag), End (checkered flag), Marker (pin), Approximate (a dashed, hollow shape for a nominal step), Flagged (the "!" for a checker error), and the two pose sources, Tag fix and Odometry (shown while the robot says where its pose comes from). It sits in a corner of the field. Show or hide it with the **Legend** tool or the **Legend** check box under **Route display** in the settings. It lists only the shapes on the field. When the field is small (under about 260 px), or the legend would cover more than a fifth of the field or not fit beside the info box, it is left out so it never covers the field or gets cut off; on a small card the **Legend** tool shows as an icon or moves into **More tools**.

## Export the field as a PNG

Save the field with a route as an image, to print for the drive team, post for scouts, or keep with your notes. It works the same in three places:

| Where | How |
|---|---|
| **Field** card (Dashboard) | **Tools > Export PNG**. A card that always shows its tools has it among them, or in **More tools** when the card is small. |
| **Autos & Field** page | **Export PNG** in the Field card's title bar. Its **⋯** menu (**Export choices**) has **Options…**, **Copy to clipboard**, **Save PNG…**, and **All routes…**. |
| **Auto Builder** | The location menu (the first toolbar button): **Export \<auto\> as PNG…** and **Export all autos as PNG…** (see [Auto Builder](auto-builder.md#export-autos-as-images)). |

The first time, **Export PNG** opens the options (**Export field PNG**); after that, one click saves with the same options (the Save dialog in the desktop app, a download in a browser). **Options…** opens them again.

**The image** shows the field with the route (its legs, numbered steps, and shapes, as on screen), the route's name and a line such as "Red alliance · 9 steps · about 24.6 s · Team 12345 Robo Rangers · December 1, 2026", and, beside the field, the legend, the start pose, and the numbered list of steps with their times. "about" means the time is the plan's estimate. The legend sits beside the field instead of over it, so the field stays uncovered. The field is always Kinetic's built-in drawing, named in the footer; an official field model is never used. No-go areas are not drawn on the image.

| Option | What it does |
|---|---|
| **Theme** | **Dark**, **Light**, or **Print** (white, the default). |
| **Scale** | **1×**, **2×** (the default), or **3×**. A very large image is saved at a lower scale, and a notice says so. |
| **Team** | Your team number and name, shared with [Settings > Network](settings.md#network). |
| **Route** | Which route to export, when the view shows more than one. |
| **Title** | Empty means the route's name. |
| **Alliance** | In the Auto Builder: **As shown**, **Red**, or **Blue**. |
| **Date** | Adds today's date. |
| **Orientation** | **As on screen** (the view's rotation and mirror) or **Audience view (rotation 0)**. |
| **Include robot position now** | On the Field card and the Autos & Field page: draws the live robot, labeled "Robot now" (off by default). |
| **Include progress** | On the Field card and the Autos & Field page: shows finished steps and the current step, as on screen (off by default). |

The image uses the theme colors from **Settings > Appearance**, adjusted so they stay readable on the chosen mode (Dark, Light, or Print).

### Export all routes

**All routes…** (Autos & Field) and **Export all autos as PNG…** (Auto Builder) save one image per route at once:

- The list has every route the robot sends now and, with your project folder set (**Settings > Project**), every Auto Builder auto saved in it. When a route on the robot and a saved auto have the same name, the saved auto is used (the robot's copy may be mid-edit), and the row says **Also live on the robot**. The Auto Builder's dialog lists the autos of the location open in the Auto Builder instead, as they are in the editor.
- **Select all** and **Select none**, then pick the **Alliance** (**Red**, **Blue**, or **Both**, which makes two images of each auto; a route on the robot keeps its own alliance).
- **Include paths** adds the project's paths on their own. **Contact sheet (index.png)** adds one more image with small pictures of every route, three per row, with their names.
- **Theme**, **Scale**, **Date**, and **Orientation** work as above. **Team** shows your team number and name; **Edit in Settings** changes them.
- Each image is named after its route and alliance, for example `Near 3 - Red.png`.
- **In the desktop app**, Kinetic asks for a folder and saves everything in a new folder inside it, named "Kinetic routes" with the date and time, so nothing is overwritten. The notice has **Open folder**.
- **In a browser**, the images download one by one, at most 30. The browser may ask once whether to allow several downloads; allow it. With more than 30, a notice says how many downloaded; use the desktop app to save them all.

## Pose source: tag fix or odometry

The main robot shows where its pose comes from. The main robot is the pose your odometry sends (see [the main pose](robot-api.md#how-cards-find-your-data)): an odometry pose comes first, then `Field/Robot`, and a vision pose only when it is the only pose. So the field keeps following odometry even while an auto runs and the camera sees tags. The robot code says how many AprilTags the pose is checked against right now, as a 4th number in the pose (`Kinetic.pose("Robot", x, y, heading, tagsInView)`):

| Source | When | How it looks | Info box |
|---|---|---|---|
| **Tag fix** | 1 or more tags in view | **Green**, solid outline and fill, a small tag badge, and "· 2 tags" after the label. | "Pose: tag fix (2 tags)" |
| **Odometry estimate** | 0 tags in view | **Amber**, dashed outline, and a dashed **uncertainty ring**; "· odometry 4.2 s" after the label. | "Pose: odometry only, 4.2 s since tags" ("no tag fix yet" before the first fix) |
| **Unknown** | The robot does not say | The robot's usual color, as before. | Nothing extra. |

The uncertainty ring is a rough guide, not a measurement. It sits outside the robot's corners by 1 in, plus 2% of the distance driven since the last tag fix, plus 0.25 in for every second since that fix, up to 12 in. It resets as soon as a tag is seen again. The change between the two looks fades over about 0.2 s.

When the pose has no 4th number, the card reads the tag count from the tags topic in its **Pose source** setting. Left empty ("Tags topic: automatic"), it uses a topic with the `poseSource` or `tagCount` role, else `Limelight/tagCount`, else a topic with the `visionValid` role, else `Limelight/valid` (true counts as one tag). A pose that has a 4th number always wins. Set **Pose source** to **Off** to draw the robot in its usual color always.

Screen readers hear the pose source and the route too. After the robot's position, the field's description says, for example, "Pose: odometry only, 4.2 s since tags." For the route, it says "Route Shoot and park: 7 steps, about 8.4 s, ends at x 22.0, y 120.5." While the auto runs, it adds the current step ("Now on step 3: …"), and it names any steps the checker flagged.

When the robot also sends its true position (`Field/Truth`, from the simulator, for example), the true pose is the solid robot and the estimate is see-through with a dashed outline, with the error between them: see [Actual and estimated position](widgets.md#actual-and-estimated-position).

## Check odometry

1. Click **Zero here** on the odometry readout. Only the readout's reference point moves; the robot's pose does not change.
2. Push the robot a known distance along a tape, for example 48 in forward.
3. Read **Moved** (the straight-line distance from the reference point). It should match the tape within about 1.5 in (the card's tolerance). For a second leg, press **Zero here** again first, then **Zero here** in the question.

After an autonomous path test, the readout shows how far the robot ended from where it started. Watch the pose source while you push: when the camera sees tags, the robot turns green (tag fix); when it loses them, it turns amber and the uncertainty ring starts to grow.

## How autos fit together

Three names come up when you run autonomous, and each is a different thing:

| Name | What it is | Where it comes from | Where you choose it |
|---|---|---|---|
| **OpMode** | The program the robot runs in the autonomous period. Only an OpMode can be initialized and started. | Your robot code (`@Autonomous`) | **OpMode Control**, the OpMode list on this page, or the Driver Station app |
| **Route** | One of the choices your own code offers for where to drive. | Your robot code, as a [chooser](robot-api.md#get-input-from-the-laptop) (for example `Auto/Route`) | The **Auto choices** card on this page, or the **Auto choices** card |
| **Auto** | A file you draw in the [Auto Builder](auto-builder.md): paths, named commands, and waits. | The Auto Builder. It is saved in your project, and you can send it to the robot | The **Auto/Routine** chooser, in the same places |

- **An OpMode runs one route or one auto.** An OpMode with its own route chooser runs the routes written in its code. An OpMode built on `KineticAutoOpMode` runs the autos from the Auto Builder. An OpMode with neither always does the same thing.
- **An auto does not start by itself.** It needs one `KineticAutoOpMode` in your robot code, which can run every auto you draw (see [Run it on the robot](auto-builder.md#run-it-on-the-robot)).
- **The choosers belong to the OpMode.** They usually appear when it is in INIT, so INIT the OpMode first, then choose the route or auto, check it on the field, and START.
- **To change a route, change your code and deploy. To change an auto, edit it in the Auto Builder and send it to the robot.**

## Pick and run an auto

- Every **chooser** the robot offers (for example **Route** and **Alliance**) appears as a dropdown or as buttons. The robot's own menu (D-pad) keeps working; whichever changed last wins. Robot code usually offers its choosers when an Autonomous OpMode is in INIT, so until an OpMode runs the card reads **No choices yet**.
- When you change the route or the alliance, the robot sends the new plan and the field redraws it, so you can check the whole route before INIT and START.
- The Autonomous OpModes are listed with **INIT**, **START** (with a countdown of the season rules' AUTO period: 30 seconds for BIOBUZZ and with **None**), and **STOP**. When an auto reports that it cannot run (for example, no auto is picked), a warning at the buttons and in **Auto choices** says that START runs nothing, and the line under the buttons says why. If you start it anyway, a message says that the auto is not running. The same places warn when your code misspells an alliance; that auto runs, for the alliance in the connection bar.
- Your pick stays yours. An auto that was initialized elsewhere (on another laptop, on the Dashboard, or with the Driver Station) shows under **Now**, a line under the buttons says that it was not picked here, and you can start it: **START** names the auto that it starts. When you picked or initialized another auto here since Kinetic started, **START** stays off until you click **Use** and its name above the buttons, also after your auto ran. The auto you use then counts as your pick. A TeleOp never needs **Use** because of an auto you picked. **Use** takes no click in the first 0.7 s, in case you meant something else. An auto that the robot does not have at the moment stays in the list as **(not on the robot)**.
- Telemetry lines with READY, REFUSED, PROBLEM, Waiting, or Stopped are highlighted, so a refused route is obvious.

Stay next to the robot with the Driver Station in hand while an auto runs.
