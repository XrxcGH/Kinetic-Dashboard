# Controllers

The **Controllers** page tests controllers and labels what each button does. Open it from **Controllers** in the left menu (under **Drive**, after **OpMode Control**), or with **Test on Controllers** under the laptop gamepad on the OpMode Control page.

Use it to:

- check that every button, stick, and trigger of a controller works, and that a stick does not drift;
- check the whole path from the controller through the Driver Station to the robot;
- write down what each button does in your TeleOp (the action labels), and share them with your team;
- export a labeled controller sheet as a PNG to print for the drive team.

Kinetic is a practice, test-day, and pit tool. It must not be used during matches: see [Match rules](#match-rules).

## Contents

- [The page](#the-page)
- [Choose a source](#choose-a-source)
- [Controller types](#controller-types)
- [Test a controller](#test-a-controller)
- [Label the buttons](#label-the-buttons)
- [Profiles and maps](#profiles-and-maps)
- [Share labels with your team](#share-labels-with-your-team)
- [Export a controller sheet](#export-a-controller-sheet)
- [Match rules](#match-rules)
- [When something does not work](#when-something-does-not-work)

## The page

| Area | What it holds |
|---|---|
| **Header** | **Export PNG** (the controller sheet, see [Export a controller sheet](#export-a-controller-sheet)) and the profile button with the profile's name (see [Profiles and maps](#profiles-and-maps)). |
| **Source bar** | **Source**: **This laptop** or **Robot** (**Replay** while a recording plays). **Labels**: which map of labels is shown. The **Announce presses** switch. With the Robot source, a note under the bar says what the page reads and that Kinetic must not be used during matches. |
| **Gamepad 1 · Driver** and **Gamepad 2 · Operator** | One card per gamepad: a status chip, the controller's name, **Last input**, the diagram, a line with the stick and trigger values, and **Pressed now** (for example "Pressed now: A, LB, and RT"). On a wide window, with one card per row, the values, **Pressed now**, and the tests sit beside the diagram. The card's buttons are **Controller type**, **Rename role** (for example "Shooter" instead of "Operator"), and **Test**. |
| **Action labels** | A table per gamepad of every label, and the buttons to add, import, suggest, scan, and export labels (see [Label the buttons](#label-the-buttons)). |
| **Controllers on this laptop** | With the **This laptop** source: every controller the laptop sees, and which one shows as gamepad 1 and gamepad 2 (**Show as gamepad 1**, **Show as gamepad 2**). |

**The diagram** is drawn in Kinetic's own style, with no logos or brand colors. A pressed control fills with the primary button color, gets a ring around it, and its letter turns the other color, so you can tell it is pressed without seeing color. A trigger fills from the bottom with its value next to it, and a tick marks the halfway point, where it counts as pressed. A stick shows a dot where it points, a dashed ring at the deadzone, and a faint trail (turned off when your computer is set to reduce motion).

Every control has a callout box with its name and its label, joined to the control by a line. On some diagrams a line can still pass over another control on its way to its own. A control with no label has a dashed box that reads **Add action**, in smaller text than a label. On a narrow window the callouts would be too small to read, so the diagram shows numbered badges instead, with a numbered list of the labels under it.

**Keyboard.** The callouts of one diagram are one Tab stop: the arrow keys move between them, **Home** and **End** jump to the first and last, and **Enter** or **Space** opens the label editor. The compact list works the same way: it is one Tab stop, the arrow keys move between rows, and **Enter** or **Space** opens the label editor.

The diagram always shows, even with no controller and no robot, so you can label buttons and export a sheet anywhere.

## Choose a source

| Source | What it reads | What it proves |
|---|---|---|
| **This laptop** | Controllers plugged into this laptop (or paired over Bluetooth), through the browser's controller support. No robot needed; works in the desktop app and in a browser. | The controller and its cable work. |
| **Robot** | `gamepad1` and `gamepad2` on the robot, as the Driver Station sends them. Needs a connected robot whose Kinetic library reports gamepads (version 1.3.0 or newer). | The whole path works: controller → Driver Station → robot. |

Kinetic remembers your choice on this laptop. Before you choose, it shows **Robot** when a robot is connected and reports gamepads, and **This laptop** otherwise. If the source you chose cannot show anything, a note says why and, when it can help, offers the other source or Code & Deploy.

**The Robot source** asks the robot to send its gamepads only while this page shows the Robot source, and the robot stops by itself a few seconds after the page closes or the laptop goes to sleep (see [The gamepad monitor](robot-api.md#the-gamepad-monitor)). The status chip on each card says what the robot reports:

| Status | What to do |
|---|---|
| **Connected through the Driver Station** | Nothing: press buttons and watch them light up. The hint shows the controller type the SDK reports. |
| **No controller assigned on the Driver Station** | On the controller, press **Start + A** for gamepad 1 or **Start + B** for gamepad 2. On PlayStation controllers it is usually **Options + Cross** or **Options + Circle**. |
| **Choose or INIT an OpMode on the Driver Station to read its gamepads** | The robot reads the gamepads of the OpMode that is selected or running. |
| **Kinetic virtual gamepad is driving this slot** | A Kinetic laptop gamepad (the OpMode Control page, in another window or on another laptop) is sending to this slot. Turn it off there to test the real controller. |
| **Connecting to the robot** | Kinetic is trying to reach the robot and keeps trying until it answers; the gamepads show as soon as it does. Press **Disconnect** to stop, or switch to **This laptop**. |
| **Not connected to a robot** | Press **Connect** in the connection bar (or choose **Robot > Connect**), or switch to **This laptop**. |
| **The robot is not responding** | The page shows the last input the robot sent, in gray, and how old it is. Kinetic keeps trying to reach the robot. |
| **Waiting for the robot** | The page has asked the robot for its gamepads; the first values usually arrive within a second or two. |
| **Robot does not report gamepads** | Update the Kinetic library in your TeamCode (**Update Kinetic in this project** in **Settings > About**), or wait for the robot. |
| **Gamepad data not supported** | The app and the robot library are different versions. Update the one that is older. |

**The This laptop source** shows these statuses:

| Status | What to do |
|---|---|
| **Connected** | Nothing. |
| **No controller** | Plug one in, then press any button: browsers hide a controller until one of its buttons is pressed. |
| **Waiting for input** | Press any button on the controller. |
| **Non-standard mapping** | This browser does not know the controller's layout, so button names may be wrong. **Controllers on this laptop** shows every raw button and axis. |
| **Paused** | Kinetic is in the background. Click its window: the browser stops reading controllers while it is not in front. |
| **No controller support** | This browser cannot read controllers. Use the desktop app. |

A stick held when the controller is plugged in reads 0 until it returns to the center once.

**Why there is no "virtual" source.** The laptop gamepad of the OpMode Control page stops when you leave that page, so the Controllers page cannot show it: test it on the OpMode Control page (see [Laptop gamepad](opmode-control.md#laptop-gamepad)). When another Kinetic window is sending its laptop gamepad, the Robot source says so (**Kinetic virtual gamepad is driving this slot**), so it never looks like a working Driver Station controller.

## Controller types

**Controller type** on each card picks the diagram. **Auto** (the first choice, for example **Auto (Xbox)**) uses what the source detects; any other choice wins over the detection.

| Type | Names on the diagram |
|---|---|
| **Xbox** (the default) | A, B, X, Y, LB, RB, LT, RT, **Back (View)**, **Start (Menu)**, and **Guide**: right for both Xbox 360 and Xbox One / Series controllers. |
| **Xbox 360**, **Xbox One / Series** | The same buttons, with Back and Start, or View and Menu. |
| **PlayStation DualShock 4**, **PlayStation DualSense**, **PlayStation (DS4-compatible driver)** | **Cross (A)**, **Circle (B)**, **Square (X)**, **Triangle (Y)**, L1, R1, L2, R2, Share or Create, Options, PS, L3, R3, and the touchpad (it lights up when clicked). |
| **Logitech F310** | Xbox names, with **Logitech** for the center button. |
| **Nintendo Switch Pro** | Named by position: the bottom button reads **B (SDK a)**, because the SDK names buttons by where they are. |
| **Generic controller** | SDK (Xbox) names. Check each button with the test. |

**"X" always means the SDK field `x`.** On a PlayStation controller that is **Square**, not Cross, even though many people say "X" for Cross. That is why PlayStation names on the page always show both: **Cross (A)**, **Square (X)**, and so on.

**What auto-detect can and cannot tell:**

- On this laptop, Xbox 360, Xbox One / Series, and a Logitech F310 in X mode look the same (they all use XInput), so Kinetic shows the Xbox diagram with both name sets.
- A Logitech F310 in D (DirectInput) mode gets a warning: set the switch on the back to **X**. The **Mode** button of an F310 swaps the D-pad and the left stick; if they seem swapped, press it.
- From the robot, the type is what the FTC SDK reports: Xbox 360 (an Xbox One / Series controller may report this too), Logitech F310, or a PlayStation (DS4-compatible) driver, which can also be a DualSense or a compatible controller. When the SDK does not know, your choice is used (Xbox by default).
- Steam, DS4Windows, and similar tools may add a second, copied controller on the laptop. Close them, or pick the right one in **Controllers on this laptop**.

**Which controllers the FTC SDK supports.** The SDK names the Logitech F310, Xbox 360, Sony DualShock 4, Sony DualSense, Etpark wired PS4, and REV USB PS4-compatible controllers. Some FTC documentation also mentions the Quadstick, which the SDK code does not name; test it before you rely on it. Other wired controllers, such as Xbox One / Series, Switch Pro, or DualSense Edge, may work on the Driver Station through Android's generic driver, and the Driver Station may mark them differently; test them before you rely on them. This is about what the SDK supports, not what is allowed at a match: see [Match rules](#match-rules).

## Test a controller

Click **Test** on a card to open its tests. Results belong to that gamepad and source, and start over when you change the source or the controller type.

**Press every button.** Every control of the shown controller is listed. A control is checked off (**Seen**) the first time you press it; a trigger counts when it is pressed at least halfway, and a stick counts once you push it all the way up, down, left, and right. The progress reads, for example, "14 of 21 controls seen", and **All controls work** when every control was seen. **Not applicable** takes a control off the list (for example the center button of an F310 in D mode); **Count it** puts it back. **Reset** starts over.

**Stick drift.** Set the **Deadzone** (0.06 for this laptop and 0.05 for the robot by default; it is the dashed ring on the diagram), then click **Check drift** and let go of both sticks. Kinetic counts down, measures for 1.5 seconds, and gives each stick a verdict:

- **Centered**: it rests inside the deadzone.
- **Drift**: for example "Drift: 0.09 at rest, more than the 0.06 deadzone. Use a deadzone of at least 0.11 or replace the controller." Use that deadzone in your TeleOp code, or replace the controller.

**Range.** Roll each stick around its edge: the ring of 8 segments fills in as each direction reaches the edge. Squeeze each trigger all the way, then let go: it reads **Full range** when it reached both ends.

**Last input** under the status says how long ago any value changed, for both sources.

**Screen readers.** The checklist's progress and the drift verdict are always announced. **Announce presses** (off by default) also reads **Pressed now** aloud, at most four times a second.

## Label the buttons

Click a control's callout (or press **Enter** on it) to add or edit its label. The editor has:

| Field | What it is |
|---|---|
| **Gamepad** and **Control** | Which button the label is for. |
| **Action** | What the button does, for example "Reverse intake". As you type, it suggests the named commands of your [Auto Builder](auto-builder.md) project, the labels the robot code declares, and the actions already in this profile. Any text works. |
| **Modifiers** | Controls held first, for a combo such as **LB + A**. |
| **Mode** | **Press** (once per press), **Hold** (while held), **Toggle** (press to switch on and off), **Axis** (a stick or trigger value), or **Other**. |
| **INIT only** | **Works during INIT only**, for example a button that picks the alliance before START. |
| **Note** | Anything else, for example "Hold 0.5 s". |

**Save** keeps the label, **Delete** removes it (the notice has **Undo**), and **Cancel** closes the editor. A control can have several labels (for example one alone and one with LB held): the editor lists them, with **+ Add another**. A callout shows two of them and "+1 more" for the rest; the table and the exported sheet show all. Mode tags are words, not colors: "(hold)", "(toggle)", "(axis)", and "INIT:" in front.

The **Action labels** card lists every label in a table per gamepad (**Control**, **Action**, **Mode**, **INIT only**, **Note**, and **Source**), with buttons to edit, confirm a guess, or delete each one. The **Source** column says where a label came from:

| Badge | Meaning |
|---|---|
| **Yours** | Typed on this page. |
| **From robot** | Declared by the robot code with `Kinetic.controls`. Editing it keeps your own copy in the profile; the robot's label stays in its code. |
| **Copied from robot** | Copied from the robot with **Import from robot**, so it exports with no robot connected. |
| **Unconfirmed guess** | Suggested from tunables or found by the source scan. Check it, then confirm it (or save it in the editor). |

A label whose control is not on the shown controller (for example a typo in the robot code) is listed under **Not on the diagram** on the card.

The card's buttons:

- **Add binding**: the label editor with every control of the controller, labeled or not.
- **Import from robot**: copies the labels the robot code declares into this map.
- **Suggest from tunables**: guesses from your gamepad-button tunables (below).
- **Scan TeleOp source…**: guesses from your Java code (desktop app, with a project folder).
- **Export**: **Export CSV…** (this map, for a spreadsheet), **Export JSON…** (this profile, to share with a teammate), and **Copy as Java** (`Kinetic.controls(…)` code for your TeleOp).

### Labels from your robot code

Robot code can declare its labels with `Kinetic.controls("Main TeleOp").driver("rb", "Intake").hold()`, so the labels live next to the code that reads the buttons. The page shows them with the badge **From robot**, on the map of the OpMode they belong to, wherever you have no label of your own for that control. See [Controller labels](robot-api.md#controller-labels) for the calls. **Copy as Java** writes these calls for you from the labels you typed. For the **All TeleOps** map it writes `Kinetic.controls()`, the robot's map for every OpMode without one of its own, so TeleOps that share a layout need only one call.

### Suggestions from tunables

If your constants class has gamepad-button settings (an enum field such as `SHOOT_BUTTON = DPAD_UP`, where the enum has at least six button names), **Suggest from tunables** turns each one into a label: `SHOOT_BUTTON` becomes "Shoot" on the D-pad up button, and a name with `TOGGLE` in it becomes a toggle. With a project folder set in the desktop app, the field's Javadoc becomes the note. The tunable does not say which gamepad it is for, so each suggestion goes on gamepad 1, and its badge says to check the gamepad. When you change the tunable later, the next **Suggest from tunables** moves the label. No robot code changes are needed; teams without such settings get no suggestions.

### Scan the TeleOp source

In the desktop app, with your project folder set on the **Code & Deploy** page, **Scan TeleOp source…** reads the Java and Kotlin files under `TeamCode/src/main/java` and `TeamCode/src/main/kotlin` and lists where each OpMode reads a gamepad (`gamepad1.a`, `gamepad2.left_trigger`, FTCLib and SolversLib `GamepadKeys`, and similar). It guesses the action from the code it guards and the mode from how the button is read. The dialog groups the guesses by OpMode: "These are guesses from your code. Check each one." Pick the OpMode, uncheck the ones you do not want, and click **Import**: the guesses go into that OpMode's map (Kinetic adds the map if needed), and the page switches to it. The Kinetic library's own folder is skipped.

**Every suggestion and every scan result is an unconfirmed guess.** Guesses are never written to the project file, and the exported sheet leaves them out unless you turn on **Include unconfirmed guesses**.

### Blocks and OnBot Java teams

Blocks has no Java for the scan or for `Kinetic.controls`, so Blocks teams type their labels by hand. The **This laptop** source and the exported sheet work with no robot code at all. The **Robot** source needs the Kinetic library in the Robot Controller app: see [OnBot Java and Blocks](robot-setup.md#onbot-java-and-blocks).

## Profiles and maps

A **profile** is one set of labels, usually one per robot. A **map** is the labels of one OpMode (or of every TeleOp).

**The profile button** in the header lists your profiles, and has:

- **Use this profile for every robot** (a check mark when on): always show this profile. When it is off, Kinetic shows the profile made for the connected robot (by the robot's name), else the one you used last.
- **Use this profile for \<robot name\>**: when the connected robot has a profile of its own elsewhere.
- **New profile…**, **Rename…**, **Duplicate**, and **Delete…**.
- **Import JSON…** and **Export JSON…**: a profile as a file (see [Share labels with your team](#share-labels-with-your-team)).
- **Save to project…**: the project file (below).

Your first label creates a profile named after the robot (or **My robot**).

**Labels** in the source bar picks the map. **The running OpMode** (the default) follows the OpMode on the robot: its own map when you made one, else **All TeleOps**, the map for every TeleOp without its own. You can also pick a map, pick an OpMode under **Labeled in the robot code** to see the labels your code declares for it (while no OpMode is running), or **Add map for \<OpMode\>** to give a TeleOp its own labels.

When no OpMode is running and the robot code declares no map for every OpMode (`Kinetic.controls()`), the page shows the robot's labels for the last OpMode run on this robot (marked **(last run)**), or else for the first TeleOp it labels, in Driver Station order. A muted line beside **Labels** says how many OpModes the robot labels.

Labels are saved on this laptop as you type, in the app settings, so they survive reinstalls and every Kinetic window sees them.

## Share labels with your team

| Way | What it shares |
|---|---|
| **Save to project…** (profile button) | Every profile, in a file in your robot code, for Git. |
| **Export JSON…** and **Import JSON…** (profile button) | One profile as a file. Importing a profile with the same name as one you have asks: **Merge** (the imported label wins where both have one) or **Replace**. |
| **Export CSV…** (Action labels card) | One map, for a spreadsheet. |
| **Copy as Java** (Action labels card) | One map as `Kinetic.controls(…)` code, so the robot declares the labels. |
| **Export PNG** (header) | A printable controller sheet. |

### The project file (controls.json)

**Save to project…** writes your profiles to `TeamCode/src/main/assets/kinetic/controls.json` in the project folder set on the **Code & Deploy** page (desktop app only). The file sits with your robot code, so commit it to Git and teammates get the same labels when they pull.

- **You see the change first.** The dialog **Save labels to the project** shows the file, the profiles it adds, changes, and removes, and the lines that change. Nothing is written until you click **Apply**.
- **A backup.** Before it overwrites the file, Kinetic copies the old one to `controls.json.kinetic-bak` next to it. Only the version before the most recent save is kept. Add `TeamCode/src/main/assets/kinetic/*.kinetic-bak` to your `.gitignore` so the backup stays out of Git and out of the robot app.
- **Someone else changed it.** If the file changes on disk after the preview (for example after a `git pull`), Apply writes nothing and says "The file changed since this preview. Review it again." The preview then refreshes.
- **Read back.** When you open the page, Kinetic reads the file and keeps the newer copy of each profile, yours or the file's. When the file had newer profiles, a notice says how many it loaded.
- **Deleted profiles stay deleted for teammates.** The file remembers which profiles were deleted, so an older copy on a teammate's laptop does not bring them back.
- **Unconfirmed guesses stay on this laptop.** Only confirmed labels go into the file; your guesses stay here until you confirm them.
- **Per laptop.** Which profile is shown and **Use this profile for every robot** are not in the file.
- The **Action labels** card says whether the file is up to date: **Saved to project**, **Not saved to project**, or **Project file changed outside Kinetic**.
- The robot does not read the file. It is built into the robot app with the other files of that folder, which does no harm. The [Auto Builder](auto-builder.md) does not treat a folder that holds only `controls.json` as one of its projects.

## Export a controller sheet

**Export PNG** in the header saves the labeled diagrams as a PNG image to print or share. The first time, it opens the options (**Export controller PNG**); after that, one click saves with the same options (the Save dialog in the desktop app, a download in a browser). The **⋯** next to it (**Export choices**) has **Options…**, **Copy to clipboard**, and **Save PNG…**.

| Option | What it does |
|---|---|
| **Theme** | **Dark**, **Light**, or **Print** (white, the default). |
| **Scale** | **1×**, **2×** (the default), or **3×**. A very large image is saved at a lower scale, and a notice says so. |
| **Team** | Your team number and name, shared with [Settings > Network](settings.md#network): changing them here changes them there. **Edit in Settings** opens that card. |
| **Gamepads** | **Auto** (both gamepads when gamepad 2 has a label, else gamepad 1), **Gamepad 1**, **Gamepad 2**, or **Both side by side**. |
| **Title** | Empty means the map's name plus "controls", for example "All TeleOps controls". |
| **Robot and OpMode** | A line under the title. |
| **Date** | Adds today's date. |
| **Controller type in subtitle** | Adds, for example, "Xbox One / Series". |
| **Binding table** | A table of every label under each diagram. |
| **Show unbound controls** | Also draws controls with no label. |
| **Include unconfirmed guesses** | Also draws labels you have not confirmed. |

The dialog shows a preview, with **Copy** and **Save PNG…**. The sheet uses the theme colors from **Settings > Appearance**, with its colors adjusted so text stays readable on the chosen mode. If copying is not possible (some browsers), a notice says "Copy is not available here. Use Save PNG."

The same kind of export works for the field and its autos: see [Export the field as a PNG](autos-field.md#export-the-field-as-a-png).

## Match rules

This is the one place in Kinetic's guides that names the rule numbers. They come from the **2026-2027 FIRST Tech Challenge Competition Manual (BIOBUZZ), Team Update 11**: R704 is in section 12.7 and R904 in section 12.9. The manual's own words decide, and team updates can renumber or change rules, so read the current [Competition Manual](https://ftc-resources.firstinspires.org/ftc/game/manual) before every event.

**Kinetic during matches.** Kinetic is for practice, test days, and the pit. During matches, the rules allow only the Driver Station on the robot's network, and they prohibit third-party telemetry tools like Kinetic:

| Rule | What it says |
|---|---|
| **R704 B** | Only the Robot Controller and the Driver Station may communicate over the Robot Controller's Wi-Fi network. No other device may try to connect to it, interfere with it, or change it. |
| **R704 C** | Programming laptops and every other device except the Driver Station must be disconnected from the robot's Wi-Fi network during match play. |
| **R704 D** | Software with access to the robot's Wi-Fi network must limit continuous streaming. Robot control, debugging data, and telemetry may go to and from the robot only through the FTC Driver Station app. Other logging and streaming services from third-party tools (the manual names FTC Dashboard and FTControl Panels) are prohibited, and no continuous video stream is allowed. |
| **R904** | During a match, the only wireless communication to, from, or within the operator console is the connection between the Robot Controller app and the Driver Station app. The manual's examples of what is prohibited include wireless gamepad communication and Bluetooth devices. |

Section 5.3 (rules E301 and E302) also limits Wi-Fi and Bluetooth in the venue.

**Controllers.** The 2026-2027 manual has no list of allowed gamepad models. During a match, controllers must be plugged into the Driver Station with a cable (R904): Bluetooth is fine for bench tests on this page, not in matches. Kinetic never calls a controller "legal"; the list of SDK-supported controllers under [Controller types](#controller-types) is about what the SDK knows, not about the rules.

**What the app says.** The note under the Controllers page's source bar (Robot source), with its **Turn on competition mode** button, quotes the same rule (the app keeps its rule numbers in one place, `MATCH_RULES`, which matches this section): "Kinetic must not be used during matches (R704); turn on competition mode before matches." Kinetic does not turn itself off for a match: turn on competition mode yourself, from the Driver Station, a flag file, or your code. See [At competitions](getting-started.md#at-competitions) for the steps and [Competition mode](robot-api.md#competition-mode) for the details.

## When something does not work

See [Controllers](troubleshooting.md#controllers) in Troubleshooting: a controller that does not show up, an F310 with swapped controls, Bluetooth, and "No controller assigned".
