# Code & Deploy

The **Code & Deploy** page does what Android Studio's Run button does, plus the things the shop needs: getting the code onto this laptop from wherever it is, trying other branches and older versions, and checking what is on the robot. To write code, use the [Code Editor](code-editor.md).

The page has three parts:

| Part | Tabs |
|---|---|
| **Project** | **Overview** (the folder, Git status, the library, and editors), **History** (branches and commits), **Folder**, **GitHub**, and **Robot** (the three ways to get code), and **Template** (**New project…** makes a robot project from the Kinetic starter template). |
| **Build & Deploy** | **Build**, **Deploy**, and **Commit**. The Commit tab shows how many files changed. |
| **Output** | The steps of Build & Deploy and the live console of every build, install, and clone, whichever tab is open. |

## Choose the project

Pick your project folder (the one with `gradlew`, `TeamCode`, and `FtcRobotController`). This page is for **Android Studio** projects. OnBot Java and Blocks programs live on the Control Hub and are edited in the Robot Controller console (open it from **Robot Web Apps**), so there is no folder to choose; to add Kinetic to such a robot, see [OnBot Java and Blocks](robot-setup.md#onbot-java-and-blocks).

Git is optional. Without it (or without a GitHub remote), open the project from the **Folder** tab; builds and deploys work the same. **Overview** shows the branch, uncommitted files, the last commit, and whether you are ahead of or behind GitHub. **Edit code** opens the [Code Editor](code-editor.md); **Open in Android Studio**, **Open in VS Code**, and **Show folder** open the same folder elsewhere.

## Start a new robot project

On the **Template** tab, **New project…** makes a project from the Kinetic starter template. It asks for the folder, your team, and the robot, and it lists what it will do before it starts.

- **Start from a kit** fills in the drivetrain, the drive motor, and where the position comes from. You can still change each one.
- **Where the robot's position comes from** sets `Localizer.TYPE` in `RobotConstants.java`. Pick what your robot has:

| Choice | What follows |
|---|---|
| **goBILDA Pinpoint**, **SparkFun OTOS**, **Three dead wheels**, or **Two dead wheels (with the IMU)** | The best choice for autos. INIT stops if the robot does not have the sensor or the wheels. |
| **Drive motor encoders (no sensor)** | Works on a kit robot as it comes: the drive motors measure the distance, and the hub's IMU measures the heading. The position drifts when wheels slip. |
| **The robot's configuration decides** | The robot code takes the first it finds: a Pinpoint, a SparkFun OTOS, three dead wheels, two dead wheels with the IMU, then the drive encoders. A sensor that is missing, or a dead wheel with another name, is replaced by the next one. A Pinpoint or an OTOS with another name stops INIT, and the message says how to rename it. |

To add a sensor later, mount it, name it in the robot configuration, and change `Localizer.TYPE`. The project's `docs/HARDWARE.md` has the names.

**Before the first START with a lift or an arm turned on, pass Check on the Mechanisms page, press Write the values on its Save step, then build and deploy.** With a wrong direction constant, it drives up instead of down. Passing Check alone does not change the robot code.

**A project made with Kinetic 1.9.39 or earlier** does not notice when a hub loses power for a moment: the encoders count from 0 again, and a lift or an arm can then drive into its end stop. Kinetic does not change the robot code of a project that you already have. The project's `README.md` on GitHub says how to take the newer template code, under [Updating your copy](https://github.com/XrxcGH/Kinetic-FTC-Template#updating-your-copy). Until then, when a hub loses power, press **STOP**, lower the mechanism, and turn the whole robot off and on. **Restart Robot** in the Driver Station menu is not enough. A turret must face forward when you switch the robot on.

### A kit project from an older Kinetic

A kit project made with Kinetic 1.9.16 or earlier stops at INIT without a sensor, and it does not know `driveEncoders`. Changing `Localizer.TYPE` is not enough, and updating the Kinetic library does not help: the new code is in the template's own files, which Kinetic does not change in a project you already have. Do one of these:

- **Make a new project** with the same kit, then copy your own code and your changed constants into it.
- **Add a sensor**, such as a Pinpoint, and set `Localizer.TYPE` to it.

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
| **Robot** | The robot's Wi-Fi | Downloads the exact source code that is deployed on the robot (packed in by `kinetic.gradle`), with its branch, commit, and build time. Use it when you do not know what is on the robot, or to get the code onto a laptop that does not have it. A download that fails leaves no folder behind. |

The **Robot** tab also compares the robot's commit with your folder: "The robot runs your current commit" or which commit, branch, and build time it runs instead, and whether that build had uncommitted changes.

When the running robot app was built with uncommitted changes, the FTC Driver Station also shows a line at INIT, such as "Built with uncommitted changes (main@abc1234)". It does not stop the OpMode.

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

## Deploy

| Target | How to connect |
|---|---|
| **Wi-Fi** (Control Hub) | Join the robot's Wi-Fi and click **Connect** (runs `adb connect 192.168.43.1:5555`). |
| **USB** | Plug the laptop into the Control Hub's USB-C port. It appears in the list by itself. A Mac needs no USB driver. |

With **USB** chosen, the list is read again every 3 seconds. If it has no USB device while Kinetic is connected to the robot over Wi-Fi, a note says **No USB device found. The robot is connected over Wi-Fi.** with a **Use Wi-Fi** button; Kinetic never switches by itself. While Kinetic is connected to a simulator, the note says that Deploy installs on a real Control Hub.

**Install last build** installs the APK from the last build without building again, and **Install an .apk…** installs any APK file you choose. With **Restart the robot app after install** on, Kinetic restarts the Robot Controller app so the new code runs.

## Build & Deploy in one click

**Build & Deploy** builds, installs, restarts the robot app, waits for Kinetic to reconnect, and checks that the robot now reports the commit you built (without Git it compares the build time; without `kinetic.gradle` the check is skipped, not failed). Each step shows ✓, ✕, or a spinner. If a step fails, the console shows why and the later steps do not run.

## Write tuned values into the code

On the **Tunables** (and **Shooter & Vision**) pages, **Write to code** changes only the value of each tuned field in its `.java` file and shows you every change first. Comments, formatting, line endings, and everything else stay the same, also in a file that is not saved as UTF-8. Then build and deploy, and commit.

## Commit

When the folder has uncommitted changes, the **Commit** tab lists them and offers a commit with a message (for example, "Tuned values from Kinetic"). Push from Android Studio, GitHub Desktop, or the command line when you have internet.
