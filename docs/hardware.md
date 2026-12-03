# Hardware

The **Hardware** page shows the devices of the robot's active configuration and lets you test each one.

## Configured devices

Every motor, servo, sensor, camera, and hub in the active configuration, grouped by type, with its name, class, and port. The configuration name is shown at the top.

## Name check

A name that is off by one letter or one capital is the most common reason a robot does not start. Kinetic compares the names your code expects with the configuration:

- The expected names come from, in this order: a list you type (it is remembered); the string constants of a tunables group named `Hardware`, `HardwareNames`, `HardwareMap`, or `HardwareConfig` when your code registers one (for example `MyConstants.Hardware`, holding `FRONT_LEFT = "frontLeft"` and so on); or the names your TeamCode passes to `hardwareMap.get(...)`, found by reading the `.java` and `.kt` files of the project folder. The hint under the check says which source it used. A string in that group counts as a device name unless its field name ends with a setting word (such as `_FAMILY`, `_PIPELINE`, `_FORMAT`, `_MODE`, `_TYPE`, `_DIRECTION`, or `_PATH`) or its value is a number, an IP address, a path, or an AprilTag family (such as `36h11`), so a setting like `TAG_FAMILY = "36H11C"` kept in the same class is not checked.
- Each name shows **✓ Present** (green) or **✕ Missing** (red). A missing name shows the closest configured name, so `frontleft` vs. `frontLeft` is obvious. While the robot is not connected, names show **○ Not checked**.

## Live readings

Turn on the **hardware monitor** to read every motor's power, encoder position, velocity, and (at 5 Hz or slower) current, and every servo's position. It is off by default because each reading costs a little time on the robot's bus; turn it off when you test loop timing. Readings also appear as `HW/<device>/…` topics for graphs.

## Device tester

> **Put the robot on blocks.** Wheels and mechanisms move.

1. Click **Start device tester**. Kinetic runs the OpMode **Kinetic Device Tester** (INIT and START).
2. Motors: hold the power slider (hold-to-run: the motor stops when you let go or if the laptop loses the connection for 1 s).
3. Servos: set a position. Continuous-rotation servos: hold a power.
4. **STOP ALL** (red) stops every device at once. Stopping the OpMode does too.

Use it to check wiring, directions, and encoders one device at a time, before any OpMode drives the robot.

## Firmware and REV Hardware Client

Kinetic never updates firmware and never changes hub settings. For firmware updates, hub addresses, and other hub settings, use REV's own app, the REV Hardware Client.

Kinetic starts it for you from **Robot Web Apps → Tools on this laptop**. It looks for REV Hardware Client in the usual install places on Windows, macOS, and Linux:

| The button reads | Meaning |
|---|---|
| **REV Hardware Client 2** | REV Hardware Client 2 is installed. Click to start it. |
| **REV Hardware Client (legacy)** | Only the older REV Hardware Client is installed. Click to start it, or install version 2. |
| **Download REV Hardware Client 2** | Kinetic found neither (or runs in a web browser). Click to open REV's download page. Kinetic never downloads or installs it for you. |

Close REV Hardware Client before you deploy from Kinetic: both use adb, and they can get in each other's way (see [Deploy fails while REV Hardware Client is open](troubleshooting.md#deploy-fails-while-rev-hardware-client-is-open)).
