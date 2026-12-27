# Put Kinetic in your robot code

Kinetic works with **any** FTC Android Studio project: any drivetrain, any path follower (Pedro Pathing, Road Runner, or your own), with or without a camera. The robot side is a small Java library with no extra Gradle dependencies. It starts by itself when the Robot Controller app starts, and it does not change how your OpModes run.

**FTC SDK:** tested with **SDK 12.0**. The library imports no device class that only newer SDKs have (it recognizes a Limelight 3A or a goBILDA Pinpoint by class name), and it is written to build on **SDK 8.1 or newer** (the first SDK with the universal `IMU` interface), but versions before 12.0 have not been tested. If a build fails inside `com/kinetic`, update the SDK to 12.0 or report the error with your SDK version. The library compiles at the Java 8 language level with Android minSdk 24, the same as the FTC project template.

Writing **OnBot Java** or **Blocks**? See [OnBot Java and Blocks](#onbot-java-and-blocks).

## The quick way

1. Open Kinetic, go to **Code & Deploy**, and choose your project folder (the one with `TeamCode` and `gradlew`).
2. Click **Install Kinetic into this project**. It copies the library to `TeamCode/src/main/java/com/kinetic/`, copies `kinetic.gradle` next to `TeamCode/build.gradle`, and adds one line to that file. A project with `TeamCode/build.gradle.kts` (Kotlin) gets the line there. If the build file is missing or cannot be changed, Kinetic says so and copies nothing.
3. While the laptop has internet, build once on the **Build** tab. The first build downloads parts, and the robot's Wi-Fi has no internet.
4. Join the robot's Wi-Fi, or plug the Control Hub in with a USB cable. On the **Deploy** tab, click **Install last build**. After this first time, **Build & Deploy** does both (or build and run from Android Studio as usual).

## By hand

1. Copy the folder `robot/src/com/kinetic` from this repository into `TeamCode/src/main/java/com/kinetic`.
2. Copy `robot/kinetic.gradle` into `TeamCode/` (next to `build.gradle`).
3. Add this line at the end of `TeamCode/build.gradle`:

   ```groovy
   apply from: 'kinetic.gradle'
   ```

   In a `TeamCode/build.gradle.kts`, the line is `apply(from = "kinetic.gradle")`.

4. Build and deploy.

Android Studio keeps working exactly as before: the same Gradle wrapper, the same Run button. `kinetic.gradle` only adds a small build step that packs a copy of your source code and the Git commit into the app, so Kinetic can show **which code is on the robot** and download it later. The same copy lets the **Tunables** page show each constant's comment (and its TUNE or FIXED marker) in a browser, or in the desktop app with no project folder open.

`kinetic.gradle` is optional. Without it, everything else works, but the robot reports no build: the **Robot** tab of the **Project** card on **Code & Deploy** has nothing to download, and **Build & Deploy** skips its "the robot runs this code" check. Git is optional too: without it, the build info has no commit, and Kinetic compares build times instead.

## Update the library

After you update Kinetic, update the copy of the library in your robot code too:

1. Open **Settings > About**. **Robot library** shows the version this app ships, the one in your project folder, and the one on the connected robot.
2. When the project's copy is older, click **Update Kinetic in this project**. It names the files that will be replaced and asks first, then copies the new library in. The old files, with any change your team made, go to the `kinetic-backup` folder in your project. Git ignores that folder; delete it when you no longer need it. The same button is on **Code & Deploy**, in the **Overview** tab of the **Project** card.
3. Click **Build & Deploy** on **Code & Deploy**. The robot keeps the old library until you deploy.

When a connected robot has a library older than 1.9.14, Kinetic says why to update: the robot can keep driving after the [laptop gamepad](opmode-control.md#laptop-gamepad) loses its connection. The message comes back each time that robot connects, until you close it with **×**.

If you added the library by hand, you can also replace `TeamCode/src/main/java/com/kinetic` with the new `robot/src/com/kinetic`, then build and deploy.

## What the laptop needs to build and deploy

Building and deploying from Kinetic uses the same tools as Android Studio. Kinetic finds them by itself; press **Refresh** on **Code & Deploy** after installing one.

| Tool | Windows | Mac (Apple Silicon or Intel) |
|---|---|---|
| **JDK 17** | Eclipse Temurin 17 (the `.msi`), or the JDK that comes with Android Studio | Eclipse Temurin 17 (the `.pkg` from adoptium.net), or `brew install --cask temurin@17` or `brew install openjdk@17` with Homebrew. Android Studio's bundled JDK also works. |
| **Android SDK** (builds) | Installed by Android Studio (in `%LOCALAPPDATA%\Android\Sdk`) | Installed by Android Studio (open it once; it goes in `~/Library/Android/sdk`), or `brew install --cask android-commandlinetools`, then `sdkmanager --licenses` and `sdkmanager "platform-tools"` |
| **adb** (deploys to the robot) | Comes with the Android SDK (platform-tools) | Comes with the Android SDK (platform-tools). `brew install --cask android-platform-tools` installs adb only: enough to deploy, not to build. |
| **Git** (optional) | Git for Windows | The Xcode Command Line Tools: run `xcode-select --install` in Terminal. Homebrew's `brew install git` also works. |
| **USB driver** | Sometimes needed for USB deploys: install the Google USB Driver from Android Studio's SDK Manager | Not needed |

On a Mac, Kinetic also looks in Homebrew's folders (`/opt/homebrew` on Apple Silicon, `/usr/local` on Intel), because apps started from the Dock do not see the folders your Terminal adds. Until the Command Line Tools are installed, Kinetic reports Git as missing instead of starting Apple's Git, which would only open the installer.

## What you get with no other code

| Feature | How it works |
|---|---|
| Telemetry, live, and graphable | Every `telemetry.addData("Caption", value)` of every OpMode becomes a topic `Telemetry/Caption` that any card can show or graph. The Driver Station still gets the same telemetry. |
| OpMode list and control | Kinetic lists your OpModes and can INIT, START, and STOP them. |
| Devices and battery | The robot configuration's devices, battery voltage, and (when you turn it on) live motor and servo readings. |
| Laptop gamepad | A controller plugged into the laptop, or the on-screen one, can act as gamepad 1 or 2. |
| Limelight (if you have one) | When the active configuration has a Limelight 3A, its camera stream and web UI are forwarded to the laptop. Robots without one get no camera and no extra ports. |
| Code on the robot | The commit, branch, build time, and source code of what is deployed (needs `kinetic.gradle`). |

Telemetry captions are the easiest way to feed cards: `telemetry.addData("Arm angle", angle)` is the topic `Telemetry/Arm angle`, and a number keeps its type, so it can be graphed.

## Recommended: make your constants tunable

Kinetic can change `public static` fields of your constants classes while the robot runs. Register the classes once, for example in a new file `TeamCode/src/main/java/org/firstinspires/ftc/teamcode/KineticSetup.java`:

```java
package org.firstinspires.ftc.teamcode;

import android.content.Context;
import com.kinetic.Kinetic;
import com.qualcomm.ftccommon.FtcEventLoop;
import org.firstinspires.ftc.ftccommon.external.OnCreateEventLoop;

public final class KineticSetup {
    @OnCreateEventLoop
    public static void register(Context context, FtcEventLoop eventLoop) {
        Kinetic.tunables(Constants.class);     // your constants class(es); nested classes are included
        // Kinetic.setFieldFrame("ftc");       // if your code sends poses: "ftc" or "pedro" (see "Which field frame?")
    }
}
```

> **Important:** a field must **not** be `final` to be tunable. Java copies the value of a `static final` number or string into every place that uses it when it compiles, so changing it later has no effect. Kinetic lists `static final` fields as read-only and explains why.

## Optional: send more values

Telemetry is captured for free. For graphs, the field, and dropdowns, a few calls help (full list: [Robot API](robot-api.md)):

```java
Kinetic.put("Arm/Angle", arm.getAngleDeg());                   // a number to graph
Kinetic.put("Intake/HasPiece", hasPiece);                      // a green/red indicator
Kinetic.setFieldFrame("ftc");                                  // once: which field frame your poses use (see below)
Kinetic.pose("Robot", x, y, headingRadians);                   // the robot on the field (inches)
String route = Kinetic.chooser("Auto/Route", new String[]{"Left", "Right"}, "Left");  // a dropdown on the laptop
if (Kinetic.button("Arm/Zero")) { /* ... */ }                  // a button on the laptop
```

Every call is cheap, thread-safe, and never throws into your code. Name topics after your own mechanisms. The structured calls (`mechanism`, `vision`, `odometry`, `drive`, `status`, and `battery`) send a role with each topic, and cards find their data by those roles, so the default tabs work with your own names. Older names such as `Shooter/VelocityTps` or `Limelight/tx` still work, and any card can be pointed at other names in its settings. See [How cards find your data](robot-api.md#how-cards-find-your-data).

### Which field frame?

Tell Kinetic which coordinates your poses and paths use, once, before the first `pose`, `path`, `field`, or `route` call (an `@OnCreateEventLoop` method like the one above is a good place). Without the call, the app assumes Pedro unless someone changes **Settings > Project > Field and robot** on each laptop. Add `Kinetic.setRobotSize(widthIn, lengthIn)` next to it so the field draws your robot at its real size.

| Your localization | Call |
|---|---|
| Pedro Pathing (0 to 144 in, origin in a field corner) | `Kinetic.setFieldFrame("pedro");` |
| Road Runner, SparkFun OTOS, SDK AprilTag localization, or anything else in the FTC field frame (origin at the field center) | `Kinetic.setFieldFrame("ftc");` |

See [The field](robot-api.md#the-field) for the details.

## OnBot Java and Blocks

The Kinetic library is a set of Java files that must be **compiled into the Robot Controller app**, and the one-click install and `kinetic.gradle` need an Android Studio project. What that means for each kind of team:

| Your team writes | What works |
|---|---|
| **Android Studio** (Java in `TeamCode`) | Everything. Use the quick install above. |
| **Blocks** | Blocks programs cannot call `Kinetic.put`, but they do not need to for the basics. If someone builds the Robot Controller app with the library once (the FTC project from GitHub, plus Kinetic, from Android Studio or Kinetic's **Code & Deploy**) and deploys it, Blocks OpModes keep working as before and Kinetic sees them like any other OpMode: the OpMode list, INIT / START / STOP, and every `telemetry` line as a topic. Not yet tested on a real robot with Blocks OpModes. |
| **OnBot Java** | The same as Blocks: build and deploy the Robot Controller app with the library once from Android Studio, then keep writing OnBot Java. Telemetry capture and OpMode control need no calls in your code. Uploading the `com/kinetic` files through the OnBot Java editor instead is **not supported**: the library starts from Robot Controller start-up hooks and is not tested under OnBot Java's compiler. Calling `Kinetic.put` from OnBot Java code is not tested either. |

Deploying an Android Studio build replaces the Robot Controller app, not your programs: Blocks and OnBot Java programs are stored on the Control Hub and stay there. If nobody on the team can build from Android Studio, use Kinetic [without the library](getting-started.md#without-the-kinetic-library) for now.

## Safety and competition

- The Driver Station remains in charge: the DS can stop any OpMode, and a Driver Station gamepad overrides the laptop gamepad while someone uses it (see [Laptop gamepad](opmode-control.md#laptop-gamepad)).
- If no laptop is connected, Kinetic only keeps a small server waiting. It reads no hub, except the battery voltage once a second when an auto drives in volts mode. In competition mode, the server is off too, and nothing is read.
- Values saved on the robot from the **Tunables** page are applied at every start until you clear them: see [Values saved on the robot](troubleshooting.md#values-saved-on-the-robot).
- FTC rules keep laptops off the robot's Wi-Fi during matches: see [At competitions](getting-started.md#at-competitions) for the rules and the steps before an event. Turn on competition mode on the robot (the Driver Station OpMode **Kinetic Competition Mode**) and in the app (**Settings > Network > Competition mode**, which can also tell a connected robot to turn its server off).
