# Changelog

What changed in each version of Kinetic: the desktop app and the robot library share one version number. Installed apps show these notes when they update (the notes of the GitHub release, which start from the section here). `npm run version:set` renames the **Unreleased** section to the new version, or adds a section for it when there is none.

## Unreleased

- **Practice Match**: practice matches play the official FIRST Tech Challenge match sounds from FTC Live, bundled with permission from FIRST, at the moments FTC Live plays them: the countdown after **Ready**, the charge at the start of AUTO, the end of AUTO, "Drivers, pick up your controllers" 2 s into the transition, the 3-2-1 before TELEOP, the fire bell, the wind chimes at 1:00 left in BIOBUZZ, the whistle at 0:20 left, the end of the match, and the foghorn on **Abort match**. Kinetic's own sounds are the fallback, **Test sounds** plays FIRST's charge and "Drivers" line, a Match timer's opt-in sounds use them too, and your own sound files still replace them.

## 1.9.5

- **Run view**: in the desktop app, the laptop's display no longer goes to sleep while a run view counts down or runs with the robot connected, so one person can watch a test from across the room. It can sleep again once the run ends, the run view closes, or the robot disconnects, and Kinetic lets go of it when its window reloads or closes.
- **Hardware**: the Device Tester runs a motor or a continuous servo with one click, so one person can step back and watch the mechanism. **Run 3 s** counts down 3 s (nothing is sent before 0), runs the motor at the card's power or velocity, and stops it. **Run time**, under **More** on each motor card, sets 1 to 10 s for that motor. The run view shows the countdown, the time used, and a large **STOP**; any key, a click, **STOP**, switching windows, leaving the page, a connection change, the tester stopping, or a guard fault stops the motor sooner. **Done**, **Stopped**, and **Canceled** close by themselves after 3 s, and **Fault** and **Not started** stay with the reason.
- **Hardware**: the first Device Tester run in each app session waits for **Practice stopping** on the tester card (a practice on another page counts too). With **Require holding the button** on in **Run options**, the motor cards keep hold-to-run. Each motor's current statistics read **Last run** instead of **Last hold**, and the safety banner and the status line say how a run starts and stops.
- **Hardware**: the **Robot check** card's hands-on tests (**IMU sign**, **Switch**, **Distance**, and **Color**) wait at least 30 s after **Start** so you can walk to the robot, and show the seconds left. The switch's 10 s window starts at its first change. A tick plays for each reading the test expects, and a chime (or the fault sound) when it ends.
- **Drive Tuning**: the Setup step's safety card no longer has a hub firmware row. The firmware line under the card, with **Update with REV Hardware Client 2**, says it once.
- **Hardware**: with no expected device names yet, the **Expected names** panel shows one message that says where the names come from, instead of a hint line above a second message.
- **Tunables** rows keep the same padding on both sides at every window width, and Test Day's **No telemetry yet.** lines up with the rest of the **Live robot** panel.
- Docs: the Hardware, Tuning, Drive Tuning, and Troubleshooting guides describe the changes above.

## 1.9.4

- **Side menu**: it fits every window height. Its items get shorter as the window gets shorter, so **Settings** stays in view without scrolling the menu, and in a short window the section names become thin dividers. When the menu still has to scroll (a very short window or a large UI scale), the open page's item scrolls into view and the foot fades while more items are below.
- **Layouts**: the layout Kinetic makes on first start is now named **Default**. A layout that an earlier version named "default" is renamed the first time it opens, unless you already have a separate layout named Default. Renaming a layout by a change of case alone (for example "match" to "Match") no longer deletes it.
- 123 labels, chips, choices, and generated names that started with a lowercase letter now start with a capital, for example **Not on robot**, **(Automatic)**, **Then TeleOp:**, **Paused**, and the Auto Builder's drag readouts. Only the words changed.
- **Tunables**: the name and the value stay close at every width. The name column grows up to a set width, and the value, **Default**, and the revert arrow follow right after it, so a wide window leaves its spare room at the end of the row and the columns line up from row to row. Long names still wrap at their underscores, and a narrow window still stacks each row.
- **Tunables**: a number shows its units after its box instead of in a chip. A unit read from the field name (for example `_SEC` or `_IN`) when the code declares none shows there too, marked as a guess when you point at it. **Default** shows at most 6 significant digits (point at it for the exact value).
- **Tunables**: read-only `static final` fields show a lock and a plain value, and the group header sums them up once (for example **All read-only: static final**) instead of repeating the reason on every row. A group whose fields are all read-only starts closed. The per-row **Revert** is now an arrow icon at the end of the row, shown only on a field that is changed or saved. A row names its source (Kinetic, FTC Dashboard `@Config`, or Panels `@Configurable`) only when the page lists fields from more than one source; a field from FTC Dashboard or Panels always shows its badge.
- **Tunables**: the header buttons share one clear idle look while there is nothing to keep, revert, or write, and with nothing changed yet the line under the title says to change a value to try it live. **Write to code…** is disabled in a web browser, where it cannot edit your files. A field's comment shows in a browser, or in the desktop app with no project folder, too: Kinetic reads it from the copy of your code that `kinetic.gradle` packs into the robot app. A long comment shows its start and **More**, one comment above several fields shows on the first of them (the others say **Shared note: see** that field), and the search box also looks in comments and descriptions.
- **Dashboard**: with **Fit to window** on, the side panel now opens over the right side of the grid instead of making every card smaller, and new cards go in the columns you can see beside it. With Fit to window off, the panel sits beside the grid, and in a very narrow window under it.
- **Dashboard**: the **Cards added** note names the tabs that got the new cards, and its **Show** button opens the first of them. The **Robot status** card's "Robot says" row reads **Set by your OpMode** until an OpMode has run. The **Battery** trend draws only once it has a history, with a dashed red line at the Replace level (a red band when the voltage comes within 1 V of it). The **Robot log** card gives wrapped lines a hanging indent and fades the line cut off at its top.
- **Camera** cards: a robot camera on a Dashboard **Camera** card or **Vision target (Limelight)** card asks for 10 frames per second (the robot library applies it from 1.9.4 on), and the Shooter page's camera keeps the full rate. **Robot port** and **Custom URL** sources are not changed. The camera pictures on those cards and on the Shooter page stop while the Kinetic window is hidden or minimized and start fresh when it shows again. On the **Camera** card, the status dot moves to the picture's bottom-right corner, clear of the camera's own frame rate, and turns amber when the robot's streams use more than 2 Mbps in total (point at it for the rate).
- **OpMode pickers** (Drive Station, Controllers, the OpMode runner on Autos & Field, and the Dashboard **OpMode control** card) use one order: your groups first, then Kinetic's own group, then OpModes with no group (**Built-in** for the SDK's built-in tests, else **Other**). Numbers in names sort as numbers, so a leading `00` puts an OpMode first, and a group heading leaves out its leading sort number. The Dashboard card now lists TeleOp before Autonomous.
- **Drive Station**: rows under the TeleOp and Autonomous headings no longer repeat a TeleOp or Autonomous chip, disabled **INIT** and **START** keep readable labels in both themes, and the idle elapsed clock shows light dashes instead of heavy bars.
- **Controllers**: a control with no label has a dashed **Add action** box in smaller text than a label. In a wide window, with one card per row, the values, **Pressed now**, and the tests sit beside the diagram. When no OpMode is running and the robot code declares no map for every OpMode, the page shows the robot's labels for the last OpMode run on this robot (marked **(last run)**), or else for the first TeleOp it labels, and **Labels** has a **Labeled in the robot code** list of the OpModes your code labels.
- **Drive Tuning**: the Drive choice no longer cuts its option text, the motor name boxes no longer stretch across a wide card, the corner labels stay clear of the roller line, and **Measure only** sits on its own line under the four library cards. Until Kinetic reads your code (a web browser cannot), the card says that every motor direction starts as **Forward**.
- **Shooter & Vision**: the page stacks its cards when its content area is narrower than 1240 px (for example in a 1366 px window), a narrow Limelight card puts a full-width camera above the readout, and the quick-run buttons no longer sit between the title and the subtitle. The **Shot table** headers stay on one line with the unit under them, units follow numbers only (ticks/s on Table, Target, and Actual), the missing-topic note says a value "isn't published yet" until an OpMode runs, instead of warning, and the empty **Shot log by distance** takes one short row. The **Vision** page's **Pipelines** list shows the active pipeline and the named ones and folds the unnamed ones into one button (for example **Show 9 unnamed pipelines**).
- **Autos & Field**: before an OpMode runs, the chooser card reads **No choosers yet** and the **Planned route** card reads **No planned route yet**, since most robot code sends them in INIT. The no-pose note under the field keeps to one short line (the **Robot pose** card has the full hint), **Export PNG** is in the Field card's title bar instead of also in the tool column, and the Planned route gets its own full-height column at 1800 px and up only once there is a route to list.
- **Mechanisms**: with nothing open, **Open project folder** (desktop app) and **Open from the robot** (while a robot is connected) open the mechanisms set up before. With no mechanisms yet, the page shows the six steps and one **New mechanism** button. **Auto Builder**: the welcome screen has a page header, the project folder path wraps at its folder separators, and in a web browser a line says why the project folder choices are missing.
- **Code & Deploy**, **Code Editor**, and **Help** in a web browser show one centered panel that says the page needs the desktop app, with **Get the desktop app**. **Code & Deploy** keeps the project folder's own name in view, and the Deploy tab reads "Control Hub v1.0". **Help** leaves out the install path and **Open file** for the built-in guides.
- **Logs & Recordings**: the Kinetic log's time column shows this laptop's clock (hours to milliseconds), and the export uses the same times. Point at a time for the robot's own time; a replay shows the robot's time.
- **Settings**: while the team number is empty and the robot has an FTC-style name such as `12345-RC`, **Use 12345 from the robot name** fills it in. **Clear** shows once the team number or name has a value.
- **Test Day**: the welcome screen uses the page's width, each project checklist shows its file name with its folder under it, and in a web browser the starter checklist opens unsaved and exports as a report. **Practice Match**: the columns line up, **Sound files…** looks like the button it is, and the chip after the switches says how the match starts (**Starts with the robot's AUTO**, **Starts on Go**, or **Started by** and the OpMode's name).
- **Hardware**: the hub subtitle no longer wraps while its column has room, the motor current hint on the Hardware page says "Motor current needs Live readings at 5 Hz or slower. Turn them on at the top of this page.", and the **Link and power** plot leaves room above the battery trace. **Robot Web Apps**: the Pedro Pathing tuner's pages answer whenever the Robot Controller app runs (the page said only while its AutoTune OpMode runs), a web browser shows no **Apps** and **Open tabs** switch, a browser on the desktop app's USB connection says in one line that the other robot pages need the desktop app, and the **Running alongside** card leaves out its **What to do** column when no tool needs anything from you.
- Robot library: the Kinetic log no longer shows the newest lines twice after a new connection. A connection is logged once it has lasted 2 s, and shorter ones are summed up in at most one line a minute. Gamepad and hardware monitor on/off lines are now debug. An empty build user or computer is left out. The Limelight and a camera added by URL accept `?fps=N` to limit one viewer's frame rate, and a robot camera on a dashboard card now asks for 10 frames per second.
- Docs: the Tunables, Dashboard, Widgets, Controllers, Drive Station, Drive Tuning, Autos & Field, Auto Builder, Vision, Mechanisms, Logs, Settings, Test Day, Practice Match, Integrations, Robot setup, Protocol, and Robot API guides describe the changes above.

## 1.9.3

- **Test Day**: a step can name Kinetic checks, and with a robot connected it shows what Kinetic found: the battery at rest, the SDK and RC app versions, the Robot Controller name, the configuration, device names, hub status, firmware, voltages, hub warnings, bulk reads, faults, and the Robot check. **Accept** marks the step and saves the evidence as a capture, and **Accept all suggestions** does it for every step that is not done yet. Nothing is marked without a click. **Read now** reads the hubs for 3 seconds when hub readings are off.
- **Test Day**: a new starter, **Create a pre-match self-check**, writes `docs/PRE_MATCH_SELF_CHECK.md` with Kinetic's checks, the Driver Station steps, the robot steps, and a last step with an **Open competition mode** button. The starter buttons share one **Starter checklists** group.
- **Hardware** page: the **Hubs** card warns about hub firmware older than 1.8.2 or different between hubs, and compares the SDK, the RC app, and the hub firmware with the season pack's minimum versions when the pack names any. **Update with REV Hardware Client 2** shows the steps and starts REV Hardware Client 2, or opens REV's download page when it is not installed. The **Hub health** widget and the Setup step of **Drive Tuning** show the same firmware note and button.
- **Hardware** page: a new **Wiring hints** card suggests port changes from the configuration: dead-wheel encoders on motor port 1 or 2, servos sharing a power pair, devices on I2C bus 0 with the IMU, a color and a distance sensor on one bus, and two devices on one port. It is marked as not yet hub-tested.
- **Hardware** page: a new **Robot check** card tests the IMU sign and drift, switches, distance sensors, and color sensors by hand while the **Kinetic Device Tester** runs. It only reads sensors and moves nothing. **Save to Test Day** adds the report to the checklist's Robot check step. It is marked as not yet hub-tested.
- Robot library: the Device Tester takes `hwSet` `watch` to read up to 4 sensors at most 10 times a second, published as `Tester/Sensor/<name>/<field>`. The simulator has a synthetic IMU, touch sensor, and distance sensor for it.
- Docs: the **Hardware** guide explains the match-safe over-current check: your own code can read a motor's over-current flag, which should cost no extra hub command with `AUTO` or `MANUAL` bulk caching (not yet hub-tested). The amps read still costs its own hub command in every mode.
- Robot library: **One-person drive tests** follow the solo rules on the robot: the team's output cap (`Kinetic.tuning.maxPower`, 0.6 by default) caps every power, a stall or a frozen localizer stops the run, the robot stops past 18 in or 90° from its start, X, B, or BACK on either gamepad stops it, and after a result A keeps it, X runs it again, and B or BACK discards it.

## 1.9.2

- **Fit to window** now scales every layout, the default tabs included, up or down to fill the dashboard, centered, with no scrolling and no smallest size. Cards never move to fit: opening the side panel makes the whole layout smaller. Turn it off in **Settings > Appearance** for the grid at its own size, which scrolls.
- **Show grid** is off unless you turn it on, except while you build a new layout (**File > New layout…** or **Clear layout…**), where the faint grid shows until you first lock it. Your own choice in **View > Show grid** or **Settings > Appearance** always wins and is kept; **Settings > Appearance > Automatic** goes back to the default.
- **File > New layout…** (Ctrl+N) starts a blank layout with one empty tab, under a name you choose. Your current layout is saved and stays in **Settings > Layouts**.
- **Charts** (Graph, Trajectory, and Shot table) stay sharp at every **Fit to window** scale.
- **Selected cards**: **Duplicate**, **Copy**, and **Remove** now sit at the right end of the tab strip instead of floating over the bottom row of cards.
- **Default tabs**: redrawn on one grid for a 1920 × 1080 screen, with fewer, larger cards (36 instead of 42) that keep their place from tab to tab. **Autonomous** and **TeleOp** have no OpMode card (the connection bar shows the OpMode and **Stop**), **Readouts** has no Status row (**Robot status** shows it), **Testing** shows at most two mechanism graphs, and **Tuning** uses one arrangement for every robot. A layout of the older default tabs gets a one-time **New default tabs** note.
- **Practice Match** runs like a match on the field. **Set up match** opens an untimed Setup with a short checklist (robot placed, Auto OpMode chosen and INIT pressed, which ticks by itself when the robot reports INIT, and drivers behind the line). **Ready** plays a spoken 3-2-1, and the clock starts on "Go". **Abort** works in every phase. **Follow the robot** is now off by default; turned on, the robot's Autonomous START starts the clock, as before.
- **Practice Match**: Kinetic leaves INIT and START to the drivers and sends only STOP, through the connection bar's STOP: to an Autonomous OpMode still running when AUTO ends, and to the OpMode running at 0:00. The event list and the recording mark early or late Autonomous and TeleOp STARTs (with the offset in seconds), an OpMode running or the robot moving during the transition, and an OpMode still running after 0:00. Competition mode sends nothing and reads nothing; the clock and its sounds still work.
- **Practice Match**: **Sounds** replace the tones and are on by default for practice matches, also on a laptop where Tones was off (its volume is kept). Kinetic's own sounds play at the field's moments (a charge, buzzers, bells, a whistle at the season's endgame cue, and spoken "Drivers, pick up your controllers" and 3-2-1 lines in your computer's offline voice, with tones when no voice is installed), every one also written on screen. **Sound files** lets you use your own file for any moment (desktop app; copied into Kinetic's data folder on this laptop). All timing comes from the season rules; with **None** there is no transition and no "Drivers" line.
- **Match timer** widget in practice mode shows the same Setup, 3-2-1, and spoken lines as the Practice Match page.

## 1.9.1

- **Dashboard**: locking the layout now gives a clean driving view. Cards hide their gear, **⋯**, **×**, and **Found automatically** icon; the tab strip hides its menu buttons and **+**, and tabs cannot be renamed, moved, or deleted; setup buttons such as **Choose topic**, **Show me how**, and **What's missing?** hide; empty cards show only their icon and title. Values and the buttons that act on the robot stay. Right-click a card for its menu.
- **Dashboard**: the **Edit** menu's **Paste widgets**, **Cards for this robot…**, **New tab…**, **Clear this tab…**, and **Clear layout…** are disabled while the layout is locked.
- **Field** card: a **Tools** setting (**Always**, **While unlocked**, or **Off**), and **Text readout** and **Pose box** switches. The default tabs keep their tools; a new Field card shows them only while the layout is unlocked. The overlay layers are in the settings too.
- **Battery**: one **Battery** card on every default tab, TeleOp included: the volts over a bar with a scale, plus the last 5 minutes as a trend when the card is tall enough. A layout of the older default tabs gets a one-time **New default tabs** note about it. The **Voltage view** stays in the gallery.
- **Readouts**: each row has a **Look**, **Beside the label** or **Under the label** (centered, for a long status line). Words and yes or no values no longer use the fixed-width font.
- **Fit to window** (**Settings > Appearance**, on by default): a layout from the robot or a file that is larger than the window is drawn smaller, text included, so it looks as designed. It never enlarges, and below three quarters of full size the grid scrolls.
- **Dashboard**: card titles are centered, and the title-bar buttons appear over the end of the title on hover. Cards use three text sizes, and big numbers snap to a few sizes so similar cards match.
- **Dashboard**: a tab's **×** became a menu button; **Delete tab…** is in the tab's menu. A tab's tag (such as TeleOp) is left out when the tab's name already says it.
- **Dashboard**: opening a layout from the robot or a file closes the side panel. The **Cards for this robot** and **New default tabs** notes and the getting-started tip wait until you change such a layout, and **Edit > Cards for this robot…** asks for the robot's cards any time.
- The status bar no longer repeats the robot name, OpMode, latency, and battery; the connection bar shows them.
- Shorter hints on empty cards.
- One set of words for where a value goes, in the same order everywhere: **Try (live)**, **Keep on robot**, and **Write to code**. They replace **Send live**, **Save on robot**, and **Save to robot** on the **Shot table**, the tuners, the **Shooter** page, and the **Tunables** page. Only the words changed.
- **PID tuner** and **Flywheel tuner**: **Remember** is now **Add to tried sets**. **Shot table**: **Setup** is now **Hardware**.
- **Field** and **Odometry** cards: one name, **Zero here**, for setting the reference point (the Odometry card said **Reset here**), and it asks first when it would replace a reference point. It never changes the robot's pose.
- **Graph** card and **Live log**: **Pause** is now **Freeze**, and **Unfreeze** goes back to live. The robot keeps running.
- **Dashboard**: while **Auto tabs** is paused, **Resume** beside it turns automatic tabs back on at once.
- **OpMode control** card: on a narrow card the state keeps its word instead of a bare round mark. **Chooser group**: the round mark beside each chooser is gone; the choice it shows is always the robot's.
- **Hardware** page: one **Live readings** switch for every device, with its rate menu and its cost (**Adds to the robot's loop time**). The **Hubs** card and the **Hub health** widget keep one switch, **Live hub readings**, for the hubs only. The **Turn on at 2 Hz** and **Set 5 Hz** buttons are gone.

## 1.9.0

- **Drive Tuning**, **Mechanisms**, and the Test Day **Mechanism checks** card start tests with one click, so one person can run them. A countdown comes before any test that moves (3 s, or 10 s for a hands-on test). A run view shows the test while it runs, and any key, a click, **STOP**, or gamepad **X** stops it. **Practice stop** asks you to try stopping once per app session. When the robot refuses a test, the card says **Not started** and gives the reason. **Run options** on each test card set the countdown and the optional gamepad remote (**LB** and **RB** start a test). See "Starting and stopping a test" in the Tuning guide.
- **Vision** and **Shooter** tools for one person: timed starts with a countdown, key or click stops, and a compact **Shot session** table that marks each shot Made or Missed.
- **Measure automatically** (Mechanisms, Tune step): one-click starts with a countdown, a pause before it arms, the reason when the robot refuses a run, and one **STOP**.
- Robot link: Kinetic stays in a steady reconnecting state while it tries to reach the robot, and shows a **Connecting to the robot** screen with a loading animation instead of flicker. **STOP** is reachable from every run view.
- New Kinetic logo: the app icon, title bar, About, README, and loading states, with a connecting animation.
- **Vision** page: the **Fusion** card shows how odometry and camera readings combine for each pose estimator, the **Tools** card adds an **Accuracy test** and a **Tag map** editor, and a **Color tuner** helps with color-threshold vision code. The **Field** widget can draw the fused pose trace. Recordings can include camera video (**Record camera video**, off by default). Robot library: `KineticPoseEstimator` fuses odometry and vision, and the tunable editor handles fixed-length arrays and OpenCV `Scalar` and `Rect` values.
- **Drive Tuning**: the Pedro Pathing 3 heading kP uses Pedro's current heading constant (it was about 2.3 times too high).
- Robot library: a test guard (`KineticTestGuard`) for tuning tests. Tests are capped at output 0.6 by default, and `Kinetic.tuning.maxPower` sets your own cap. **Max speed** is exempt from the default cap but not from a cap you set. Competition mode refuses tests. The robot-side guard is not yet tested on a Control Hub.

## 1.8.3

- **Field** widget: the robot's size from `Kinetic.setRobotSize` or `Kinetic.setRobotExtents` is known before the robot code sends any pose, for example in an OpMode that sends a pose only after the camera sees a tag, and is used for any pose topic that carries no size of its own (also in the **Shooter** page's **Shot session**). Robot library: the size is also published on its own as `Kinetic/RobotSize` (role `robotSize`), only when it changes and not in competition mode. A pose topic's size still wins.
- **Hardware** page and **Hub health** widget: with no OpMode in INIT or running, **Bulk reads** says "Set by the OpMode" instead of warning that it is OFF. Each OpMode sets its own mode, and the SDK sets OFF until one does. The warning shows only while an OpMode is in INIT or running.
- **Hardware** page: the **Hubs** card says how each hub is connected: "Built into the Control Hub" for the Control Hub's own hub, "Through Control Hub (RS485)" for an Expansion Hub on RS485, and the serial for a hub on USB, instead of "Serial (embedded)" for both. Robots with an older Kinetic library show the same.
- **Hardware** page: the device list no longer shows the SDK's "Control Hub Portal" entry, and its **Connection** column says where each device is: the hub with its port or I2C bus ("Control Hub, I2C bus 1") for motors, servos, sensors, the IMU, and odometry computers, "USB (network)" with its address for a Limelight 3A (it plugs into a USB port and acts as a network adapter there), and "USB" for a webcam. Point at a cell to see the SDK's own text. Robot library: the device list sends each device's hub, I2C bus, and USB, USB network, or Ethernet link.
- **Dashboard**: a widget title that does not fit its card wraps to a second line in the title bar instead of ending in an ellipsis. Only a title longer than two lines still ends in one, and the full title is always in its tooltip. A widget inside a **List layout** keeps its shorter title bar, so its title stays on one line and ends in an ellipsis.
- **Hubs** card and **Hub health** widget: live hub readings no longer stay empty for a whole session when the request for them failed or was dropped while Kinetic's window was hidden. Kinetic sends the request again when the window shows, and retries a failed request a few seconds later.

## 1.8.2

- **Settings > Network**: a new **Connect over** choice (Automatic, Wi-Fi, or USB cable) lets Kinetic reach the robot through a USB cable (with adb) while the laptop stays on another Wi-Fi network. Automatic uses USB when exactly one Control Hub is plugged in. The connection, robot web apps, the Limelight, cameras, robot logs, code downloads, and the Road Runner and Pedro Pathing tuning tools all work over the cable, and Kinetic reconnects by itself after you unplug and plug the cable back in. The connection bar and status bar say USB, and a **Laptop adapters** row shows which network adapter reaches the robot (for a second Wi-Fi adapter on the robot network). Kinetic only sets up and removes its own adb port forwards and sends the robot no other adb commands. As before, no USB cable is allowed during matches.
- Robot library: `Kinetic.targetPose(x, y, heading)` publishes the pose the robot is driving to, drawn on the **Field** as a dashed outline labeled Target. `Kinetic.setRobotExtents(front, rear, left, right)` describes a robot that turns about a point that is not the center of its box: the **Field** draws the box off-center, with the dot and heading arrow at the turning point. Settings > Project can set the same per-side distances.
- **Wheel vectors**: when the robot sends each wheel's commanded power but no wheel speed, the card draws the commanded power, labeled "Commanded power", and switches back to speed when speed arrives.
- **Vision** page: the **MegaTag** card says why it is empty when the robot sends no camera pose, with **Show me how**. Switching the Limelight pipeline while an OpMode runs asks first, and Kinetic restores the earlier pipeline when you leave the page or the OpMode stops (you can turn the restore off).
- **Mechanisms**: before you save a flywheel or roller, the **Save** step checks your project's code (and the run mode reading) for the hub's own velocity control on its motors. If it finds any, a warning lists each place with its file and line, and you can save the values for the hub's PIDF as a constants class, or save the Kinetic class after you confirm you will turn the hub's velocity control off.
- Simulator: the demo robot now uses generic names (Driver TeleOp, Route Chooser Auto, Flywheel Tuner, Hardware Check, and so on), generic route ids, device names, and measurements, and its tunables are under `DemoConstants`. Values saved under the old names no longer apply. To reseed the demo autos and tunables, stop the simulator, delete `robot/sim/data/autos` and `robot/sim/data/tunables.json`, and start it again.
- **Shooter** page: the **Quick-run OpModes** default to the first OpMode whose name fits (a shooter or flywheel tuner, and a vision or Limelight check). A name you chose before is kept.
- **Shooter** page: the shooter model's launch angle (60°) and exit height (12 in), and the defaults of the **Flywheel tuner** (an at-speed band of 5% or at least 25 ticks/s, step B at 1150 ticks/s) and the **Trajectory** panel (36 in at 1150 ticks/s), are placeholders. Replace them with your own measurements. A card you changed before keeps all the values it saved then, including the old defaults; type your own numbers into those fields.
- **Shooter** page: the **Shot session** measures the flywheel dip with the **Flywheel tuner**'s at-speed band (5% or at least 25 ticks/s by default) instead of a fixed band of 6% or at least 20 ticks/s.

## 1.8.1

- **Hardware** page: on a real Control Hub, the configured devices and the hub readings now show as soon as the robot starts. Before, the list stayed empty until an OpMode's INIT, because the robot library read it before the Robot Controller had loaded the active configuration. The library now reads the list again whenever the configuration loads or changes (checked once a second, never in your OpMode's loop, and with no hub reads in competition mode).
- **Drive Tuning**: picking another drive library asks first when it would clear finished results or the apply log that **Revert** needs.
- **Mechanisms**: the Mechanism dial shows the same status as the **Mechanism view** card (At target, Moving, Idle, or No new values for 12 s) on the same range (the soft limits when the topic sets no minimum and maximum). The spin-down fit, the test names, and the view's fit are fixed too.
- **Test Day**: a finished mechanism checks run fills the "passed" and "failed" blanks of its step in the open checklist. Values you typed are kept.
- **Logs & Recordings**: the Model check no longer counts idle time between OpMode runs as Wi-Fi gaps.
- **Vision**: long MegaTag topic names wrap instead of running off the card.

## 1.8.0

Ecosystem adapters and interop

- Connect the libraries your robot already uses. FTC Dashboard, Road Runner, Pedro Pathing, Panels, FTCLib, SolversLib, and NextFTC each have an adapter that sends their values to Kinetic, and a new guide, "Connecting other libraries" (in the Integrations guide), covers them all.
- **Field** widget: it draws FTC Dashboard's field drawings (with fills, line widths, dashes, and text sizes), a target pose from Road Runner or Pedro Pathing as a dashed outline with a Target legend entry, and a pose error readout. Kinetic's own field overlay also shows in FTC Dashboard, with a switch for each overlay.
- **Tunables**: Kinetic finds the constants in PARAMS-style objects (up to three levels deep), `Kinetic.tunableField` adds one field at a time, and `Kinetic.tunablesFromAnnotations()` adds every FTC Dashboard `@Config` class. Each tunable shows where it came from (Kinetic, FTC Dashboard `@Config`, or Panels `@Configurable`), and FTC Dashboard values say "Also editable in FTC Dashboard. The last change wins."
- FTCLib and SolversLib: motors, PID controllers, poses, and the command scheduler (**Commands/Running** and **Commands/Event**) show in Kinetic. Foreign commands from FTCLib, SolversLib, NextFTC 1, and Pedro Pathing Ivy can run in Auto Builder autos, with a library badge next to each one.
- Panels: `KineticPanels.configurables()` lists every `@Configurable` field in **Tunables**, and plain "name: number" telemetry lines become graphable **Telemetry/** topics.
- **Drive Station**: an Autonomous that queues a TeleOp shows "then TeleOp: <name>".
- **Logs & Recordings**: export a recording as a WPILOG file, and open WPILOG files.
- Write to code works with Kotlin (`.kt`) constants files and FTCLib patterns in **Tunables**, **Drive Tuning**, and **Mechanisms**, with the same preview, backup, and safety checks as Java.
- Simulator: `--interop-demo` adds stand-ins for other libraries, `--physics-flywheel` loads the flywheel with game pieces so a burst shows real speed dips, and `--headless` with `--speed max` runs on simulated time, so the same `--seed` gives the same output.

Vision tools

- **Vision**, a new page in the Tune section (listed when the robot has a camera or vision topics): the **Limelight** card shows temperature, CPU, fps, and pipeline, and lists pipelines with a practice-only **Switch**. A **MegaTag** card compares the MegaTag 1, MegaTag 2, odometry, and fused poses, and the **Cameras**, **Detections**, and **Health** cards show stream rates with a data-rate warning, a row for each tag, and capture health.
- **Camera** widget: overlays for AprilTag outlines with ids, color-blob boxes, and a region of interest, each switched on or off in the camera settings. They hide when the detections go stale, and their labels stay clear of the tx/ty readout.
- Robot library: the AprilTag and Limelight adapters publish each tag's position, rotation, and decision margin, the other MegaTag pose, pose standard deviations, the pipeline, and capture age. `Kinetic.colorBlobs` publishes color blob boxes.
- A Limelight proxy on the robot (`/limelight/api/...`) gives the app the Limelight's status, results, pipelines, and snapshots, with firm time limits, and it is off in competition mode.
- Simulator: `--sim-camera` adds a camera with AprilTag detections, a fake Limelight, and `--tag-layout <file>` to place a season's tags.
- A new Vision guide covers the rules, a Limelight 3A or a webcam, stream bandwidth, MegaTag 1 and 2, AprilTag frames, camera pose, calibration, exposure, and competition mode.

Mechanisms

- **Measure automatically**, in the Tune step: three runs with verdicts, a hold probe, and **Use these values**, plus **Export CSV** and **Export for SysId** (a WPILOG for WPILib's SysId app).
- Flywheel: **Flywheel tools** show burst results (time to speed, time to the first shot, dip and recovery for each piece, and shots per second), shot-detection calibration, **Counted versus fed**, and a hub PIDF starting point. The speed-up and spin-down runs fit kV, kA, and a starting kP, and the new **Zero-power FLOAT** and **Counted versus fed** checks run for flywheels.
- Turret wrap, velocity ramp, bang-bang, and an at-speed band in mechanism control, and a **Mechanism view** card on the Dashboard and in the Calibrate step that draws each mechanism with its target, error, and soft limits.
- The Save step's "Values only, in your library's form" card shows which SolversLib or FTCLib argument gets which gain, in volts or motor power, and writes the numbers into your file with a preview and a backup.
- **Logs & Recordings**: **Model check** replays recorded volts through each mechanism's measured model, **Analyze step** and **Compare runs** study a step response, and gain changes, test starts, and `Kinetic.mark("label")` calls appear as labeled marks on tuning graphs and in recordings.
- Tuner widgets keep step stats with each remembered gain set, and the Flywheel tuner shows the RMS error and **Suggest kV and kA**.
- **Test Day**: a **Mechanism checks** card runs the self-test suite and adds the report to the evidence, and a **Mechanism bring-up** starter checklist.
- **Shooter**: the shot table shows hit rates for each row, a warning when the battery varies a lot, and an optional fit line, and **Shot log by distance** turns a distance with enough scoring shots into a table row.

Drive Tuning

- Pedro Pathing 2.x is a profile you can pick: it measures the PIDF loops, predictive braking, centripetal scaling, top speed, and zero-power accelerations.
- Road Runner 1.0: import the forward, lateral, and angular ramp files (from the robot or a file), see every fit on one screen, and send the values to Apply. Feedback tuning is a run that applies the gains live.
- For Pedro Pathing 3, **Run tests** offers the Pedro AutoTune bridge in the desktop app, with step cards, typed inputs, and a **STOP** button.
- **Confirm and try it** picks a validation path from your own follower's shapes, with before and after numbers, and a **Your follower** card on Setup suggests the follower to use.
- Feedback tuning keeps a gain history of every trial, any set can be restored, and an optional, bounded refine proposes one gain change per run.
- **Wheel vectors**, a new Dashboard widget: each wheel's command next to its measured velocity, flagging a wheel that turns against its command.

Docs

- The Mechanisms, Drive Tuning, Logs, Widgets, Auto Builder, Drive Station, Autos & Field, Troubleshooting, and Robot API guides cover all of the above, and a new guide turns common FTC sample code into Kinetic's mechanism control.
- Copy fixes: "Device Tester" everywhere, and the Device Tester's Driver Station telemetry names the **Hardware** page.

Fixed

- Exported route sheets (PNG export from the **Auto Builder**, the **Autos & Field** page, and the **Field** widget) now show the project's no-go areas, hatched and named as on screen, with a **No-go area** entry in the legend. Auto Builder exports have a **Show no-go areas** switch, on by default, and Field widget exports follow the widget's own setting.
- The **Field** widget's vision ghost now fades by the camera's capture age when the robot code tags that topic with the `visionCaptureAge` role. The `<camera>/captureAgeMs` name still works.
- On 4K screens, **Auto Builder** timeline step names that do not fit their block are hidden instead of cut off, and the value axis of **Logs & Recordings** charts is as wide as its numbers, so labels such as 12.445 are no longer cut off.
- The **Shooter** tuner graph no longer overflows its card when the RMS line appears, and the **Readouts** card footer is no longer cut off while the Dashboard repacks it.
- Registered constants classes now include their public static object fields, so a constant inside a PARAMS-style object shows in **Tunables** (a change from 1.7.0).

Not yet tested on a robot

- The Pedro AutoTune bridge, Road Runner 1.0 feedback tuning, and following paths with your own follower.
- The Road Runner `/tuning` fetch (its port and route).
- Panels and `KineticNextFtc` on a Control Hub, and `Kinetic.tunablesFromAnnotations()`.
- A webcam image through the robot (the stream bridge is not in this release), and the Limelight's real result keys.
- NextFTC v2 forms for the path C values.
- **Export for SysId** has not been opened in SysId yet.

## 1.7.0

- **Code Editor**, a new page: it edits your robot code inside Kinetic. Java gets suggestions as you type (with their imports), snippets for a whole TeleOp or Autonomous OpMode, live checks for common FTC mistakes, and **Check** (Ctrl+F9), which compiles TeamCode with the real compiler and lists the errors in **Problems**. It also searches the whole project, shows Markdown side by side with the document (and exports it as a PDF), and views images.
- **Code & Deploy**: the **Project** card has tabs for **Overview**, **History**, **Folder**, **GitHub**, and **Robot**. **History** switches branches, tests an older commit (build and deploy it, then go back), undoes a commit with a new commit, starts a branch, and puts uncommitted changes aside and brings them back. Build, Deploy, and Commit are tabs of one **Build & Deploy** card, and the console and step list are in the **Output** card.
- Fixed: in **Help** and the Markdown preview, a link to a program or script (for example a `.bat` or `.js` file in a cloned repository) shows the file in its folder instead of running it, and a doc can no longer load files from a network share or run script.
- **Kinetic for Mac**: every release now has a Mac version next to the Windows installer, **Kinetic-x.y.z-mac.dmg**, one app for both Apple Silicon and Intel Macs. Open the DMG and drag Kinetic onto **Applications**. It is not signed by Apple yet, so macOS asks you to allow it the first time you open it ("Install on a Mac" in Getting started shows how).
- Safer by default: the installed app now runs only its own scripts, and Markdown in **Help**, the Code Editor preview, and READMEs is cleaned before it is shown, so a document cannot run code or load files from other places.
- Fixed: on **Autos & Field**, the **Odometry distance check** card's "Waiting for the robot" message no longer spills out of the card when no robot is connected.

## 1.6.0

- **Mechanisms**, a new page: it sets up, checks, and tunes one lift, arm, turret, flywheel, roller, or servo at a time. It measures where the ends are, confirms every motor and encoder turns the right way, finds starting gains with short robot tests, lets you tune them live, and writes one Java class into your code after you preview it. Tests run only with the hold-to-run button, and **STOP** is always on screen. It works with the simulator's `--profile mechanisms` too.
- **Kinetic Mechanism Tuning**, a new robot OpMode: the Mechanisms page's tests run while it is in INIT or running (**INIT Mechanism Tuning** starts it). It knows no device names and puts every motor back the way it found it.
- **Practice Match**, a new page: a match clock (AUTO, the transition, and TELEOP, with tones if you want them), a scoring panel built from your season rules, a live total with ranking point progress, and an event list with **Undo** and notes. After the match, **Review** the points at rest. **Save to log** keeps the match on this laptop, **Save to project** writes it as Markdown, and you can export a match as Markdown, CSV, or JSON, or a whole day as Markdown or CSV. **Follow the robot** starts the match when your Autonomous OpMode starts.
- Replay: a recorded practice match shows its marks (the match start, each phase, timer cues, and shots) and shaded **Match phases** bands for AUTO, the transition, and TELEOP, with the phase written in each band. The Dashboard **Match timer** has a **Practice match** mode.
- **Season rules**: the new setting in **Settings > Project** picks a season pack, the game's match periods, timer cues, scoring, ranking points, and fouls as data. The **BIOBUZZ 2026-27** pack comes with Kinetic, and you can import the pack for another season, so Kinetic works for any FTC season. The Match timer, Drive Station, Autos & Field, Auto Builder, the shot log, and Practice Match all read it.
- Shot log: each shot now also records the robot's pose (x, y, and heading), the battery volts, and whether the shot was legal (the launch-area check from the season rules), with the practice match and its phase. These are new columns in the CSV and new text in the Markdown export, and **Add a row per launch** follows your robot's launch count.
- **Test Day**: new **Mechanisms** and **Practice Match** buttons in the toolbar, and the starter checklist has a practice match step, which attaches the saved match's summary to that step.
- Fixed: a starter checklist that is not saved as a file stays open when you go to Drive Tuning, Mechanisms, or Practice Match from the Test Day toolbar and come back (until the app closes). Once you choose a project folder, Test Day opens that project's checklist, or saves this one as `docs/TEST_DAY.md` with your results when the project has none.
- Robot library: mechanism control for the new page (`Kinetic.mechanismControl`, with motion profiles and gains in volts) and `Kinetic.gains`, the seven live gains the Mechanisms page edits. See "Mechanism control" in the robot API guide.
- Robot library: game count roles, `heldCount`, `launchCount`, and `scoreCount`. Practice Match uses them for the pieces your robot holds, tip assist, and scoring chips to confirm, and the shot log uses `launchCount`.
- Robot library: use **Update Kinetic in this project** (in **Settings > About**, or on the **Robot library** notice after the app updates), then build and deploy.

## 1.5.1

1.5.1 is the first published 1.5 release (1.5.0 stopped in its installer build on a robot library test that cannot run on Windows), so these notes cover everything new since 1.4.0.

- Robot health: the **Hardware** page has new **Hubs**, **Link and power**, and **Loop time** cards. They show each hub's voltage, current, temperature, firmware, and bulk-read mode, flag a possible brownout or a hub that stops responding, and list the SDK's hub warnings. **Hub LED codes** explains the hub's lights and limits, and the new **Hub health** widget puts the same data on a dashboard tab.
- Faults: a fault chip in the status bar and a **Hub warning** notice tell you when something goes wrong, even on another page.
- **Device tester**: a **Current limit** (0.1 to 15 A) and a guard that stops the test on a brownout, a stalled motor, or too much current. A banner says why it stopped; press **Clear** to run again.
- **Robot log**: search with **Only matching lines**, saved searches, level filters, and a picker for one OpMode run. Read the whole log or the robot's log files over Wi-Fi (**Wi-Fi: whole log**, **Wi-Fi: robot files**), or over a USB cable with no robot Wi-Fi (**USB: device files**), which is the way to review a match.
- **Recordings**: an **Events** list under the plot shows hub warnings, faults, and stopped tests at their times. Click one to zoom the plot there, or use **Show in robot log** to jump to the same moment in the robot log.
- **Drive Tuning**, a new page: it finds your drive library (Pedro Pathing 3, Road Runner 1.0, or the Kinetic follower), runs each drive test with the robot's **Kinetic Drive Tuning** OpMode, shows the measured values, and writes them into your code after you preview the change (Kinetic keeps a backup copy). **Measure only** works with any library and writes nothing. Pedro Pathing's follower gains and braking coefficients are written to your code only: build and deploy to try them.
- Robot port: if another program already uses port 5810 on the robot, Kinetic moves to 5812 and the app finds it. **Settings > Network > Robot server port** shows the port and why.
- **Robot Web Apps**: the **Running alongside** card lists the other tools in your robot code (for example FTC Dashboard, Panels, and NextFTC) and the ports they use. **Desktop tools** opens REV Hardware Client 2, or its download page when it is not installed.
- Themes: **Settings > Appearance > Theme** has nine presets, each a primary color (the title bars, the tab strip, and the window tint) with a matching accent (links, focus rings, selections, and primary buttons). Iris (the Kinetic purple) stays the default and looks the same as before.
- **Custom** themes: choose any primary and accent with a color picker (a saturation and brightness square, a hue strip, a hex box, and an eyedropper), with live contrast samples in Ink and Paper. Kinetic keeps text readable on any color and says when it adjusted one.
- "Theme" in Settings and the **View** menu is now **Mode** (Ink or Paper); **View > Theme colors…** opens the Theme card.
- Exported images follow the whole theme (backgrounds and accent), in Ink, Paper, and Print.
- A custom team color from an earlier version keeps working as a custom theme, and now also tints the backgrounds.
- Robot library: `Kinetic.loop()`, the hub and loop time topics, the Device Tester's guard, the robot log over Wi-Fi, the **Kinetic Drive Tuning** OpMode, and the port fallback. Use **Update Kinetic in this project** (in **Settings > About**, or on the **Robot library** notice after the app updates), then build and deploy.
- Robot library: with the hardware monitor on, every analog input's voltage is sent as `HW/<analog>/voltage` (in volts, at most 5 times a second, never in competition mode). The simulator does not publish analog inputs.
- Robot library: `Robot/LoopMs` has one writer at a time. If your code puts that topic itself, the library leaves it alone and takes it back about 3 s after your code stops, so the two values no longer take turns on the **Loop time** card.
- Fixed: live graphs keep their history. A sample that arrived a few milliseconds out of order used to clear the line, so a graph showed only its last second or so.
- Fixed: the recording viewer fits the window. A long topic list now scrolls instead of pushing the plot and the Events list far down the page.
- Robot health is new and not yet hub-tested on a real Control Hub at an event: treat the hub warnings as advice until your team has checked them on its robot.

## 1.4.0

- Kinetic has its own title bar. The **File**, **Edit**, **View**, **Robot**, and **Help** menus, **Settings**, and **Add widget** sit at the very top, next to the window buttons. Dragging and Snap Layouts work as before, and **Use the Windows title bar** (**Settings > Appearance > Window**) switches back.
- The Dashboard has more room: its old menu row is gone, and **Auto tabs**, **Lock layout**, **Saved**, and the side-panel button sit at the right end of the tab strip.
- New **Robot** menu: connect to the Control Hub, a phone, or the simulator; stop the OpMode; start or stop a recording; and open **Robot Web Apps** or the **Hardware and device check**.
- **Edit > Lock layout** shows an open or closed padlock, and **Edit > Clear layout…** empties every tab after you confirm (Ctrl+Z brings it back).
- Keyboard: Alt or F10 opens the menus, Ctrl+, opens Settings, F1 opens Help, F11 switches to full screen, and Ctrl+= / Ctrl+- / Ctrl+0 change the UI scale.
- New **Fit beside the Driver Station** setting: Kinetic fills the screen except for a strip on the right, left, or bottom that you keep for the FTC Driver Station (for example a mirrored Driver Hub).
- New setting **Always show a Send button on text inputs** (on by default). Turn it off and **Send** appears only while you have unsent text. Enter always sends.
- **Settings > Developer** can open the developer tools in the installed app.
- New default tabs: **Setup**, **Autonomous**, **TeleOp**, **Testing**, and **Tuning**, sized for your window. Each card finds its data by what it means (its role), so the tabs work for any robot. Your current tabs stay until you choose: **See them…** offers **Open as a new layout**, **Reset to defaults…**, or **Keep my tabs**, and **File > Open the default tabs as a new layout** opens them later.
- When a card has no data yet, it says why. **Show me how** gives the few lines of robot code that send that value, with **Copy** and a link to the guide. **What's missing?** lists every value the default tabs are still waiting for, each with its own **Show me how**.
- Six new widgets: **Robot status**, **Readouts**, **Robot inputs**, **Mechanisms**, **Robot speed**, and **Tunables**. The **Radial gauge** gains **Scale**, amber and red thresholds, and a **Target topic**.
- Widgets find your robot's data by its role, not by one team's topic names. A card found that way says **Found automatically**, and its settings show the **Data source**. A topic you pick yourself always wins.
- The flywheel tuner, shot table, and trajectory widgets pick your shooter mechanism automatically, and the new **Mechanism** setting can choose any other (for example an arm). The PID tuner uses the live gains your code sends with `Kinetic.pidf`.
- The vision card shows latency, reads tag IDs sent as numbers or text, and finds a camera with any name. The **Shooter & Vision** page can switch between cameras.
- The Field widget always follows your robot's odometry pose, even while an auto runs. The vision pose is a faded ghost that disappears after 1 second, and **Vision ghost** can turn it off.
- New **Competition mode** setting (**Settings > Network**). It keeps the laptop from connecting to the robot, as the FTC rules require during matches, and turned on while connected it also tells the robot to turn Kinetic off. The connection bar then says **Off: competition mode**.
- The **Tunables** page shows labels, units, ranges, and descriptions from `@KineticTunable`. It refuses values outside the range, shows **Locked while running** when a value can change only while no OpMode runs, and **Snapshot…** lists every value that differs from your code.
- Gauges and dials are easier to read: the needle no longer runs through the value, small dials keep their end labels, and gauges, dials, and bars take keyboard focus. Number bars and the voltage view have a new **Scale** setting (**Even** or **Nice numbers**), and battery bars now label 4, 6, 8, 10, and 12 V.
- Robot library: each pose or path can name its own field frame, and changing the field frame or robot size updates the Field widget right away.
- Robot library: the AprilTag adapter ignores tags with no place on the field when it computes the robot pose, and prefers the best detection (more tags first, then the closest tag).
- Robot library: two new roles, `gamePiece` and `loopTime`, for the default tabs' **Game piece** and **Loop time** cards.
- Robot library: a web page from another site can still read the robot's data, but only the Kinetic app can write or delete files on the robot.
- Robot library: odometry adapters (Pedro Pathing, Road Runner, Pinpoint, OTOS, and the others) now mark their field pose as odometry, so the Field widget follows it while an auto runs. The app also recognizes that pose from an older library.

## 1.3.0

- New **Controllers** page, in the left menu under **Robot**: test your controllers and label what each button does. Xbox, PlayStation, Logitech F310, Switch Pro, and generic diagrams light up as you press, with a **Press every button** checklist, a **Stick drift** check, and a **Range** check.
- Controllers: pick **This laptop** to test a controller plugged into the laptop, or **Robot** to see what the robot really gets from the Driver Station's controllers.
- Controllers: label each button with what it does (press, hold, toggle, combos such as LB + A, and INIT-only buttons). **Import from robot** copies the labels your robot code declares, **Suggest from tunables** guesses from your button tunables, and **Scan TeleOp source…** guesses from your TeleOp code. **Save to project…** shares them with your team in `controls.json` next to your code, for git.
- Controllers: **Export PNG** saves a printable controller sheet with your labels.
- Field widget and Autos & Field: **Export PNG** saves the field with a route and its numbered steps as an image to print or share, and **All routes…** saves every route at once. The Auto Builder has **Export \<auto\> as PNG…** and **Export all autos as PNG…** in its location menu (the first toolbar button).
- Your team number and name, in **Settings > Network**: the number shows as **Team 12345** in the status bar, and both go on exported images. Exports also use your team color.
- Drive Station: a **Test on Controllers** button under the laptop gamepad.
- Very light team colors now keep tab text and tinted backgrounds readable, and dialogs stay clear of notices so a notice never covers their buttons.
- Robot library: `Kinetic.controls("TeleOp").driver("rb", "Intake").hold()` declares what each button does, and the Controllers page shows it. `Kinetic.controls()` declares one set of labels for every OpMode without its own, so TeleOps that share a layout need only one call. The robot also sends its real gamepads to the Controllers page, but only while that page asks and never in competition mode.
- Simulator: `--demo-gamepad` (or the **Sim/Demo gamepad** toggle) shows moving controller input on the Controllers page with no controller plugged in.

## 1.2.0

- The **Auto Builder** is in the left menu now, under **Tune**, right after **Autos & Field**. Draw paths, build autos, and send them to the robot without a redeploy.
- Auto Builder: number fields have bigger − and + buttons, a click on or next to a step in the timeline selects it, and field labels such as LOAD and HIVE keep clear of tile numbers, marks, your path, its handles, and the robot.
- Auto Builder: **Project settings** shows the **Effective turning radius**, with a hint for your drivetrain.
- Field widget and Autos & Field page: a new **No-go areas** option shows your Auto Builder project's no-go areas, hatched, outlined, and named.
- The field draws your robot at the size from your Auto Builder project when the robot code does not send its size.
- Autos & Field: an **Auto Builder** button on the Planned route card.
- Hardware page: a text setting in your hardware names class that is not a device name, such as an AprilTag family, no longer shows as **Missing**.
- Robot library: motor and drivetrain readouts now work with FTCLib, SolversLib, and NextFTC motors. Kinetic reads power, velocity, and position through the wrapper or the SDK motor inside it, shows the leader (the first motor) of a motor group, and drives NextFTC motors with setThrottle.
- Simulator: the intake stops when the robot is full or its step ends, and scoring turns it off. The example no-go areas are now named "Blue half" and "Red half".

## 1.1.0

- Robot library: topics, groups, roles, and typed handles, so the app finds your values by what they are (a pose, a battery, a shooter speed) instead of by exact names. See "Roles" in the robot API guide.
- Robot library: helpers for odometry, vision, mechanisms, motors, drivetrains, PIDF gains, and tunable constants, plus adapters for Pedro Pathing, Road Runner, VisionPortal, and Limelight code you already have.
- Robot library: competition mode. Kinetic turns itself off on the robot during a match, so it follows the Competition Manual's rules on wireless and laptops (R704 and R904).
- Robot library: an auto runner for paths made in the Auto Builder (`com.kinetic.auto`), with named commands, keep-out areas, and a pathfinder. The Auto Builder page in the app arrives in the next release.
- App: notices (toasts) now stack in their own lane and never cover cards or buttons, the theme switch uses clear sun and moon icons, and checkboxes are easier to click.
- App: many layout fixes found by the new layout audit, so no text is cut off and nothing overlaps in either theme or at small window sizes.
- Cleanup: the app's source folders now have a clearer layout, the docs were checked for broken links and team-specific wording, and the license names the author.

## 1.0.0

- First release: the dashboard, Drive Station, Test Day, Hardware, Tunables, Shooter and Vision, Autos and Field, Code and Deploy, Robot web apps, Logs and replay, and Help pages, with the robot library (`com.kinetic`) and the laptop simulator.
- Windows installer with automatic updates from GitHub Releases.
