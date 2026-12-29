# Settings

Open **Settings** with the **Settings** button in Kinetic's title bar (the top row of the window), **File > Settings…**, **Ctrl+,**, or the left navigation. It has seven tabs. Every change applies at once and is saved on this laptop.

| Tab | What is in it |
|---|---|
| **Network** | Your team number and name, where the robot is and how to reach it (Wi-Fi or a USB cable), competition mode, and robot health. |
| **Appearance** | The mode (dark or light), UI scale, the window and its title bar, the theme colors, corner radius, the dashboard grid, and how often cards redraw. |
| **Layouts** | Named dashboard layouts, layouts on the robot, and automatic tabs. |
| **Project** | Your robot code folder, the field and robot defaults, and the season rules. |
| **Developer** | Advanced options for troubleshooting. |
| **Shortcuts** | The app-wide and Dashboard keyboard shortcuts (the Code Editor's are in [its guide](code-editor.md#shortcuts)). |
| **About** | The app version, the robot, the code on the robot, and updates. |

## Network

**Team** (the first card) holds your team number and name. Both are empty until you type them; Kinetic works the same for any team.

| Setting | What it does |
|---|---|
| **Team number** | Your FTC team number, up to 6 digits (anything else you type or paste is dropped, so "Team 12345" becomes 12345). It shows as **Team 12345** in the middle of the status bar, and on exported images. While it is empty and the connected robot has an FTC-style name such as `12345-RC`, a **Use 12345 from the robot name** button fills it in when you click it. |
| **Team name** | Optional, up to 60 characters. It shows on exported images (for example "Team 12345 Robo Rangers") and in the status bar's tooltip. |
| **Clear** | Empties both. It shows next to **Team name** once either one has a value. |

The export dialogs of the [Controllers](controllers.md#export-a-controller-sheet) page and the [field](autos-field.md#export-the-field-as-a-png) show the same number and name: change them there or here, it is one setting. On a narrow window, the status bar hides the app version, and then the team label, before it shortens the connection; the tooltip of the middle of the status bar still has the team.

| Setting | What it does |
|---|---|
| **Robot connection** presets | **Control Hub** (`192.168.43.1`, the default), **Phone Robot Controller** (`192.168.49.1`), **Simulator** (`localhost`, on this laptop), or **Custom** (type any address). |
| **Simulator** | **Start the simulator** runs a demo robot on this laptop and connects to it. **Stop the simulator** ends it and brings your robot address back. Desktop app only; it needs Java. See [Try it without a robot](getting-started.md#5-try-it-without-a-robot). |
| **Robot address** and **Port** | The address to connect to, and the port of the Kinetic server on the robot. Leave **Port** empty (it says **Automatic**): Kinetic tries 5810, then 5812, starting with the port that worked last time for that address. Type a port only if your robot uses another one; then only that port is tried. In the connection bar, `address:port` does the same. Press **Enter** or **Connect**. |
| **Connect over** | **Automatic** (the default), **Wi-Fi**, or **USB cable**. See [Connect over](#connect-over). |
| **USB devices** | The USB devices adb lists (not shown for **Wi-Fi**). Pick the robot here when more than one is plugged in. **Refresh** looks again. |
| **Laptop adapters** | Which of the laptop's network adapters is on the robot network: **Robot network: Wi-Fi 2 (192.168.43.5)**, or **This laptop is not on the robot network: connect over USB, or add a second Wi-Fi adapter.** See [Two networks at once](#two-networks-at-once). |
| **Reconnect automatically** | Keep trying when the connection drops, for example after a robot restart. |

### Connect over

Kinetic reaches the robot in one of two ways. Over **Wi-Fi**, the laptop joins the robot's Wi-Fi network and connects to the robot address. Over a **USB cable**, the laptop's Wi-Fi can stay on another network (home or school Wi-Fi, for example), and Kinetic talks to the robot through the cable.

| Choice | What Kinetic does |
|---|---|
| **Automatic** (the default) | USB when exactly one Control Hub is plugged into the laptop, else Wi-Fi at the robot address. An address on this laptop (the simulator, `localhost`) always uses that address. |
| **Wi-Fi** | The robot address, as typed, over whatever network the laptop is on. |
| **USB cable** | The device picked under **USB devices**, or the only one plugged in. Use this for a phone Robot Controller (Automatic picks only a Control Hub). |

Over USB, Kinetic uses adb (from the Android SDK platform-tools, the same adb that **Code & Deploy** uses to install your code). It runs `adb forward` for each robot port it opens: the Kinetic server (5810, and 5812 for the fallback), the Robot Controller console (8080, which also serves FTC Dashboard), the Limelight pages and stream that the robot forwards (5801 and 5800), Panels (8001), and Pedro Pathing's tuner (10158 and 12649). Each one goes to a free port on this laptop (`127.0.0.1`). Everything in Kinetic that reaches the robot uses these forwards: the connection, the **Robot Web Apps** page, the Limelight card on **Vision**, camera cards, the robot logs and autos that Kinetic reads, downloading the robot's code (**Code & Deploy**) or log files (**Logs**) to a folder, the **Open Robot Controller console** button on **Hardware**, and Road Runner's tuning import and the Pedro Pathing AutoTune bridge on **Drive Tuning**. A camera on another port gets its forward when the camera card first asks for it. On **Drive Tuning**, the forwards are used when the address box there holds the robot address; any other address is reached as typed.

- **Set up**: plug the Control Hub's USB-C port into the laptop with a data cable (a charge-only cable shows nothing). A phone Robot Controller needs USB debugging turned on in its developer options, and asks once to allow this laptop.
- **What changes on the robot**: nothing. Kinetic sends only host-side adb commands (`devices`, `forward`, `forward --list`, and `forward --remove`). It removes its own forwards when you switch to **Wi-Fi**, turn on competition mode, or quit Kinetic, and leaves other programs' forwards alone. If Kinetic stopped without quitting, it reuses or removes its old forwards the next time it connects over USB.
- **Unplug and plug in again**: the connection drops, and Kinetic sets up the forwards again and reconnects within a few seconds of the cable going back in.
- **Several devices**: Automatic uses USB only when exactly one Control Hub is listed. With **USB cable**, pick the robot under **USB devices** (each shows its model and serial number).
- **Where it shows**: the connection bar shows a **USB** chip in the address box, and the status bar reads **Robot: connected (USB)**. Their tooltips name the device and its serial number. **Robot details** shows **Address: USB (serial ...)**.
- **adb not found**: Kinetic looks for adb in the Android SDK's `platform-tools` folder (from `ANDROID_HOME`, `ANDROID_SDK_ROOT`, or the usual Android Studio location), then on `PATH`. Install Android Studio and open it once, or install Google's SDK Platform-Tools (on a Mac, `brew install --cask android-platform-tools`), then press **Refresh**.
- **In a web browser**: the [browser version of Kinetic](getting-started.md#in-a-web-browser) cannot run adb, so it connects over Wi-Fi only, and **USB cable** says so.

Competition mode is the same over USB: Kinetic makes no robot connection and runs no adb command, and a laptop cabled to the robot during a match is not allowed either (see [Match rules](controllers.md#match-rules)).

### Two networks at once

One Wi-Fi adapter joins one network at a time, so the laptop's built-in Wi-Fi cannot be on home Wi-Fi and the robot's Wi-Fi together. To stay on both:

- **Connect over USB** (above), and keep the built-in Wi-Fi on home Wi-Fi.
- **Add a second Wi-Fi adapter** (a USB Wi-Fi adapter): join the robot's Wi-Fi with it, and keep the built-in Wi-Fi on home Wi-Fi. Or put the laptop on home Ethernet and join the robot's Wi-Fi with the built-in Wi-Fi.

**Laptop adapters** shows which adapter has an address on the robot's network, for example **Robot network: Wi-Fi 2 (192.168.43.5)**. When a Wi-Fi connection fails, the connection message says whether the laptop is on the robot network. Windows sends traffic for the robot's addresses (`192.168.43.x` for a Control Hub) to the adapter that is on that network, and everything else to the adapter with the lowest metric. If web pages stop loading after you join the robot's Wi-Fi, Windows is sending internet traffic to the robot: raise the robot adapter's interface metric (see [Two networks at once](troubleshooting.md#two-networks-at-once) in Troubleshooting).

**Robot server port** shows up while Kinetic is connected to a robot. It says which port the robot's Kinetic server is on and why, for example **5812** because another program was using 5810 when the robot app started, or because NextFTC's telemetry server (which also uses 5810) is in the robot code. The connection bar's **Robot details** and the status bar's tooltip say the same.

| Setting | What it does |
|---|---|
| **Port** | The port the robot tries first (5810 by default). |
| **Fallback port** | The port the robot tries when the first one is in use (5812 by default). |
| **When NextFTC is in the robot code** | **Move Kinetic to the fallback port** (the default) lets NextFTC's server keep 5810. **Keep Kinetic on this port** keeps Kinetic on the first port, and NextFTC's server will not start. |

**Save on robot** stores these settings on the robot (in `server.json`; see [Server port](protocol.md#server-port)). They take effect when you restart the Robot Controller app. Ports must be from 1024 to 65535 and differ, and cannot be the Limelight's (5800 to 5809), FTC Dashboard's (8000), Panels' (8001 and 8002), or the Robot Controller's web server (8080); the card says what to fix. The form is locked while an OpMode runs. **Reset to defaults** fills in 5810 and 5812. Most teams never need to change these.

**Competition mode** is for events: the FTC rules allow only the Driver Station on the robot's network during matches (see [Match rules](controllers.md#match-rules)).

| Setting | What it does |
|---|---|
| **Turn on competition mode** | While it is on, Kinetic does not connect to the robot or open its web pages, a banner under the connection bar says so (with **Turn off**), and the connection bar reads **Off: competition mode**. Replays of recordings still work. You can also turn it on with **Robot > Competition mode** or on the **Controllers** page; turn it off here or on the banner. Turning it on while connected asks first, then tells the robot to turn its Kinetic server off; only the Driver Station OpMode **Kinetic Competition Mode** turns that back on. See [At competitions](getting-started.md#at-competitions). |

**Robot health** sets the Hubs card and the Device Tester on the **Hardware** page, and the **Hub health** card (see [Robot health](hardware.md#robot-health)).

| Setting | What it does |
|---|---|
| **Read hub health automatically** | While a Hubs card or Hub health card is on screen, read each hub's voltage, current, and temperature once a second (on by default). Each reading costs a few hub commands during your OpMode. Each card's **Hub readings** switch starts from this setting and can turn the hub readings on or off until you close Kinetic. With them off, the hubs show readings only while **Device readings** (top right of the **Hardware** page) is on. |
| **Motor current warning** | A motor above this current on two readings in a row is flagged as over-current (8 A by default, 1 to 15 A). REV rates a motor port for 10 A continuous. |
| **Device Tester current limit** | The Device Tester stops a motor that stays above this current for 0.3 s (8 A by default, 0.1 to 15 A), and sets each motor's current alert on its hub to it while the tester runs. The **Current limit** field on the tester starts here; a value typed there lasts until you leave the **Hardware** page. Below 2 A is only for checking the guard on a free-spinning motor. See [Current limit and faults](hardware.md#current-limit-and-faults). |

**Reset to defaults** turns reading on and sets **Motor current warning** and the tester's current limit back to 8 A.

## Appearance

| Setting | What it does |
|---|---|
| **Mode** | **Dark** (the default) or **Light**. Every theme has both. The mode button in the connection bar and **View > Mode** switch it too. |
| **UI scale** | Makes everything bigger or smaller, the Dashboard's cards too, for reading the screen from a step away. The Dashboard scrolls when its cards no longer fit. (Also **View > UI scale**, or Ctrl+= / Ctrl+- / Ctrl+0.) |
| **Shooter & Vision page in the menu** | **Automatic** (the default) lists the page when the robot, or the last robot this laptop connected to, has a camera, vision topics, a shot table, or a flywheel. **Always** and **Never** override that. See [Shooter & Vision](shooter-vision.md#when-the-page-appears). |
| **Vision page in the menu** | **Automatic** (the default) lists the page when the robot, or the last robot this laptop connected to, has a camera or vision topics, and until a robot has connected. **Always** and **Never** override that. |
| **Corner radius** | How round the cards and panels are: 0 px (square) to 20 px (round). The default is 12 px. A preview shows the result. |
| **Show grid** | **Automatic** (the default), **On**, or **Off** for the faint grid lines behind the cards. **Automatic** shows them while you build a new layout, until you first lock it. |
| **Grid size** | The size of one grid cell: 48, 56, 64 (the default), 80, 96, or 128 px. Smaller cells place cards more precisely; saved layouts keep their cell positions. |
| **Fit to window** | On (the default): every layout, text included, is scaled to the dashboard (at most 1.35 times), but never so small that text is hard to read. In a small window, the cards past the right edge show below the others, and the page scrolls down; the default tabs keep the match time and the battery in view. Off: cards keep their size and place, and the grid scrolls. See [Fit to window](dashboard.md#fit-to-window). |
| **Lock layout** | Cards stay where they are, and the editing controls hide; values and robot buttons still work. Same as **L** on the Dashboard. See [Locked layout](dashboard.md#locked-layout). |
| **Always show a Send button on text inputs** | On (the default): every text input card shows **Send**. Off: **Send** appears only while a text input has text that is not sent yet. **Enter** always sends. |

### Update rates

**Update rates** set how often cards redraw.

| Setting | What it does |
|---|---|
| **Default card period** | How often cards redraw when they do not set their own update period (50 ms by default). |
| **Default graph period** | How often graphs redraw (33 ms by default). |

Shorter periods look smoother and use more of the laptop's CPU. **Reset to defaults** brings back 50 ms and 33 ms.

Animations follow the system's reduce motion setting; turn that on to switch them off.

### Theme

The **Theme** card sets Kinetic's colors: a **primary** color and an **accent** color. **View > Theme colors…** opens it.

- The **primary** colors the window: the title bars, the tab strip, and the tint of the backgrounds, borders, and text.
- The **accent** colors what you interact with: links, focus rings, selections, check boxes, and primary buttons.

Pick one of the presets. **Iris**, the Kinetic purple, is the default. **Graphite** pairs neutral gray surfaces (Graphite in the dark mode, a warm Paper white in the light mode) with Iris Deep title bars and buttons and the Iris accent, and draws cards flat, with no glow. The others pair an accent with a matching primary:

| Preset | Primary | Accent |
|---|---|---|
| **Iris** (the default) | Iris `#6b4a94` | Iris `#6b4a94` |
| **Graphite** | Iris Deep `#4e356e` | Iris `#6b4a94` |
| **Violet** | Amethyst `#634d99` | Violet `#7a4fd0` |
| **Orchid** | Plum `#81417e` | Orchid `#a2509e` |
| **Indigo** | Deep indigo `#4956a0` | Indigo `#4a57b8` |
| **Teal** | Deep teal `#006a71` | Teal `#237f86` |
| **Moss** | Forest `#366a4c` | Moss `#3f7355` |
| **Ember** | Rust `#94402c` | Ember `#b8452a` |
| **Gold** | Bronze `#7c5500` | Gold `#c58a0a` |
| **Slate** | Blue-gray `#525d76` | Slate `#56617a` |

Each card shows a small window in that theme, in the current mode. Or pick **Custom** and choose your own colors:

- Each color has a color picker: drag in the square for saturation and brightness and along the strip for the hue, or type a hex code (3 or 6 digits, for example `#6b4a94`). The arrow keys move a picker by one step, and Shift+arrow by ten. Where the browser allows it, the eyedropper picks a color from the screen.
- The window shows the new colors while you drag, and keeps them when you let go.
- **Use the primary for the accent** gives both the same color.
- Under each picker, small samples show the title bar and the tab strip (primary), or a primary button and a link (accent), in the dark and the light mode, each with its contrast ratio.
- **Reset to** (a preset name) goes back to the colors of the preset that Custom started from.

Text stays readable on any choice, in both modes. When Kinetic has to make a title bar or a primary button a little lighter or darker for that, a note under the pickers says which color it used. Links and focus rings always use a shade of the accent that reads on each mode.

The green, red, and yellow of go, stop, and warnings never change with the theme, and neither do the graph, path, and pose colors. When an accent looks like one of the status colors (for example **Moss** and go), a note says so; status buttons and chips keep their icons and labels, so they stay clear.

**Reset to defaults** goes back to Iris; **Undo** on the notice brings your theme back. Your custom colors are kept when you pick a preset, so **Custom** returns to them. Exported images use the theme too.

### Window

The **Window** card sets Kinetic's title bar and where its window opens. These settings need the Kinetic desktop app.

| Setting | What it does |
|---|---|
| **Use the Windows title bar** (**Use the macOS title bar** on a Mac) | Shows the standard Windows frame and its window buttons around Kinetic's window; Kinetic's menus then sit in their own row under the Windows frame. On a Mac, Kinetic's own title bar has the macOS window buttons at its left end, and this setting shows the standard macOS title bar above Kinetic's menus instead. Takes effect after a restart: **Restart now** appears when it is needed (if a build, an install, a clone, or a recording is running, Kinetic asks first and saves the recording). While a Windows high-contrast theme is on, Kinetic always uses the Windows title bar. On Linux, Kinetic always uses the system title bar. |
| **Remember window position** | Opens Kinetic where you left it, at the same size. Takes effect the next time Kinetic starts. |
| **Fit beside the Driver Station** | Leaves room on this screen for the FTC Driver Station, for example a mirrored Driver Hub or phone window, and fills the rest of the screen each time Kinetic starts. Kinetic never moves the other window. **Side** is **Right**, **Left**, or **Below**. **Space to leave** is 200 to 1200 px (480 px beside, or 260 px below, by default). **Fit now** (or **View > Fit beside the Driver Station**) fits the window right away. |

## Layouts

**Dashboard layouts** lists the layouts saved on this laptop. Keep one per driver, robot, or event.

| Action | What it does |
|---|---|
| **Load** | Switches the dashboard to that layout. |
| **Rename**, **Export**, **Delete** | Renames it, saves it as a JSON file, or deletes it (the layout in use cannot be deleted). |
| **Save this layout as…** | Saves the dashboard you have now under a new name. Kinetic asks before it replaces a layout that has that name. The copy starts with the same picks on its **OpMode control** cards, and later picks change only the layout you made them in. |
| **Add from a file…** | Adds a layout JSON file from this laptop to the list, and offers to use it. Kinetic asks before it replaces a layout that has that name. |
| **Download from robot…** | Loads the layout stored on the robot: overwrite matching tabs, merge, or full reload. |
| **Upload to robot** | Stores this layout on the robot, so other laptops can download it. |
| **Pick the card for me** | When you drop a topic on the dashboard, use the best-fitting card without asking. |

**Auto tabs** turns automatic tab switching on or off (the same as the **Auto tabs** switch on the Dashboard). See [Dashboard and cards](dashboard.md#automatic-tab-switching).

## Project

The folder with your FTC robot code (the one that contains `TeamCode`). **Tunables** uses it to write tuned values back into your Java files, **Code & Deploy** builds and installs it, and the [Auto Builder](auto-builder.md#open-or-create-a-project) saves its project, paths, and autos in its `TeamCode/src/main/assets/kinetic` folder. **Choose folder…** sets it, and **Show in file manager** opens it. It must be an Android Studio project; OnBot Java and Blocks teams have no such folder and can leave this empty (see [OnBot Java and Blocks](robot-setup.md#onbot-java-and-blocks)).

**Sim command** and **Sim log folder** (in the project folder's card, kept per project folder) are what **Run sim** on the [3D Field](field-3d.md#run-sim) page runs, such as `gradlew :TeamCode:sim`, and the folder inside the project where its `.wpilog` files go, such as `build/sim-runs`. Kinetic asks before it runs a command the first time and after any change. Both need a project folder.

**Field and robot** sets the defaults of every Field card and the Autos & Field page. A Field card can still override them in its own settings.

| Setting | What it does |
|---|---|
| **Field drawing** | **BIOBUZZ 2026-27** (a built-in drawing measured from the official field CAD; dimensions only, the CAD is not distributed) or **Plain tiles**. Until you choose one, it is the field of the active [season rules](#season-rules), and Plain tiles for a season that Kinetic has no drawing for. |
| **Field frame** | How to read poses when the robot code names no frame: **Automatic** (Pedro), **Pedro**, or **FTC field frame** (Road Runner, SparkFun OTOS, SDK AprilTag poses). Code that calls `Kinetic.setFieldFrame` always wins. See [Field frames](robot-api.md#field-frames). |
| **Robot size** | **Automatic** uses the size the robot code publishes (`Kinetic.setRobotSize`, or a route's robot size), else the Auto Builder project's robot (with bumpers), else 18 × 18 in. **Custom** sets a width and length in inches for robots whose code does not publish one and that have no Auto Builder project. |

**Reset to defaults** brings back all three.

### Season rules

**Season rules** chooses the season pack: the game's match periods, timer cues, and scoring for practice. The Match timer, OpMode Control, Autos & Field, Auto Builder, the shot log, and the [Practice Match](practice-match.md) page time and score matches with it. How packs work, and how to write or update one, is in [Season packs](seasons.md).

| Item | What it does |
|---|---|
| **Season** | **Automatic** (the shipped pack for today's date, named in the list; **BIOBUZZ 2026-27** this season), a pack Kinetic ships or one you imported (**(imported)**), or **None (no scoring; standard timings)**: AUTO 30 s and TELEOP 120 s with an **Endgame** cue at 20 s left, and no scoring. A pack with errors is listed as **(has errors)** and cannot be chosen. |
| Source line | Where the numbers come from, such as "Rules from Competition Manual TU11 (checked 2026-12-02)", with links to the manual, the **Q&A**, and **Open the official Score Calculator**. Under it, the periods and cues of the pack. |
| Staleness reminder | When the pack was checked more than 14 days ago: "Team Updates come out weekly. Check the manual for changes since TU11." Kinetic never downloads rules. |
| Date warning | When **Automatic** finds no pack for today's date: Kinetic uses the newest one it ships. Update Kinetic, or import a pack and choose it. |
| Field warning | When the pack's field is not the field your project (or **Field drawing** above) uses. |
| Team values | Values your team measures, such as **POLLEN for the first tip** and **POLLEN per tip after the first** for BIOBUZZ. Empty means not set: the estimates that need them say so. They are kept per pack on this laptop. |
| **Import pack…** | Opens a `.season.json` file, checks it, and lists each problem with its place in the file and a fix. A valid pack is saved and chosen. |
| **Export pack…** | Saves the active pack as a file, to share or to edit a copy. |
| **Edit a copy…** or **Edit pack…** | Changes the match timing, achievement points, ranking point thresholds, fouls, name, id, and rules date, and checks them as you type. A shipped pack is not changed: your copy is saved with your imported packs. |
| **Remove imported pack** | Removes the active imported pack (to the trash in the desktop app). |

When the project's `kinetic.project.json` has a `season` key (a pack id, or `"none"`), it wins: the card says **Set by kinetic.project.json** and the list is locked until you remove the key. Scores and estimates in Kinetic are for practice; the referees and the official Score Calculator decide match scores.

**Public stats** sets the team number the Practice page's [Season stats](practice-match.md#season-stats) looks up, and **Clear saved stats** removes the saved answers.

## Developer

Advanced settings. The defaults are right for most teams.

| Card | What it does |
|---|---|
| **Automatic-tab test patterns** | Words that make an OpMode count as a test or tuning OpMode (and open the Testing tab), by group and by name. An OpMode counts when its group or name has one of these words as a whole word (a plural "s" also matches, and "Test" does not match "Contest"). Comma-separated, not case-sensitive. **Reset to defaults** brings back the original words. |
| **Protocol and versions** | The app and robot protocol versions, the robot server, the code on the robot, and the robot's features. |
| **App data folder** | Where Kinetic keeps layouts, settings, and recordings on this laptop. **Open the app data folder** shows it. |
| **Developer tools** | **Open developer tools** shows the console, network, and page inspector for Kinetic itself, which helps when you report a problem with Kinetic. Press it again to close them. Desktop app only. |

## Shortcuts and about

**Shortcuts** lists every keyboard shortcut. **Everywhere** has the keys of Kinetic's title bar and every page (Alt or F10 for the menus, Ctrl+, for Settings, F1 for Help, F11 for full screen, and Ctrl+= / Ctrl+- / Ctrl+0 for the UI scale; on a Mac, F10 opens the menus (Option does not), Control+Command+F is full screen, and Command replaces Ctrl); **Dashboard** is the same list as **?** on the Dashboard, and **Other pages** has the keys of single pages. **About** shows the app version, the platform, the protocol version, the robot, and the code on the robot. Kinetic is a Groundwork Robotics project: the line at the foot of **About** opens groundworkrobotics.org in your browser.

### Updates

The **Updates** card on **About** shows the installed version and the update status, with:

| Item | What it does |
|---|---|
| **Check for updates** | Asks GitHub Releases now. Kinetic also checks 10 seconds after it starts and every 4 hours, quietly: no message when the laptop is offline. |
| **Last checked** | When the last check finished. |
| **Download updates automatically** | On (the default): a new version downloads in the background, then Kinetic asks to **Restart and update**. Off: the status bar shows **Update available**; click it to download. Not shown on a Mac that installs updates from the DMG (see [Updates on a Mac](#updates-on-a-mac)). |
| **Beta updates** | Also offers pre-releases. Kinetic never goes back to an older version, so turning this off keeps the beta until the next release. |
| **All releases** | Opens the list of releases on GitHub. |
| **Robot library** | The robot library version this app ships, the one in your project folder, and the one on the connected robot. When the project's copy is older, **Update Kinetic in this project** copies the new one in (after asking); build and deploy afterward. |

An update never interrupts a run: while an OpMode is in INIT or running, only the **Update ready** chip shows in the status bar, and Kinetic asks after the OpMode stops. **Later** installs nothing, and quitting Kinetic does not either, so an update never starts between matches: Kinetic asks again the next time it starts with internet access. It keeps the download. After the restart, a message says which version you are on, with **What's new**.

#### Updates on a Mac

Kinetic for Mac checks GitHub Releases on the same schedule as on Windows. How the new version installs depends on how the app is signed:

- **Signed with an Apple Developer ID**: the same as on Windows. The update downloads, Kinetic asks to **Restart and update**, and after **Later**, it asks again the next time it starts with internet access. Keep Kinetic in the **Applications** folder: a copy running from the disk image cannot update itself, and the **Updates** card says so.
- **Not signed with a Developer ID** (Mac builds are not signed yet): macOS does not let the app replace itself, so Kinetic only tells you about the new version. **Kinetic X.Y.Z is available** opens with the release notes; **Download** opens the new `Kinetic-X.Y.Z-mac.dmg` in your browser. Quit Kinetic, open the DMG, and drag Kinetic onto the **Applications** folder to replace the old copy. Your layouts and settings stay. **Later** hides the message until Kinetic starts again with internet access; the **Update X.Y.Z available** chip in the status bar opens the message again, and **Download X.Y.Z** on the **Updates** card opens the download directly. There is no **Restart and update** on these builds.

After you start the new version, the message about which version you are on, with **What's new**, appears as it does after an automatic update.
