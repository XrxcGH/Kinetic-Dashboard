# Coming from FTC Dashboard or Panels

Your TeamCode already uses FTC Dashboard or Panels, and you want to try Kinetic. You do not have to move all at once.

## The short answer

You do not have to change your code to start. Install the library, and Kinetic shows:

- Every `telemetry.addData` value, as a `Telemetry/<caption>` topic you can graph. This includes values sent through a `MultipleTelemetry` that wraps the OpMode's own `telemetry`.
- Panels telemetry that you send with `telemetryM.update(telemetry)`. A line such as `rpm: 1500` becomes a number you can graph (see [the rules for names](robot-api.md#telemetry-lines-that-are-numbers)).
- Your OpModes, with INIT, START, and STOP, plus what else is in [What you get with no other code](robot-setup.md#what-you-get-with-no-other-code).

Kinetic does **not** read these by itself: FTC Dashboard packets, values sent only to `dashboard.getTelemetry()`, field drawings, `@Config` or `@Configurable` variables, and webcam streams. Most take one added line (see the tables below).

Both tools can run at the same time. [Running alongside other tools](integrations.md#running-alongside-other-tools) lists the ports and what Kinetic does about the Limelight.

## Try it in one practice

1. Commit your code in Git, so you can return to it.
2. In Kinetic, open **Code & Deploy**, choose your project folder, and click **Install Kinetic into this project**.
3. While the laptop has internet, build once on the **Build** tab. [The quick way](robot-setup.md#the-quick-way) explains what Kinetic added.
4. Join the robot's Wi-Fi, or plug the Control Hub in with a USB cable. On the **Deploy** tab, click **Install last build**, then press **Connect** at the top.
5. Open **OpMode Control**, choose an OpMode, and press **INIT**, then **START**.
6. Open the **Dashboard**, press **T** for the **Topics** tab, and drag a `Telemetry/` value onto the grid.
7. Open **Robot Web Apps**. FTC Dashboard or Panels still opens there, and the **Running alongside** card lists what Kinetic found.

## Replace pieces later

Change one thing at a time, and only when you want to. The [Robot API](robot-api.md) has the imports and details. Before your first field call, tell Kinetic your [field frame](robot-api.md#field-frames).

### FTC Dashboard

| Your code now | With Kinetic |
|---|---|
| `telemetry = new MultipleTelemetry(telemetry, FtcDashboard.getInstance().getTelemetry());` | Nothing to change. |
| `FtcDashboard.getInstance().getTelemetry().addData("rpm", rpm);` | `telemetry.addData("rpm", rpm);` |
| `packet.put("rpm", rpm);` | Keep it and add `KineticAdapters.ftcDashboardPacket(packet);` where you send the packet. Or use `Kinetic.put("rpm", rpm);` |
| `packet.fieldOverlay().strokeCircle(x, y, 9);` | The same added line shows the drawing. Or use `Kinetic.field("Overlay", "ftc").circle(x, y, 9, "#3f51b5").send();` |
| `@Config` on a class of tunable values | Call `Kinetic.tunablesFromAnnotations();` once in `init`. `@Config` can stay. To stop using FTC Dashboard, call `Kinetic.tunables(ArmConstants.class);` with your class and remove `@Config`. |
| `FtcDashboard.getInstance().startCameraStream(visionPortal, 30);` | Keep it: Kinetic cannot show a webcam image. For AprilTag data, add `KineticAdapters.aprilTags(aprilTag, "Webcam", false, visionPortal);` |

See [FTC Dashboard](integrations.md#ftc-dashboard) for what each added line reads.

### Panels

`telemetryM` here is `PanelsTelemetry.INSTANCE.getTelemetry()`, and `panelsField` is `PanelsField.INSTANCE.getField()`.

| Your code now | With Kinetic |
|---|---|
| `telemetryM.addData("rpm", rpm);` then `telemetryM.update(telemetry);` | Nothing to change. Later: `telemetry.addData("rpm", rpm);` |
| `telemetryM.debug("rpm: " + rpm);` then `telemetryM.update(telemetry);` | Nothing to change. Later: `Kinetic.put("rpm", rpm);` |
| `telemetryM.update();` (no `telemetry`) | `telemetryM.update(telemetry);` Without the argument, the lines do not reach Kinetic. |
| `@Configurable` on a class of tunable values | Call `KineticPanels.configurables();` once in `init`. `@Configurable` can stay. To stop using Panels, call `Kinetic.tunables(ArmConstants.class);` with your class and remove `@Configurable`. |
| `panelsField.moveCursor(x, y);`, `panelsField.circle(9);`, and `panelsField.update();` | `Kinetic.field("Overlay").circle(x, y, 9, "#3f51b5").send();` Check your coordinates against the field frame. |
| `PanelsCameraStream.INSTANCE.startStream(visionPortal, 30);` | Keep it: Kinetic cannot show a webcam image. For AprilTag data, use the `aprilTags` line above. |

See [Panels](integrations.md#panels) for what `KineticPanels` reads.

## What is different or missing

- **Webcam images.** Kinetic shows a Limelight 3A stream, but no USB webcam image. See [Cameras](robot-api.md#cameras).
- **Panels drawings.** Kinetic does not read them. Draw with `Kinetic.field` or `Kinetic.pose`.
- **A second place to tune.** While both tools run, the last change wins, so tune in one tool at a time.
- **Saved values.** You can save tuned values on the robot, but copy the ones you keep into your code. See [Tuning](tuning.md).
- **Testing.** The FTC Dashboard packet and Panels `@Configurable` support have not been tested on a Control Hub yet. See [Connecting other libraries](integrations.md#connecting-other-libraries).

## Matches

Kinetic, FTC Dashboard, and Panels must all be off during matches. Each has its own switch, and Kinetic's competition mode does not turn off the other two. Follow [Before an event](integrations.md#before-an-event).

## Going back

Nothing of your FTC Dashboard or Panels setup is replaced unless you replaced it. To remove Kinetic:

1. Copy any tuned values you want to keep into your code.
2. Remove the `Kinetic` calls and imports you added, and restore any lines you replaced. Your Git history from step 1 shows them.
3. Delete `TeamCode/src/main/java/com/kinetic` and `TeamCode/kinetic.gradle`.
4. Remove the line `apply from: 'kinetic.gradle'` from `TeamCode/build.gradle`.
5. Build and deploy from Android Studio.
