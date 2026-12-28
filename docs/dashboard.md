# Dashboard and cards

The **Dashboard** page is a set of tabs. Each tab is a grid of cards that you place, resize, and bind to live robot values. Tabs can follow the robot, so the right one opens for INIT, Autonomous, TeleOp, and testing.

## The dashboard window

| Part | What it is |
|---|---|
| **Title bar** (the top row of the window) | Kinetic's title bar: the **File**, **Edit**, **View**, **Robot**, and **Help** menus, **Add card**, and **Settings**. On the Dashboard, each menu starts with the Dashboard's own items (below). |
| **Tab strip** | The bar above the grid, in the theme's primary color (see [Theme](settings.md#theme)): one pill per tab, each with a small menu button, and **+** to add a tab. At its right end are the Dashboard tools: the **Auto tabs** switch, **Lock layout**, **Saved**, **Saving…**, or **Not saved**, and the side-panel button. |
| **Grid** | The cards of the open tab. Cards snap to its cells. |
| **Side panel** (right) | **Topics** (everything the robot sends) and **Cards** (the card gallery). Hide it when you need the room. |

In a narrow window the tools get smaller: **Lock layout** becomes a padlock icon, **Saved** becomes an icon (**Not saved** keeps its words), and the **Auto tabs** switch drops its label. Point at a tool to see its name. On every page, the connection bar under the title bar shows the connection, the robot and its OpMode, the latency, and the battery. The status bar at the bottom of the window says whether Kinetic is connected and shows the team label, messages, and the version. See [Look around](getting-started.md#4-look-around) for the whole window.

### Menus

On the Dashboard, each menu of the title bar starts with the Dashboard's items under a heading (the **File** heading names the layout in use and says **Saved**, **Saving…**, or **Not saved**). The items for every page follow them.

| Menu | Dashboard items |
|---|---|
| **File** | **New layout…** (Ctrl+N), **Open from a file…** (Ctrl+O), **Save now** (Ctrl+S), **Save a copy as a file…** (Ctrl+Shift+S), **Download from robot…** (Ctrl+D), **Upload to robot**, **Import tabs from a file…**, **Open the default tabs as a new layout**, and **Reset to the default layout…** |
| **Edit** | **Undo** (Ctrl+Z), **Redo** (Ctrl+Y; Command+Shift+Z on a Mac), **Copy selected cards** (Ctrl+C), **Paste cards** (Ctrl+V), **Select all cards** (Ctrl+A), **Lock layout** (L; a closed or open padlock shows the layout's state), **Cards for this robot…**, **New tab…**, **Clear this tab…**, and **Clear layout…** |
| **View** | **Side panel** (**Topics**, T, and **Cards**, A), **Show grid**, **Fit to window**, **Grid size**, and **Auto tabs** |
| **Help** | **Dashboard shortcuts** (?), **Dashboard guide** (this page), **Card reference**, and **Show the getting-started tip** |

**Clear layout…** removes the cards from every tab after you confirm. The tabs stay, and **Ctrl+Z** brings the cards back. **File > Manage layouts…** (opens **Settings > Layouts**) and **Help > About Kinetic** are among the items for every page; see [Kinetic's title bar](getting-started.md#kinetics-title-bar).

Every menu works with the keyboard: Alt or F10 opens the menus (Alt+F, Alt+E, Alt+V, Alt+R, and Alt+H open each one), Left and Right move between the menus, Down or Enter opens one, Enter chooses an item, and Esc closes it. On a Mac, F10 opens the menus (Option does not), and Command replaces Ctrl.

## Tabs

- **+** at the end of the tab strip adds a tab.
- Click a tab to open it, or press **1** … **9** for the first nine tabs (**Ctrl+1** … **Ctrl+9** also work).
- Double-click a tab (or press **F2** on it) to rename it.
- Drag a tab to reorder it, or press **Alt+←** / **Alt+→** on it.
- Open a tab's menu (its small button, or right-click the tab) to rename, duplicate, move, export, or delete it (**Delete tab…**), or to choose when it opens automatically. Middle-click a tab, or press **Delete** on it, to delete it too. A tab with cards asks first, and **Ctrl+Z** brings it back.
- A tab that opens by itself shows a small tag (Auto, TeleOp, Test, or Setup) unless its name already says it.

The first time, Kinetic makes five tabs for you. Their cards work with any robot that runs the Kinetic library:

| Tab | What is on it |
|---|---|
| **Setup** | **Robot status**, the battery, the loop time, and alerts; OpMode control, **Auto choices**, and **Robot buttons**; the camera, **Readouts**, and the robot log. Opens while no OpMode runs. |
| **Autonomous** | The field and the match time; **Game piece**, **Target in view**, the heading, the speed, the camera, and telemetry. |
| **TeleOp** | The field and the match time; **Game piece**, **Target in view**, the heading, the battery, **Drive mode** (field-centric or robot-centric, and **Reset heading**), the drive (mecanum, or the left and right sides of a tank drive), and **Mechanisms**. |
| **Testing** | A **Target vs. actual** graph, telemetry, and the robot log; OpMode control, **Commands**, and **Setpoints**; **Tunables**. |
| **Tuning** | The PID tuner, a graph, and telemetry, plus cards for what your robot sends (below). |

Every tab is drawn on one grid for a 1920 × 1080 screen, and [Fit to window](#fit-to-window) scales it to your window. In a smaller window, the page scrolls down to the rest of the cards, but the match time and the battery on **TeleOp**, the match time on **Autonomous**, and OpMode control and the battery on **Setup** stay in view without scrolling: they move beside or under the first card, and the field gets shorter. While no OpMode is on, an open message makes a small window's page shorter, and some of them can be below its edge: close the message, or scroll. Cards that you placed yourself stay where they are. The tabs share their column lines, and a card on two tabs keeps its place: the field, the match time, **Game piece**, **Target in view**, and the heading sit in the same spots on **Autonomous** and **TeleOp**, and OpMode control on **Setup** and **Testing**. The connection bar shows the OpMode and **Stop** on every tab. The **Battery** card shows the volts over a bar with a scale, plus a trend when the card is tall enough. The **Field** cards on the default tabs keep their tools while the layout is locked (**Tools: Always**; see [Field settings](widgets.md#field-settings)).

When the robot has a second mechanism, **Testing** splits its graph area: **Target vs. actual** on top and the second mechanism's graph under it. The **Mechanisms** page shows every mechanism. The graph on **Tuning** starts empty: open its settings (⚙), or drag topics onto it from the **Topics** panel, to choose what it shows. The PID tuner shows your robot's mechanism when it has only one with a setpoint and a measurement; otherwise choose one in its settings. The PID tuner fits any setpoint and measurement, such as an arm, a lift, a drive, or a flywheel.

#### How cards find their data

The cards on **Setup**, **Autonomous**, **TeleOp**, and **Testing** are the same for every robot. Each one looks for its data by what the data means (its role), such as "the battery voltage" or "the robot's heading", not by one team's topic names:

1. A topic you chose in the card's settings (⚙) always wins.
2. Otherwise the card takes the topic your robot code marks with that role. The Kinetic library's mechanism, vision, odometry, drive, and battery calls mark their topics for you.
3. Otherwise it tries the usual names, such as `Robot/Battery` or `Shooter/VelocityTps`.

A card that found its data by a guess (by the topic's name, or from the robot's main pose) shows a small **Found automatically** icon in its title bar. Its settings say where the data comes from under **Data source**, with **Use automatic** when you chose a topic yourself. See [How cards find your data](robot-api.md#how-cards-find-your-data) for the roles each card uses.

A card with nothing to show says why: **Waiting for the robot** (not connected), **No value yet** (connected, still looking), or that the value is not there yet, because many robots send it only while an OpMode runs, so press INIT. A default tab's card says, for example, **The loop time isn't sent yet**; a card that names its topic says **"LoopMs" isn't sent yet**, and once an OpMode has run, **No Loop time from the robot yet** (with the card's own name). **Show me how** opens the few lines of robot code that send that value, with **Copy**, **Choose topic** (when your robot already sends it under another name), and **Open the guide**. The **Robot status** card counts what the cards found, including the topics a card names itself ("Dashboard data: 9 of 13 found"; before an OpMode has run, "9 of 13 found, 4 not sent yet"), and **What's missing?** lists the rest. See [How the default tabs find your data](robot-api.md#how-the-default-tabs-find-your-data).

#### Cards for what your robot sends

Only the **Tuning** tab changes with your robot. When the robot sends one of these, Kinetic adds its card to Tuning, in the same arrangement every time (the tuner on the left; the shot table or the graph on the right, with the **Limelight**, **At speed**, and telemetry under it):

| The robot sends | Cards added on Tuning |
|---|---|
| A flywheel: a mechanism your code describes as `"flywheel"` (any name) or names like a shooter, `Shooter/VelocityTps`, or flywheel PIDF tunables (names with FLYWHEEL, SHOOTER, or LAUNCH) | The **Flywheel tuner**, in place of the PID tuner. |
| A mechanism's at-target topic (the `atTarget` role, such as a shooter's at-speed flag) | **At speed**, titled with the mechanism it shows: your shooter, such as **Shooter: at speed**, or else your first mechanism, such as **Arm: at target**. |
| A camera group or any `Limelight/` topic | The **Limelight** (vision target) card. |
| A shot table tunable (a `double[][]` such as `SHOT_TABLE`) | The **Shot table**. |

Many robots send these only while an OpMode runs, so the cards can appear the first time you press INIT. Kinetic never removes a card because a robot does not send its topic.

- While your tabs are still exactly as Kinetic made them, the new cards go in by themselves and a note (**Cards added**) says so and names the tabs that got them. When another page or tab is open, its **Show** button opens the first of those tabs. **Ctrl+Z** takes the cards out again.
- Once you have changed the layout (moved, resized, added, removed, or renamed a card, or locked the layout), or when an earlier version of Kinetic made it with other card sizes, Kinetic asks first: the note (**Cards for this robot**) offers **Add cards**, which puts the missing cards in free space on Tuning. It asks once for each kind of card.

**File > Reset to the default layout…** brings these tabs back, with the Tuning cards for what the connected robot sends. It replaces your tabs after you confirm, and **Ctrl+Z** undoes it. **File > Open the default tabs as a new layout** keeps your tabs and opens the default tabs as a separate layout instead.

#### New default tabs in an older layout

A layout made by an older version of Kinetic keeps its tabs: Kinetic never redraws a layout you already have. Once, a note (**New default tabs**) offers **See them…**, which gives you three choices. A layout of the default tabs from Kinetic 1.4 to 1.9.1 gets a shorter note about the new arrangement (fewer, larger cards on one grid that scales to fit). A layout from the robot or a file gets no note (and no **Cards for this robot** note or getting-started tip) until you change it.

| Choice | What happens |
|---|---|
| **Open as a new layout** | Saves your tabs, then opens the new tabs as the layout "Kinetic defaults" ("Kinetic defaults 2" and so on when that name is taken). Switch back any time in **Settings > Layouts**. |
| **Reset to defaults…** | Replaces your tabs in this layout, after you confirm. **Ctrl+Z** undoes it. |
| **Keep my tabs** | Changes nothing. **File > Open the default tabs as a new layout** brings the new tabs back later. |

### Automatic tab switching

Right-click a tab and choose under **Open this tab automatically** when it opens (**Never**, **Autonomous**, **TeleOp**, **Testing**, or **Setup (no OpMode)**). A tab that follows the robot shows a small tag in its pill (Auto, TeleOp, Test, or Setup). Kinetic then switches tabs by itself:

| Robot | Tab shown |
|---|---|
| An **Autonomous** OpMode is running | The tab set to Autonomous |
| A **TeleOp** OpMode is running | The tab set to TeleOp |
| A test, tuner, or diagnostic OpMode is running (see below) | The tab set to Testing |
| Any OpMode is in **INIT** | The tab stays as it is, so **START** and the auto choices on the **Setup** tab stay in reach |
| No OpMode | The tab set to **Setup (no OpMode)**, which is the **Setup** tab in the default layout |

An OpMode counts as a test when its name has one of the words Test, Testing, Tester, Check, Tuner, Tuning, Diagnostic, Calibration, or Live, or its group has Test, Testing, Diagnostic, Tuning, or Kinetic. Kinetic matches whole words only (a plural "s" is fine, and `camelCase` and `under_scores` split words), so **Flywheel Tuner**, **Hardware Check**, **DriveTest**, and **Arm_Tests** are tests, but **Contest Auto**, **Fastest Auto**, and **Deliver TeleOp** are not. System OpModes count as tests too. Change the words in **Settings > Developer**.

If the connection drops while an OpMode runs, the current tab stays open, with its last values marked as old. After the reconnect, Kinetic changes tabs only if the robot now runs a different OpMode, or none.

Clicking a tab yourself pauses the switching until the next OpMode starts or stops (the switch then reads **Auto tabs · Paused**). Click **Resume** beside it to turn switching back on at once: Kinetic opens the tab for the robot's state now. Turn switching off with the **Auto tabs** switch at the right end of the tab strip (or **View > Auto tabs**). Robot code can also switch tabs with `Kinetic.selectTab("Name")`.

## Cards

The layout is unlocked by default: you can move and resize cards at any time.

| To | Do |
|---|---|
| Add a card | Click **Add card** (or press **A**) to open the **Cards** tab of the side panel. Search or pick a category, then drag a card onto the grid, or click it (or press Enter) to add it at the first free spot. Most cards then open their settings so you can pick a topic; **Cancel** there removes the new card again. |
| Add a card for a robot value | Drag a topic from the **Topics** tab onto the grid. A green outline means it fits there; red means the cells are taken. Kinetic asks which card to use when several fit (hold **Alt** while dropping to take the best one). You can also double-click a topic. |
| Add a line to a graph | Drag another topic onto the graph. |
| Move | Drag the card's title bar. Cards snap to the grid and never overlap. |
| Resize | Drag any edge or corner of the card. A badge shows the new size in cells (for example 4 × 3). |
| Rename | Double-click the title (or press **F2** on the focused card). |
| Change settings | The gear (⚙) in the title bar, or **Enter** on the focused card. Every card has a title, a size, and an update period (how often it redraws; by default the period set in **Settings > Appearance**). |
| More actions | The **⋯** in the title bar (or right-click the card): settings, duplicate, copy, show the value as another card, move to another tab, and remove. |
| Select several | Click a title bar to select a card, **Shift**+click to add more, or **Ctrl+A** for all. **Duplicate**, **Copy**, and **Remove** appear at the right end of the tab strip, so they never cover a card. |
| Use the keyboard | **Tab** to a card, **Space** to select it, then the arrow keys move it one cell and **Shift**+arrow resizes it. |
| Remove | The **×** in the title bar, or select cards and press **Delete**. |
| Copy | Duplicate, or copy and paste (also onto another tab). |
| Undo or redo | **Ctrl+Z**, and **Ctrl+Y** (or **Ctrl+Shift+Z**). |
| Lock | Click **Lock layout** at the right end of the tab strip (or **Edit > Lock layout**, or press **L**). Cards cannot be moved, resized, added, or removed by accident, but buttons, sliders, and choosers still work. The button then reads **Locked**; click it or press **L** again to unlock. Kinetic remembers the lock. |

The gear, **⋯**, and **×** appear over the end of the title when you point at a card or focus it. While the robot is disconnected, a card with nothing to show says **Waiting for the robot** in its body; one that already shows a value keeps it, but turns gray with a dashed edge, and its title bar says how old the value is, such as **Last value, 0:20 ago**. A card whose topic the robot does not send says so, with a **Choose topic** button, or with **Use** and a topic name when exactly one topic of the same mechanism clearly stands in for it (after an OpMode has run; **Undo** on the notice takes it back). When part of a card scrolls and has more below, that part fades at its bottom edge. Scroll it, or make the card taller. A long list, such as the log or **Tunables**, just scrolls. See [Empty and waiting cards](widgets.md#empty-and-waiting-cards).

Messages close by themselves: most within 5 s, an error after 12 s, and one with a button after 15 s. An error or a warning with a button, **Undo**, and a message about **STOP** or unsaved work stay until you close them or use the button. At most four messages show at once (two in a short window). An error or a warning that stays and has no room comes back when another message closes. Dashboard tips close when you leave the Dashboard.

### Locked layout

A locked layout is for driving: it shows values and the buttons that act on the robot, and hides the rest.

- The cards' gear, **⋯**, and **×**, and the **Found automatically** icon. Right-click a card (or long-press it on a touch screen) for its menu.
- Tab editing: the tabs' menu buttons, **+**, renaming, reordering, and **Delete tab…**. A tab's menu (right-click) keeps **Open this tab automatically** and **Export tab as JSON…**.
- The **Edit** menu's **Paste cards**, **Cards for this robot…**, **New tab…**, **Clear this tab…**, and **Clear layout…** (disabled).
- Setup helpers on the cards, such as **Choose topic**, **Show me how**, and **What's missing?**.
- Explanatory hints: an empty card, or one with no topic yet, shows its icon and a short title. A card that is offline, waiting, or missing data keeps its hint, since it says what to do.

**Unlock**, **Fit to window**, and the **Field** card's tools (when its **Tools** setting is **Tools button** or **Always**) still work.

### Fit to window

Every layout (the default tabs, and layouts from the robot or a file) is drawn at one scale, text included, that fills the dashboard: at most 1.35 times its own size. It is centered across, with any spare width as two side margins, and aligned to the top. All tabs use one scale, so a card keeps its size from tab to tab. The side panel opens over the right side of the grid, so opening it never changes the cards.

Text on the cards never gets too small to read: values and labels stay at 12 px or more, and small notes, such as the numbers along a scale, at 11 px or more. When a layout does not fit at that size, the page scrolls down. In a window too narrow for all columns, the cards past the right edge show below the others. The default tabs fit a maximized window on a 1920 × 1080 screen at 100% display scaling; at 125% or 150%, and on a smaller screen, they scroll. A wider window, or a collapsed side menu, shows more columns.

Your saved layout does not change: in a larger window, every card is back in its place. A card you move or resize is saved where you see it, so its place, and sometimes that of other cards, also changes in a larger window. Kinetic says so the first time; **Ctrl+Z** undoes the move. A larger **UI scale** (**Settings > Appearance**) makes the cards larger too, so they may need more scrolling.

New cards go in the columns you can see beside the side panel. Editing works at any scale, and charts stay sharp at every scale. Turn it off in **Settings > Appearance > Fit to window** (or **View > Fit to window**) to see the grid at its own size, which scrolls.

### List layouts

A **List layout** (in the **Layout** category of the Cards tab) is a card that holds several cards stacked in one column. Drop cards or topics onto it to add them, drag them out to remove them, and reorder them in its settings. Use it to group related values.

### The grid

**View > Grid size** sets the size of one cell: Compact (48 px), Cozy (56 px), Standard (64 px, the default), Large (80 px), Extra large (96 px), or Giant (128 px). Smaller cells place cards more precisely. Cards keep their cell positions when you change it. **View > Show grid** turns the faint grid lines on or off, and Kinetic keeps your choice. On **Automatic** (the default, and the choice in **Settings > Appearance** that goes back to it), the lines show only while you build a new layout (**File > New layout…**, **Clear layout…**, or the first tab of a layout with no tabs), up to the first time you lock it. They always brighten while you drag a card. Both are also in **Settings > Appearance**.

## The side panel

The side panel on the right has two tabs. Show or hide it with the side-panel button at the right end of the tab strip, or from **View > Side panel**. **T** shows or hides the Topics tab, and **A** (or **Add card**) opens the Cards tab with the search box ready. Drag its left edge to make it wider or narrower (double-click the edge to reset the width). Kinetic remembers whether it is open, which tab is showing, and its width. While [Fit to window](#fit-to-window) is on, the panel starts closed, and it lies over the right side of the grid when you open it; when it is off, the panel sits beside the grid. In a very narrow window it sits under the grid.

### Topics

The **Topics** tab lists everything the robot publishes, as folders split on `/`, with live values and types. Search to filter. Drag a topic onto the grid, or double-click it, to add a card for it. Right-click a topic to choose the card. Right-click a folder and choose **Fill a new tab** (one fitting card per topic, on a new tab) or **Add all to this tab** (into the free spots of the open tab).

Where topics come from:

| Folder | Source |
|---|---|
| `Telemetry/` | Every telemetry caption of the running OpMode (automatic). |
| `Robot/` | Battery voltage, the OpMode, and its state (automatic). |
| `HW/` | Live device readings while the hardware monitor is on. |
| `Field/` | Poses, paths, and field drawings sent by the robot code. |
| Anything else | `Kinetic.put(...)` and the input calls in your robot code. |

### Cards

The **Cards** tab is the card gallery: search, categories (Values, Graphs, Inputs, Robot, Field & vision, Tuning, and Layout), and one entry per card with its icon, name, one-line description, and default size. See the [card reference](widgets.md) for what each one shows.

## Layouts

Kinetic saves the layout on this laptop by itself as you change it. The right end of the tab strip (and the heading of the **File** menu) shows **Saving…** and then **Saved**. **Not saved** means that Kinetic could not write the file, for example because the disk is full. It tries again by itself and on your next change, and it keeps your changes for the next start. In three cases it cannot keep them, and a warning says so: when another browser window changed, renamed, or deleted the layout, save yours under another name in **Settings > Layouts** before you reload or close the page; in a browser whose storage is full, export the layout in **Settings > Layouts** before you close the page; and when the layout's file could not be read as Kinetic started, save the layout under another name there.

| Action | Where |
|---|---|
| Start a blank layout (one empty tab, unlocked; your layout stays in **Settings > Layouts**) | **File > New layout…** (Ctrl+N) |
| Save now | **File > Save now** (Ctrl+S) |
| Save a copy as a JSON file (to share or commit) | **File > Save a copy as a file…** (Ctrl+Shift+S) |
| Open a layout JSON file from this laptop (replaces your tabs; Ctrl+Z undoes it) | **File > Open from a file…** (Ctrl+O) |
| Add the tabs from a file to your own | **File > Import tabs from a file…** |
| Export one tab | Right-click the tab, then choose **Export tab as JSON…** |
| Store the layout on the robot | **File > Upload to robot** |
| Load the layout stored on the robot | **File > Download from robot…** (Ctrl+D) |

**Upload to robot** stores the layout on the Control Hub, so any laptop that connects can download the team's layout. **Download from robot…** asks how to combine it with yours:

| Choice | What happens |
|---|---|
| **Overwrite matching tabs** | Tabs with the same name are replaced by the version on the robot. Your other tabs stay. |
| **Merge** | Cards from the robot are added to free spots of the tabs with the same name. Nothing of yours is removed. |
| **Full reload** | All of your tabs are replaced by the robot layout. |

**Ctrl+Z** undoes a download. A layout can also ship in the APK as the asset `kinetic/layout.json`; the robot serves it when no uploaded layout exists.

Opening a layout from a file or the robot closes the side panel, so every card is in view, and [Fit to window](#fit-to-window) scales it to the window.

**Settings > Layouts** (or **File > Manage layouts…**) keeps several named layouts on this laptop, for example one per driver, robot, or event. Load, rename, export, or delete them there, save the current one under a new name, open one from a file, and download from or upload to the robot. Two layouts cannot have the same name, also not in other capitals: **Rename** refuses a name that another layout has, and saving under it or adding a file under it asks before it replaces that layout.

## Keyboard shortcuts

Press **?** on the Dashboard for the full list (it is also in **Settings > Shortcuts**). On a Mac, press **Command (⌘)** wherever this page says **Ctrl**; Kinetic shows its shortcuts that way there. The most useful ones:

| Keys | Action |
|---|---|
| **L** (or **E**) | Lock or unlock the layout |
| **A** / **T** | Open the Cards panel / show or hide the Topics panel |
| **1** … **9** | Switch to dashboard tab 1 to 9 |
| **Ctrl+Z** / **Ctrl+Y** | Undo / redo the last layout change |
| **Ctrl+C** / **Ctrl+V** | Copy / paste the selected cards (any tab) |
| **Delete** | Remove the selected cards |
| **Ctrl+S** / **Ctrl+Shift+S** | Save the layout now / save a copy as a JSON file |
| **Ctrl+N** | Start a new, blank layout |
| **Ctrl+O** / **Ctrl+D** | Open a layout file / download the layout stored on the robot |
| **Esc** | Stop the running OpMode (on every page), and clear the selection |
