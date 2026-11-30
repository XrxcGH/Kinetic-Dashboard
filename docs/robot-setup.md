# Put Kinetic in your robot code

Kinetic works with **any** FTC Android Studio project (FTC SDK 9 or newer; tested with SDK 12.0). The robot side is a small Java library with no extra Gradle dependencies. It starts by itself when the Robot Controller app starts, and it does not change how your OpModes run.

## The quick way

1. Open Kinetic, go to **Code & Deploy**, and choose your project folder (the one with `TeamCode` and `gradlew`).
2. Click **Install Kinetic into this project**. It copies the library to `TeamCode/src/main/java/com/kinetic/`, copies `kinetic.gradle` next to `TeamCode/build.gradle`, and adds one line to that file.
3. Click **Build & Deploy** (or build and run from Android Studio as usual).

## By hand

1. Copy the folder `robot/src/com/kinetic` from this repository into `TeamCode/src/main/java/com/kinetic`.
2. Copy `robot/kinetic.gradle` into `TeamCode/` (next to `build.gradle`).
3. Add this line at the end of `TeamCode/build.gradle`:

   ```groovy
   apply from: 'kinetic.gradle'
   ```

4. Build and deploy.

Android Studio keeps working exactly as before: the same Gradle wrapper, the same Run button. `kinetic.gradle` only adds a small build step that packs a copy of your source code and the git commit into the app, so Kinetic can show **which code is on the robot** and download it later.

## What you get with no other code

| Feature | How it works |
|---|---|
| Telemetry, live and graphable | Every `telemetry.addData("Caption", value)` of every OpMode becomes a topic `Telemetry/Caption` that any widget can show or graph. The Driver Station still gets the same telemetry. |
| OpMode list and control | Kinetic lists your OpModes and can INIT, START, and STOP them. |
| Devices and battery | The robot configuration's devices, battery voltage, and (when you turn it on) live motor and servo readings. |
| Laptop gamepad | A controller plugged into the laptop, or the on-screen one, can act as gamepad 1 or 2. |
| Limelight | The camera stream and the Limelight web UI are forwarded to the laptop. |
| Code on the robot | The commit, branch, build time, and source code of what is deployed. |

## Recommended: make your constants tunable

Kinetic can change `public static` fields of your constants classes while the robot runs. Register the classes once, for example in a new file `TeamCode/src/main/java/org/firstinspires/ftc/teamcode/DashboardSetup.java`:

```java
package org.firstinspires.ftc.teamcode;

import android.content.Context;
import com.kinetic.Kinetic;
import com.qualcomm.ftccommon.FtcEventLoop;
import org.firstinspires.ftc.ftccommon.external.OnCreateEventLoop;

public final class DashboardSetup {
    @OnCreateEventLoop
    public static void register(Context context, FtcEventLoop eventLoop) {
        Kinetic.tunables(Constants.class);     // your constants class(es); nested classes are included
    }
}
```

> **Important:** a field must **not** be `final` to be tunable. Java copies the value of a `static final` number or string into every place that uses it when it compiles, so changing it later has no effect. Kinetic lists `static final` fields as read-only and explains why.

## Optional: send more values

Telemetry is captured for free. For graphs, the field, and dropdowns, a few calls help (full list: [Robot API](robot-api.md)):

```java
Kinetic.put("Shooter/VelocityTps", flywheel.getVelocity());   // a number to graph
Kinetic.put("Shooter/AtSpeed", atSpeed);                       // a green/red indicator
Kinetic.pose("Robot", x, y, headingRadians);                   // the robot on the field (inches)
String route = Kinetic.chooser("Auto/Route", new String[]{"Left", "Right"}, "Left");  // a dropdown on the laptop
if (Kinetic.button("Shooter/Record row")) { /* ... */ }        // a button on the laptop
```

Every call is cheap, thread-safe, and never throws into your code.

## Safety and competition

- The Driver Station remains in charge: the DS can stop any OpMode, and a real DS gamepad overrides the laptop gamepad as soon as it moves.
- If no laptop is connected, Kinetic does nothing except keep a small server waiting.
- Values saved on the robot from the **Tunables** page are applied at every start until you clear them. INIT shows a line on the Driver Station when saved values differ from the code. Clear them (or write them into the code) before an event.
- FTC rules do not allow a laptop to control the robot during a match. Use Kinetic in the shop and the pits.
