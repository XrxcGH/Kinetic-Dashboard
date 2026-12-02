# Getting started

## 1. Install the app

Download the installer, **Kinetic-x.y.z-setup.exe**, from the [latest release](https://github.com/XrxcGH/Kinetic-Dashboard/releases/latest) and run it. Kinetic needs nothing else to show the robot: no Android Studio, no internet. Windows SmartScreen may warn about an unrecognized app the first time, because the installer is not code-signed yet: choose **More info**, then **Run anyway**.

After that, Kinetic keeps itself up to date. When a new version is published, it downloads in the background (a small progress chip appears in the status bar) and Kinetic asks you to **Restart and update**. Choose **Later** and it installs the next time you quit Kinetic. It never asks while a robot OpMode is in INIT or running. **Settings > About** has **Check for updates** and the update options.

To build and deploy code from Kinetic you also need what Android Studio needs: a **JDK 17** (Kinetic finds Adoptium, Microsoft, and Android Studio JDKs by itself) and the **Android SDK platform tools** (`adb`). If Android Studio already builds your project on this laptop, you have both.

To run Kinetic from its source code instead:

```powershell
cd Kinetic-Dashboard/app
npm install
npm run dev
```

## 2. Put the Kinetic library in your robot code (once)

Kinetic talks to a small server that runs inside the Robot Controller app. If your code does not have it yet, follow [Put Kinetic in your robot code](robot-setup.md) or click **Install Kinetic into this project** on the **Code & Deploy** page. Then build and deploy once.

The quick install is for **Android Studio** projects (a folder with `gradlew`, `TeamCode`, and `FtcRobotController`). If your team writes OnBot Java or Blocks, read [OnBot Java and Blocks](robot-setup.md#onbot-java-and-blocks) first. You can also skip this step and look around first: see [Without the Kinetic library](#without-the-kinetic-library) for what works before the library is on the robot.

Kinetic does not need any particular hardware or code style. A Limelight, a shooter, Pedro Pathing, Road Runner, or a constants class are all optional: the pages and widgets for them simply stay empty until your code sends something.

## 3. Connect

1. Turn the robot on and wait for the Control Hub's Wi-Fi.
2. Join the robot's Wi-Fi network on the laptop (the same network the Driver Station uses).
3. Open Kinetic. It connects to `192.168.43.1` by itself; the dot in the top bar turns **green**, and the status bar at the bottom of the window reads **Robot: connected (192.168.43.1)** with the latency in ms.

| Robot controller | Address |
|---|---|
| Control Hub | `192.168.43.1` (the default) |
| Android phone robot controller | `192.168.49.1` |
| Kinetic simulator on this laptop | `localhost` |

To use another address, type it in the address box in the top bar (or pick one from its ▾ list) and press **Enter**, or choose a preset in **Settings → Network**.

If the dot stays red and the status bar reads **Robot: disconnected**, see [Troubleshooting](troubleshooting.md#kinetic-does-not-connect). The most common reason is that the code on the robot does not include the Kinetic library yet: the Robot Controller console (`http://192.168.43.1:8080`) answers, but Kinetic's port (5810) does not.

## 4. Look around

| Page | What it is for |
|---|---|
| **Dashboard** | Tabs of widget cards: graphs, green/red indicators, the field, the camera, the match timer. Drag a card by its title bar, resize it from any edge, and add more from the side panel. It switches tabs by itself between Setup, Autonomous, TeleOp, and Testing. See [Dashboard and widgets](dashboard.md). |
| **Drive Station** | Choose an OpMode, then INIT, START, and STOP from the laptop; see the telemetry in large type; drive with a laptop gamepad. |
| **Test Day** | Run your markdown checklist with live values, notes, and a report. |
| **Hardware** | Every configured device, a name check, live readings, and a device tester. |
| **Tunables** | Change constants while the robot runs; write them back into your code. |
| **Shooter & Vision** | For robots with a camera or a shooter: the camera and aim readout, shot table, flywheel tuning, and trajectory. It is in the menu only when your robot has one of them (see [Shooter and vision](shooter-vision.md#when-the-page-appears)). |
| **Autos & Field** | Pick and run autonomous routes; watch the robot on the field. |
| **Code & Deploy** | Get code (GitHub, a folder, or the robot), build, and deploy (Android Studio projects). |
| **Robot Web Apps** | The robot's own web pages inside Kinetic: the RC console, and FTC Dashboard, Panels, the Pedro Pathing tuner, or the Limelight UI if your robot uses them. |
| **Logs & Recordings** | Robot logs; record a session and replay it later. |
| **Help** | These guides. |
| **Settings** | The robot address, the theme and team color, layouts, the project folder, and shortcuts. See [Settings](settings.md). |

The top bar has the robot address, **Connect** or **Disconnect**, the OpMode and its state, a red **STOP** button while an OpMode runs, the battery, and the theme button (Ink, dark, or Paper, light). The status bar at the bottom shows the connection, the robot and its OpMode, the latency, the battery, and the app version on every page.

### Your first widget

1. Open the **Dashboard** and pick a tab (or press **+** in the tab strip to add one).
2. Click **Add widget** (or press **A**). The **Widgets** tab of the side panel opens.
3. Drag a card, for example **Number**, onto the grid, or click it. Its settings open: pick the robot value (topic) to show and click **Save**.
4. Move the card by dragging its title bar, and resize it by dragging any edge or corner.

Faster: open the **Topics** tab (press **T**) and drag a robot value straight onto the grid. When you are done arranging, click **Lock layout** (or press **L**) so nothing moves by accident.

A card can name a topic your robot does not send, for example a card from a layout another team shared. Such a card says so (for example **AtSpeed isn't published yet** for `Shooter/AtSpeed`) instead of showing a made-up value. Click **Choose topic** on it to point it at one of your own values, or delete the card. See [Empty and waiting widgets](widgets.md#empty-and-waiting-widgets).

## 5. Try it without a robot

The simulator is a demo: it plays **team 38063's 2026-27 BIOBUZZ robot**, so every page has something to show. It has that robot's OpModes, telemetry, a flywheel and shot table, a moving robot with its planned autonomous route on the BIOBUZZ field, a fake Limelight that sees AprilTags only when facing the goal, the `BioBuzzConstants` tunables, and a hardware list.

```powershell
cd Kinetic-Dashboard/robot/sim
./run-sim.ps1
```

Then type `localhost` in the address box and press **Enter**. The simulator needs a JDK, preferably 17 (what FTC builds with). It looks in `JAVA_HOME`, your `PATH`, and the usual install folders (Eclipse Temurin, Microsoft, Azul Zulu, Amazon Corretto, Oracle, and the JDK inside Android Studio), prefers 17 and then 21, and prints the one it uses. With no JDK it stops and says what to install.

Your robot does not need any of the demo's parts. Kinetic does not expect a class named `BioBuzzConstants`, a shooter, a Limelight, Pedro Pathing, or the BIOBUZZ topic names: they are one team's code. [Team 38063's robot](examples/team-38063.md) shows what that team added, as a worked example.

## Without the Kinetic library

You can install the app and use parts of it before the library is in your robot code, or if your team cannot add it (see [OnBot Java and Blocks](robot-setup.md#onbot-java-and-blocks)). The connection dot stays red because nothing on the robot answers on port 5810; everything else that does not need live robot data still works.

**Works without the library:**

- **Robot Web Apps**: the RC console (configuration, logs, OnBot Java, and Blocks), FTC Dashboard and Panels if your code uses them, and the Limelight UI with the Limelight plugged into the laptop.
- **Code & Deploy** for an Android Studio project: get code from GitHub or a folder, build with the right JDK, and deploy over Wi-Fi or USB. Installing the library is one button there.
- **Test Day**: run a checklist, mark steps, add notes and fill-ins, and export the report (without live values, captures, or OpMode buttons).
- **Logs & Recordings**: replay and export recordings made earlier.
- **Dashboard** layouts: arrange tabs and cards, and save and load layout files.
- **Help** and **Settings**.

**Needs the library on the robot:**

- Live telemetry, graphs, the field, the camera, and every other widget that shows robot values.
- INIT, START, and STOP from the laptop, the match timer following the OpMode, automatic tab switching, and the laptop gamepad.
- Tunables, the hardware list and name check, the hardware monitor, and the device tester.
- Recording new sessions, the robot log, and **From the robot** (the code that is deployed).

If your code already uses **FTC Dashboard** (for example with Road Runner) or **Panels**, they keep working next to Kinetic, with or without the library: open them on **Robot Web Apps**.

## At competitions

Kinetic is for practice, test days, and the pit. During matches, the FTC rules allow only the Driver Station on the robot's network, and they prohibit third-party telemetry tools like Kinetic. In short:

| Rule | What it says |
|---|---|
| **R704 B** | Only the Robot Controller and the Driver Station may communicate over the Robot Controller's Wi-Fi network. No other device may try to connect to it, interfere with it, or change it. |
| **R704 C** | Programming laptops and every other device except the Driver Station must be disconnected from the robot's Wi-Fi network during match play. |
| **R704 D** | Software with access to the robot's Wi-Fi network must limit continuous streaming. Robot control, debugging data, and telemetry may go to and from the robot only through the FTC Driver Station app. Other logging and streaming services from third-party tools (the manual names FTC Dashboard and FTControl Panels) are prohibited, and no continuous video stream is allowed. |
| **R904** | During a match, the only wireless communication to, from, or within the operator console is the connection between the Robot Controller app and the Driver Station app. |

This is a summary of the 2026-2027 Competition Manual (Team Update 11): R704 is in section 12.7 and R904 in section 12.9. The manual's own words decide, and team updates can change them, so read the current [Competition Manual](https://ftc-resources.firstinspires.org/ftc/game/manual) before every event. Section 5.3 (rules E301 and E302) also limits Wi-Fi and Bluetooth in the venue.

**Before the event:**

1. Check the tuned values saved on the robot: they still apply in competition mode. On the **Tunables** page, filter **Saved on robot**, write the ones you keep into your code (**Write to code**, then deploy), and **Revert** the rest. (INIT of **Kinetic Competition Mode** also lists them.)
2. Turn on **competition mode** on the robot. The simplest way: on the Driver Station, INIT the OpMode **Kinetic Competition Mode** (group "Kinetic"), read the state it shows, and press START. Kinetic's server then stays off, even across restarts, until you run the same OpMode again. With it off, every Kinetic call in your code does nothing, and your OpModes run exactly as before. Other ways: the flag file `/sdcard/FIRST/kinetic.competition` (`adb shell touch /sdcard/FIRST/kinetic.competition`), or `Kinetic.competitionMode(true)` in your code. See [Competition mode](robot-api.md#competition-mode).
3. Keep the laptop off the robot's Wi-Fi network during matches. Use the Driver Station for everything on the field.

**In the pit**, use Kinetic only where the event allows the robot's Wi-Fi to be on, and follow the field technical advisor (FTA) and the event staff. Kinetic connects only over the robot's Wi-Fi network: with competition mode on, it shows the robot as disconnected (and may say there is no Kinetic library on the robot, because port 5810 does not answer). That is expected.

**After a match**, Kinetic's log lines are still in the robot's log file (`robotControllerLog.txt`). To use Kinetic again after the event, run **Kinetic Competition Mode** once more (or delete the flag file): the server starts again by itself.

## Keyboard shortcuts

On the Dashboard, press **?** for the full list (it is also in **Settings → Shortcuts**). The most useful ones:

| Keys | Action |
|---|---|
| **Esc** (Drive Station page) | STOP the running OpMode |
| **1** … **9** (or **Ctrl+1** … **Ctrl+9**) | Switch dashboard tab |
| **L** (or **E**) | Lock or unlock the dashboard layout |
| **A** / **T** | Open the Widgets panel / show or hide the Topics panel |
| **Ctrl+Z** / **Ctrl+Y** | Undo / redo the last layout change |
| **Ctrl+S** / **Ctrl+Shift+S** | Save the layout now / save a copy as a JSON file |
| **Ctrl+O** / **Ctrl+D** | Open a layout file / download the layout stored on the robot |
| **P**, **F**, **S** (Test Day page) | Pass, fail, or skip the selected step |
