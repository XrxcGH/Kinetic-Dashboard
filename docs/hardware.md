# Hardware

The **Hardware** page starts with **Robot health** (the Hubs, Link and power, and Loop time cards), then shows the devices of the robot's active configuration and lets you test each one.

Robot health needs a Kinetic robot library with robot health (the one that ships with this app). With an older library, the cards say **No hub readings from this robot** or **No loop time from this robot**: update the library in your project, then build and deploy (see [Put Kinetic in your robot code](robot-setup.md)). Kinetic only reads the hubs; it never changes a hub setting, the hub LED, or the firmware.

## Robot health

### Hubs card

One row per REV hub (the Control Hub's built-in hub and each Expansion Hub) in the active configuration. The top line names the configuration and the SDK and Robot Controller app versions.

While the card is on screen, Kinetic reads each hub's voltage, current, and temperature once a second. The card's **Live hub readings** switch turns these hub readings on or off; it covers the hubs only and has no rate. It starts from **Settings > Network > Robot health > Read hub health automatically** (on by default), and a change lasts until you close Kinetic, for every Hubs card and **Hub health** widget. With it off, the hubs show readings only while [Live readings](#live-readings) (top right of the page) is on. Each reading costs about three hub commands per hub, so it takes a little bus time from your OpMode. Kinetic never asks for hub readings during a replay, while the window is hidden, or in competition mode.

| Part | What it does |
|---|---|
| **Open Robot Controller console** | Opens the Robot Controller console (`http://<robot>:8080`) in your browser. Shown only while Kinetic is connected to a real robot over Wi-Fi. |
| **Hub LED codes** | What each hub LED pattern means, and the hub's electrical limits (see [Hub LED codes and limits](#hub-led-codes-and-limits)). |
| **Faults** | Latched faults (see [Faults and the status bar](#faults-and-the-status-bar)), each with its time and **Clear**, plus **Clear all**. |
| **Hub warnings** | The warnings the FTC SDK itself raises about the hubs (low battery, a hub not responding, a reset, old firmware, an I2C device that did not answer, a missing hub). Each shows Kinetic's suggested fix and the SDK's own words. |
| The hub table | One row per hub; see below. On a narrow window each hub is a block instead of a row. |
| **Motor current** | One bar per DC motor; see [Motor current](#motor-current). |

The hub table:

| Column | What it shows |
|---|---|
| **Hub** | The configured name; whether it is the parent hub (the one the Robot Controller talks to) or a child on RS485; its address; and, for an Expansion Hub, how many blue blinks its LED gives (**LED: 2 blue blinks** for address 2). A hub that stopped responding gets an **LED codes** button. |
| **Input** | The battery voltage at the hub, the lowest input since the last OpMode INIT (**min 11.8 V since INIT**), and a verdict (below). |
| **5 V rail** | The hub's 5 V auxiliary output. |
| **Current** | The hub's total current, with the GPIO and I2C bus currents under it. Point at the column title for the hub's limits. |
| **Temp.** | The hub's temperature. |
| **Bulk reads** | The hub's bulk caching mode while an OpMode is in INIT or running: `AUTO`, `MANUAL`, or **! OFF** (see [Bulk caching](#bulk-caching)). With no OpMode it reads **Set by the OpMode**: each OpMode sets its own mode. |
| **Firmware** | The hub firmware version and how the hub is connected: **Built into the Control Hub**, **Through Control Hub (RS485)** for a hub on RS485 behind another hub, or the serial number of a hub on USB. A note says **! Older than 1.8.2** (the version the SDK itself warns below) or **! Differs from** another hub that runs newer firmware. Update firmware with REV Hardware Client (see [Firmware and REV Hardware Client](#firmware-and-rev-hardware-client)). |

A dash (**—**) means no reading has arrived yet. **Not reported by this SDK** means no hub sent that reading for several seconds: the FTC SDK on the robot does not offer it.

#### Input voltage verdicts

Each verdict is an icon and words, never color alone. The first one that applies is shown:

| Verdict | When |
|---|---|
| **✕ Not responding** | The SDK says the hub stopped answering. Check its power plug and cable, then read its LED. |
| **✕ No 12 V battery reading** | 0.5 V or less: the hub has USB power only, or the battery is off. |
| **✕ The hub LED blinks orange below 7 V** | Below 7 V. |
| **✕ Below the hub's minimum input (8 V)** | Below 8 V, the lowest input REV rates the hub for. |
| **✕ Possible brownout** | The lowest input since INIT fell to 9 V or less (REV's brownout sign), with the time the fault was latched. See [Possible brownout](troubleshooting.md#possible-brownout). |
| **• Under load** | An OpMode is running. The voltage sags under load, so the resting levels below do not apply. |
| **✕ Low: charge it** | Below 12.0 V while no OpMode runs. |
| **! Getting low** | Below 12.6 V while no OpMode runs. |
| **✓ Good** | 12.6 V or more while no OpMode runs. |
| **– No reading** | No input voltage yet. |

The hubs share one battery, so their inputs should be close. When two hubs are more than 0.5 V apart while no OpMode runs, the card says **Check the XT30 plug and cable on** the lower hub. The 0.5 V is Kinetic's own rule of thumb, not a REV number.

#### Motor current

One bar per DC motor, grouped by hub and sorted by port, on a 0 to 10 A scale (10 A is REV's continuous rating for a motor port). The line on each bar marks **Warn above** from **Settings > Network > Robot health** (8 A by default). A motor above it shows **! Above 8.0 A**; above it on two readings in a row, it latches an **Over-current** fault.

Motor current comes from [Live readings](#live-readings) at 5 Hz or slower. Without them the card says so: turn on **Live readings** (top right of the page) and choose 5 Hz or slower in its rate menu.

### Link and power card

Two plots on one time axis, over the last 2, 5, or 10 minutes:

- **Round trip (ms)**: the laptop link, Kinetic's own connection to the robot. Missed pongs (no answer within 2 seconds) are ticks, and lost links are shaded **Link lost**. Dashed guides at 5, 50, and 250 ms follow ftc-docs' advice for the Driver Station's ping: 5 ms or less is very good, under 50 ms is responsive, and 250 ms or more for a while is poor. They are a yardstick only.
- **Battery and hub input (V)**: the battery and each hub's input voltage, with a dashed line at 9 V, the brownout sign. Hub inputs show while a Hubs card or Hub health widget reads the hubs.

Under the plots: the round trip's median and worst, missed pongs, lost links, and robot value messages per second. While a camera sends its frame rate, latency, or capture age (by role), a **Vision link** row shows them.

> **Laptop link (Kinetic's own connection), not the Driver Station link.** The card always says so: it measures Kinetic's Wi-Fi connection from the laptop. Kinetic cannot see the Driver Station's own link, ping, or signal strength; read those on the Driver Station.

The card sends nothing to the robot. The round trip is measured live only: a recording keeps it as the **Laptop link (ms)** series (see [Logs & Recordings](logs-replay.md#recordings)).

### Loop time card

How long one pass of your OpMode's loop takes, once a second: **Mean**, **95th percentile** (95 of 100 loops were this fast or faster), **Slowest**, and **Loops per second**, with a 60-second trend. It shows numbers only, never good or bad colors: a good loop time depends on the robot.

Under the numbers:

- Where the timing comes from. Without any code, Kinetic times your OpMode's `telemetry.update()`, which is right when the OpMode calls it once per loop. An iterative `OpMode` that calls `telemetry.update()` in `loop()` is counted twice (the SDK calls it after each `loop()` too) and shows about half its real loop time. If your OpMode calls `Kinetic.loop()` once per loop, that gives the exact loop time instead (see [Loop time and robot health topics](robot-api.md#loop-time-and-robot-health-topics)).
- **Bulk reads**: each hub's bulk caching mode.
- **Kinetic's monitor**: how long one pass of Kinetic's hardware monitor takes, and its rate. This is the bus time the monitor costs.
- **JVM heap**: how much of the robot app's memory is in use.

### Hub LED codes and limits

**Hub LED codes** on the Hubs card (and on a hub that stopped responding) opens this in Kinetic's own words. For the full details, see REV's [LED blink codes](https://docs.revrobotics.com/duo-control/troubleshooting-the-control-system/led-blink-codes) and [Control Hub basics](https://docs.revrobotics.com/duo-control/control-system-overview/control-hub-basics), and ftc-docs' [managing a Control Hub](https://ftc-docs.firstinspires.org/programming_resources/shared/managing_control_hub/Managing-a-Control-Hub.html).

| LED | Meaning | What to do |
|---|---|---|
| Solid green | The hub is talking to the Robot Controller. | Nothing. |
| Green with blue blinks about every 5 s (Expansion Hub) | The number of blinks is the hub address (2 from the factory; firmware 1.7.0 or newer). | Compare it with the address on the Hubs card. |
| Solid blue | Powered, and waiting for the Robot Controller. | On a Control Hub for more than 30 s, the Robot Controller app is not talking to the hub: update all software first. |
| Blinking blue | The keep-alive timed out. It clears when the Robot Controller talks to the hub again. | Check the Robot Controller app and the hub's cable. |
| Blinking orange | The battery is below 7 V, or the hub has USB power only. | Connect a charged battery and check the XT30 plug. |
| Magenta or yellow blink after a short button press | The Wi-Fi band switched: magenta is 5 GHz, yellow is 2.4 GHz. | Reconnect the Driver Station and the laptop. |
| Many colors while the button is held at power-on | A Wi-Fi factory reset: the name and password go back to the defaults, and the band to 2.4 GHz. | Set the password again and switch back to 5 GHz. |
| Dark, or no answer after a failed update | Not on REV's LED page. | Use REV Hardware Client and REV's Expansion Hub troubleshooting. |

The hub's electrical limits, from REV's Control Hub basics:

| What | Limit |
|---|---|
| Battery input | 8 V minimum, 12 V typical, 15 V maximum. The LED blinks orange below 7 V. |
| Motor ports | 10 A continuous each, 20 A at most (fuse limited). The outputs protect themselves near their heat limit. |
| Servo ports | 2 A per pair of ports. |
| +5 V ports | The two ports share 2 A. |
| Servo and +5 V ports together | 5 A. |
| I2C | Four buses, 500 mA per port. |

### Faults and the status bar

Kinetic latches these faults and keeps each one until you clear it:

| Fault | When |
|---|---|
| **Possible brownout** | A hub's lowest input since INIT fell to 9 V or less. |
| **Hub not responding** | A hub stopped answering. |
| **Over-current** | A motor read above **Warn above** on two readings in a row. |
| **Test stopped** | The Device Tester's guard stopped a test (see [Current limit and faults](#current-limit-and-faults)). |

While a fault is latched, the status bar at the bottom of the window shows a fault chip with the newest fault and its time (for example **Possible brownout 14:02**, and **(+1)** for each other fault) on every page. Click it to open the Hubs card. On a narrow window the chip shortens to **Fault**. The chip only reads what Kinetic already knows, so it shows in competition mode too.

Clear a fault on the Hubs card. The list starts over when Kinetic connects to a robot at another address. Kinetic's faults are display only: on the robot, Kinetic's guard stops only Kinetic's own tests (the Device Tester and Drive Tuning). Kinetic never stops your OpModes.

Each new hub warning from the SDK also shows once as a pop-up (**Hub warning**) with Kinetic's suggested fix and the SDK's words, and as a line in the Kinetic log. A warning that clears and comes back shows again.

While a recording runs, each new fault and each lost and restored laptop link is marked in it (see [Events](logs-replay.md#events)).

### Bulk caching

Without bulk caching, each motor or encoder read is its own hub command. With it, one command reads the whole hub. gm0 recommends `AUTO` on every hub; see [gm0: bulk reads](https://gm0.org/en/latest/docs/software/tutorials/bulk-reads.html). When a hub reads **OFF** while an OpMode is in INIT or running, the Hubs card says so with that link. Before INIT the SDK leaves every hub OFF, which is normal: the OpMode sets the mode it uses. With `MANUAL`, your code clears the cache on each hub once per loop.

Motor current and I2C devices are not in the bulk data, so each such read costs its own hub command whatever the mode. Libraries that read the hubs in their own background threads may compete with Kinetic's monitor for bus time; turn **Live readings** and **Live hub readings** off while you measure loop time.

## Configured devices

Every motor, servo, sensor, camera, and hub in the active configuration, grouped by type, with its name, class, and connection. The configuration name is shown at the top. Hub readings are in the Hubs card above.

The **Connection** column says where each device is: its hub with the port or I2C bus (**Control Hub, port 0**, **Expansion Hub 2, servo port 1**, **Control Hub, I2C bus 1**), **USB (network)** with the address for a Limelight 3A (it plugs into a USB port and acts as a network adapter there), or **USB** for a webcam; for a hub, how it is connected. Point at a cell to see the text the SDK reports. The SDK's own "Control Hub Portal" entry (a hub's USB connection, not a device your code uses) is not listed.

**Copy device report** puts the configuration and the latest hardware readings on the clipboard as plain text, to paste into a message to a mentor or a forum post. Nothing is sent anywhere. The devices are listed by type, then by name, every reading carries its unit, and there is no clock time in it, so the same robot gives the same text.

## Name check

A name that is off by one letter or one capital is the most common reason a robot does not start. Kinetic compares the names your code expects with the configuration:

- The expected names come from, in this order: a list you type (it is remembered); the string constants of a tunables group named `Hardware`, `HardwareNames`, `HardwareMap`, or `HardwareConfig` when your code registers one (for example `MyConstants.Hardware`, holding `FRONT_LEFT = "frontLeft"` and so on); or the names your TeamCode passes to `hardwareMap.get(...)`, found by reading the `.java` and `.kt` files of the project folder. The hint under the check says which source it used. A string in that group counts as a device name unless its field name ends with a setting word (such as `_FAMILY`, `_PIPELINE`, `_FORMAT`, `_MODE`, `_TYPE`, `_DIRECTION`, or `_PATH`) or its value is a number, an IP address, a path, or an AprilTag family (such as `36h11`), so a setting like `TAG_FAMILY = "36H11C"` kept in the same class is not checked.
- Each name shows **✓ Present** (green) or **✕ Missing** (red). A missing name shows the closest configured name, so `frontleft` vs. `frontLeft` is obvious. While the robot is not connected, names show **○ Not checked**.

## Live readings

**Live readings** (the switch at the top right of the page, also on the **Hardware monitor** widget) turns on Kinetic's hardware monitor for every device. It reads every motor's power, encoder position, velocity, and (at 5 Hz or slower) current, every servo's position, and every analog input's voltage (at most 5 times a second). The rate menu beside the switch sets how often the robot sends the readings (1, 2, 5, 10, or 20 Hz; 10 Hz at first), and works while the switch is on. The line beside them states the cost: **Adds to the robot's loop time**, because each reading takes a little time on the robot's bus. It is off by default; turn it off when you test loop timing. It turns off when the robot disconnects, and it cannot be turned on during a replay or in competition mode. Readings also appear as `HW/<device>/…` topics for graphs. With it on, the robot also reads each hub's input voltage and current, at most twice a second.

The Hubs card's and the **Hub health** widget's once-a-second hub readings do not need it: their own **Live hub readings** switch turns on the hubs only (see [Hubs card](#hubs-card)).

## Device Tester

> **Put the robot on blocks.** Wheels and mechanisms move.

1. Click **Start Device Tester**. Kinetic runs the OpMode **Kinetic Device Tester** (INIT and START).
2. Motors: hold the power slider (hold-to-run: the motor stops when you let go or if the laptop loses the connection for 1 s).
3. Servos: set a position. Continuous-rotation servos: hold a power.
4. **STOP ALL** (red), or **Esc** anywhere on the page, stops every device at once. Stopping the OpMode does too.

Use it to check wiring, directions, and encoders one device at a time, before any OpMode drives the robot. In competition mode the tester sends nothing.

### Motor cards

- **Power or velocity.** A motor card has a **Power** and a **Velocity** mode (a continuous servo has power only). Velocity is in encoder ticks per second, and the hub's own velocity loop holds it (the motor runs in RUN_USING_ENCODER until the next power command; see [Hardware tester commands](protocol.md#device-tester)). Pick the motor from Kinetic's motor list, or **Other** and type its encoder counts per revolution, and the card shows the speed in **RPM** as well. Without a motor picked it says so instead of guessing.
- **Identify.** Spins the motor (or continuous servo) at 15% power for 0.3 s, so you can see which one the name belongs to. On a positional servo it wiggles the servo a little around the position you last set, then back, so set a position first.
- **Sign check.** Runs the motor forward at a low power for 0.3 s and reads its encoder: **ok** (the encoder counted up), **reversed** (it counted down), **no encoder change** (check the encoder cable), or **current with no motion** (the motor pulled current but did not move: it is stuck, or its power cable is loose). It runs only while nothing else moves, and the result clears when something interrupts it.
- **Strip chart.** With the live readings on (top right), each card draws the last 10 seconds of its device: a motor's position and velocity (and its current, when the monitor sends it), a continuous servo's power, and a servo's commanded position. The numbers under it are the live readings.

### Paired motors

For two motors that drive one mechanism (a two-motor lift). Pick the two motors, pick a power (0.1 to 0.3, either direction), and press **Nudge both**: they run together for 0.3 s and stop early if their moves drift apart. The result says whether they moved the same way and by the same amount: **ok**, **diverged**, **opposite** (the encoders counted in opposite directions: reverse one motor), or **no encoder change**. Run it before the [Mechanisms](mechanisms.md) page's Check step.

### Servo range finder

A servo card has a range finder for finding the safe range of a claw, a wrist, or a gate:

1. Move the servo with the position slider, the fine jog buttons, or the quick positions.
2. **Mark min** and **Mark max** at the two ends you want. From then on, commands are held inside the marked range, on the laptop and on the robot (the marks are sent as the tester's servo range).
3. Save named positions your code uses (a claw's open and closed, for example), and **Copy** the range and positions as Java constants. Nothing is sent when you copy.
4. **PWM off** makes the servo go limp so you can move it by hand; any move or **PWM on** makes it hold again. A servo that supports it can also take a PWM range, behind a warning.

A standard servo cannot report where it is: the page shows the last command, not a measurement. A **feedback servo** can: under **Positions, feedback, and PWM**, pick the analog input it is wired to, and the page shows the measured position (0 to 3.3 V is 0 to 1). This needs a robot library that publishes each AnalogInput's voltage as `HW/<name>/voltage` with the hardware monitor on; the picker shows only when the configuration has an analog input. The library that ships with this version of Kinetic publishes it, at most 5 times a second, while the hardware monitor reads every device. The simulator does not publish it, so on the simulator the readout has nothing to show.

The [Mechanisms](mechanisms.md) page uses the same range finder for a servo-positions mechanism.

### Current limit and faults

The tester has a guard on the robot. While the tester runs, it watches the hub input voltage and the current of the motors you run:

| Trip | What stops |
|---|---|
| A hub's input at or below 9 V on two readings in a row (a brownout sign), a hub that stops responding, a hub that resets or loses power, or no battery | Everything. |
| A motor above the **Current limit** for 0.3 s, or the hub's current alert for that motor on two readings in a row (a stalled motor) | That motor, which is disabled until you clear the fault. |

- **Current limit**: 0.1 to 15 A. The field starts at **Device Tester current limit** in **Settings > Network > Robot health** (8 A by default); a value you type here lasts until you leave the **Hardware** page, and Kinetic sends it to the robot each time the tester starts and whenever you change it. Below 2 A, a note says that is only for checking the guard on a free-spinning motor.
- **Current alert**: the first time you run a motor, the tester sets that motor's current alert on its hub to the current limit, and puts the old alert back when the tester stops. The hub raises the alert when the motor pulls more than that; the guard counts it as a stall when the alert is up on two readings in a row.
- **Current checks**: turning them off asks first, because a stalled motor then keeps pulling high current while you hold its button. Brownout and hub checks stay on, and the current checks turn back on when the tester stops.
- **Fault**: when the guard trips, a red banner says what happened and what to check, and every hold button reads **Clear the fault to run again**. Servo positions still work. Fix the cause, then press **Clear** on the banner: it clears the fault and enables the disabled motor again.
- **Motor disable**: after an over-current or a stall, the tester sets that motor's power to 0 and disables its port on the hub, so it cannot move until you press **Clear** or the tester stops.
- **Last hold**: under each motor, the peak and average current of its last hold, and on the motor you held last, the lowest hub input during that hold.
- **Driver Station**: the tester's telemetry shows the fault, the current limit (or **off**), and, below 12 V, a battery note. The battery note never blocks the tester; with no battery reading at all (0.5 V or less), the tester refuses to run a motor.

The fault also latches **Test stopped** in the status bar's fault chip and on the Hubs card (see [Faults and the status bar](#faults-and-the-status-bar)). **Clear** on the banner lets the tester run again; clear **Test stopped** on the Hubs card.

When the tester OpMode stops, every disabled motor is enabled again and every motor's current alert goes back to what it was. With a robot library that has no guard, the page shows a note: update the robot code to get the current limit. What to do after each kind of trip is in [The Device Tester stopped](troubleshooting.md#the-device-tester-stopped).

## Firmware and REV Hardware Client

Kinetic never updates firmware and never changes hub settings. For firmware updates, hub addresses, and other hub settings, use REV's own app, the REV Hardware Client.

Kinetic starts it for you from **Robot Web Apps > Tools and docs > Desktop tools**. It looks for REV Hardware Client in the usual install places on Windows, macOS, and Linux:

| The button reads | Meaning |
|---|---|
| **REV Hardware Client 2** | REV Hardware Client 2 is installed. Click to start it. |
| **REV Hardware Client (legacy)** | Only the older REV Hardware Client is installed. Click to start it, or install version 2. |
| **Download REV Hardware Client 2** | Kinetic found neither (or runs in a web browser). Click to open REV's download page. Kinetic never downloads or installs it for you. |

Close REV Hardware Client before you deploy from Kinetic: both use adb, and they can get in each other's way (see [Deploy fails while REV Hardware Client is open](troubleshooting.md#deploy-fails-while-rev-hardware-client-is-open)).
