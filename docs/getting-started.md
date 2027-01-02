# Getting started

## 1. Install the app

Every [release](https://github.com/XrxcGH/Kinetic-Dashboard/releases/latest) has a Windows installer and a Mac version. Kinetic needs nothing else to show the robot: no Android Studio, no internet.

### Install on Windows

Kinetic needs 64-bit Windows 10 or later.

Download the installer (the file whose name ends in **-setup.exe**) from the [latest release](https://github.com/XrxcGH/Kinetic-Dashboard/releases/latest) and run it. Windows SmartScreen may warn about an unrecognized app the first time, because the installer is not code-signed yet: choose **More info**, then **Run anyway**.

**Before you uninstall Kinetic 1.9.39 or older**, update it straight to the latest version. Those versions delete their whole folder when you uninstall them, with every file of yours in it, and an update from one of them to another can do the same. If you have files of your own inside Kinetic's `resources` or `locales` folder, move them out before you update: the setup and the uninstaller can delete what is in those two folders. From 1.9.40 on, they leave your other files in Kinetic's folder alone.

### Install on a Mac

Kinetic needs macOS 13 Ventura or later. On macOS 11 or 12, use Kinetic [1.9.20](https://github.com/XrxcGH/Kinetic-Dashboard/releases/tag/v1.9.20), the last version for them.

1. Download the file whose name ends in **-mac.dmg** from the [latest release](https://github.com/XrxcGH/Kinetic-Dashboard/releases/latest). It is one app for both Apple Silicon and Intel Macs.
2. Open the DMG and drag **Kinetic** onto the **Applications** folder next to it. Then eject the disk image and start Kinetic from **Applications**.
3. The Mac version is not signed by Apple yet, so the first time you open it, macOS warns that it cannot check Kinetic for malware and does not open it. You allow it once:
   - **macOS 15 Sequoia and later**: choose **Done** in the warning, open **System Settings > Privacy & Security**, scroll down to **Security**, and press **Open Anyway** next to the message about Kinetic. Confirm with your password or Touch ID, then choose **Open Anyway** again.
   - **macOS 14 Sonoma and earlier**: in **Applications**, Control-click (or right-click) **Kinetic**, choose **Open**, then **Open** again in the warning.

After that, Kinetic opens like any other app. You never need to turn off Gatekeeper or any other macOS security setting for Kinetic.

### After you install

Kinetic keeps itself up to date. When a new version is published, it downloads in the background (a small progress chip appears in the status bar) and Kinetic asks you to **Restart and update**. Choose **Later** and nothing installs; Kinetic asks again the next time it starts with internet access. It never asks while a robot OpMode is in INIT or running. **Settings > About** has **Check for updates** and the update options. On a Mac, until the Mac version is signed by Apple, Kinetic tells you about the new version and you install it from the new DMG the same way: see [Updates on a Mac](settings.md#updates-on-a-mac).

To build and deploy code from Kinetic you also need what Android Studio needs: a **JDK 17** (Kinetic finds Adoptium, Microsoft, and Android Studio JDKs by itself) and the **Android SDK platform tools** (`adb`). If Android Studio already builds your project on this laptop, you have both.

To run Kinetic from its source code instead:

```powershell
cd Kinetic-Dashboard/app
npm install
npm run dev
```

### In a web browser

Teams use the desktop app. Kinetic also has a browser version for people who work on its source code: run `npm run web` in the `app` folder, and open the address it prints. There is no website for it. Open it on the same computer: the robot refuses the page at any address other than `http://localhost` or `127.0.0.1`, such as from a tablet. A browser cannot read your project folder, use a USB cable, or build code, so **Code & Deploy**, **Code Editor**, and **Help** need the desktop app. Where these guides say "in a browser", they mean this version.

## 2. Put the Kinetic library in your robot code (once)

Kinetic talks to a small server that runs inside the Robot Controller app. If your code does not have it yet, follow [Put Kinetic in your robot code](robot-setup.md) or click **Install Kinetic into this project** on the **Code & Deploy** page. Then build once while the laptop still has internet, because the first build downloads parts and the robot's Wi-Fi has no internet. You install that build on the robot in the next step.

No robot code yet? On **Code & Deploy**, open the **Template** tab and choose **New project…**. It makes a complete FTC project with Kinetic already in it (see [Start a new robot project](code-deploy.md#start-a-new-robot-project)), and its `docs/START_HERE.md` leads you step by step to a robot that drives and runs an autonomous.

The quick install is for **Android Studio** projects (a folder with `gradlew`, `TeamCode`, and `FtcRobotController`). If your team writes OnBot Java or Blocks, read [OnBot Java and Blocks](robot-setup.md#onbot-java-and-blocks) first. You can also skip this step and look around first: see [Without the Kinetic library](#without-the-kinetic-library) for what works before the library is on the robot.

Kinetic does not need any particular hardware or code style. A Limelight, a shooter, Pedro Pathing, Road Runner, or a constants class are all optional: the pages and cards for them simply stay empty until your code sends something.

## 3. Connect

1. Turn the robot on and wait for the Control Hub's Wi-Fi.
2. Join the robot's Wi-Fi network on the laptop (the same network the Driver Station uses). A new Control Hub's network name starts with **FTC-**, and its password is `password`. If your team changed them, **Program & Manage** in the Driver Station's menu shows both.
3. The first time, install your build: on **Code & Deploy**, open **Deploy** and press **Install last build**. A USB cable to the Control Hub works too, without joining its Wi-Fi.
4. Kinetic connects to `192.168.43.1` by itself, on port 5810 (or 5812, which the robot uses when 5810 is taken or NextFTC needs it); the dot in the connection bar (the row under Kinetic's title bar) turns **green** with the latency in ms beside the robot's name, and the status bar at the bottom of the window reads **Robot: connected (192.168.43.1)**.

| Robot controller | Address |
|---|---|
| Control Hub | `192.168.43.1` (the default) |
| Android phone robot controller | `192.168.49.1` |
| Kinetic simulator on this laptop | `localhost` |

To use another address, click the address box in the connection bar, type the address (or pick one from the ▾ list), and press **Enter**. What you type replaces the old address, and Kinetic says so when it cannot be an address. You can also choose one under **Robot > Connect to**, or a preset in **Settings > Network**.

If the dot stays amber and the status bar changes to **Robot: can't reach 192.168.43.1**, see [Troubleshooting](troubleshooting.md#kinetic-does-not-connect). The most common reason is that the code on the robot does not include the Kinetic library yet: the Robot Controller console (`http://192.168.43.1:8080`) answers, but Kinetic's port (5810, or 5812) does not.

## 4. Look around

From top to bottom, the window has:

| Part | What it is |
|---|---|
| **Title bar** (the top row of the window) | Kinetic's title bar: the menus, the name of the page, layout, and robot in the middle, **Add card** (on the Dashboard) and **Settings**, and the window buttons. See [Kinetic's title bar](#kinetics-title-bar). |
| **Side menu** (left) | The pages below, in the groups **Drive**, **Robot**, **Autos & Field**, **Code**, and **App**. The button at its bottom collapses it to icons (or **View > Collapse the side menu**). |
| **Connection bar** | The robot address, **Connect** or **Disconnect**, the robot's name and the latency, the OpMode and its state, a red **STOP** button while an OpMode may be running, the battery, the alliance chip (**Red** or **Blue**: one alliance for the Field cards, Practice, Shooter, and the robot; a solid outline means that it is set on the robot, and a dashed one that it is not, so click it to set it; locked while an OpMode runs, with a lock beside it where the bar has room, and always in its tooltip), and the mode button (it switches between the dark and light modes). In a narrow window, details move into **Robot details** (the **⋯** button); **STOP** and the alliance always stay. |
| **Page** | The page you opened. |
| **Status bar** (bottom) | The connection, your team number (**Team 12345**, once you set it in **Settings > Network**), an update chip when a new version is ready, and the app version, on every page. The connection bar above shows the robot, its OpMode, the latency, and the battery, so the status bar does not repeat them. While Kinetic has latched a fault (such as **Possible brownout**), a fault chip shows it; click it to open the Hubs card (see [Faults and the status bar](hardware.md#faults-and-the-status-bar)). |

| Page | What it is for |
|---|---|
| **Dashboard** | Tabs of cards: graphs, green/red indicators, the field, the camera, the match timer. Drag a card by its title bar, resize it from any edge, and add more from the side panel. It switches tabs by itself between Setup, Autonomous, TeleOp, and Testing. See [Dashboard and cards](dashboard.md). |
| **OpMode Control** | Choose an OpMode, then INIT, START, and STOP from the laptop; see the telemetry in large type; drive with a laptop gamepad. |
| **Controllers** | Test controllers and label what each button does: a button checklist, a stick drift check, and a printable controller sheet. See [Controllers](controllers.md). |
| **Practice Match** | A practice match against the clock, with scoring from your season rules. See [Practice Match](practice-match.md). |
| **Hardware** | Robot health (each hub's voltage, current, and temperature, the laptop link and power, and the loop time), every configured device, a name check, live readings, and the Device Tester. See [Hardware](hardware.md). |
| **Test Day** | Work through a checklist with live values, notes, and a report. |
| **Tunables** | Change constants while the robot runs; write them back into your code. |
| **Mechanisms** | Set up, check, and tune a lift, arm, turret, flywheel, roller, or servo, step by step. See [Mechanisms](mechanisms.md). |
| **Drive Tuning** | Measure your drivetrain and tune its constants, step by step, for your drive library, then write them into your code. See [Drive Tuning](drive-tuning.md). |
| **Shooter & Vision** | For robots with a camera or a shooter: the camera and aim readout, shot table, flywheel tuning, and trajectory. It is in the menu only when your robot has one of them (see [Shooter & Vision](shooter-vision.md#when-the-page-appears)). |
| **Vision** | For robots with a camera: the cameras, the Limelight's pipelines, detections, and vision tools. See [Vision](vision.md#the-vision-page). |
| **Autos & Field** | Pick a route, run the auto, and watch the robot on the field. |
| **Auto Builder** | Draw paths on the field and chain them into autos; send them to the robot without a redeploy. See [Auto Builder](auto-builder.md). |
| **3D Field** | The field, the robot, and its routes in 3D, live, from the simulator, or from a recording; import the robot's CAD model and measure points on it that your code reads. See [3D Field](field-3d.md). |
| **Code Editor** | Edit your robot code in Kinetic: Java with suggestions and wavy error lines, a compile Check, Markdown as a document (and PDF), and images. See [Code Editor](code-editor.md). |
| **Code & Deploy** | Get code (GitHub, a folder, or the robot), switch branches or test an older commit, build, and deploy (Android Studio projects). See [Code & Deploy](code-deploy.md). |
| **Robot Web Apps** | The robot's own web pages inside Kinetic: the Robot Controller console, and FTC Dashboard, Panels, the Pedro Pathing tuner, or the Limelight UI if your robot uses them. |
| **Logs & Recordings** | The Kinetic log and the robot's own logs (over Wi-Fi or a USB cable); record a session and replay it later. See [Logs & Recordings](logs-replay.md). |
| **Help** | These guides. |
| **Settings** | Your team number, the robot address, the mode and theme colors, layouts, the project folder, and shortcuts. See [Settings](settings.md). |

### Kinetic's title bar

The top row of the window is Kinetic's own title bar. It is the same on every page:

| Menu | What is in it |
|---|---|
| **File** | **Manage layouts…**, **Settings…** (Ctrl+,), and **Exit** (Alt+F4; on a Mac, **Quit Kinetic**, Command+Q). |
| **Edit** | **Undo**, **Redo**, **Cut**, **Copy**, **Paste**, and **Select all** while you are typing in a text box, and a page's own editing items. The menu shows only when it has one of these. |
| **View** | **Mode** (**Dark mode** or **Light mode**), **Theme colors…**, **UI scale** (Ctrl+0 for 100%), **Collapse the side menu**, **Full screen** (F11, or Control+Command+F on a Mac), and **Fit beside the Driver Station**. |
| **Robot** | **Connect** or **Disconnect**, **Connect to** (the Control Hub, a phone Robot Controller, or the simulator on this laptop), **Stop the OpMode** (Esc), **Start recording** or **Stop recording**, **Competition mode** (turns it on), **Robot Web Apps**, and **Hardware**. |
| **Help** | **Kinetic help** (F1, the home page of these guides), **Getting started**, **Keyboard shortcuts**, **Check for updates**, and **About Kinetic**. |

Some pages add their own items at the top of a menu, under the page's name. The Dashboard adds its layout, editing, and view items; see [Menus](dashboard.md#menus).

The keyboard works too: Alt or F10 opens the menus (Alt+F, Alt+E, Alt+V, Alt+R, and Alt+H open each one), Ctrl+, opens Settings, F1 opens Help, F11 switches to full screen, and Ctrl+= / Ctrl+- / Ctrl+0 make everything bigger, smaller, or 100%. On a Mac, F10 opens the menus (Option does not), Control+Command+F turns full screen on or off, and Command replaces Ctrl. In a narrow window the menus fold into one **Menu** button.

Drag the title bar to move the window; Snap Layouts and the window buttons work as usual. To use the standard Windows title bar instead, turn on **Use the Windows title bar** in **Settings > Appearance > Window** and restart Kinetic. On a Mac, Kinetic's title bar has the macOS window buttons at its left end; **Use the macOS title bar** (same place) shows the standard macOS title bar above Kinetic's menus after a restart. On Linux, and with a Windows high-contrast theme, Kinetic always uses the system title bar.

### Your first card

1. Open the **Dashboard** and pick a tab (or press **+** in the tab strip to add one).
2. Click **Add card** (or press **A**). The **Cards** tab of the side panel opens.
3. Drag a card, for example **Number**, onto the grid, or click it. Its settings open: pick the robot value (topic) to show and click **Save**.
4. Move the card by dragging its title bar, and resize it by dragging any edge or corner.

Faster: open the **Topics** tab (press **T**) and drag a robot value straight onto the grid. When you are done arranging, click **Lock layout** (or press **L**) so nothing moves by accident.

A card can name a topic your robot does not send, for example a card from a layout another team shared. Such a card says so (**"AtSpeed" isn't sent yet**, then after an OpMode has run **No At speed from the robot yet** on a card titled **At speed**) instead of showing a made-up value. Click **Choose topic** on it to point it at one of your own values, or delete the card. See [Empty and waiting cards](widgets.md#empty-and-waiting-cards).

## 5. Try it without a robot

The simulator plays a demo shooter robot for the 2026-27 BIOBUZZ season, so almost every page has something to show. It has that robot's OpModes, telemetry, a flywheel and shot table, a moving robot with its planned autonomous route on the BIOBUZZ field, a fake Limelight that reports the goal's AprilTags that its camera would see from where the robot is, the `DemoConstants` tunables, and a hardware list.

In the desktop app, press **Start the simulator**: on the setup card that a new install shows on the **Dashboard** (**I have no robot**), on the **Robot status** card while no robot is connected (once the setup card is closed), or in **Settings > Network**. Kinetic starts it, connects to it, and shows its values. Then open **OpMode Control**, pick an OpMode, and press **INIT** and **START**.

- It runs on this laptop only: other computers on the network cannot reach it.
- **Stop the simulator**, in **Settings > Network** or on the setup card, ends it and brings your robot address back. Quitting Kinetic ends it too.
- It needs Java 8 or newer, preferably 17 (what FTC builds with). Android Studio includes one, and Kinetic finds it. With no Java, Kinetic says so and links to the download.
- It uses port 5810, or 5812 when 5810 is taken.
- If you connect to another address while it runs, **Connect to the simulator**, in **Settings > Network** or on the setup card, brings you back.
- It cannot run the tests of **Drive Tuning** and **Mechanisms**. For those, run it from the source code, as below, and add `--profile drive` or `--profile mechanisms` to the command.

To run it with other options, use Kinetic's source code: on the [latest release](https://github.com/XrxcGH/Kinetic-Dashboard/releases/latest), download **Source code (zip)** and unzip it (or clone the repository). On Windows, open PowerShell in its `robot/sim` folder and run:

```powershell
powershell -ExecutionPolicy Bypass -File run-sim.ps1
```

`-ExecutionPolicy Bypass` applies to this one command only. Without it, Windows may refuse to run a downloaded script.

On a Mac or Linux, open Terminal in the same folder and run:

```sh
sh run-sim.sh
```

Then choose **Robot > Connect to > Simulator on this laptop**, or type `localhost` in the address box and press **Enter**. This way needs a JDK, because it builds the simulator first. It prints the one it uses, and with no JDK it stops and says what to install.

Your robot does not need any of the demo's parts. Kinetic does not expect a particular constants class, a shooter, a Limelight, Pedro Pathing, or the demo's topic names. For one real team's integration, see [Example: team 38063's robot](examples/team-38063.md).

## Without the Kinetic library

You can install the app and use parts of it before the library is in your robot code, or if your team cannot add it (see [OnBot Java and Blocks](robot-setup.md#onbot-java-and-blocks)). The connection bar says that Kinetic can't reach the robot, because nothing on it answers on port 5810 or 5812 (press **Stop trying** to stop); everything else that does not need live robot data still works.

**Works without the library:**

- **Robot Web Apps**: the Robot Controller console (configuration, logs, OnBot Java, and Blocks), FTC Dashboard and Panels if your code uses them, and the Limelight UI with the Limelight plugged into the laptop.
- **Code & Deploy** for an Android Studio project: get code from GitHub or a folder, build with the right JDK, and deploy over Wi-Fi or USB. Installing the library is one button there.
- **Code Editor**: edit the project's Java and Markdown files, with suggestions, error checks, and a compile Check.
- **Test Day**: run a checklist, mark steps, add notes and fill-ins, and export the report (without live values, captures, or OpMode buttons).
- **Logs & Recordings**: replay and export recordings made earlier, and read the robot's log files over a USB cable (desktop app).
- **Dashboard** layouts: arrange tabs and cards, and save and load layout files.
- **Controllers** with the **This laptop** source: test a controller plugged into the laptop, label its buttons, and export the controller sheet.
- **Auto Builder**: draw paths and autos, save them in your project folder, and export them as PNG images.
- **3D Field**: import the robot's CAD model, place and export points of interest, play `.wpilog` files and recordings in 3D, and run your project's simulator (desktop app).
- **Help** and **Settings**.

**Needs the library on the robot:**

- Live telemetry, graphs, the field, the camera, and every other card that shows robot values.
- INIT, START, and STOP from the laptop, the match timer following the OpMode, automatic tab switching, and the laptop gamepad.
- The **Robot** source of the Controllers page (the Driver Station's controllers as the robot gets them) and labels declared in robot code.
- Tunables, the hardware list and name check, the hardware monitor, robot health, the Device Tester, and Drive Tuning.
- Recording new sessions, the robot log over Wi-Fi, and the **Robot** tab of the **Project** card on **Code & Deploy** (the code that is deployed).

If your code already uses **FTC Dashboard** (for example with Road Runner) or **Panels**, they keep working next to Kinetic, with or without the library: open them on **Robot Web Apps**.

## At competitions

Kinetic is for practice, test days, and the pit. During matches, the FTC rules allow only the Driver Station on the robot's network, and they prohibit third-party telemetry tools like Kinetic. Controllers must be plugged into the Driver Station with a cable during matches, too. [Match rules](controllers.md#match-rules) has what each rule says, with its number, and the manual version it comes from; read the current [Competition Manual](https://ftc-resources.firstinspires.org/ftc/game/manual) before every event.

**Before the event:**

1. Check the tuned values saved on the robot: they still apply in competition mode. On the **Tunables** page, filter **Saved on robot**, write the ones you keep into your code (**Write to code**, then deploy), and **Revert** the rest. (INIT of **Kinetic Competition Mode** also lists them.)
2. Turn on **competition mode** on the robot. The simplest way: on the Driver Station, INIT the OpMode **Kinetic Competition Mode** (group "Kinetic"), read the state it shows, and press START. Kinetic's server then stays off, even across restarts, until you run the same OpMode again. With it off, every Kinetic call in your code does nothing, and your OpModes run exactly as before. Other ways: the flag file `/sdcard/FIRST/kinetic.competition` (`adb shell touch /sdcard/FIRST/kinetic.competition`), or `Kinetic.competitionMode(true)` in your code. See [Competition mode](robot-api.md#competition-mode).
   You can also do this from the laptop: while Kinetic is connected, turn on **Competition mode** in **Settings > Network** (or with **Robot > Competition mode**). Kinetic tells the robot to turn its server off, then disconnects.
3. Turn on **Competition mode** in Kinetic too (**Settings > Network**), on every laptop the team brings. While it is on, Kinetic does not connect to the robot or open its web pages, and a banner under the connection bar says so. Replays of recordings still work.
4. If your code also uses FTC Dashboard, Panels, or NextFTC, turn them off or check them too: see [Before an event](integrations.md#before-an-event). Kinetic's competition mode does not turn other tools off.
5. Keep the laptop off the robot's Wi-Fi network during matches. Use the Driver Station for everything on the field.

**In the pit**, use Kinetic only where the event allows the robot's Wi-Fi to be on, and follow the field technical advisor (FTA) and the event staff. Kinetic connects only over the robot's Wi-Fi network, to the robot's port 5810 (or 5812). While competition mode is on in the app, or after the robot said it is in competition mode, the connection bar reads **Off: competition mode**. That is expected. **Turn off** on the banner turns the app setting off and connects again; the robot's server stays off until you run **Kinetic Competition Mode** again.

**After a match**, Kinetic's log lines are still in the robot's log file (`robotControllerLog.txt`). To use Kinetic again after the event, run **Kinetic Competition Mode** once more (or delete the flag file): the server starts again by itself.

## Keyboard shortcuts

On every page: Alt or F10 opens the menus of Kinetic's title bar, Ctrl+, opens Settings, F1 opens Help, F11 switches to full screen, and Ctrl+= / Ctrl+- / Ctrl+0 change the UI scale. On a Mac, F10 opens the menus (Option does not), Control+Command+F turns full screen on or off, and Command replaces Ctrl. **Esc** stops the running OpMode on every page (see [OpMode Control](opmode-control.md)). Some pages have their own keys: **P**, **F**, and **S** on the Test Day page pass, fail, or skip the selected step; and the **Code Editor** has its own (see [Shortcuts](code-editor.md#shortcuts)). On the Dashboard, press **?** for the full list (it is also in **Settings > Shortcuts**); the dashboard keys are in [Keyboard shortcuts](dashboard.md#keyboard-shortcuts).
