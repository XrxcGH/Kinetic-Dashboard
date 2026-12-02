# Troubleshooting

## Kinetic does not connect

| Check | How |
|---|---|
| The laptop is on the **robot's** Wi-Fi | Windows Wi-Fi menu. The Driver Station's network name is the same one. |
| The address is right | `192.168.43.1` for a Control Hub, `192.168.49.1` for a phone robot controller, `localhost` for the simulator. |
| The robot app runs Kinetic | The deployed code must include the Kinetic library (see [Put Kinetic in your robot code](robot-setup.md)). Open `http://192.168.43.1:5810/` in a browser: it says Kinetic is running. If `http://192.168.43.1:8080` (the RC console) opens but `:5810` does not, the robot is reachable and the library is not installed: install it and deploy, or see [Without the Kinetic library](getting-started.md#without-the-kinetic-library). Kinetic notices this by itself after about 20 seconds and shows **! No Kinetic library on the robot** in the top bar; click it for the setup guide. |
| Your team uses OnBot Java or Blocks only | The library has to be built into the Robot Controller app once from Android Studio: see [OnBot Java and Blocks](robot-setup.md#onbot-java-and-blocks). |
| A VPN or a second network is not in the way | Turn off VPNs; unplug Ethernet if the laptop prefers it over Wi-Fi. |
| Competition mode is off | With [competition mode](#kinetic-is-off-competition-mode) on, the robot never opens port 5810, so Kinetic cannot connect (and may say there is no Kinetic library). |

Kinetic reconnects by itself every 1.5 s, so after a robot restart just wait.

## Kinetic is off: competition mode

Competition mode turns the Kinetic server off on the robot, for events (see [At competitions](getting-started.md#at-competitions)). The robot log says "Kinetic competition mode is on (sources: ...)", and Kinetic shows the robot as disconnected. To use Kinetic again:

| Turned on by | Turn it off |
|---|---|
| The Driver Station OpMode **Kinetic Competition Mode**, or the flag file | Run **Kinetic Competition Mode** again (INIT shows the state and what turned it on; START switches it), or delete the file: `adb shell rm /sdcard/FIRST/kinetic.competition`. |
| `Kinetic.competitionMode(true)` in your code | Remove the call (or call `Kinetic.competitionMode(false)`) and deploy. |

When nothing asks for competition mode any more, the server starts again within about a second; reconnect from the laptop. While it is on, every Kinetic call in your code does nothing and `Kinetic.number`, `chooser`, and the other inputs return their defaults, so an OpMode that reads its settings from the laptop runs with the defaults written in your code.

## At an event

- Turn competition mode on before the event and keep the laptop off the robot's Wi-Fi during matches: FTC rules R704 and R904 allow only the Driver Station on the robot's network and prohibit third-party telemetry tools. Kinetic is for practice, test days, and the pit, where the event allows the robot's Wi-Fi. See [At competitions](getting-started.md#at-competitions) for the rules and the steps.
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

## The robot is drawn off the field, shifted, or turned

Kinetic is reading your poses in the wrong field frame. Without a frame named in the code, it assumes Pedro (0 to 144 in, origin in a corner). For Road Runner, OTOS, and other FTC-frame poses (origin at the field center), add `Kinetic.setFieldFrame("ftc")` to your code, or set **Settings → Project → Field and robot → Field frame** to **FTC field frame**. A robot outline of the wrong size: `Kinetic.setRobotSize(widthIn, lengthIn)`, or the robot size in the same card. See [Field frames](robot-api.md#field-frames).

## Values saved on the robot

The Driver Station shows a line at INIT when values saved on the robot differ from the code. Open **Tunables**, filter **Saved on robot**, and either **Write to code** and deploy, or **Revert** them.
