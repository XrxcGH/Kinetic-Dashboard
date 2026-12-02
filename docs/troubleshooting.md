# Troubleshooting

## Kinetic does not connect

| Check | How |
|---|---|
| The laptop is on the **robot's** Wi-Fi | Windows Wi-Fi menu. The Driver Station's network name is the same one. |
| The address is right | `192.168.43.1` for a Control Hub, `192.168.49.1` for a phone robot controller, `localhost` for the simulator. |
| The robot app runs Kinetic | The deployed code must include the Kinetic library (see [Put Kinetic in your robot code](robot-setup.md)). Open `http://192.168.43.1:5810/` in a browser: it says Kinetic is running. If `http://192.168.43.1:8080` (the RC console) opens but `:5810` does not, the robot is reachable and the library is not installed: install it and deploy, or see [Without the Kinetic library](getting-started.md#without-the-kinetic-library). Kinetic notices this by itself after about 20 seconds and shows **! No Kinetic library on the robot** in the connection bar (the row under Kinetic's title bar); click it for the setup guide. |
| Your team uses OnBot Java or Blocks only | The library has to be built into the Robot Controller app once from Android Studio: see [OnBot Java and Blocks](robot-setup.md#onbot-java-and-blocks). |
| A VPN or a second network is not in the way | Turn off VPNs; unplug Ethernet if the laptop prefers it over Wi-Fi. |
| Competition mode is off | With competition mode on in the app (**Settings → Network**), Kinetic does not try to connect: a banner says so and the connection bar reads **Off: competition mode**. Click **Turn off** on the banner. With [competition mode](#kinetic-is-off-competition-mode) on the robot, the robot never opens port 5810, so Kinetic cannot connect. |

Kinetic reconnects by itself every 1.5 s, so after a robot restart just wait.

## Kinetic is off: competition mode

Competition mode turns the Kinetic server off on the robot, for events (see [At competitions](getting-started.md#at-competitions)). The robot log says "Kinetic competition mode is on (sources: ...)". When the robot tells the app it is turning off, the connection bar reads **Off: competition mode**; otherwise Kinetic shows the robot as disconnected. To use Kinetic again:

| Turned on by | Turn it off |
|---|---|
| The Driver Station OpMode **Kinetic Competition Mode**, or the flag file | Run **Kinetic Competition Mode** again (INIT shows the state and what turned it on; START switches it), or delete the file: `adb shell rm /sdcard/FIRST/kinetic.competition`. |
| `Kinetic.competitionMode(true)` in your code | Remove the call (or call `Kinetic.competitionMode(false)`) and deploy. |

When nothing asks for competition mode any more, the server starts again within about a second; reconnect from the laptop. If competition mode is also on in the app, turn it off first: **Turn off** on the banner, or **Settings → Network → Competition mode**. While it is on, every Kinetic call in your code does nothing and `Kinetic.number`, `chooser`, and the other inputs return their defaults, so an OpMode that reads its settings from the laptop runs with the defaults written in your code.

## At an event

- Turn competition mode on before the event, on the robot and in the app (**Settings → Network**), and keep the laptop off the robot's Wi-Fi during matches: the FTC rules allow only the Driver Station on the robot's network and prohibit third-party telemetry tools (see [Match rules](controllers.md#match-rules)). Kinetic is for practice, test days, and the pit, where the event allows the robot's Wi-Fi. See [At competitions](getting-started.md#at-competitions) for the steps.
- Values saved on the robot from the **Tunables** page still apply in competition mode. Write them into your code or revert them before the event (see [Values saved on the robot](#values-saved-on-the-robot)).
- To look at a match afterward, read the robot log (`robotControllerLog.txt`): Kinetic's log lines are written there in competition mode too.

## The OpMode does not start from Kinetic

- The Driver Station must be connected to the robot. It stays the emergency stop.
- An OpMode must be INIT before START. The Drive Station page only enables START after INIT.
- A crash in the OpMode's `init()` shows on the Driver Station and in **Logs & Recordings**.

## A tuned value does nothing

- Read-only (gray) fields are `static final`; remove `final` in the code to make them tunable (see [Tuning](tuning.md)).
- Many values are read once at INIT. Stop the OpMode and INIT it again.
- A value copied into another `static final` field at startup (for example `TIME = timeFor(POWER)`) does not follow later changes to the original.

## The build fails

| Message | Fix |
|---|---|
| `Unsupported class file major version` or `jlink` errors | Choose **JDK 17** in the JDK list. |
| `Could not resolve ...` / `offline mode` | A dependency was never downloaded. Build once with internet (turn **Offline** off). |
| `SDK location not found` | Install the Android SDK (Android Studio does this) or set `sdk.dir` in `local.properties`. |
| A Java error in `com/kinetic/...` | The library did not compile with your FTC SDK. It is tested with SDK 12.0: update the SDK (see [Put Kinetic in your robot code](robot-setup.md)) or report the error with your SDK version. |
| Any other Java error | It is in your code: the console shows the file and line. |

## The deploy fails

| Message | Fix |
|---|---|
| `no devices/emulators found` | Click **Connect** for Wi-Fi, or check the USB cable (some cables only charge). |
| `INSTALL_FAILED_UPDATE_INCOMPATIBLE` | The robot has the app signed by another computer. Uninstall it from the robot first (REV Hardware Client) or use the same computer's debug keystore. |
| `failed to connect to 192.168.43.1:5555` | Join the robot's Wi-Fi first; wait until the Driver Station connects. |

## No camera image

- **Limelight 3A**: it must be plugged into the Control Hub (the blue USB 3 port), show a green light, and be in the **active hardware configuration**: Kinetic adds the Limelight camera only then (check the **Hardware** page). Kinetic shows the stream through the robot (`/camera/limelight`). If the Limelight UI does not open on **Robot Web Apps**, try the direct address with the Limelight plugged into the laptop's USB instead.
- **USB webcam** (VisionPortal or the AprilTag processor): Kinetic cannot show its image yet. Send what it detects as topics, and see the image in the Driver Station's camera preview or FTC Dashboard. See [Cameras](robot-api.md#cameras).
- **Another MJPEG camera**: register it with `Kinetic.camera("Name", url)`, and if it is not the robot's first camera, set the Camera widget's source to a custom URL. See [Cameras](robot-api.md#cameras).
- **No camera**: nothing to fix. Delete the Camera card if you do not need it.

## A widget says a topic isn't published

The robot is connected, but its code does not send the topic that card shows (or sends it only while a certain OpMode runs). Run that OpMode first. If the message stays, click **Choose topic** on the card and pick one of your robot's topics, or delete the card. See [Empty and waiting widgets](widgets.md#empty-and-waiting-widgets).

A card on the default tabs (Setup, Autonomous, TeleOp, and Testing) looks for its data by role instead, and says the value isn't sent yet. Click **Show me how** on it for the few lines of robot code that send that value, or **Choose topic** in that dialog when your robot sends it under another name. See [How the default tabs find your data](robot-api.md#how-the-default-tabs-find-your-data).

## Controllers

Problems on the [Controllers](controllers.md) page:

| Problem | What to do |
|---|---|
| **This laptop** shows no controller | Press any button: browsers hide a controller until one of its buttons is pressed. Check the cable (some only charge). Click Kinetic's window: the browser stops reading controllers while Kinetic is in the background (the card says **Paused**). |
| The same controller shows up twice | Steam, DS4Windows, and similar tools may add a copied controller. Close them, or pick the right one in **Controllers on this laptop**. |
| A Logitech F310 has the wrong buttons, or the D-pad and the left stick are swapped | Set the switch on the back to **X** (Kinetic warns when it is in D mode), and press the **Mode** button once if the D-pad and the left stick are swapped. |
| A controller shows **Non-standard mapping** | The browser does not know its layout, so names may be wrong. Pick the **Controller type** by hand and check each button with **Test**. |
| A stick moves by itself, or the robot creeps | Run **Check drift** in the card's **Test** panel. It suggests a deadzone for your code, or says to replace the controller. |
| A Bluetooth controller works here | That is fine for bench tests, but during a match controllers must be plugged in with a cable. See [Match rules](controllers.md#match-rules). |
| **No controller assigned on the Driver Station** | Press **Start + A** on the controller for gamepad 1, or **Start + B** for gamepad 2. On PlayStation controllers it is usually **Options + Cross** or **Options + Circle**. |
| **Choose or INIT an OpMode on the Driver Station to read its gamepads** | Select or INIT an OpMode on the Driver Station: the robot reads the gamepads of the active OpMode. |
| **Robot does not report gamepads** | The robot's Kinetic library is older than the app: update it on **Code & Deploy** (or **Settings > About**), build, and deploy. Until then, use **This laptop**. |
| A button is labeled "X" but the PlayStation controller's X does something else | Kinetic follows the SDK: `x` is **Square**, and **Cross** is `a`. |
| **Save to project…** is grayed out | It needs the desktop app and a project folder (set it on the **Code & Deploy** page). |

## The title bar or window buttons look wrong

Kinetic draws its own title bar (the top row of the window) with the Windows window buttons at its right end. If the window buttons are missing or drawn over the menus, the window will not drag, or Snap Layouts does not open, turn on **Use the Windows title bar** in **Settings → Appearance → Window** and click **Restart now**. Kinetic then uses the standard Windows frame, and its menus sit in their own row under it. While a Windows high-contrast theme is on, Kinetic uses the Windows title bar by itself. See [Window](settings.md#window).

## Kinetic does not fit beside the Driver Station

**Fit beside the Driver Station** (**Settings → Appearance → Window**) only leaves space for the FTC Driver Station: it never moves the other window, so drag that window into the space yourself. Kinetic fits itself each time it starts, and **View → Fit beside the Driver Station** (or **Fit now** in Settings) fits it again after you change the screen or the side. If the space is too small or too large, change **Space to leave** (200 to 1200 px). It needs the Kinetic desktop app.

## The robot is drawn off the field, shifted, or turned

Kinetic is reading your poses in the wrong field frame. Without a frame named in the code, it assumes Pedro (0 to 144 in, origin in a corner). For Road Runner, OTOS, and other FTC-frame poses (origin at the field center), add `Kinetic.setFieldFrame("ftc")` to your code, or set **Settings → Project → Field and robot → Field frame** to **FTC field frame**. A robot outline of the wrong size: `Kinetic.setRobotSize(widthIn, lengthIn)`, or the robot size in the same card. See [Field frames](robot-api.md#field-frames).

## Values saved on the robot

The Driver Station shows a line at INIT when values saved on the robot differ from the code. Open **Tunables**, filter **Saved on robot**, and either **Write to code** and deploy, or **Revert** them.
