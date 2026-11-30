# Troubleshooting

## Kinetic does not connect

| Check | How |
|---|---|
| The laptop is on the **robot's** Wi-Fi | Windows Wi-Fi menu. The Driver Station's network name is the same one. |
| The address is right | `192.168.43.1` for a Control Hub, `192.168.49.1` for a phone robot controller, `localhost` for the simulator. |
| The robot app runs Kinetic | The deployed code must include the Kinetic library (see [Put Kinetic in your robot code](robot-setup.md)). Open `http://192.168.43.1:5810/` in a browser: it says Kinetic is running. |
| A VPN or a second network is not in the way | Turn off VPNs; unplug Ethernet if the laptop prefers it over Wi-Fi. |

Kinetic reconnects by itself every 1.5 s, so after a robot restart just wait.

## The OpMode does not start from Kinetic

- The Driver Station must be connected to the robot. It stays the emergency stop.
- An OpMode must be INIT before START. The Drive Station page only enables START after INIT.
- A crash in the OpMode's `init()` shows on the Driver Station and in **Logs & Recordings**.

## A tuned value does nothing

- Read-only (grey) fields are `static final`; remove `final` in the code to make them tunable (see [Tuning](tuning.md)).
- Many values are read once at INIT. Stop the OpMode and INIT it again.
- A value copied into another `static final` field at startup (for example `TIME = timeFor(POWER)`) does not follow later changes to the original.

## The build fails

| Message | Fix |
|---|---|
| `Unsupported class file major version` or `jlink` errors | Choose **JDK 17** in the JDK list. |
| `Could not resolve ...` / `offline mode` | A dependency was never downloaded. Build once with internet (turn **Offline** off). |
| `SDK location not found` | Install the Android SDK (Android Studio does this) or set `sdk.dir` in `local.properties`. |
| Any Java error | It is in your code: the console shows the file and line. |

## The deploy fails

| Message | Fix |
|---|---|
| `no devices/emulators found` | Click **Connect** for Wi-Fi, or check the USB cable (some cables only charge). |
| `INSTALL_FAILED_UPDATE_INCOMPATIBLE` | The robot has the app signed by another computer. Uninstall it from the robot first (REV Hardware Client) or use the same computer's debug keystore. |
| `failed to connect to 192.168.43.1:5555` | Join the robot's Wi-Fi first; wait until the Driver Station connects. |

## No camera image

- The Limelight must be plugged into the Control Hub (the blue USB 3 port) and show a green light.
- Kinetic shows the stream through the robot (`/camera/limelight`). If the Limelight UI does not open on **Robot Web Apps**, try the direct address with the Limelight plugged into the laptop's USB instead.

## Values saved on the robot

The Driver Station shows a line at INIT when values saved on the robot differ from the code. Open **Tunables**, filter **Saved on robot**, and either **Write to code** and deploy, or **Revert** them.
