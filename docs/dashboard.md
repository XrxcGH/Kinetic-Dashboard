# Dashboard and widgets

The **Dashboard** page is a set of tabs. Each tab is a grid of widgets that you place, resize, and bind to live robot values, like Elastic for FRC.

## Tabs

- **+** adds a tab. Double-click a tab to rename it; its menu deletes, exports, or sets its **mode**.
- **Ctrl+1** … **Ctrl+9** switch tabs.
- The first time, Kinetic makes five tabs for you: **Setup** (battery, alerts, the auto choosers, the field; shown while no OpMode runs), **Autonomous**, **TeleOp**, **Testing**, and **Tuning** (flywheel tuner, shot table, Limelight).

### Automatic tab switching

Give a tab a mode (Autonomous, TeleOp, Testing, or Disabled) and Kinetic switches to it by itself:

| Robot | Tab shown |
|---|---|
| An **Autonomous** OpMode is INIT or running | The Autonomous tab |
| A **TeleOp** OpMode is INIT or running | The TeleOp tab |
| A test or diagnostic OpMode (its name or group contains Check, Tuner, Test, Diagnostic, Live, Start here, or Kinetic) | The Testing tab |
| No OpMode | The Disabled tab, if you made one |

Clicking a tab yourself pauses the switching until the next OpMode change. Turn it off with **Auto-switch tabs** in the dashboard toolbar. The list of test words is in **Settings**. Robot code can also switch tabs with `Kinetic.selectTab("Name")`.

## Widgets

| To | Do |
|---|---|
| Add a widget | **Add widget**, then pick one by category. Or drag a topic from the topic tree onto the grid (a green outline means it fits there). |
| Add a line to a graph | Drag another topic onto the graph. |
| Move or resize | Turn on edit mode (**E** or the pencil), then drag the title bar or the corner. Widgets snap to the grid. |
| Change settings | The gear (⚙) on the widget. Every widget has a title, a size, and an update period (how often it redraws; 50 ms by default). |
| Remove | The ✕ on the widget, or select several with **Shift**+click and press **Delete**. |
| Copy | **Duplicate**, or copy and paste (also onto another tab). |
| Undo | **Ctrl+Z**. |
| Lock | Turn edit mode off: widgets cannot move by accident but still work. |

### List layouts

A **List layout** card holds several widgets stacked in one column. Drop widgets onto it to add them, drag them out to remove them, and reorder them in its settings. Use it to group related values, like Elastic's layouts.

## The topic tree

The panel on the side lists everything the robot publishes, as folders split on `/`, with live values and types. Search to filter. Right-click a folder and choose **New tab from this folder** to get one fitting widget per topic, laid out for you.

Where topics come from:

| Folder | Source |
|---|---|
| `Telemetry/` | Every telemetry caption of the running OpMode (automatic). |
| `Robot/` | Battery voltage, the OpMode, and its state (automatic). |
| `HW/` | Live device readings while the hardware monitor is on. |
| `Field/` | Poses, paths, and field drawings sent by the robot code. |
| Anything else | `Kinetic.put(...)` and the input calls in your robot code. |

## Layouts

Kinetic saves the layout by itself as you change it.

| Shortcut | Action |
|---|---|
| **Ctrl+S** | Save now |
| **Ctrl+Shift+S** | Export the layout as a JSON file (to share or commit) |
| **Ctrl+O** | Open a layout JSON file |
| **Ctrl+D** | Load the layout stored on the robot |

**Save layout to robot** stores the layout on the Control Hub, so any laptop that connects can load the team's layout (overwrite tabs with the same name, merge into free spots, or replace everything). A layout can also ship in the APK as the asset `kinetic/layout.json`.

**Settings → Layouts** lists, renames, deletes, imports, and exports named layouts.
