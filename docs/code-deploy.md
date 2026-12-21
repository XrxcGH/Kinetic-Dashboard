# Code & Deploy

The **Code & Deploy** page does what Android Studio's Run button does, plus the things the shop needs: getting the code onto this laptop from wherever it is, trying other branches and older versions, and checking what is on the robot. To write code, use the [Code Editor](code-editor.md).

The page has three parts:

| Part | Tabs |
|---|---|
| **Project** | **Overview** (the folder, Git status, the library, and editors), **History** (branches and commits), **Folder**, **GitHub**, and **Robot** (the three ways to get code), and **Template** (**New project…** makes a robot project from the Kinetic starter template). |
| **Build & Deploy** | **Build**, **Simulator**, **Deploy**, and **Commit**. The Commit tab shows how many files changed. |
| **Output** | The steps of Build & Deploy and the live console of every build, install, and clone, whichever tab is open. |

## Choose the project

Pick your project folder (the one with `gradlew`, `TeamCode`, and `FtcRobotController`). This page is for **Android Studio** projects. OnBot Java and Blocks programs live on the Control Hub and are edited in the Robot Controller console (open it from **Robot Web Apps**), so there is no folder to choose; to add Kinetic to such a robot, see [OnBot Java and Blocks](robot-setup.md#onbot-java-and-blocks).

Git is optional. Without it (or without a GitHub remote), open the project from the **Folder** tab; builds and deploys work the same. **Overview** shows the branch, uncommitted files, the last commit, and whether you are ahead of or behind GitHub. **Edit code** opens the [Code Editor](code-editor.md); **Open in Android Studio**, **Open in VS Code**, and **Show folder** open the same folder elsewhere.

## Branches and older versions (History)

The **History** tab is for trying changes and going back. Nothing on it rewrites history; the one way to lose work is to choose **Leave them behind** when you leave an older version after committing on it.

- **Switch branches.** Pick a branch (yours, or one on GitHub from the last fetch) and press **Switch**. **New branch…** starts a branch at the current commit, so you can try something without touching the branch the team drives with.
- **Test an older version.** Every commit has **Test this version**: Kinetic checks out that commit, and you build and deploy it as usual. A banner says you are testing an older version, and **Back to *branch*** returns to where you were. The list keeps showing that branch's commits, so you can step to the next or previous version. To keep working from an older commit, use **Start a branch here…**: commits made while testing belong to no branch, so the **Commit** tab asks you to start one first, and leaving the older version with such commits offers to keep them on a new branch (or, if you choose, to leave them behind, which Kinetic cannot undo).
- **Undo a commit.** **Undo…** adds a new commit that reverses the chosen one (`git revert`). The original stays in the history, so an undo can be undone. If later commits changed the same lines, the commit is already undone, or Git does not know your name and email yet, Kinetic stops and changes nothing. It also changes nothing while another Git tool has a revert or cherry-pick in progress, even one that stopped part of the way through several commits: finish it (or abort it) in that tool first. Merge commits (like "Merge pull request #12") have no **Undo**: undo the commits they brought in, one at a time.
- **Changes** shows what a commit changed, and the branch button starts a branch at that commit.
- **Put changes aside.** Switching needs a clean folder, so when you have uncommitted changes Kinetic offers to put them aside first (`git stash`). They are listed on the tab; **Bring back** restores them on the branch you are on (go back to a branch first when you are testing an older version). If they conflict with that version, Kinetic brings nothing back and keeps them in the list, and your own uncommitted changes and files stay exactly as they were; the message says whether to bring them back on the branch they were put aside on, or (when that branch moved on since) to compare them by hand. It also brings nothing back when a file they change has staged changes (ready to commit, for example after a commit that failed) or uncommitted changes of yours, or when a new file in the put-aside copy already exists; the message names the files and says what to do first. Staged changes to other files stay as they are. If Git stops part-way because another program has a file open, Kinetic undoes the part that went in, brings nothing back, and names the file to close. If Kinetic cannot fully undo a conflict or a stopped bring-back (for example, another program has a file locked), it says so and names the files that still hold some of the put-aside changes.

## Get code: three ways

| Source | Needs | What it does |
|---|---|---|
| **GitHub** | Internet (normal Wi-Fi, not the robot's) | Fetch and pull, or clone a repository into a new folder. Do this **before** you join the robot's Wi-Fi. Switch branches on **History**. |
| **Folder** | Nothing | Use any project folder on this laptop: a USB stick copy, a teammate's zip, a second clone. |
| **Robot** | The robot's Wi-Fi | Downloads the exact source code that is deployed on the robot (packed in by `kinetic.gradle`), with its branch, commit, build time, and who built it. Use it when you do not know what is on the robot, or to get the code onto a laptop that does not have it. |

The **Robot** tab also compares the robot's commit with your folder: "The robot runs your current commit" or which commit, branch, and build time it runs instead, and whether that build had uncommitted changes.

## Build

1. Choose the **JDK**. Kinetic lists every JDK it finds and recommends **JDK 17** (Adoptium or Microsoft before Android Studio's bundled one). Your choice is remembered.
2. **Offline build** is turned on by itself when there is no internet (on the robot's Wi-Fi). Gradle then uses the libraries it already downloaded. Build once with internet after changing dependencies.
3. Click **Build**. The Output console shows Gradle's output live; errors are red and warnings amber. **Cancel** stops the build.

The result is `TeamCode/build/outputs/apk/debug/TeamCode-debug.apk`, the same file Android Studio makes; **Show in folder** (**Show in Finder** on a Mac) opens its folder.

Kinetic runs the project's own Gradle wrapper: `gradlew.bat` on Windows, `./gradlew` on a Mac. The tools each laptop needs (JDK 17, adb, and optionally Git) are listed in [What the laptop needs to build and deploy](robot-setup.md#what-the-laptop-needs-to-build-and-deploy).

### On a Mac

- **JDK:** Kinetic finds JDKs in `/Library/Java/JavaVirtualMachines` (the Temurin `.pkg` installs there), Homebrew's `openjdk@17`, Gradle's downloaded JDKs, and Android Studio's bundled JDK. A Mac with no JDK 17 can install Temurin 17 from adoptium.net or run `brew install --cask temurin@17`.
- **gradlew is not executable:** a project copied from a zip file or a USB stick often loses the "executable" mark on `gradlew`. Kinetic then runs it with `/bin/sh` and says so in the console; to fix it for good, run `chmod +x gradlew` in the project folder.
- **gradlew has Windows line endings:** a project copied from a Windows laptop can have them. Kinetic then starts the Gradle wrapper with Java directly (the same thing `gradlew` does) and says so in the console.
- **Open in Android Studio** and **Open in VS Code** open the apps in `/Applications` (or `~/Applications`).

## Run in simulator

The **Simulator** tab runs your team's own code on this laptop, with no robot: the same `TeamCode`, built by the same Gradle, drives a simulated robot on the field. A bar at the top of every page says **Simulator** while Kinetic is connected to it, so nobody mistakes it for the robot.

1. **Set up the simulated robot** once (the tab offers it when the project has none): the drive, its motors, and the sensors your code reads. It is saved in `TeamCode/kinetic-sim.json` and committed with the code. Without it the OpModes run, but nothing moves.
2. Press **Run in simulator**. Kinetic builds the project for the simulator (the Output card shows the build), starts it with the JDK chosen on the **Build** tab, and connects to it. Offline builds work as on the **Build** tab.
3. The tab says which port the simulated robot answers on and how many OpModes it found. **Open the Drive Station**, pick an OpMode, and press **INIT** and **START** as on the robot. To drive with a controller, choose **Controller** in the gamepad panel and press **Enable**: the controllers plugged into this laptop become `gamepad1` and `gamepad2`.
4. **Stop simulator** (on the tab or in the bar) ends the simulator and everything it started.

Before it runs, the tab lists the files that use code the simulator does not run yet: EasyOpenCV and OpenCV pipelines, and Android classes it does not have. VisionPortal and Limelight code runs but sees nothing yet. OpModes in other files run as usual. The simulator answers on port 5810 (or 5812, 5814, and so on when another program has it), and FTC Dashboard, when the project uses it, on port 8080. When 8080 is in use, the simulator runs without FTC Dashboard and the Output card says so.

- **This project's kinetic.gradle has no simulator tasks yet:** press **Update Kinetic in this project**, which also updates the robot library.
- **This project has an older Kinetic:** the simulator was built with the app's Kinetic, so the project's Kinetic code may behave differently. Updating Kinetic in this project fixes it.
- **A stuck OpMode:** as on a robot, an OpMode that does not stop when asked ends the run; the message names it.
- **The 3D Field's Run sim:** one simulator runs at a time, so stop that run before you press **Run in simulator**.

The simulated robot's files (what the code writes to `/sdcard`) are kept in `TeamCode/build/kinetic-sim/sdcard`, which a Gradle clean removes. Kinetic adds two Gradle tasks to the project for this: `kineticSimPrepare` (what the app runs) and `kineticSim`, which runs the simulator from Gradle when you pass the simulator's file with `-PkineticDesktopJar=…`.

## Deploy

| Target | How to connect |
|---|---|
| **Wi-Fi** (Control Hub) | Join the robot's Wi-Fi and click **Connect** (runs `adb connect 192.168.43.1:5555`). |
| **USB** | Plug the laptop into the Control Hub's USB-C port. It appears in the list by itself. A Mac needs no USB driver. |

**Install last build** installs the APK from the last build without building again, and **Install an .apk…** installs any APK file you choose. With **Restart the robot app after install** on, Kinetic restarts the Robot Controller app so the new code runs.

## Build & Deploy in one click

**Build & Deploy** builds, installs, restarts the robot app, waits for Kinetic to reconnect, and checks that the robot now reports the commit you built (without Git it compares the build time; without `kinetic.gradle` the check is skipped, not failed). Each step shows ✓, ✕, or a spinner. If a step fails, the console shows why and the later steps do not run.

## Write tuned values into the code

On the **Tunables** (and **Shooter & Vision**) pages, **Write to code** changes only the value of each tuned field in its `.java` file and shows you every change first. Comments, formatting, and everything else stay the same. Then build and deploy, and commit.

## Commit

When the folder has uncommitted changes, the **Commit** tab lists them and offers a commit with a message (for example, "Tuned values from Kinetic"). Push from Android Studio, GitHub Desktop, or the command line when you have internet.
