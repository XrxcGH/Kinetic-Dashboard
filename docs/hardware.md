# Hardware

The **Hardware** page starts with **Robot health** (the Hubs, Link and power, and Loop time cards), then shows the devices of the robot's active configuration and lets you test each one.

Robot health needs a Kinetic robot library with robot health (the one that ships with this app). With an older library, the cards say **No hub readings from this robot** or **No loop time from this robot**: update the library in your project, then build and deploy (see [Update the library](robot-setup.md#update-the-library)). Kinetic only reads the hubs; it never changes a hub setting, the hub LED, or the firmware.

While the robot is not responding, or after the connection is lost, the page says how old its readings are, such as **Last values, 0:20 ago**, and shows them in gray (see [Kinetic does not connect](troubleshooting.md#kinetic-does-not-connect)).

## Robot health

### Hubs card

One row per REV hub (the Control Hub's built-in hub and each Expansion Hub) in the active configuration. The top line names the configuration and the SDK and RC app versions (RC is short for Robot Controller).

While the card is on screen, Kinetic reads each hub's voltage, current, and temperature once a second. The card's **Hub readings** switch turns these hub readings on or off; it covers the hubs only and has no rate. It starts from **Settings > Network > Robot health > Read hub health automatically** (on by default), and a change lasts until you close Kinetic, for every Hubs card and **Hub health** card. With it off, the hubs show readings only while [Device readings](#device-readings) (top right of the page) is on. Each reading costs about three hub commands per hub, so it takes a little bus time from your OpMode. Kinetic never asks for hub readings during a replay, while the window is hidden, or in competition mode.

| Part | What it does |
|---|---|
| **Open Robot Controller console** | Opens the Robot Controller console (`http://<robot>:8080`) in your browser. Shown only while Kinetic is connected to a real robot over Wi-Fi. |
| **Hub LED codes** | What each hub LED pattern means, and the hub's electrical limits (see [Hub LED codes and limits](#hub-led-codes-and-limits)). |
| **Update with REV Hardware Client 2** | A short guide to updating hub firmware, with a button that starts REV Hardware Client 2 (see [Firmware and REV Hardware Client](#firmware-and-rev-hardware-client)). |
| **Version warnings** | Appear under the top line when a hub's firmware is old or the hubs differ, or when the season pack names a minimum version the robot is below (see [Version warnings](#version-warnings)). |
| **Faults** | Latched faults (see [Faults and the status bar](#faults-and-the-status-bar)), each with its time and **Clear**, plus **Clear all**. |
| **Hub warnings** | The warnings the FTC SDK itself raises about the hubs (low battery, a hub not responding, a reset, old firmware, an I2C device that did not answer, a missing hub). Each shows Kinetic's suggested fix and the SDK's own words. |
| The hub table | One row per hub; see below. On a narrow window each hub is a block instead of a row. |
| **Motor current** | One bar per DC motor; see [Motor current](#motor-current). |

The hub table:

| Column | What it shows |
|---|---|
| **Hub** | The configured name; whether it is the parent hub (the one the Robot Controller talks to) or a child on RS485; its address; and, for an Expansion Hub, how many blue blinks its LED gives (**LED: 2 blue blinks** for address 2). A hub that stopped responding gets an **LED codes** button. |
| **Input** | The battery voltage at the hub, the lowest input since the last OpMode INIT (**Min 11.8 V since INIT**), and a verdict (below). |
| **5 V rail** | The hub's 5 V auxiliary output. |
| **Current** | The hub's total current, with the GPIO and I2C bus currents under it. Point at the column title for the hub's limits. |
| **Temp.** | The hub's temperature. |
| **Bulk reads** | The hub's bulk caching mode while an OpMode is in INIT or running: `AUTO`, `MANUAL`, or **! OFF** (see [Bulk caching](#bulk-caching)). With no OpMode it reads **Set by the OpMode**: each OpMode sets its own mode. |
| **Firmware** | The hub firmware version and how the hub is connected: **Built into the Control Hub**, **Through Control Hub (RS485)** for a hub on RS485 behind another hub, or the serial number of a hub on USB. A note says **! Older than 1.8.2** (the version the SDK itself warns below) or **! Differs from** another hub that runs newer firmware. Update firmware with REV Hardware Client 2 (see [Firmware and REV Hardware Client](#firmware-and-rev-hardware-client)). |

A dash (**—**) means no reading has arrived yet. **Not reported by this SDK** means no hub sent that reading for several seconds: the FTC SDK on the robot does not offer it.

When the season pack limits actuators, the Hubs card header counts the configured motors and servos, such as "Motors 6 of 8, servos 9 of 8", with a warning mark over a limit. Only devices in the robot configuration are counted.

#### Version warnings

Kinetic reads the versions the robot reports and compares them. It never changes a version, and it never installs anything.

| Warning | When | What to do |
|---|---|---|
| **Firmware older than 1.8.2 on** a hub | A hub reports firmware below 1.8.2, the version the SDK itself warns below. The hub and its version are named. | Update the hub with **Update with REV Hardware Client 2**. |
| **The hubs run different firmware** | Two hubs report different versions. Both warnings show when an old hub sits next to a current one. | Update the hubs to the same current firmware. |
| **Season minimum versions** | The loaded season pack names a minimum for the SDK, the RC app, or the hub firmware. Each one gets a row: **Pass** (at or above), **Below**, or **Unknown** (not reported, or not comparable). The line under the rows names the rule and where the pack's rules come from. | For the hub firmware, use REV Hardware Client 2. For the SDK or the RC app, update the SDK in your project: Kinetic does not change your Gradle files, so the line under the rows links the FTC SDK releases while one is below. |

Kinetic has no season minimum of its own. With no season pack, or a pack that names no minimums, only the two firmware warnings show. A version Kinetic cannot read shows as unknown, never as a pass. The warnings show only while Kinetic is connected live.

The **Hub health** card shows the same firmware note and the same button, and Drive Tuning's Setup step shows a hub firmware line with the button too. Drive Tuning says **Kinetic knows no problem with it** when every hub is on the same version, 1.8.2 or newer: that is not a promise that your drive library's own firmware check will pass, because a library can set its own floor.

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

The words are the same ones the status bar and the **Battery** card use. The hubs share one battery, so their inputs should be close. When two hubs are more than 0.5 V apart while no OpMode runs, the card says **Check the XT30 plug and cable on** the lower hub. The 0.5 V is Kinetic's own rule of thumb, not a REV number.

#### Motor current

One bar per DC motor, grouped by hub and sorted by port, on a 0 to 10 A scale (10 A is REV's continuous rating for a motor port). The line on each bar marks **Motor current warning** from **Settings > Network > Robot health** (8 A by default). A motor above it shows **! Above 8.0 A**; above it on two readings in a row, it latches an **Over-current** fault.

Motor current comes from [Device readings](#device-readings) at 5 Hz or slower. Without them the card says so and offers **Turn on device readings (5 Hz)** (or **Slow device readings to 5 Hz** when they run faster), which works while an OpMode runs too and adds to the robot's loop time. You can also turn on **Device readings** at the top right of the page and choose 5 Hz or slower in its rate menu.

### Link and power card

Two plots on one time axis, over the last 2, 5, or 10 minutes:

- **Round trip (ms)**: the laptop link, Kinetic's own connection to the robot. Missed replies (no answer within 2 seconds) are ticks, and lost links are shaded **Link lost**. Dashed guides at 5, 50, and 250 ms follow ftc-docs' advice for the Driver Station's ping: 5 ms or less is very good, under 50 ms is responsive, and 250 ms or more for a while is poor. They are a yardstick only.
- **Battery and hub input (V)**: the battery and each hub's input voltage, with a dashed line at 9 V, the brownout sign. Hub inputs show while a Hubs card or Hub health card reads the hubs.

A short **Link and power** card shows one of the two plots (the round trip, or the power in a replay).

Under the plots: the round trip's median and worst, missed replies, lost links, and robot value messages each second. While a camera sends its frame rate, latency, or capture age (by role), a **Vision link** row shows them.

> **Laptop link (Kinetic's own connection), not the Driver Station link.** The card always says so: it measures Kinetic's Wi-Fi connection from the laptop. Kinetic cannot see the Driver Station's own link, ping, or signal strength; read those on the Driver Station.

The card sends nothing to the robot. The round trip is measured live only: a recording keeps it as the **Laptop link (ms)** series (see [Logs & Recordings](logs-replay.md#recordings)).

### Loop time card

How long one pass of your OpMode's loop takes, once a second: **Mean**, **95 of 100 within** (95 of 100 loops were this fast or faster), **Slowest**, and **Loops per second**, with a chart of the last 60 seconds that starts at 0. It shows numbers only, never good or bad colors: a good loop time depends on the robot.

Under the numbers:

- Where the timing comes from. Without any code, Kinetic times your OpMode's `telemetry.update()`, which is right when the OpMode calls it once per loop. An iterative `OpMode` that calls `telemetry.update()` in `loop()` is counted twice (the SDK calls it after each `loop()` too) and shows about half its real loop time. If your OpMode calls `Kinetic.loop()` once per loop, that gives the exact loop time instead (see [Loop time and robot health topics](robot-api.md#loop-time-and-robot-health-topics)).
- **Bulk reads**: each hub's bulk caching mode.
- **Kinetic's monitor**: how long one pass of Kinetic's hardware monitor takes, and its rate. This is the bus time the monitor costs.
- **Robot app memory**: how much of the robot app's memory is in use.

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
| **Over-current** | A motor read above **Motor current warning** on two readings in a row. |
| **Test stopped** | The Device Tester's guard stopped a test (see [Current limit and faults](#current-limit-and-faults)). |

While a fault is latched, the status bar at the bottom of the window shows a fault chip with the newest fault and its time (for example **Possible brownout 14:02**, and **(+1)** for each other fault) on every page. Click it to open the Hubs card. On a narrow window the chip shortens to **Fault**. The chip only reads what Kinetic already knows, so it shows in competition mode too.

Clear a fault on the Hubs card. The list starts over when Kinetic connects to a robot at another address. Kinetic's faults are display only: on the robot, Kinetic's guard stops only Kinetic's own tests (the Device Tester and Drive Tuning). Kinetic never stops your OpModes.

Each new hub warning from the SDK also shows once as a pop-up with the SDK's words and Kinetic's suggested fix, and as a line in the Kinetic log. A warning that clears and comes back shows again.

While a recording runs, each new fault and each lost and restored laptop link is marked in it (see [Events](logs-replay.md#events)).

### Bulk caching

Without bulk caching, each motor or encoder read is its own hub command. With it, one command reads the whole hub. gm0 recommends `AUTO` on every hub; see [gm0: bulk reads](https://gm0.org/en/latest/docs/software/tutorials/bulk-reads.html). When a hub reads **OFF** while an OpMode is in INIT or running, the Hubs card says so with that link. Before INIT the SDK leaves every hub OFF, which is normal: the OpMode sets the mode it uses. With `MANUAL`, your code clears the cache on each hub once per loop.

A motor's current in amps (`getCurrent`) and I2C devices are not in the bulk data, so each such read costs its own hub command whatever the mode. Libraries that read the hubs in their own background threads may compete with Kinetic's monitor for bus time; turn **Device readings** and **Hub readings** off while you measure loop time.

#### Match-safe over-current check

A motor's over-current flag is a different read from its amps. Your own code can read the flag with `DcMotorEx.isOverCurrent()`, for example to cut the power of a motor that stalls in a match. With `AUTO` or `MANUAL` bulk caching that read should cost no extra hub command (the SDK reads it from the bulk data; not yet hub-tested); with `OFF`, each read is its own hub command. That is only about the flag: the amps stay as described above.

Two things are not checked on a hub yet, so measure before you rely on this in a match: whether the flag is part of the bulk data, and how the flag behaves at the hub's own alert level. Kinetic does not set the alert level outside its own test OpModes: the Device Tester and Kinetic Mechanism Tuning set it for the motor they run and put it back (see [Current limit and faults](#current-limit-and-faults)). Kinetic does not read this flag in your OpModes: its own **Over-current** fault comes from the amps reading (see [Motor current](#motor-current)), and Kinetic never stops your OpModes. To see what a read costs, compare the **Loop time** card with it on and off.

## Configured devices

Every motor, servo, sensor, camera, and hub in the active configuration, grouped by type, with its name, class, and connection. The configuration name is shown at the top. Hub readings are in the Hubs card above.

The **Connection** column says where each device is: its hub with the port or I2C bus (**Control Hub, port 0**, **Expansion Hub 2, servo port 1**, **Control Hub, I2C bus 1**), **USB (network)** with the address for a Limelight 3A (it plugs into a USB port and acts as a network adapter there), or **USB** for a webcam; for a hub, how it is connected. Point at a cell to see the text the SDK reports. The SDK's own "Control Hub Portal" entry (a hub's USB connection, not a device your code uses) is not listed.

**Copy device report** puts the configuration and the latest hardware readings on the clipboard as plain text, to paste into a message to a mentor or a forum post. Nothing is sent anywhere. The devices are listed by type, then by name, every reading carries its unit, and there is no clock time in it, so the same robot gives the same text.

## Name check

A name that is off by one letter or one capital is the most common reason a robot does not start. Kinetic compares the names your code expects with the configuration:

- The expected names come from, in this order: a list you type (it is remembered); the string constants of a tunables group named `Hardware`, `HardwareNames`, `HardwareMap`, or `HardwareConfig` when your code registers one (for example `MyConstants.Hardware`, holding `FRONT_LEFT = "frontLeft"` and so on); or the names your TeamCode passes to `hardwareMap.get(...)`, found by reading the `.java` and `.kt` files of the project folder. The hint under the check says which source it used. A string in that group counts as a device name unless its field name ends with a setting word (such as `_FAMILY`, `_PIPELINE`, `_FORMAT`, `_MODE`, `_TYPE`, `_DIRECTION`, or `_PATH`) or its value is a number, an IP address, a path, or an AprilTag family (such as `36h11`), so a setting like `TAG_FAMILY = "36H11C"` kept in the same class is not checked.
- Each name shows **✓ Present** (green) or **✕ Missing** (red). A missing name shows the closest configured name, so `frontleft` vs. `frontLeft` is obvious. While the robot is not connected, names show **○ Not checked**.

## Wiring hints

The **Wiring hints** card reads the active configuration and suggests port changes that avoid known trouble. It reads only what the robot already sent, so it works with the robot idle and sends nothing, in competition mode too. It cannot see your wires, only the configuration, so every item is a suggestion, shown with a **Suggestion** badge, the devices it is about, and a link to the page it comes from. Suggestions are grouped by hub.

| Suggestion | When | Source |
|---|---|---|
| Dead-wheel encoder on motor port 1 or 2 | The Setup step of [Drive Tuning](drive-tuning.md) names a dead-wheel encoder on motor port 1 or 2, and motor port 0 or 3, on that hub or another, does not already read a dead wheel. Ports 0 and 3 count encoder pulses in hardware; ports 1 and 2 count them in software and can miss pulses from a fast, high-resolution encoder. | ftc-docs: Hub tips |
| Servos sharing power | Two servos sit on one servo port pair (ports 0 and 1, 2 and 3, or 4 and 5), which share 2 A, and another pair on that hub is free. | REV: Control Hub basics |
| **Sharing I2C bus 0 with the IMU** | Another I2C device is on bus 0 with the IMU. Devices on one bus take turns, so a slow or unplugged sensor there can hold up heading reads. | REV: I2C sensors |
| Color and distance sensors on one I2C bus | A REV Color Sensor V3 and a REV 2m Distance Sensor are on one bus. They share an address, so they need separate buses. | REV: I2C sensors |
| Two devices on one port | Two devices are configured on the same motor, servo, digital, or analog port, so the configuration probably lists one on the wrong port. | REV: Control Hub basics |

Until you name the dead-wheel encoders in Drive Tuning's Setup in this Kinetic session, the card lists the encoder rule on its **Not checked** line (it is skipped for a Pinpoint or a localizer without dead wheels). A rule that needs a reading the robot did not send (an older robot library without the I2C buses, or servo ports it did not report) is not guessed: the card lists it on a **Not checked** line. With nothing to suggest it says **No wiring suggestions for this configuration.**

The card says that the rules are new: they come from REV's documentation and FTC Docs, and have not been tried on a real robot yet. Treat a suggestion as a prompt to look, not as a fault.

## Device readings

**Device readings** (the switch at the top right of the page, also on the **Hardware monitor** card) turns on Kinetic's hardware monitor for every device. It reads every motor's power, encoder position, velocity, and (at 5 Hz or slower) current, every servo's position, and every analog input's voltage (at most 5 times a second). The rate menu beside the switch sets how often the robot sends the readings (1, 2, 5, 10, or 20 Hz; 10 Hz at first), and works while the switch is on. The line beside them states the cost: **Adds to the robot's loop time**, because each reading takes a little time on the robot's bus. It is off by default; turn it off when you test loop timing. It turns off when the robot disconnects, and it cannot be turned on during a replay or in competition mode. Readings also appear as `HW/<device>/…` topics for graphs. With it on, the robot also reads each hub's input voltage and current, at most twice a second. When a card stops asking for readings, Kinetic keeps them on for 5 seconds more, so moving between pages does not switch the monitor off and on.

The Hubs card's and the **Hub health** card's once-a-second hub readings do not need it: their own **Hub readings** switch turns on the hubs only (see [Hubs card](#hubs-card)).

## Device Tester

> **Put the robot on blocks.** Wheels and mechanisms move.

1. Click **Start Device Tester**. Kinetic runs the OpMode **Kinetic Device Tester** (INIT and START). START goes out only when the robot reports the tester in INIT within 5 s. STOP, another OpMode, a lost connection, or a pause of the computer cancels it. After a pause, the tester may be in INIT, where it moves nothing by itself: stop it, then start it again.
2. Motors: set a power or a velocity and press **Run 3 s**. After a 3 s countdown the motor runs for its run time, then stops (see [Running a motor by yourself](#running-a-motor-by-yourself)). It also stops if the laptop loses the connection for 1 s.
3. Servos: set a position. Continuous-rotation servos run like motors, at a power.
4. **STOP ALL** (red) stops every device at once, and the tester OpMode keeps running. **Esc** stops every device and ends the tester OpMode too: press **Start Device Tester** to go on.

Use it to check wiring, directions, and encoders one device at a time, before any OpMode drives the robot. In competition mode the tester sends nothing.

### Running a motor by yourself

One click runs a motor (or a continuous servo), so one person can step back and watch the mechanism. The general rules are in [Starting and stopping a test](tuning.md#starting-and-stopping-a-test).

- **Practice stopping**: the first run in each app session waits until you practice stopping once. Until then the tester card shows **Practice stopping** under the safety banner, and the run buttons are disabled. A practice on another page counts too.
- **Run 3 s** starts a 3 s countdown, and nothing is sent to the robot before 0. Then the motor runs at the card's power or velocity and stops by itself. Under **More** on each motor card, **Run time** sets the run from 1 to 10 s (3 s until you change it), and the button names it (for example **Run 5 s**). Each motor keeps its own.
- The run view shows the countdown, the time used, and a large **STOP**. **To stop:** any key (Space included), a click, or **STOP**. If it does not stop, press **STOP** on the Driver Station. If that fails, turn off the robot's main power switch if you can reach it safely. Keep clear of a raised lift or arm: it can drop when the power goes off. **Esc** stops every device and ends the tester OpMode too: press **Start Device Tester** to go on. Switching to another window, leaving the page, a connection change, the tester OpMode stopping, or a guard fault stops it too.
- When the run ends, the view says **Done**, **Stopped**, or **Canceled** and closes by itself after 3 s. **Fault** and **Not started** stay with the reason (for example **Start the Device Tester first.** or **Click the Kinetic window first.**) until you close them.
- In the desktop app, the laptop's display stays awake while the countdown or the run goes on with the robot connected.
- **Require holding the button**, in **Run options** on any Drive Tuning or Mechanisms test card, brings back hold-to-run: a motor runs only while you hold its button, and the cards have no **Run time**.

### Motor cards

- **Power or velocity.** A motor card has a **Power** and a **Velocity** mode (a continuous servo has power only). Velocity is in encoder ticks per second, and the hub's own velocity loop holds it (the motor runs in RUN_USING_ENCODER until the next power command; see [Hardware tester commands](protocol.md#device-tester)). Pick the motor from Kinetic's motor list, or **Other** and type its encoder counts per revolution, and the card shows the speed in **RPM** as well. Without a motor picked it says so instead of guessing.
- **Identify.** Spins the motor (or continuous servo) at 15% power for 0.3 s, so you can see which one the name belongs to. On a positional servo it wiggles the servo a little around the position you last set, then back, so set a position first.
- **Sign check.** Runs the motor forward at a low power for 0.3 s and reads its encoder: **ok** (the encoder counted up), **reversed** (it counted down), **no encoder change** (check the encoder cable), or **current with no motion** (the motor pulled current but did not move: it is stuck, or its power cable is loose). It runs only while nothing else moves, and the result clears when something interrupts it.
- **Strip chart.** With the device readings on (top right), each card draws the last 10 seconds of its device: a motor's position and velocity (and its current, when the monitor sends it), a continuous servo's power, and a servo's commanded position. The numbers under it are the device readings.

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
- **Current checks**: turning them off asks first, because a stalled motor then keeps pulling high current while it runs. Brownout and hub checks stay on, and the current checks turn back on when the tester stops.
- **Fault**: when the guard trips, a red banner says what happened and what to check, and every motor's run button reads **Clear the fault to run again**. Servo positions still work. Fix the cause, then press **Clear** on the banner: it clears the fault and enables the disabled motor again.
- **Motor disable**: after an over-current or a stall, the tester sets that motor's power to 0 and disables its port on the hub, so it cannot move until you press **Clear** or the tester stops.
- **Last run**: under each motor, the peak and average current of its last run, and on the motor you ran last, the lowest hub input during that run.
- **Driver Station**: the tester's telemetry shows the fault, the current limit (or **off**), and, below 12 V, a battery note. The battery note never blocks the tester; with no battery reading at all (0.5 V or less), the tester refuses to run a motor.

The fault also latches **Test stopped** in the status bar's fault chip and on the Hubs card (see [Faults and the status bar](#faults-and-the-status-bar)). **Clear** on the banner lets the tester run again; clear **Test stopped** on the Hubs card.

When the tester OpMode stops, every disabled motor is enabled again and every motor's current alert goes back to what it was. With a robot library that has no guard, the page shows a note: update the robot code to get the current limit. What to do after each kind of trip is in [The Device Tester stopped](troubleshooting.md#the-device-tester-stopped).

## Robot check

The **Robot check** card, under the Device Tester, tests your sensors one at a time by hand: the IMU, switches, distance sensors, and color sensors. It reads sensors only and drives no motor or servo, so nothing on the robot moves. It works only while the **Kinetic Device Tester** OpMode runs (INIT or START it from the Device Tester card above), because the robot reads the sensors on that OpMode's own thread. With competition mode on, the card sends nothing to the robot.

The sensors come from the active configuration, with the ones on your expected names list first (see [Name check](#name-check)); Kinetic assumes no names of its own. Each sensor has **Watch this sensor**, and the card says how many sensors are watched at once: **up to 4**. The robot reads a watched sensor at most 10 times a second, and stops reading it 2 seconds after Kinetic stops asking and when the tester stops. A sensor the SDK does not report a reading for shows **Not reported by this SDK** in the Kinetic log, and its reading stays empty. If the robot refuses a watch, the sensor's card says why, for example that the name is not a sensor.

Pick a sensor, press **Start** on a test, and follow its steps. Run one test at a time. Each result is an icon and a word, never color alone: **Pass**, **Fail**, **Try again** (no reading came, or the move was off, so do it again), or **Information**.

One person can do the hands-on tests (**IMU sign**, **Switch**, **Distance**, and **Color**). Each waits at least 30 s for you after **Start**, so you can walk to the robot, and shows the seconds left. The switch's 10 s window starts at its first change. A tick plays each time the test sees a reading it expects (a switch change, the IMU turned far enough, or the color changed), and a chime plays when the test ends (the fault sound for **Fail** or **Try again**). **Sounds**, **Volume**, and **Say the steps out loud** in **Run options** (on any Drive Tuning or Mechanisms test card) apply.

| Test | What you do | Result |
|---|---|---|
| **IMU sign** | Put the robot flat on the floor, press **Start**, turn it about 90° counterclockwise seen from above, hold it still, and press **Done**. | **Pass** when yaw rises by 60° to 120°. **Fail** when yaw falls: the IMU's orientation in your code is wrong. Otherwise **Try again**. |
| **IMU drift at rest** | Leave the robot still and press **Start**. Do not touch it for 10 s. | **Information** only: degrees of drift per minute. It is not a pass or a fail. |
| **Switch** (touch sensor or digital channel) | Press **Start**, then press the switch and let it go within 10 s. | **Pass** when the state changed both ways. **Fail** when it never changed within 30 s, or only one way: check the wiring and the port. |
| **Distance** | Point the sensor at open space and press **Start**. Hold a hand or a card close in front of it, then take it away. | **Pass** when the reading is finite and changes by more than 20%. **Fail** when it does not. |
| **Color** | Press **Start** with a colored card close to the sensor, swap it for a plain surface, and press **Done**. | **Pass** when red, green, or blue changed by more than 20%. **Fail** when none did. Both readings are kept, so you can use them for your own thresholds. |

When a test cannot start, the card says why next to **Start**: competition mode is on, the robot is not connected, the robot code has no **Kinetic Device Tester** OpMode, the Device Tester is not running, the sensor is not watched, or another test is running.

Kinetic keeps the session's last result for each test. **Save to Test Day** adds the report to the open checklist's robot check step as evidence (see [Test Day](test-day.md#step-suggestions)), and **Clear results** removes it. The card is marked **Not yet hub-tested**: the sensor reads work on the simulator, and a result on a real robot may need a second look. The simulator has a synthetic IMU, touch sensor, and distance sensor, so you can try the card without a robot.

Under **More checks** the card links the checks that live elsewhere: motor and encoder direction (**Sign check** on each motor card of the Device Tester), each mechanism's Check step ([Mechanisms](mechanisms.md)), and the IMU orientation and odometry pods in the Setup step of [Drive Tuning](drive-tuning.md). If a check does not pass, see [Robot check fails or shows no reading](troubleshooting.md#robot-check-fails-or-shows-no-reading).

## Settings snapshot

The **Settings snapshot** card, under the Robot check, reads the settings of one motor, servo, or continuous servo from the robot, so you can put them in your code. It only reads: nothing moves, and nothing is saved.

1. Start the **Kinetic Device Tester** from the Device Tester card above (INIT or START). The robot reads the device on that OpMode's own thread.
2. Pick the device from the active configuration and press **Read settings**. The robot reads it once.
3. Press **Copy as Java** to copy the settings as setter lines, with the `hardwareMap` lookup by the device's own name.

| Device | What it reads |
|---|---|
| Motor | Run mode, direction, zero power behavior, and target position tolerance. The PIDF coefficients of two run modes only: `RUN_USING_ENCODER` and `RUN_TO_POSITION`. |
| Servo or continuous servo | Direction, and the PWM range when the servo reports one. |

Only what the SDK reports is listed and copied: a setting the device or the SDK does not report is left out. In the copied Java, `RUN_TO_POSITION` is a comment (the SDK needs a target position before that mode), and its PIDF is written as `setPositionPIDFCoefficients(p)`, since that mode uses only P.

With competition mode on, the card sends nothing to the robot. It needs the robot library from this version of Kinetic; an older library refuses **Read settings**, so update the robot code first.

## Firmware and REV Hardware Client

Kinetic never updates firmware and never changes hub settings. For firmware updates, hub addresses, and other hub settings, use REV's own app, REV Hardware Client 2.

### Update with REV Hardware Client 2

The **Update with REV Hardware Client 2** button is on the Hubs card, on the **Hub health** card when a hub's firmware is old or the hubs differ, and in Drive Tuning's Setup step. It opens a short guide:

1. Connect the hub to this laptop with a USB cable and open it in REV Hardware Client 2.
2. Update the hub there.
3. Power-cycle the hub: turn the robot off, then on again.
4. Reconnect Kinetic.

The guide adds three rules: keep the hub powered during an update (a charged battery connected and the power switch on), update an Expansion Hub through its own USB port and not through the RS485 cable to the Control Hub, and close REV Hardware Client 2 before you deploy from Kinetic, because both use adb. Its main button reads **Open REV Hardware Client 2** when Kinetic finds it on this laptop (**Open REV Hardware Client (legacy)** when only the older client is installed), and **Download REV Hardware Client 2** when it finds neither, which opens REV's download page in your web browser. Kinetic only reads the versions the robot reports: it never flashes firmware or installs apps.

### From Robot Web Apps

Kinetic also starts it from **Robot Web Apps > Tools and docs > Desktop tools**. It looks for REV Hardware Client in the usual install places on Windows, macOS, and Linux:

| The button reads | Meaning |
|---|---|
| **REV Hardware Client 2** | REV Hardware Client 2 is installed. Click to start it. |
| **REV Hardware Client (legacy)** | Only the older REV Hardware Client is installed. Click to start it, or install version 2. |
| **Download REV Hardware Client 2** | Kinetic found neither (or runs in a web browser). Click to open REV's download page. Kinetic never downloads or installs it for you. |

Close REV Hardware Client before you deploy from Kinetic: both use adb, and they can get in each other's way (see [Deploy fails while REV Hardware Client is open](troubleshooting.md#deploy-fails-while-rev-hardware-client-is-open)).
