# Code and deploy

The **Code & Deploy** page does what Android Studio's Run button does, plus the things the shop needs: getting the code onto this laptop from wherever it is, and checking what is on the robot.

## Choose the project

Pick your project folder (the one with `gradlew`, `TeamCode`, and `FtcRobotController`). This page is for **Android Studio** projects. OnBot Java and Blocks programs live on the Control Hub and are edited in the RC console (open it from **Robot Web Apps**), so there is no folder to choose; to add Kinetic to such a robot, see [OnBot Java and Blocks](robot-setup.md#onbot-java-and-blocks).

Git is optional. Without it (or without a GitHub remote), use the **Local folder** source; builds and deploys work the same. Kinetic shows the branch, uncommitted files, the last commit, and whether you are ahead of or behind GitHub. **Open in Android Studio**, **Open in VS Code**, and **Show folder** open the same folder.

## Get code: three ways

| Source | Needs | What it does |
|---|---|---|
| **GitHub** | Internet (normal Wi-Fi, not the robot's) | Fetch and pull, switch branches, or clone a repository into a new folder. Do this **before** you join the robot's Wi-Fi. |
| **Local folder** | Nothing | Use any project folder on this laptop: a USB stick copy, a teammate's zip, a second clone. |
| **From the robot** | The robot's Wi-Fi | Downloads the exact source code that is deployed on the robot (packed in by `kinetic.gradle`), with its branch, commit, build time, and who built it. Use it when you do not know what is on the robot, or to get the code onto a laptop that does not have it. |

The **From the robot** card also compares the robot's commit with your folder: "The robot runs your current commit" or which commit, branch, and build time it runs instead, and whether that build had uncommitted changes.

## Build

1. Choose the **JDK**. Kinetic lists every JDK it finds and recommends **JDK 17** (Adoptium or Microsoft before Android Studio's bundled one). Your choice is remembered.
2. **Offline build** is turned on by itself when there is no internet (on the robot's Wi-Fi). Gradle then uses the libraries it already downloaded. Build once with internet after changing dependencies.
3. Click **Build**. The console shows Gradle's output live; errors are red and warnings amber. **Cancel** stops the build.

The result is `TeamCode/build/outputs/apk/debug/TeamCode-debug.apk`, the same file Android Studio makes; **Show in folder** opens its folder.

## Deploy

| Target | How to connect |
|---|---|
| **Wi-Fi** (Control Hub) | Join the robot's Wi-Fi and click **Connect** (runs `adb connect 192.168.43.1:5555`). |
| **USB** | Plug the laptop into the Control Hub's USB-C port. It appears in the list by itself. |

**Install last build** installs the APK from the last build without building again, and **Install an .apk…** installs any APK file you choose. With **Restart the robot app after install** on, Kinetic restarts the Robot Controller app so the new code runs.

## Build & Deploy in one click

**Build & Deploy** builds, installs, restarts the robot app, waits for Kinetic to reconnect, and checks that the robot now reports the commit you built (without git it compares the build time; without `kinetic.gradle` the check is skipped, not failed). Each step shows ✓, ✕, or a spinner. If a step fails, the console shows why and the later steps do not run.

## Write tuned values into the code

On the **Tunables** (and **Shooter & Vision**) pages, **Write to code** changes only the value of each tuned field in its `.java` file and shows you every change first. Comments, formatting, and everything else stay the same. Then build and deploy, and commit.

## Commit

When the folder has uncommitted changes, the **Commit** card lists them and offers a commit with a message (for example, "Tuned values from Kinetic"). Push from Android Studio, GitHub Desktop, or the command line when you have internet.
