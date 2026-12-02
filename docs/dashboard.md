# Dashboard and widgets

The **Dashboard** page is a set of tabs. Each tab is a grid of widget cards that you place, resize, and bind to live robot values. Tabs can follow the robot, so the right one opens for INIT, Autonomous, TeleOp, and testing.

## The dashboard window

| Part | What it is |
|---|---|
| **Menu bar** (top) | The **Layout**, **Edit**, **View**, and **Help** menus, the name of the layout in use (click it to manage layouts), and **Saved** or **Saving…**. |
| **Tools** (top right) | The **Auto tabs** switch, **Lock layout**, Settings (gear), **Add widget**, and the side panel button. |
| **Tab strip** | The purple bar above the grid: one pill per tab, **+** to add a tab. |
| **Grid** | The widgets of the open tab. Widgets snap to its cells. |
| **Side panel** (right) | **Topics** (everything the robot sends) and **Widgets** (the widget gallery). Hide it when you need the room. |

The status bar at the bottom of the window (on every page) shows the connection, the robot and its OpMode, the latency, and the battery.

### Menus

| Menu | Items |
|---|---|
| **Layout** | **Open from a file…** (Ctrl+O), **Save now** (Ctrl+S), **Save a copy as a file…** (Ctrl+Shift+S), **Download from robot…** (Ctrl+D), **Upload to robot**, **Import tabs from a file…**, **Manage layouts…** (opens Settings → Layouts), and **Reset to the default layout…** |
| **Edit** | **Undo** (Ctrl+Z), **Redo** (Ctrl+Y), **Copy selected widgets** (Ctrl+C), **Paste widgets** (Ctrl+V), **Select all widgets** (Ctrl+A), **Lock layout** (L), **New tab…**, and **Clear this tab…** |
| **View** | **Topics panel** (T), **Widgets panel** (A), **Show grid**, **Grid size**, and **Auto tabs** |
| **Help** | **Keyboard shortcuts** (?), **Dashboard guide** (this page), **Widget reference**, and **About Kinetic** |

Every menu works with the keyboard: Left and Right move between the menus, Down or Enter opens one, Enter chooses an item, and Esc closes it.

## Tabs

- **+** at the end of the tab strip adds a tab.
- Click a tab to open it, or press **1** … **9** for the first nine tabs (**Ctrl+1** … **Ctrl+9** also work).
- Double-click a tab (or press **F2** on it) to rename it.
- Drag a tab to reorder it, or press **Alt+←** / **Alt+→** on it.
- Click a tab's **×** (or middle-click the tab) to delete it. A tab with widgets asks first, and **Ctrl+Z** brings it back.
- Right-click a tab to rename, duplicate, move, export, or delete it, or to choose when it opens automatically.

The first time, Kinetic makes five tabs for you. Their cards work with any robot that runs the Kinetic library:

| Tab | What is on it |
|---|---|
| **Setup** | The battery, alerts, OpMode control, the robot log, and the field. Opens while no OpMode runs. |
| **Autonomous** | The field, the battery, OpMode control, alerts, the match timer, and telemetry. |
| **TeleOp** | The match timer, alerts, telemetry, the robot log, and the battery. |
| **Testing** | OpMode control, the battery, the robot log, telemetry, and a graph. |
| **Tuning** | The PID tuner, telemetry, and a graph. |

The graph and the PID tuner start empty: open their settings (⚙), or drag topics onto them from the **Topics** panel, to choose what they show. The PID tuner fits any setpoint and measurement, such as an arm, a lift, a drive, or a flywheel.

#### Cards for what your robot sends

When the robot sends one of these, Kinetic gives it its own cards on the default tabs:

| The robot sends | Cards added |
|---|---|
| Chooser topics (`Kinetic.chooser(...)`, any name) | **Auto choices** on Setup and Autonomous: every chooser, such as the route and the alliance. |
| A camera | **Camera** on Autonomous and TeleOp. |
| `Shooter/VelocityTps` (and `Shooter/TargetTps`) | A **Shooter speed** graph (target vs. actual) on TeleOp and Testing. |
| `Shooter/AtSpeed` | **At speed** on TeleOp and Tuning. |
| `Shooter/RangeIn` | **Range (in)** on TeleOp. |
| `Limelight/valid`, `Limelight/status`, `Limelight/tx` and `ty` | **Has target** on Setup and TeleOp, the **Limelight** status on TeleOp, and a **Limelight tx / ty** graph on Testing. |
| Any `Limelight/` topic | The **Limelight** card on Tuning. |
| Flywheel PIDF tunables (names with FLYWHEEL, SHOOTER, or LAUNCH), or `Shooter/VelocityTps` | The **Flywheel tuner** on Tuning, in place of the PID tuner. |
| A shot table tunable (a `double[][]` such as `SHOT_TABLE`) | The **Shot table** on Tuning. |

Many robots send these topics only while an OpMode runs, so the cards can appear the first time you press INIT. Kinetic never removes a card because a robot does not send its topic.

- While your tabs are still exactly as Kinetic made them, the new cards go in by themselves and a note says so. **Ctrl+Z** takes them out again.
- Once you have changed the layout (moved, resized, added, removed, or renamed a card, or locked the layout), Kinetic asks first: the note offers **Add cards**, which puts the missing cards in free space on the matching tabs. It asks once for each kind of card.

**Layout → Reset to the default layout…** brings these tabs back, sized for the current window and with the cards for what the connected robot sends. A card whose topic the robot does not send says so on the card ("isn't published"); delete it, or pick another topic in its settings (⚙).

### Automatic tab switching

Right-click a tab and choose under **Open this tab automatically** when it opens (**Never**, **Autonomous**, **TeleOp**, **Testing**, or **Setup (no OpMode)**). A tab that follows the robot shows a small tag in its pill (Auto, TeleOp, Test, or Setup). Kinetic then switches tabs by itself:

| Robot | Tab shown |
|---|---|
| An **Autonomous** OpMode is in INIT or running | The tab set to Autonomous |
| A **TeleOp** OpMode is in INIT or running | The tab set to TeleOp |
| A test, tuning, or diagnostic OpMode is in INIT or running (see below) | The tab set to Testing |
| No OpMode | The tab set to **Setup (no OpMode)**, which is the **Setup** tab in the default layout |

An OpMode counts as a test when its name has one of the words Test, Testing, Tester, Check, Tuner, Tuning, Diagnostic, Calibration, or Live, or its group has Test, Testing, Diagnostic, Tuning, or Kinetic. Kinetic matches whole words only (a plural "s" is fine, and `camelCase` and `under_scores` split words), so **Shooter Tuner**, **00 Robot Check**, **DriveTest**, and **Arm_Tests** are tests, but **Contest Auto**, **Fastest Auto**, and **Deliver TeleOp** are not. System OpModes count as tests too. Change the words in **Settings → Developer**.

Clicking a tab yourself pauses the switching until the next OpMode starts or stops (the switch then reads **Auto tabs · paused**). Turn switching off with the **Auto tabs** switch in the dashboard tools (or **View → Auto tabs**). Robot code can also switch tabs with `Kinetic.selectTab("Name")`.

## Widgets

The layout is unlocked by default: you can move and resize widgets at any time.

| To | Do |
|---|---|
| Add a widget | Click **Add widget** (or press **A**) to open the **Widgets** tab of the side panel. Search or pick a category, then drag a card onto the grid, or click it (or press Enter) to add it at the first free spot. Most widgets then open their settings so you can pick a topic. |
| Add a widget for a robot value | Drag a topic from the **Topics** tab onto the grid. A green outline means it fits there; red means the cells are taken. Kinetic asks which widget to use when several fit (hold **Alt** while dropping to take the best one). You can also double-click a topic. |
| Add a line to a graph | Drag another topic onto the graph. |
| Move | Drag the widget's title bar. Widgets snap to the grid and never overlap. |
| Resize | Drag any edge or corner of the widget. A badge shows the new size in cells (for example 4 × 3). |
| Rename | Double-click the title (or press **F2** on the focused widget). |
| Change settings | The gear (⚙) in the title bar, or **Enter** on the focused widget. Every widget has a title, a size, and an update period (how often it redraws; by default the period set in **Settings → Network**). |
| More actions | The **⋯** in the title bar (or right-click the widget): settings, duplicate, copy, show the value as another widget, move to another tab, and remove. |
| Select several | Click a title bar to select a widget, **Shift**+click to add more, or **Ctrl+A** for all. A bar at the bottom offers Duplicate, Copy, and Remove. |
| Use the keyboard | **Tab** to a widget, **Space** to select it, then the arrow keys move it one cell and **Shift**+arrow resizes it. |
| Remove | The **×** in the title bar, or select widgets and press **Delete**. |
| Copy | Duplicate, or copy and paste (also onto another tab). |
| Undo or redo | **Ctrl+Z**, and **Ctrl+Y** (or **Ctrl+Shift+Z**). |
| Lock | Click **Lock layout** in the tools (or **Edit → Lock layout**, or press **L**). Widgets cannot be moved, resized, added, or removed by accident, but buttons, sliders, and choosers still work. The button then reads **Locked**; click it or press **L** again to unlock. Kinetic remembers the lock. |

The gear, **⋯**, and **×** appear when you point at a widget or focus it. While the robot is disconnected, a widget with nothing to show says **Waiting for the robot** in its body; one that already shows values keeps them, slightly dimmed. A widget whose topic the robot does not send says so, with a **Choose topic** button. See [Empty and waiting widgets](widgets.md#empty-and-waiting-widgets).

### List layouts

A **List layout** (in the **Layout** category of the Widgets tab) is a card that holds several widgets stacked in one column. Drop widgets or topics onto it to add them, drag them out to remove them, and reorder them in its settings. Use it to group related values.

### The grid

**View → Grid size** sets the size of one cell: Compact (48 px), Cozy (56 px), Standard (64 px, the default), Large (80 px), Extra large (96 px), or Giant (128 px). Smaller cells place widgets more precisely. Widgets keep their cell positions when you change it. **View → Show grid** turns the faint grid lines on or off. Both are also in **Settings → Appearance**.

## The side panel

The side panel on the right has two tabs. Show or hide it with the panel button at the right end of the tools, or from the **View** menu. **T** shows or hides the Topics tab, and **A** (or **Add widget**) opens the Widgets tab with the search box ready. Drag its left edge to make it wider or narrower (double-click the edge to reset the width). Kinetic remembers whether it is open, which tab is showing, and its width.

### Topics

The **Topics** tab lists everything the robot publishes, as folders split on `/`, with live values and types. Search to filter. Drag a topic onto the grid, or double-click it, to add a widget for it. Right-click a topic to choose the widget. Right-click a folder and choose **Fill a new tab** (one fitting widget per topic, on a new tab) or **Add all to this tab** (into the free spots of the open tab).

Where topics come from:

| Folder | Source |
|---|---|
| `Telemetry/` | Every telemetry caption of the running OpMode (automatic). |
| `Robot/` | Battery voltage, the OpMode, and its state (automatic). |
| `HW/` | Live device readings while the hardware monitor is on. |
| `Field/` | Poses, paths, and field drawings sent by the robot code. |
| Anything else | `Kinetic.put(...)` and the input calls in your robot code. |

### Widgets

The **Widgets** tab is the widget gallery: search, categories (Values, Graphs, Inputs, Robot, Field & Vision, Tuning, and Layout), and one card per widget with its icon, name, one-line description, and default size. See the [widget reference](widgets.md) for what each one shows.

## Layouts

Kinetic saves the layout on this laptop by itself as you change it. The menu bar shows **Saving…** and then **Saved**.

| Action | Where |
|---|---|
| Save now | **Layout → Save now** (Ctrl+S) |
| Save a copy as a JSON file (to share or commit) | **Layout → Save a copy as a file…** (Ctrl+Shift+S) |
| Open a layout JSON file from this laptop (replaces your tabs; Ctrl+Z undoes it) | **Layout → Open from a file…** (Ctrl+O) |
| Add the tabs from a file to your own | **Layout → Import tabs from a file…** |
| Export one tab | Right-click the tab → **Export tab as JSON…** |
| Store the layout on the robot | **Layout → Upload to robot** |
| Load the layout stored on the robot | **Layout → Download from robot…** (Ctrl+D) |

**Upload to robot** stores the layout on the Control Hub, so any laptop that connects can download the team's layout. **Download from robot…** asks how to combine it with yours:

| Choice | What happens |
|---|---|
| **Overwrite matching tabs** | Tabs with the same name are replaced by the version on the robot. Your other tabs stay. |
| **Merge** | Widgets from the robot are added to free spots of the tabs with the same name. Nothing of yours is removed. |
| **Full reload** | All of your tabs are replaced by the robot layout. |

**Ctrl+Z** undoes a download. A layout can also ship in the APK as the asset `kinetic/layout.json`; the robot serves it when no uploaded layout exists.

**Settings → Layouts** (or **Layout → Manage layouts…**) keeps several named layouts on this laptop, for example one per driver, robot, or event. Load, rename, export, or delete them there, save the current one under a new name, open one from a file, and download from or upload to the robot.

## Keyboard shortcuts

Press **?** on the Dashboard for the full list (it is also in **Settings → Shortcuts**). The most useful ones:

| Keys | Action |
|---|---|
| **L** (or **E**) | Lock or unlock the layout |
| **A** / **T** | Open the Widgets panel / show or hide the Topics panel |
| **1** … **9** | Switch to dashboard tab 1 to 9 |
| **Ctrl+Z** / **Ctrl+Y** | Undo / redo the last layout change |
| **Ctrl+C** / **Ctrl+V** | Copy / paste the selected widgets (any tab) |
| **Delete** | Remove the selected widgets |
| **Ctrl+S** / **Ctrl+Shift+S** | Save the layout now / save a copy as a JSON file |
| **Ctrl+O** / **Ctrl+D** | Open a layout file / download the layout stored on the robot |
| **Esc** | Clear the selection |
