# Troubleshooting

## Kinetic does not connect

| Check | How |
|---|---|
| The laptop is on the **robot's** Wi-Fi | Windows Wi-Fi menu. The Driver Station's network name is the same one. The connection message says whether any laptop adapter is on the robot's network. To stay on home Wi-Fi, connect over USB or add a second Wi-Fi adapter (see [Two networks at once](#two-networks-at-once)). |
| Connected over USB | **Settings > Network > Connect over** says how Kinetic reaches the robot. Over USB, see [Kinetic does not connect over USB](#kinetic-does-not-connect-over-usb). |
| The address is right | `192.168.43.1` for a Control Hub, `192.168.49.1` for a phone robot controller, `localhost` for the simulator. |
| The robot app runs Kinetic | The deployed code must include the Kinetic library (see [Put Kinetic in your robot code](robot-setup.md)). Open `http://192.168.43.1:5810/` in a browser, and `http://192.168.43.1:5812/` too (the port Kinetic uses when 5810 is taken; see [Kinetic shows port 5812](#kinetic-shows-port-5812)): one of them says Kinetic is running. If `http://192.168.43.1:8080` (the Robot Controller console) opens but neither `:5810` nor `:5812` does, the robot is reachable and the library is not installed: install it and deploy, or see [Without the Kinetic library](getting-started.md#without-the-kinetic-library). Kinetic notices this by itself after about 20 seconds and shows **! No Kinetic library on the robot** in the connection bar (the row under Kinetic's title bar); click it for the setup guide. |
| Your team uses OnBot Java or Blocks only | The library has to be built into the Robot Controller app once from Android Studio: see [OnBot Java and Blocks](robot-setup.md#onbot-java-and-blocks). |
| The port is right | Kinetic tries port 5810, then 5812, by itself. If you typed a port in the address box (such as `192.168.43.1:5810`) or in **Settings > Network**, it tries only that one: remove the port to go back to automatic. |
| A VPN or a second network is not in the way | Turn off VPNs; unplug Ethernet if the laptop prefers it over Wi-Fi. |
| A firewall does not block Kinetic | Some school laptops have a firewall or security program that blocks new apps. Ask the person who manages the laptop to let Kinetic connect to the robot's address on ports 5810 and 5812. |
| The browser version runs on this computer | The robot accepts the [browser version](getting-started.md#in-a-web-browser) only from a page at `http://localhost` (or `127.0.0.1`). Opened from a tablet or a second laptop at another address, the page says so and cannot connect. Open it on the computer that runs it, or use the desktop app. |
| Competition mode is off | With competition mode on in the app (**Settings > Network**), Kinetic does not try to connect: a banner says so and the connection bar reads **Off: competition mode**. Click **Turn off** on the banner. With [competition mode](#kinetic-is-off-competition-mode) on the robot, the robot never opens its port (5810 or 5812), so Kinetic cannot connect. |

Kinetic reconnects by itself every 1.5 s, so after a robot restart just wait. While it tries, the connection bar says **Connecting…** and the robot pages say **Connecting to the robot**; **Disconnect** stops it. After 8 s without an answer, the bar says that Kinetic can't reach that address, when it last heard from the robot, and what to check first, and the robot pages say **Can't reach the robot**. It keeps trying until you press **Stop trying**.

When a connected robot loses power or drives out of Wi-Fi range, the connection bar says **Not responding** after about 2.5 s without any message, and Dashboard cards mark their values as old. **Hardware**, **Autos & Field**, **3D Field**, **Shooter & Vision**, **Vision**, **Mechanisms**, **Tunables**, **Test Day**, and the **OpMode Control** telemetry say how old their values are in one line, such as **Last values, 0:20 ago**, and show them in gray. An old battery or hub voltage is never rated **Good**: it reads **Not live**, or keeps its warning. The line stays after the connection is lost, until the robot sends values again. One message from a silent robot clears it. Until then, INIT and START, motor and servo commands, tuning tests, and changed values are refused, not kept for later, and a running test, tester run, or laptop gamepad is turned off. **STOP** and **STOP ALL** are still sent. After 6 s Kinetic closes the connection and reconnects as above. If an OpMode was in INIT or running, the connection bar names it until the robot reports again, such as **Unknown, last seen: Drive (running)**: it may still run, so use the Driver Station to stop it.

What you press in those first 2.5 s, before Kinetic knows, can still reach the robot late: the laptop keeps trying to deliver it, also after Kinetic closed the connection, so it can arrive many seconds later. If an INIT or START got no answer, Kinetic sends a STOP right behind it and says **STOP not confirmed**. The OpMode can then start for a moment before it stops, and a run that somebody started on the Driver Station meanwhile stops too. A changed value has no such STOP. The robot ignores one that arrives more than 1.5 s late, unless it only stops something: a switch turned off, or 0 for the speed of a flywheel, a roller, or a wheel, or for a motor power. So give your numbers their units (`ticks/s`, `RPM`, or `power`). The robot still ignores a late 0 for the speed of an arm, a lift, a claw, or another part that moves to a position, for a limit, for a power that holds something, or for a number of an unknown kind, a late choice such as **Off**, a late list of numbers, and a late press of one of your own buttons, because they can also move something. Kinetic then says that the robot ignored the value or did not confirm it. Keep people away from the robot. To stop it, and always before you go near it, press **STOP** on the Driver Station.

## Kinetic does not connect over USB

| Check | How |
|---|---|
| adb is installed | **Settings > Network > USB devices** says where Kinetic looked when it cannot find adb. Install Android Studio and open it once (it installs the platform-tools), or install Google's SDK Platform-Tools and add the folder to `PATH`; on a Mac, `brew install --cask android-platform-tools`. Then press **Refresh**. |
| The robot is listed | **USB devices** lists what adb sees. Nothing listed: try another cable (many USB-C cables only charge) and another USB port, and wait for the Control Hub to finish starting. **Not allowed yet**: a phone Robot Controller asks on its screen to allow USB debugging from this laptop. **Offline**: plug the cable in again. |
| The right device is picked | Automatic uses USB only when exactly one Control Hub is plugged in. With two devices, or a phone Robot Controller, choose **USB cable** and pick the robot. |
| The robot app runs Kinetic | Over USB the same rule holds as on Wi-Fi: the deployed code must include the Kinetic library. The message names the device and the ports Kinetic tried. |
| Another program is not in the way | Kinetic picks free laptop ports, so a simulator or another dashboard on this laptop does not block it. A second Kinetic window, or Android Studio restarting adb, may drop the forwards for a moment: Kinetic sets them up again on its next try. |

After an unplug, Kinetic reconnects within a few seconds of the cable going back in. Deploy over USB (**Code & Deploy**) uses the same cable while Kinetic is connected.

## Two networks at once

A laptop with one Wi-Fi adapter is on one Wi-Fi network at a time. To keep home Wi-Fi (for the internet) and reach the robot, either connect over USB (**Settings > Network > Connect over**: **USB cable**, or **Automatic** with the Control Hub plugged in), or use two adapters: a USB Wi-Fi adapter on the robot's Wi-Fi and the built-in Wi-Fi on home Wi-Fi (or home on Ethernet).

With two adapters, Windows sends traffic for the robot's network (`192.168.43.0` for a Control Hub, `192.168.49.0` for a phone Robot Controller) to the adapter that has an address there, and the rest to the default route with the lowest metric. **Settings > Network > Laptop adapters** shows which adapter is on the robot network.

| Problem | Fix |
|---|---|
| Kinetic says the laptop is not on the robot network | The robot adapter has not joined the robot's Wi-Fi, or it has no address yet. Join the network with that adapter, then wait a few seconds. |
| Web pages stop loading after the robot adapter joins | Windows sends internet traffic to the robot, which has no internet. Raise the robot adapter's interface metric so the home adapter wins: **Control Panel > Network and Sharing Center > Change adapter settings**, open the robot adapter's **Properties > Internet Protocol Version 4 > Properties > Advanced**, clear **Automatic metric**, and type a higher number (for example 50) than the home adapter's. Or in PowerShell as administrator: `Set-NetIPInterface -InterfaceAlias "Wi-Fi 2" -InterfaceMetric 50`. |
| Check the routes | Run `route print -4` in a command prompt. The `0.0.0.0` rows are the default routes: the one with the lowest **Metric** should go through the home adapter. The `192.168.43.0` row should name the robot adapter's address as its **Interface**. |
| Mac | **System Settings > Network**, the **...** menu, **Set Service Order**: put the home adapter above the robot adapter. |

## Kinetic shows port 5812

Kinetic's server on the robot uses port 5810. It uses 5812 instead when:

- **NextFTC's telemetry server is in your robot code.** It needs 5810 too, so Kinetic leaves 5810 to it. See [Running alongside other tools](integrations.md#running-alongside-other-tools).
- **Another program was using 5810** when the Robot Controller app started. The robot log says which port was in use.

Nothing is broken: the app tries 5810 and then 5812 by itself. The connection bar's details show the port and the reason, for example **5812 (NextFTC uses 5810)** or **5812 (5810 in use)**, and the status bar's tooltip explains it in a sentence.

To pick other ports, use one of these, then restart the Robot Controller app (the robot reads the setting only when its app starts):

- **In Kinetic**: while Kinetic is connected and no OpMode runs, open **Settings > Network > Robot server port**, set **Port**, **Fallback port**, and what to do when NextFTC is in the robot code, and click **Save on robot**.
- **On the robot**: put a file named `server.json` in `/sdcard/FIRST/kinetic/` (for example with `adb push server.json /sdcard/FIRST/kinetic/server.json`):

```json
{
  "port": 5810,
  "fallbackPort": 5812,
  "nextFtc": "yield"
}
```

`port` is the port Kinetic tries first, and `fallbackPort` the one it tries when `port` is taken. `nextFtc` is `"yield"` (the default: move to the fallback port when NextFTC's telemetry server is in the code) or `"keep"` (stay on `port`; NextFTC's telemetry server then cannot start). Each port is a whole number from 1024 to 65535, and the two must differ. Kinetic refuses 5800 to 5809 (the Limelight), 8000 (FTC Dashboard), 8001 and 8002 (Panels), and 8080 (the Robot Controller console). A file with a mistake is ignored: the robot uses 5810 and 5812 and writes one warning in the robot log. If neither port is free, the robot keeps running without Kinetic, and the robot log names both ports.

If you typed a port in Kinetic's address box or in **Settings > Network**, the app connects only to that port. Leave it out to let Kinetic try 5810 and then 5812.

## Kinetic is off: competition mode

Competition mode turns the Kinetic server off on the robot, for events (see [At competitions](getting-started.md#at-competitions)). The robot log says "Kinetic competition mode is on (sources: ...)". When the robot tells the app it is turning off, the connection bar reads **Off: competition mode**; otherwise Kinetic shows the robot as disconnected. To use Kinetic again:

| Turned on by | Turn it off |
|---|---|
| The Driver Station OpMode **Kinetic Competition Mode**, or the flag file | Run **Kinetic Competition Mode** again (INIT shows the state and what turned it on; START switches it), or delete the file: `adb shell rm /sdcard/FIRST/kinetic.competition`. |
| `Kinetic.competitionMode(true)` in your code | Remove the call (or call `Kinetic.competitionMode(false)`) and deploy. |

When nothing asks for competition mode any more, the server starts again within about a second; reconnect from the laptop. If competition mode is also on in the app, turn it off first: **Turn off** on the banner, or **Settings > Network > Competition mode**. While it is on, every Kinetic call in your code does nothing and `Kinetic.number`, `chooser`, and the other inputs return their defaults, so an OpMode that reads its settings from the laptop runs with the defaults written in your code.

## At an event

- Turn competition mode on before the event, on the robot and in the app (**Settings > Network**), and keep the laptop off the robot's Wi-Fi during matches: the FTC rules allow only the Driver Station on the robot's network and prohibit third-party telemetry tools (see [Match rules](controllers.md#match-rules)). Kinetic is for practice, test days, and the pit, where the event allows the robot's Wi-Fi. See [At competitions](getting-started.md#at-competitions) for the steps.
- Values saved on the robot from the **Tunables** page still apply in competition mode. Write them into your code or revert them before the event (see [Values saved on the robot](#values-saved-on-the-robot)).
- To look at a match afterward, read the robot log (`robotControllerLog.txt`): Kinetic's log lines are written there in competition mode too. In the pit, **Logs & Recordings > Robot log > USB: device files** pulls the robot's logs and match logs over a USB cable, without the robot's Wi-Fi (see [Review a match](logs-replay.md#review-a-match)).

## Wi-Fi at events

At events, many robots share the air, and the event's Wi-Fi staff may watch the channels. Kinetic cannot see the Driver Station's link: its **Link and power** card measures only the laptop's own connection (see [Link and power card](hardware.md#link-and-power-card)). Read the Driver Station's own ping and signal views for the match link.

- Use the 5 GHz band unless the Control Hub sits deep inside metal, where 2.4 GHz may get through better. The hub's LED blinks magenta when you switch it to 5 GHz and yellow for 2.4 GHz.
- After a Wi-Fi factory reset (the button held at power-on), the hub is back on 2.4 GHz with the default name and password: set them again.
- On the Driver Station, a ping of 5 ms or less is very good, under 50 ms is responsive, and 250 ms or more for a while is poor. A signal of about −67 dBm or stronger is good; below about −80 dBm the link is close to unusable.
- If the event's Wi-Fi staff ask you to change the band or channel, do what they ask. Pick channels that do not overlap with other robots near you.
- The laptop on the robot's Wi-Fi adds traffic. Keep it off the robot's network during matches (see [At an event](#at-an-event)). The same goes for a USB cable to the robot: none during matches.

ftc-docs explains this in more depth: [troubleshooting wireless at events](https://ftc-docs.firstinspires.org/control_system_troubleshooting/troubleshooting_wireless_at_events/troubleshooting-wireless-at-events.html), [Wi-Fi bands](https://ftc-docs.firstinspires.org/tech_tips/tech-tips/tech-tip-wifi-bands/tech-tip-wifi-bands.html), [Wi-Fi channel planning](https://ftc-docs.firstinspires.org/control_system_troubleshooting/wifi_channel_planning/wifi-channel-planning.html), and [Wi-Fi monitoring](https://ftc-docs.firstinspires.org/tech_tips/tech-tips/tech-tip-wifi-monitoring/tech-tip-wifi-monitoring.html). REV covers the Control Hub's settings in [Control Hub Wi-Fi](https://docs.revrobotics.com/duo-control/managing-the-control-system/ch-wifi).

## The OpMode does not start from Kinetic

- The Driver Station must be connected to the robot. It stays the emergency stop.
- An OpMode must be INIT before START. The OpMode Control page only enables START after INIT.
- A crash in the OpMode's `init()` shows on the Driver Station and in **Logs & Recordings**.

## The robot keeps driving or does not stop

Press **STOP** on the Driver Station first: it works without Kinetic. If the robot still moves, switch off its power. In Kinetic, **STOP** and the **Esc** key stop the OpMode too, while Kinetic is connected to the robot.

- **It kept driving when the connection to Kinetic dropped**: with a robot library older than 1.9.14, the robot can keep the laptop gamepad's last stick position. [Update the library](robot-setup.md#update-the-library). See [Laptop gamepad](opmode-control.md#laptop-gamepad).
- **An Autonomous OpMode runs past its time**: turn on **Stop Autonomous OpModes after 30 seconds** on **OpMode Control** (the number follows the season rules). See [Run an OpMode](opmode-control.md#run-an-opmode).
- **It creeps with nobody at the sticks**: a stick may drift. Run **Check drift** on **Controllers**. See [Test a controller](controllers.md#test-a-controller).

## A tuned value does nothing

- Read-only (gray) fields are `static final`; remove `final` in the code to make them tunable (see [Tuning](tuning.md)).
- Many values are read once at INIT. Stop the OpMode and INIT it again.
- A value copied into another `static final` field at startup (for example `TIME = timeFor(POWER)`) does not follow later changes to the original.

## The build fails

| Message | Fix |
|---|---|
| `Unsupported class file major version` or `jlink` errors | Choose **JDK 17** in the JDK list. |
| `Could not resolve ...` / `offline mode` | A dependency was never downloaded. Build once with internet (turn **Offline build** off). |
| `SDK location not found` | Install the Android SDK (Android Studio does this) or set `sdk.dir` in `local.properties`. |
| A Java error in `com/kinetic/...` | The library did not compile with your FTC SDK. It is tested with SDK 12.0: update the SDK (see [Put Kinetic in your robot code](robot-setup.md)) or report the error with your SDK version. |
| Any other Java error | It is in your code: the console shows the file and line. |

## The deploy fails

| Message | Fix |
|---|---|
| `no devices/emulators found` | Click **Connect** for Wi-Fi, or check the USB cable (some cables only charge). |
| `INSTALL_FAILED_UPDATE_INCOMPATIBLE` | The robot has the app signed by another computer. Uninstall it from the robot first (REV Hardware Client) or use the same computer's debug keystore. |
| `failed to connect to 192.168.43.1:5555` | Join the robot's Wi-Fi first; wait until the Driver Station connects. |
| Any adb error while REV Hardware Client is open | Close REV Hardware Client and deploy again: see [Deploy fails while REV Hardware Client is open](#deploy-fails-while-rev-hardware-client-is-open). |

## Deploy fails while REV Hardware Client is open

REV Hardware Client and Kinetic's **Code & Deploy** page both talk to the robot through adb (Android Debug Bridge). With both open, they can get in each other's way: the deploy may stop with an adb error, or the robot may drop off the device list.

1. Quit REV Hardware Client.
2. Deploy again from **Code & Deploy**. If it still fails, unplug the USB cable and plug it in again, or click **Connect** again for Wi-Fi.
3. When you need REV Hardware Client again (for firmware updates or hub settings), finish deploying first, then start it from **Robot Web Apps > Desktop tools** (see [Tools and docs](integrations.md#tools-and-docs)).

## Build and deploy tools on a Mac

Kinetic on a Mac (Apple Silicon or Intel) builds and deploys with the same tools as on Windows; see [What the laptop needs to build and deploy](robot-setup.md#what-the-laptop-needs-to-build-and-deploy). Press **Refresh** on **Code & Deploy** after installing a tool.

| Problem | Fix |
|---|---|
| No JDK found | Install Eclipse Temurin 17 (the `.pkg` from adoptium.net), or run `brew install --cask temurin@17` with Homebrew. |
| adb was not found | Install Android Studio and open it once (it installs the Android SDK in `~/Library/Android/sdk`), or run `brew install --cask android-platform-tools`. That cask installs adb only: deploys work, but builds still need the Android SDK. |
| The build stops with `SDK location not found` | The Android SDK is missing. Install Android Studio and open it once, or run `brew install --cask android-commandlinetools`, then `sdkmanager --licenses` and `sdkmanager "platform-tools"`. Press **Refresh** on **Code & Deploy** and build again. |
| Git is missing, or the console says "Git is not installed" | Open Terminal and run `xcode-select --install` to install the Xcode Command Line Tools (they include Git), or run `brew install git`. Git is optional: the **Folder** source works without it. |
| A tool works in Terminal but Kinetic does not find it | Apps started from the Dock do not see the folders your shell adds to `PATH`. Kinetic also looks in `/opt/homebrew`, `/usr/local`, and `/opt/local`; a tool installed anywhere else is not found. Install it in one of those places, or start Kinetic from Terminal with `/Applications/Kinetic.app/Contents/MacOS/Kinetic` so it gets your shell's `PATH`. |
| The console says `gradlew` is not marked executable | Kinetic runs it with `/bin/sh` and the build goes on. To fix it for good, run `chmod +x gradlew` in the project folder. |
| The console says `gradlew` has Windows line endings | Kinetic starts the Gradle wrapper with Java directly and the build goes on. To fix the file itself (for builds from Terminal), run `sed -i '' $'s/\r$//' gradlew` in the project folder. |
| The robot does not appear over USB | A Mac needs no USB driver. Try another cable (some only charge) or another port, and make sure REV Hardware Client is closed. |

## No camera image

- **Limelight 3A**: it must be plugged into the Control Hub (the blue USB 3 port), show a green light, and be in the **active hardware configuration**: Kinetic adds the Limelight camera only then (check the **Hardware** page). Kinetic shows the stream through the robot (`/camera/limelight`). If the Limelight UI does not open on **Robot Web Apps**, try the direct address with the Limelight plugged into the laptop's USB instead. With Panels' or FTC Dashboard's Limelight proxy in your code, that tool may serve the Limelight UI instead of Kinetic (see [Running alongside other tools](integrations.md#running-alongside-other-tools)).
- **USB webcam** (VisionPortal or the AprilTag processor): there is **no webcam image yet**: Kinetic cannot show it. Send what it detects as topics, and see the image in the Driver Station's camera preview or FTC Dashboard. See [Streams and bandwidth](vision.md#streams-and-bandwidth) and [Cameras](robot-api.md#cameras).
- **Another MJPEG camera**: register it with `Kinetic.camera("Name", url)`, and if it is not the robot's first camera, set the Camera card's source to a custom URL. See [Cameras](robot-api.md#cameras).
- **No camera**: nothing to fix. Delete the Camera card if you do not need it.

## The Vision page's Limelight card does not show the Limelight

The card asks the Limelight through the robot, so its title says which step failed. See the [Limelight REST proxy](protocol.md#limelight-rest-proxy) for the status codes behind them.

| The card says | What it means | What to do |
|---|---|---|
| **No Limelight proxy on this robot** | The robot answered 404: its Kinetic library is older than the proxy. | Update the Kinetic library in the robot code and deploy again. |
| **Limelight proxy is off** | The robot has no Limelight 3A to forward to, competition mode is on, or the Limelight did not answer in time. | Check that the Limelight is in the active hardware configuration, plugged into the Control Hub's blue USB 3 port, and showing a green light. Turn competition mode off. |
| **Competition mode is on** | Kinetic sends nothing to the Limelight in competition mode. | Turn competition mode off in the app, for practice only. |
| **The robot refused the request** | The request is not on the proxy's list, or it did not come from the Kinetic app. | Use the card's own buttons. A web page or script on another origin cannot switch pipelines. |
| **The robot did not answer** or **in time** | The robot is slow or disconnected. | Check the connection. **Try again** reads it once more. |
| Pipeline list or results say **try again in a moment** | Another request to the same path was still running (another Kinetic window on the same robot, for example). | Wait a moment: the card keeps its last good answer. |

**MegaTag 2 is missing**: the Limelight's MegaTag 2 pose needs the robot heading every loop. Call `KineticAdapters.limelightHeading(limelight, yawDegrees)` each loop before you read the result (see [MegaTag 1 and MegaTag 2](vision.md#megatag-1-and-megatag-2)). This call needs robot library 1.9.36 or newer: [update the library](robot-setup.md#update-the-library) first.

**The Detections card is empty or says Not current**: the robot code must send per-tag values (`KineticAdapters.aprilTags`, or `Kinetic.vision(name).detection(...)`), and the camera must see a target. The values stay on the card for a second after the camera loses it.

## Panels' plugins did not load

Panels' LimelightProxy plugin needs ports 5800 and 5801. If another program already has them when Panels starts, Panels stops loading the rest of its plugins, and some of Panels' pages are missing. Kinetic forwards the same two ports for a Limelight 3A, so it leaves them to Panels while that plugin is enabled, and at start-up it waits up to 10 seconds for Panels to start. This has not been tested on a Control Hub yet.

1. Read Kinetic's Limelight lines in the robot log (**Logs & Recordings**, or `robotControllerLog.txt`):
   - **Panels' Limelight proxy owns 5800 and 5801; Kinetic's forwarders are off**: Kinetic stayed off those ports, so it did not cause the problem.
   - **Panels' Limelight proxy may also use 5800 and 5801**: Kinetic could not tell whether the plugin was on, so it opened the ports after the wait.
   - **Port forwarder: cannot listen on port 5800** (or 5801): another program had the port before Kinetic. If that was not Panels, it may be FTC Dashboard 0.6's own Limelight proxy.
2. Restart the Robot Controller app once. Panels may just have started late.
3. If it happens again, let only one tool forward the Limelight. The simplest way is to turn off Panels' LimelightProxy plugin in your Panels configuration: Kinetic then serves the Limelight UI on 5801. With FTC Dashboard 0.6 in your code too, keep in mind that it forwards the Limelight as well. See [Running alongside other tools](integrations.md#running-alongside-other-tools).

Panels' **Enable/Disable Panels** OpMode turns off Panels' own pages, but its plugins still start, so it does not free 5800 and 5801.

## The camera freezes in FTC Dashboard or Kinetic

View a camera in one tool at a time: if FTC Dashboard and Kinetic both show the same camera, the picture can freeze in one or both. Close the camera view in one of them (or switch it off in FTC Dashboard), and the other one should start moving again within a moment. This follows how camera libraries hand out frames and has not been measured on a Control Hub yet. See [Cameras](integrations.md#cameras).

## A value changed back, or two tools disagree

FTC Dashboard, Panels, and Kinetic can all change the same value, and the last change wins: nothing arbitrates between them, so a change in one tool replaces a change in another. Tune in one tool at a time, and read the value on Kinetic's **Tunables** page after a change in another tool. A field from FTC Dashboard or Panels shows its source as a badge, and the FTC Dashboard ones say "Also editable in FTC Dashboard. The last change wins." See [Where a value comes from](tuning.md#where-a-value-comes-from).

## Panels' or FTC Dashboard's values do not show in Kinetic

Finding other tools' classes and keys has not been tested on a Control Hub yet, so check these first:

- **`@Config` classes are missing from Tunables.** Call `Kinetic.tunablesFromAnnotations()` once at init. It scans in the background, so the fields appear a moment after init. A class that also has `@Disabled` is skipped, and `@Configurable` classes are not found by it. The simulator lists none, so register those classes with `Kinetic.tunables(...)` there.
- **Panels' fields are missing.** Call `KineticPanels.configurables()` from `init`, not from a hook or a static block, so Panels has found its classes first. A field of a type Kinetic cannot tune yet (a boxed number, a list, a map, or a library object) is skipped with a warning in the robot log.
- **A Panels graph is missing.** Only a telemetry line of the form `name: number` becomes a topic (`Telemetry/<name>`), for up to 64 names per OpMode, unless `KineticTelemetry.setNumberLines(false)` turned it off.
- **NextFTC telemetry is missing.** `KineticNextFtc` is experimental and not yet hub-tested. Call `KineticNextFtc.telemetry()` once at init, and read Kinetic's lines in the robot log: one says when NextFTC's telemetry is not in the app or its names do not match.
- **FTC Dashboard's drawing is missing.** Call `KineticAdapters.ftcDashboardPacket(packet)` with the packet you send, and check the **Overlays** tool on the Field card: the layer may be turned off. The drawing is updated at most every 100 ms.

The robot log lines are in **Logs & Recordings**, or `robotControllerLog.txt`. See [Connecting other libraries](integrations.md#connecting-other-libraries).

## A card says it has no data from the robot

The card reads **... isn't sent yet** or **No ... from the robot yet**. The robot is connected, but its code does not send the topic that card shows (or sends it only while a certain OpMode runs). Run that OpMode first. If the message stays, click **Use** and the suggested topic when the card offers one, or **Choose topic** on the card and pick one of your robot's topics, or delete the card. See [Empty and waiting cards](widgets.md#empty-and-waiting-cards).

A card on the default tabs (Setup, Autonomous, TeleOp, and Testing) looks for its data by role instead, and says the same about the value it needs, for example **No loop time from the robot yet**. Click **Show me how** on it for the few lines of robot code that send that value, or **Choose topic** in that dialog when your robot sends it under another name. See [How the default tabs find your data](robot-api.md#how-the-default-tabs-find-your-data).

## Possible brownout

A brownout is a short drop in battery voltage, usually when motors pull hard, that can reset a hub or the Robot Controller. Kinetic latches **Possible brownout** when a hub's lowest input since INIT falls to 9 V or less, and shows it in the status bar's fault chip and on the Hubs card (see [Faults and the status bar](hardware.md#faults-and-the-status-bar)). Other signs: the Driver Station shows 9 V or less while your code runs, plays its disconnect sound, or shows power errors, and the motors slow down.

1. Charge or swap the battery. Check it with the Hubs card while no OpMode runs: **✓ Good** is 12.6 V or more. While an OpMode runs, badges read **Under load** instead.
2. Check the XT30 plugs and power cables: a plug that is loose, has bent or spread contacts, or has a damaged wire drops voltage under load. If the Hubs card says **Check the XT30 plug and cable on** a hub, start there.
3. Look for a motor that stalls or binds: **Motor current** on the Hubs card shows each motor's current (press **Turn on device readings (5 Hz)** there).
4. Open the recording of the run, if you made one: the fault is in its **Events** list, so you can see what the robot did right before it (see [Events](logs-replay.md#events)). Search the robot log for `battery` and `voltage` (both are in the saved searches).
5. Press **Clear** on the Hubs card when you have fixed the cause.

REV lists the hub's power limits in [Control Hub basics](https://docs.revrobotics.com/duo-control/control-system-overview/control-hub-basics); Kinetic shows them under **Hub LED codes** (see [Hub LED codes and limits](hardware.md#hub-led-codes-and-limits)).

## A hub is not responding

The Hubs card shows **✕ Not responding** on a hub, the fault chip shows **Hub not responding**, or a warning pop-up says a hub is not responding.

1. Read the hub's LED: click **LED codes** on that hub (see [Hub LED codes and limits](hardware.md#hub-led-codes-and-limits)). Blinking orange means low battery or USB power only; blinking blue means the keep-alive timed out.
2. Check the hub's power: the XT30 plug, the power switch, and the cable to the battery.
3. For an Expansion Hub, check the RS485 cable to the Control Hub, and that its address matches the configuration (the number of blue blinks).
4. Check the firmware column: hubs older than 1.8.2, or hubs that differ, can be updated with REV Hardware Client 2 (see [A firmware or version warning shows](#a-firmware-or-version-warning-shows)).
5. Search the robot log for `not responding` and `lynx` (saved searches) to see when it started (see [Robot log](logs-replay.md#robot-log)).

A hub that drops out now and then often points to a loose cable or static (see [ESD and wiring](#esd-and-wiring)). REV's [Expansion Hub troubleshooting](https://docs.revrobotics.com/duo-control/troubleshooting-the-control-system/expansion-hub-troubleshooting) and [Control Hub troubleshooting](https://docs.revrobotics.com/duo-control/troubleshooting-the-control-system/control-hub-troubleshooting) cover more cases.

## A firmware or version warning shows

The Hubs card shows **Firmware older than 1.8.2**, **The hubs run different firmware**, or a row under **Season minimum versions** that says **Below** (see [Version warnings](hardware.md#version-warnings)). Kinetic only reads the versions the robot reports; it changes nothing.

- **Hub firmware (older, or different between hubs).** Press **Update with REV Hardware Client 2**, and follow its steps: connect the hub to the laptop by USB, update it in REV Hardware Client 2, power-cycle the hub, and reconnect Kinetic. Keep the hub powered during the update, and update an Expansion Hub through its own USB port, not the RS485 cable. If the button says **Download REV Hardware Client 2**, Kinetic did not find it on this laptop: install it from REV's page, then press the button again.
- **SDK or RC app below the season minimum.** These come from your project, and Kinetic does not edit your Gradle files. Update the FTC SDK in your project (the line under the rows links the SDK releases), then build and deploy.
- **Unknown rows.** The robot did not report that version, or Kinetic cannot compare its text with the season minimum. An older robot library may not send versions; update the library and deploy (see [Update the library](robot-setup.md#update-the-library)).
- **Different firmware that you cannot update.** The warning stays until every hub reports the same version. It is a warning, not a fault: update the remaining hub when you can.
- **Drive Tuning says "Kinetic knows no problem with it" about the hub firmware, but your drive library still complains.** A library can run its own firmware check with its own floor. Update the hubs to the current firmware.

## The Device Tester stopped

The Device Tester's guard stopped a test: the **Hardware** page shows a red **Fault** banner, the motor run buttons read **Clear the fault to run again**, and the status bar's fault chip shows **Test stopped** (see [Current limit and faults](hardware.md#current-limit-and-faults)). The banner and the Driver Station's telemetry say which kind of trip it was:

| The banner starts with | What happened | What to do |
|---|---|---|
| **Stopped:** a hub's **input fell to** a voltage | A hub's input was at or below 9 V on two readings in a row, a brownout sign. Everything stopped. | Charge or swap the battery, and check the XT30 plugs and power cables (see [Possible brownout](#possible-brownout)). |
| **Stopped:** a hub **stopped responding** | The SDK says the hub stopped answering. Everything stopped. | Check its power and cable, and read its LED (see [A hub is not responding](#a-hub-is-not-responding)). |
| **Stopped: a hub reset during the test** | The SDK reported a hub reset or a power loss. Everything stopped. | Usually a brownout or a loose power wire: check the battery and the power wires. |
| **No 12 V battery reading** | No hub reads more than 0.5 V, so the motors cannot move. The tester refused to run the motor. | Connect the battery and switch the robot on. |
| **Stopped** a motor: **above** the limit | The motor pulled more than the **Current limit** for 0.3 s. That motor stopped and is disabled. | Look for binding, a jam, or a mechanism pushing against a hard stop. A free-spinning motor that trips means the limit is set too low for it. |
| **Stopped** a motor: **the hub flagged its current alert** | The hub's current alert for that motor was up on two readings in a row (a stall). That motor stopped and is disabled. | Same as above: free the mechanism, or run it at a lower power. |

1. Fix the cause. Keep the robot on blocks.
2. Press **Clear** on the banner. It clears the fault and enables a disabled motor again.
3. Run the motor again, at a lower power first (see [Running a motor by yourself](hardware.md#running-a-motor-by-yourself)).
4. Clear **Test stopped** on the Hubs card when you are done.

Stopping the **Kinetic Device Tester** OpMode also ends the fault: the next run starts with no fault, every disabled motor enabled, and every motor's current alert back to what it was. Turn the current checks off only when you know why the motor pulls that much: a stalled motor then keeps pulling high current while it runs.

### A timed run stops early or does not start

A motor's **Run** button starts a 3 s countdown, then runs the motor for its run time (see [Running a motor by yourself](hardware.md#running-a-motor-by-yourself)). The run view says why it ended:

| The run view says | What it means and what to do |
|---|---|
| **Canceled** | A key, a click, or a change of window came during the countdown. Nothing was sent to the robot. Press **Run** again and keep your hands off the laptop until the motor stops. |
| **Stopped** with a key or a click | Any key, Space included, or any click stops a running motor. This is on purpose, so one person can always stop it. |
| **Stopped: Kinetic lost focus**, or **the Kinetic window was hidden** | Another window took focus (a notification, a chat app), or Kinetic was minimized. Close the other app, click Kinetic, and run again. |
| **Not started**: **Click the Kinetic window first.** | Kinetic was not the active window when the countdown reached 0. Click it, then press **Run**. |
| **Not started**: **Start the Device Tester first.** | The tester OpMode stopped. Press **Start Device Tester**. |
| **Fault** | The guard tripped while it ran: see the table above. |
| The **Run** button is off | Practice stopping once first (the **Practice stopping** button on the card), or the tester is not running, or a fault is waiting for **Clear**. |

## Test Day says Kinetic cannot check a step

A step with a Kinetic check shows **Kinetic cannot check this yet** and the reason (see [Step suggestions](test-day.md#step-suggestions)):

| The chip says | What to do |
|---|---|
| No chip on any step | Connect to the robot. The chips need live data, so a replay has none. |
| **Hub sampling is off** | Press **Read now** on the chip (hub readings for 3 seconds), or turn on **Hub readings** on the Hardware page. |
| **Stop the OpMode to read the battery at rest**, or **to compare the hubs at rest** | Stop the OpMode: these checks compare resting values. |
| **Set your team number in Settings > Network** | Type your team number there, so Kinetic can check the Robot Controller name. |
| **No expected names** | Add the device names on the Hardware page (see [Name check](hardware.md#name-check)). |
| **The robot did not report its SDK and RC app versions**, or **does not send hub warnings** | The robot library is older. Update it in your project, then build and deploy. |
| **Not run this session** (the Robot check) | Run the tests on the Hardware page (see [Robot check](hardware.md#robot-check)). The report is kept until you quit Kinetic. |

There is no **Accept** button when a step's result already matches the suggestion, or when the chip is unknown or information only. Mark the step yourself with **Pass**, **Fail**, or **Skip**.

## Robot check fails or shows no reading

This covers the **Robot check** card on the **Hardware** page (see [Robot check](hardware.md#robot-check)). If **Start** is off, the line next to it says why: competition mode is on, the robot is not connected, the robot code has no **Kinetic Device Tester** OpMode (update the robot library and deploy), the OpMode is not running (start it in the Device Tester card), the sensor is not watched, or another test is running.

| What you see | What it means and what to do |
|---|---|
| **Try again**: no reading came | The SDK on the robot may not report that reading, or the robot did not accept the watch. Check **Not reported by this SDK** in the Kinetic log, and update the robot library if the robot is on an old one. |
| **The robot refused the watch** | Read its reason. At most 4 sensors can be watched at once, and the name must be an IMU, a distance, touch, or color sensor, or a digital channel from the active configuration. |
| **IMU sign: Fail**, yaw fell for a counterclockwise turn | The IMU's orientation in your robot code is wrong. Fix the logo and USB directions to match how the hub sits on the robot, then run the test again. |
| **IMU sign: Try again**, yaw changed only a little, or too much | Turn the robot about 90° counterclockwise, seen from above, then press **Done**. |
| **Switch: Fail** | The state never changed, or changed only one way. Check the wiring, the port, and that the configuration names the right port. A digital channel can read high or low depending on how it is wired. |
| **Distance: Fail** | The reading did not change by more than 20%, or was not a number. Check the sensor, its I2C port, and what it points at (see [I2C device errors](#i2c-device-errors)). |
| **Color: Fail** | The values did not change. Hold a colored card close to the sensor, then a plain surface, and press **Done**. |
| **IMU drift at rest** | This is information, not a pass or fail: how many degrees the heading drifts in a minute. Keep the robot completely still while it measures. |

The card says **New: this check has only been tried on the simulator**, so a result on a real robot may need a second look. Test Day's Robot check step shows **Try again** or **Failed** for the session's last report, and **Not run this session** until you run a test.

## I2C device errors

A sensor that reads zero or stops, a hub warning about an I2C device that did not answer, or `i2c` lines in the robot log (`sda_stuck` is one of them):

- Each I2C port on a hub is its own bus. On the Control Hub, the built-in IMU is on bus 0.
- Two devices on one bus need different addresses. Some sensors share a factory address (for example the REV Color Sensor V3 and the REV 2m Distance Sensor), so put them on different buses.
- The hubs' I2C ports use 3.3 V logic, so a 5 V sensor needs a level converter.
- Check the cable and its plug at both ends.
- After an `sda_stuck` timeout, power the robot off and on again; restarting the OpMode may not be enough.
- Static can damage an I2C port: if one port fails and another works, move the sensor and see [ESD and wiring](#esd-and-wiring).

See REV's [I2C sensors](https://docs.revrobotics.com/duo-control/sensors/i2c) page and the FTC community thread on the [I2C timeout sda stuck error](https://ftc-community.firstinspires.org/t/i2c-timeout-sda-stuck-error/1068). Search the robot log for `i2c` and `sda_stuck` (saved searches).

## A wiring hint suggests moving a cable

The **Wiring hints** card on the **Hardware** page suggests port changes from the configuration (see [Wiring hints](hardware.md#wiring-hints)). Kinetic cannot see your wires, so each item is a suggestion to check, not a fault.

| The hint | What to check |
|---|---|
| Dead-wheel encoder on motor port 1 or 2 | Ports 0 and 3 count encoder pulses in hardware, and ports 1 and 2 count in software. Move the encoder cable to motor port 0 or 3 (on that hub or another, where no dead wheel is on it), change the configuration on the Driver Station to match, and use the motor name of the new port in your code and in Drive Tuning's Setup. |
| Servos sharing power | Two servos on one port pair share 2 A. This matters when both are high-torque or continuous servos that run at the same time. Move one to the free pair, and change the configuration to match. |
| **Sharing I2C bus 0 with the IMU** | Devices on one I2C bus take turns, so a slow or unplugged sensor can hold up heading reads. Move the other sensor to I2C port 1, 2, or 3 (see [I2C device errors](#i2c-device-errors)). |
| Color and distance sensors on one I2C bus | A REV Color Sensor V3 and a REV 2m Distance Sensor share an address. Put them on different buses. |
| Two devices on one port | A port drives one device, so the configuration probably lists one of them on the wrong port. Check it on the Driver Station. |

A **Not checked** line means the robot did not report what a rule needs (the I2C buses or servo ports, which an older robot library does not send), or that Drive Tuning's Setup has not named the dead-wheel encoders in this Kinetic session. Update the robot library and deploy, or fill in Setup, and the rule is checked. A hint that stays after you fixed the wiring means the configuration was not changed to match.

## ESD and wiring

Static (ESD, electrostatic discharge) from the field tiles can reset a hub, drop a sensor, or damage a port. Loose wires do the same under vibration. ftc-docs' [managing ESD](https://ftc-docs.firstinspires.org/hardware_and_software_configuration/configuring/managing_esd/managing-esd.html) is the full guide; in short:

- Keep bare or poorly insulated connectors and electronics more than about 10 mm (3/8 in) from the metal frame, or put electrical tape or a non-conductive panel between them.
- Plug cameras into the Control Hub's USB 3.0 port: a camera on the USB 2.0 port can disturb the Wi-Fi.
- Use an approved grounding strap in a spare XT30 port, and ferrite chokes on long cables.
- Spread the XT30 contacts carefully when a plug feels loose, and give every cable strain relief so a bump does not pull it.

Kinetic cannot detect static. A hub that stops responding or a **Possible brownout** at random times during practice is a hint to check the wiring.

## Drive Tuning will not start

The status line on the **Drive Tuning** page says what blocks the robot:

| It says | Fix |
|---|---|
| **Competition mode is on**, or **The robot is in competition mode** | Drive Tuning is a practice and pit tool. Turn competition mode off in **Settings > Network**, or on the robot (see [At competitions](getting-started.md#at-competitions)), then tune in the pit or at practice. |
| **Kinetic isn't in the robot's code** | Install the Kinetic library from **Code & Deploy**, then build and deploy. |
| **This robot's Kinetic library has no Drive Tuning**, or **The robot does not list "Kinetic Drive Tuning"** | Update Kinetic in the robot code (**Update Kinetic in this project** in **Settings > About**), then build and deploy. |
| **"…" is running** or **"…" is in INIT** (another OpMode) | Stop it on the OpMode Control page or on the Driver Station, then INIT **Kinetic Drive Tuning**. |
| **No Drive Tuning OpMode is running** | INIT **Kinetic Drive Tuning** with the button on the page or on the Driver Station. |
| **This simulator cannot run Drive Tuning** | The simulator that **Start the simulator** runs is a demo robot with no drive tests. Stop it, then run the simulator from Kinetic's source code with `--profile drive` (see [Try it without a robot](getting-started.md#5-try-it-without-a-robot)). |

When the robot is ready, a test still waits for:

- A battery of at least 12.0 V (below 12.5 V, the page warns that results are less repeatable).
- The steps before it, and the space card for that test (read and checked once per test).
- Your OK once per session for the tests that run at full power.
- No latched fault: fix the cause, then press **Clear** on the fault card.

See [Drive Tuning](drive-tuning.md).

## A value says "Changed outside Kinetic"

On the **Apply** step of Drive Tuning, **Changed outside Kinetic** means the robot now holds a different value than the one Kinetic applied last. Something else changed it: the **Tunables** page, another tool, a deploy, or an OpMode that read its value from your code again at INIT. Read the **On robot** and **In code** columns, then apply Kinetic's value again or keep what the robot has.

In **Write to your code**, **Changed in your code since Kinetic wrote it** is the same for your code files: Kinetic keeps your value unless you pick **Use Kinetic's value**. See [Apply](drive-tuning.md#apply).

## The Pedro AutoTune bridge says Pedro's tuning page is open somewhere else

Pedro Pathing's tuning server takes one client at a time. When another one is connected, Kinetic's bridge shows **Pedro's tuning page is open somewhere else** (Pedro's server closes the second connection with "A tuning client is already connected."). Close the other browser tab that has Pedro's tuning page open, then start the procedure again from **Choose a Pedro procedure**.

If the bridge says **Kinetic could not reach Pedro's tuning server**, check that the robot code with Pedro's tuning library is running, that the laptop is on the robot's network, and that **Robot address** is the robot's address. The bridge is in the desktop app only, and in competition mode it sends nothing. See [Pedro Pathing 3 AutoTune bridge](drive-tuning.md#pedro-pathing-3-autotune-bridge).

## Fetching a Road Runner file from the robot fails

On the **Road Runner import** panel in Drive Tuning, **Fetch the forward ramp from the robot** (or the lateral or angular ramp) asks the Robot Controller's web server at port 8080 for `/tuning/<kind>/latest.json`, with a limit of 5 seconds for the robot to answer and 30 seconds for the whole download. Both the port and the route come from Road Runner's documentation, and Kinetic has not checked them on a robot. Any failure (no answer, a different port, a missing file, a file larger than 32 MiB, or an address that is not a plain host name or IP address) shows one sentence: **Download the file from the robot's /tuning page and open it here.** Do that: open Road Runner's own **/tuning** page in a browser, download the ramp file, and use **Open a file** in the panel. A plain web browser and competition mode show the same sentence, because Kinetic fetches only in the desktop app and never in competition mode. See [Road Runner import](drive-tuning.md#road-runner-import).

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
| **Robot does not report gamepads** | The robot's Kinetic library is older than the app: update it with **Update Kinetic in this project** in **Settings > About**, build, and deploy. Until then, use **This laptop**. |
| A button is labeled "X" but the PlayStation controller's X does something else | Kinetic follows the SDK: `x` is **Square**, and **Cross** is `a`. |
| **Save to project…** is grayed out | It needs the desktop app and a project folder (set it on the **Code & Deploy** page). |

## Kinetic does not open, or its window is frozen

If a Kinetic that is already open does not answer, starting Kinetic again shows **Kinetic is open but not responding** after about 5 seconds, or about 20 seconds when the open one froze while it was starting or closing. If the robot is running, press STOP on the Driver Station. If the window does not come back, end Kinetic in Task Manager (**Ctrl+Shift+Esc**), or on a Mac in Force Quit (**Option+Command+Esc**), then start it again.

## Kinetic says the settings file was damaged or could not be read

- **Damaged** (for example, the laptop lost power, or a setting holds the wrong kind of value after a hand edit): Kinetic uses the defaults for what it cannot read and keeps the damaged file beside it as `settings.damaged-<date>-<time>.json`. Check your choices in **Settings**. **Settings > Developer > Open the app data folder** shows both files.
- **Could not be read**: another program has the file open, or access is denied. Kinetic does not write over it. Close that program, then restart Kinetic.
- **Settings are not saved**: Kinetic could not write `settings.json`, because it is read-only, another program has it open, or the disk is full. Kinetic tries again by itself, and the message goes away once a save works. Until then, closing Kinetic loses the settings you changed. If it stays, open the folder with **Settings > Developer > Open the app data folder**, right-click `settings.json`, choose **Properties**, and clear **Read-only**.

## Kinetic says "Saved data restored"

Kinetic keeps layouts, Test Day results, measured tags, and other data in the storage of its window. When another program, such as antivirus or a backup, has one of those files open while Kinetic starts, that storage starts empty. Kinetic then puts everything back from its own copy, `page-storage.json` in the app data folder, and says so. You do not have to do anything. If it happens often, exclude the Kinetic data folder in that program. **Settings > Developer > Open the app data folder** shows it. The copy exists from the first start of version 1.9.36 or newer on. If a storage file was in use at that very start, the newest changes can be missing, and Kinetic cannot always notice it.

Other messages about saved data:

- **Kinetic cannot read its saved data**: the copy is in use, too. Close the other program, then click **Try again**. If you click **Start without it**, Kinetic starts empty. The next start that can read the copy puts it back, also where you changed something in between, such as the results of a checklist. What you had changed is then in the `page-storage.before-...json` file that the message names.
- **Saved data restored**, and part of it was damaged: a storage file was changed or lost, for example when the laptop lost power. Kinetic uses its copy. What the damaged storage had is in the file that the message names. A change from the last second before can be missing.
- **Saved data restored**, and the start before did not finish: some damage in the storage files ends Kinetic before its window can show anything. Start Kinetic again. It moves the files to a folder `Local Storage.damaged-<date and time>` in the app data folder, and uses its copy. Without a copy that it can use, it does so at the fourth start, and its saved data is then only in that folder.
- **Copy of saved data not read**: Kinetic's storage was fine or empty, and only the copy was in use or damaged. Kinetic keeps the copy: the message says where, and which name it gets once the other program lets go of it. If nothing is missing, you do not need it.
- **Two versions of saved data**: the storage and the copy each had their own changes, for example after you used an older version of Kinetic. Kinetic puts back what was missing. Where both had a value, such as the results of one checklist, the robot address, or the list of layouts, it uses the one from its storage. The other version is kept under the name in the message.
- **Saved data is missing**: the storage was empty, and there is no copy that Kinetic can use, for example because the files were already lost when you updated from an older version. Kinetic cannot bring this data back.

To get everything from a kept copy back: close Kinetic, move `page-storage.json`, `page-storage-2.json` if there is one, and the `Local Storage` folder out of the app data folder, rename the kept copy to `page-storage.json`, and start Kinetic. What you saved after that copy is then only in the files you moved.

## The title bar or window buttons look wrong

Kinetic draws its own title bar (the top row of the window) with the Windows window buttons at its right end. If the window buttons are missing or drawn over the menus, the window will not drag, or Snap Layouts does not open, turn on **Use the Windows title bar** in **Settings > Appearance > Window** and click **Restart now**. Kinetic then uses the standard Windows frame, and its menus sit in their own row under it. While a Windows high-contrast theme is on, Kinetic uses the Windows title bar by itself. See [Window](settings.md#window).

## Kinetic does not fit beside the Driver Station

**Fit beside the Driver Station** (**Settings > Appearance > Window**) only leaves space for the FTC Driver Station: it never moves the other window, so drag that window into the space yourself. Kinetic fits itself each time it starts, and **View > Fit beside the Driver Station** (or **Fit now** in Settings) fits it again after you change the screen or the side. If the space is too small or too large, change **Space to leave** (200 to 1200 px). It needs the Kinetic desktop app.

## Kinetic does not update itself on a Mac

Versions after 1.9.20 need macOS 13 or later. On macOS 11 or 12, install Kinetic [1.9.20](https://github.com/XrxcGH/Kinetic-Dashboard/releases/tag/v1.9.20) by hand, the last version for them. An older Kinetic there does not offer it by itself.

Mac builds that are not signed with an Apple Developer ID cannot replace themselves, so Kinetic only says that a new version is available. Click **Download** in the **Kinetic X.Y.Z is available** message (the **Update available** chip in the status bar opens it again) or **Download X.Y.Z** in **Settings > About > Updates**, quit Kinetic, open the downloaded `Kinetic-X.Y.Z-mac.dmg`, and drag Kinetic onto the **Applications** folder to replace the old copy. Layouts and settings stay. A signed build that still does not update is probably running from the disk image or straight from Downloads: drag it to **Applications** and start it from there. See [Updates on a Mac](settings.md#updates-on-a-mac). The updater's log is `logs/updater.log` in the data folder shown in **Settings > About**.

## The robot is drawn off the field, shifted, or turned

Kinetic is reading your poses in the wrong field frame. Without a frame named in the code, it assumes Pedro (0 to 144 in, origin in a corner). For Road Runner, OTOS, and other FTC-frame poses (origin at the field center), add `Kinetic.setFieldFrame("ftc")` to your code, or set **Settings > Project > Field and robot > Field frame** to **FTC field frame**. A robot outline of the wrong size: `Kinetic.setRobotSize(widthIn, lengthIn)`, or the robot size in the same card. See [Field frames](robot-api.md#field-frames).

## The 3D view or a CAD import does not work

| What you see | What to do |
|---|---|
| **The 3D view cannot start on this laptop** | The 3D view needs WebGL 2. Update the graphics driver, then restart Kinetic. In a browser, turn on hardware acceleration. Every other page works without the 3D view. |
| The 3D view is slow, or the laptop gets hot | Set **Render mode** to **Low power**, close other 3D views (a **3D Field** card on the dashboard has its own), and import the robot at **Low** quality. On battery, the view uses Low power by itself. |
| **This file may need more memory than is free** | Close other apps and import again, or choose **Import anyway** and keep Kinetic open until it ends. A smaller file helps more: export the robot without fasteners and small hardware. |
| A STEP file over 200 MB is refused | Export the robot without fasteners and small hardware, export only the parts you need to see, or export it as STL. |
| STEP or IGES is not offered | These need the Kinetic desktop app. In a browser, export the model as STL, OBJ, glTF, or 3MF. |
| The official field import is slow | It takes about 1.5 minutes and 2 GB of memory. Close other apps first; **Cancel** saves nothing. |
| A model over 5 MB warns when you save it | It ships inside the robot app. Import it again at **Low** quality, then save. |
| `KineticRobot.poi` returns `null` | The robot app has no `robot3d.json`, or no point has that name. Save the model (or export `robot3d.json`) into `TeamCode/src/main/assets/kinetic/robot/` and deploy, and check the name in **Points of interest**. A file that cannot be read gives one line in the robot log. |

See [3D Field](field-3d.md).

## Values saved on the robot

The Driver Station shows a line at INIT when values saved on the robot differ from the code. Open **Tunables**, filter **Saved on robot**, and either **Write to code** and deploy, or **Revert** them.
