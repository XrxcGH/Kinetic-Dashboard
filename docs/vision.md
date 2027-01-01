# Vision

How Kinetic works with a Limelight 3A or a USB webcam: what the rules allow, what the **Vision** page shows, and the conventions behind the numbers (MegaTag 1 and 2, AprilTag frames, camera pose, calibration, exposure, and decimation). It also covers the tools that use vision: fusing it with odometry, the accuracy test, the tag map, the Color tuner, camera video in recordings, the Frame library, frame runs, and the calibration check. Distance sensors drawn on the field are here too ([Range sensors](#range-sensors)). To aim a turret, the drivetrain, or an intake at what the camera sees, see [Vision-driven mechanisms](vision-mechanisms.md). It is for any FTC team. Your robot code sends the values; see [Robot library API](robot-api.md#vision) for the calls.

Kinetic is a practice, test-day, and pit tool. Streams and the Limelight tools stop in competition mode (see [Competition mode](#competition-mode)).

## Contents

- [What the rules allow](#what-the-rules-allow)
- [Limelight 3A or a webcam](#limelight-3a-or-a-webcam)
- [Streams and bandwidth](#streams-and-bandwidth)
- [The Vision page](#the-vision-page)
- [MegaTag 1 and MegaTag 2](#megatag-1-and-megatag-2)
- [AprilTag frames](#apriltag-frames)
- [Camera pose](#camera-pose)
- [Fusing vision with odometry](#fusing-vision-with-odometry)
- [The fusion card](#the-fusion-card)
- [Range sensors](#range-sensors)
- [Tools](#tools)
- [Accuracy test](#accuracy-test)
- [Tag map](#tag-map)
- [Color tuner](#color-tuner)
- [Camera video and the frame library](#camera-video-and-the-frame-library)
- [Frame runs](#frame-runs)
- [Calibration](#calibration)
- [Calibration check](#calibration-check)
- [Exposure and gain](#exposure-and-gain)
- [Decimation](#decimation)
- [Competition mode](#competition-mode)
- [Try it with no robot](#try-it-with-no-robot)
- [Not in this version](#not-in-this-version)

## What the rules allow

Check the current [Competition Manual](https://first-resources.pdx-prod.ftclive.org/ftc/game/cm-html) before you buy or build anything: the manual's own words decide, and they can change each season. This is Kinetic's reading of the 2026-2027 manual, in our own words:

- Of the programmable vision coprocessors, the manual lists only the **Limelight 3A** as allowed. It names boards such as an OpenMV camera, an OAK-1, and the Limelight 3G as examples that are not.
- Cameras on the robot's USB ports are limited to UVC webcams (through the SDK's `VisionPortal`) and the allowed coprocessor. A USB hub or switch and an Expansion Hub are allowed too. Stereo cameras are not.
- Tools that run on a coprocessor the manual does not allow cannot be used on an FTC robot, however good they are on other robots. That includes PhotonVision.
- During a match, laptops must be off the robot's Wi-Fi network, and software on that network must limit continuous streaming. A live camera view in Kinetic is therefore for practice and the pit only.

Kinetic keeps the manual's rule numbers in one place, [Match rules](controllers.md#match-rules). Kinetic's reading of the rules about vision hardware has been checked against the manual's HTML pages, not against its PDF: read the manual yourself before you rely on it.

## Limelight 3A or a webcam

| | Limelight 3A | USB webcam with `VisionPortal` |
|---|---|---|
| Where the image is processed | On the Limelight itself | On the Control Hub (or the Robot Controller phone), in your OpMode's process |
| Setup | Pipelines, exposure, and tag filters in its web page; your code reads the latest result | Your code builds the `VisionPortal` and each processor |
| Robot CPU | Almost none | Real: a bigger image or a lower decimation costs frames |
| Image in Kinetic | Yes: the Cameras card and the Camera card (`/camera/limelight`) | **No webcam image yet** (see [Streams and bandwidth](#streams-and-bandwidth)) |
| What Kinetic shows | Everything below, plus the Limelight card's status, pipelines, and live results | The values your code sends: tags, detections, boxes, poses |
| Robot code | `KineticAdapters.limelight(limelight, "Limelight")` | `KineticAdapters.aprilTags(processor, "Webcam", false, portal)` and `KineticAdapters.colorBlobs(...)` |

Both can run at the same time, each under its own name. Give every camera its own name (`"Limelight"`, `"Webcam"`, `"ColorBlobs"`), because a name is one set of topics.

Links: [Limelight documentation](https://docs.limelightvision.io/docs/docs-limelight/getting-started/limelight-3a) and the [FTC AprilTag guide](https://ftc-docs.firstinspires.org/en/latest/apriltag/vision_portal/apriltag_localization/apriltag-localization.html).

## Streams and bandwidth

A camera picture goes from the camera, through the robot, to the laptop over the robot's Wi-Fi. Each open picture costs Wi-Fi bandwidth, so Kinetic counts it.

- The **Cameras** card on the Vision page lists each camera the robot serves itself with its frame rate, its data rate, and its **viewers** (open pictures, Kinetic's own included). A camera that something else serves, such as a link to another computer, says **Not reported**.
- When all streams together use more than 2 Mbps (exactly 2 Mbps does not warn), the card warns that the Wi-Fi may slow down. Close a viewer or lower the stream caps.
- While an OpMode runs with a stream open, the card says it is practice only and that streams stop in competition mode.
- **View each camera in one tool at a time.** Two viewers of one camera, such as Kinetic and FTC Dashboard or Panels, can freeze each other's picture. When your robot code also has FTC Dashboard or Panels, the Cameras card says so. See [Cameras](integrations.md#cameras).

**A webcam's image does not come through the robot yet.** The FTC SDK hands a webcam's frames to `VisionPortal` inside the Robot Controller app, and Kinetic's library cannot pass them on in this version. The Cameras card marks that vision code as **No webcam image yet**. Everything the webcam's processors find still shows: tags, boxes, and poses. To see the picture itself, use the Driver Station's camera preview during INIT, or FTC Dashboard's camera view.

## The Vision page

**Vision** is in the side menu (under **Robot**) when the robot has a camera or sends a topic with a vision role (for example `Limelight/tx`), and until a robot has shown that it has neither. Kinetic remembers what the last robot had, so the list stays the same while the robot is off. It has a **Tools** card at the top and up to six cards under it, in this order:

| Card | What it shows | When it appears |
|---|---|---|
| **Tools** | One button for each of the [tools](#tools): **Tag map**, **Accuracy test**, **Frame library**, **Color tuner**, **Frame runs**, and **Calibration check** | Always, even with the robot off |
| **Limelight** | The Limelight's temperature, CPU use, frame rate, and active pipeline; the **Pipelines** list with a **Switch** button; **Live results** (target found, tx, ty, latency, the Limelight's own robot pose in the dashboard's field frame, with the pose as sent in its tooltip, and a table of the AprilTags it sees); **Capture snapshot**; and buttons for the Limelight's web pages and camera stream | The robot has a Limelight (a camera or `Limelight/` topics, or a Limelight 3A in the hardware configuration), and in competition mode too, to say its proxy is off |
| **MegaTag and odometry** | A map of the robot near itself or on the whole field with the MegaTag 1, MegaTag 2, and odometry poses, and a chart of each camera pose's position error against odometry. With no camera pose from the robot, it says why and what sends one (see [MegaTag 1 and MegaTag 2](#megatag-1-and-megatag-2)) | The robot has a Limelight |
| **Cameras** | Each camera with its caps and live counters, the total data rate and its warning, and the one-viewer advice | The robot lists a camera or sends a vision topic |
| **Health** | Per camera: capture age, frame rate, dropped frames, and image size, with USB, exposure, and gain hints | The robot lists a camera or sends a vision topic |
| **Detections** | One row per tag the camera detects, with its position, angles, decision margin, and range | The robot sends `<name>/det/` arrays |
| **Fusion** | What a `KineticPoseEstimator` decided about each vision frame: its mode, the latest decision, the frames per reason, a 30 second timeline, and the std devs (see [The fusion card](#the-fusion-card)) | The robot runs a `KineticPoseEstimator` (a `fusedPose` topic) |

While the robot is not responding, the page says how old its values are, such as **Last values, 0:20 ago**, and shows the cards in gray (see [Kinetic does not connect](troubleshooting.md#kinetic-does-not-connect)).

The Limelight card reads the Limelight through the robot, one request at a time: the status every 2 seconds and the results twice a second, only while the card is on screen. The requests go through the robot's [Limelight proxy](robot-api.md#limelight-rest-proxy), which allows only a short list of them.

- The **Pipelines** list shows the active pipeline and the ones with a name. The rest (no name, or the Limelight's default `Pipeline_Name`) fold into one button (for example **Show 9 unnamed pipelines**), and **Hide unnamed pipelines** folds them again. An unnamed pipeline is listed by its number, such as **Pipeline 3**.
- **Switch** asks first, because it changes what the Limelight does. It is for practice only: robot code can switch the pipeline back.
- Robot code often works with one pipeline only (for example, an aim tuned on pipeline 0), and a switch from Kinetic breaks it until the robot code switches back. So while an OpMode is in INIT or running, **Switch** asks "Switch to pipeline 2? Your OpMode may expect pipeline 0." The pipeline Kinetic remembers is the one that was active when you opened the Vision page (or that the robot code chose before your first switch). When you leave the Vision page or the OpMode stops, Kinetic switches back to it and says **Restored pipeline 0** in a message, and the Pipelines list says so while a restore is waiting. Clear **Restore pipeline 0 when I leave the Vision page or the OpMode stops** in the question to keep the new pipeline; Kinetic remembers that choice on this laptop until you check it again. Kinetic leaves the pipeline alone when the robot code has already switched it to another one, and when the robot is not connected.
- **Capture snapshot** saves the Limelight's current camera image on the Limelight, to build pipelines from later.
- When the card cannot read the Limelight, its title says why: **No Limelight proxy on this robot** (the robot's Kinetic library is older than the proxy), **Limelight proxy is off** (no Limelight 3A found, or competition mode), **The robot refused the request**, or **The robot did not answer**. **Try again** reads it once more. The answers are in [Limelight REST proxy](robot-api.md#limelight-rest-proxy) and [Troubleshooting](troubleshooting.md#the-vision-pages-limelight-card-does-not-show-the-limelight).

The **Health** card gives hints, not verdicts, because Kinetic cannot see the camera's format or settings:

- For a webcam image larger than about 640 x 360, an uncompressed (YUY2) stream may need more USB bandwidth than a shared hub has: try MJPEG or a smaller size. Below about 432 x 240, MJPEG adds decoding work for little gain. The hints need the image size, so send it with `imageSize` in your robot code.
- Under 20 frames per second, auto exposure in a dim room may be lengthening every frame. See [Exposure and gain](#exposure-and-gain).
- No robot topic carries dropped frames yet, so that reading says **Not reported**.

The **Detections** card shows the rows as your robot code sent them:

- The array values are kept after the camera loses the target, so the table says **Not current** while the camera sees no target and after its data is a second old, like the Camera card's overlays.
- A row with the tag id **Cluster** is a group of tags measured as one target (see [AprilTag frames](#apriltag-frames)).
- **Tag has no field pose** marks a tag that has no place on the field, in the current season's tag layout or among the tags your team measured. Such a tag cannot give a robot pose.
- The axes depend on who sent the row (see [AprilTag frames](#apriltag-frames)), so check one tag by hand before you rely on x, y, and z.

The Link and power card's **Open vision health** button opens the Health card.

## MegaTag 1 and MegaTag 2

The Limelight can turn the AprilTags it sees into a robot pose on the field, in two ways:

| | MegaTag 1 | MegaTag 2 |
|---|---|---|
| What it uses | The tags' shapes alone | The tags, plus the robot heading your code sends |
| Needs from your code | Nothing | `KineticAdapters.limelightHeading(limelight, yawDegrees)` **every loop**, before you read the result; needs robot library 1.9.36 or newer ([update the library](robot-setup.md#update-the-library)) |
| Strength | Works from the tags alone | Steadier position, especially with one tag in view |
| Weakness | Its heading is noisier | Wrong when the heading you send is wrong or old |

**Do not send the heading with the SDK's own call in a loop.** `limelight.updateRobotOrientation` waits for the camera's answer, up to 15 seconds when a camera hangs, and the motors keep their last power for that long. `KineticAdapters.limelightHeading` hands the newest heading to a background thread, so your loop never waits. This call needs robot library 1.9.36 or newer ([update the library](robot-setup.md#update-the-library)). With an older library, your code does not build.

**The Limelight does not accept the robot heading in time.** The **Limelight** and **MegaTag and odometry** cards say so when your code sends headings but the camera has accepted none for 0.5 s. One request that hangs can hold back all headings for up to 15 seconds, while the camera still counts as connected. MegaTag 2 then uses an old heading, and its pose is wrong when the robot has turned. Check the camera's cable and power, and use MegaTag 1 or your odometry until the warning is gone. The age is in `<name>/headingAgeMs`. This warning needs robot library 1.9.38 or newer. From 1.9.40, `<name>/headingNotTaken` decides it, so a camera that accepts every heading, each within 0.5 s, gets no warning.

`KineticAdapters.limelight(limelight, "Limelight", megaTag2)` publishes the pose you choose as `Field/<name>` (role `visionPose`) and the other one as `Field/<name> MT1` or `Field/<name> MT2` (role `visionPoseAlt`), so the **MegaTag and odometry** card can compare them. It also publishes the standard deviations of the pose you chose (`<name>/stdDevs`: x, y, and heading, in inches, inches, and radians), which say how far to trust it. A pose that the Limelight did not compute reads all zero, and Kinetic leaves it out.

When every drawn pose is within 1 inch of the others, the map shows one label for them all (such as **3 poses within 1 in**).

**No MegaTag pose from the robot yet.** The card needs the camera's pose on the field (role `visionPose`). Robot code that aims from `tx` and `ty` alone sends none, so the card says that the robot sends what the camera sees but no camera pose. The Limelight adapter sends the pose only while the camera sees AprilTags, so a robot that uses it shows the same message until the camera sees a tag. **Show me how** gives the code: the adapter above, or your own pose with `Kinetic.vision(name).robotPose(x, y, heading)` (see [Vision](robot-api.md#vision)).

**MegaTag 2 needs the robot heading every frame.** When MegaTag 1 is published but MegaTag 2 is missing, the card says so: send the heading to the Limelight every loop. The **MegaTag and odometry** card draws a camera pose as stale (dashed and hollow) when its camera sees no target, when its capture age reaches a second, or when it has had no new value for a second.

Both poses are in the `ftc` field frame; the app converts them to the frame of the field it shows (see [Field frames](robot-api.md#field-frames)). The Limelight card shows the same two poses and the standard deviations as rows (see [Cards](widgets.md)). More: [Limelight's MegaTag guide](https://docs.limelightvision.io/docs/docs-limelight/pipeline-apriltag/apriltag-robot-localization-megatag2).

## AprilTag frames

An AprilTag detection from the FTC SDK carries its position twice, in two sets of axes. Both have x to the right of the camera, and the axes differ after that:

| Pose | x | y | z | Where it comes from |
|---|---|---|---|---|
| `ftcPose` | right | out of the lens | up | The SDK's FTC convention. `bearing` is positive to the **left**; `range` is the distance from the camera to the tag |
| `rawPose` | right | down | out of the lens | The SDK's raw camera frame |

`KineticAdapters.aprilTags` reads the nearest tag's `ftcPose` for `rangeIn`, `bearingDeg`, `yawDeg`, `tx` (minus the bearing, so positive is right like the Limelight's), and `ty` (the elevation). For the per-detection arrays (`<name>/det/x`, `y`, and `z`) it publishes the **`rawPose`** position, and the `ftcPose` yaw, pitch, and roll. The simulator's camera publishes the `ftcPose` axes in those arrays instead. The Detections card and the Camera card's tag outlines work from either: they tell the two apart from the numbers.

Other conventions:

- A detection with the id **-1** is a **cluster**: a group of tags the SDK measures as one target (an `AprilTagClusterDetection`), which has no id and no decision margin. The adapter publishes its name and the percentage of its tags that were found as `<name>/cluster` and `<name>/clusterPct`, and the Detections card labels the row **Cluster**.
- A tag the tag library gives no field position (such as a season's tags that are not for localization) never moves the robot pose, though its detection still shows.
- When several detections have a field pose, the pose comes from a cluster before a single tag, then the nearest tag, then the larger decision margin.
- The SDK computes a robot pose (`robotPose`) only when the processor has a camera pose and the tag has a field position. See [Camera pose](#camera-pose).
- `tx` is positive to the right and `bearing` positive to the left. Kinetic keeps each as its source reports it.

The SDK's own pages explain the frames in detail: [AprilTag reference frame](https://ftc-docs.firstinspires.org/en/latest/apriltag/vision_portal/apriltag_reference_frame/apriltag-reference-frame.html) and [AprilTag clusters](https://ftc-docs.firstinspires.org/en/latest/tech_tips/tech-tips/tech-tip-apriltag-clusters/tech-tip-apriltag-clusters.html).

## Camera pose

To turn a tag measurement into a robot pose, the SDK must know where the camera sits on the robot: its position from the robot's center, and its yaw, pitch, and roll. Give it to the processor with the builder's `setCameraPose`:

```java
AprilTagProcessor tags = new AprilTagProcessor.Builder()
        .setCameraPose(new Position(DistanceUnit.INCH, 0, 6, 8, 0),
                new YawPitchRollAngles(AngleUnit.DEGREES, 0, -90, 0, 0))
        .build();
```

The numbers above are an example for a camera 6 inches ahead of the robot's center and 8 inches up that looks straight ahead. Measure your own, and check the SDK's [localization guide](https://ftc-docs.firstinspires.org/en/latest/apriltag/vision_portal/apriltag_localization/apriltag-localization.html) for the angle convention. Without a camera pose, the SDK reports no robot pose, and Kinetic publishes the tag values but no `Field/<name>` pose. A camera pose that is off by a few degrees puts every pose off by a few inches, so measure it before you tune anything else.

For a Limelight, the camera's position on the robot is set in its web page instead.

## Fusing vision with odometry

Odometry drifts a little every loop, and a camera that sees a tag knows where the robot is on the field, a little late. `KineticPoseEstimator` combines them: it keeps the last second and a half of odometry, puts each vision pose back at the moment its picture was taken, and nudges the fused pose by a share of the difference. It also refuses frames you should not trust (too old, too far away, a robot that was spinning, and more). It is plain Java with no vendor types, so it works with Pedro Pathing, Road Runner, or your own odometry. The calls are in [Robot library API](robot-api.md#pose-estimator).

```java
KineticPoseEstimator fused = new KineticPoseEstimator("Fused").frame("pedro").visionFrame("ftc");
fused.reset(startX, startY, startHeading);        // before the first loop

// every loop:
Pose p = follower.getPose();
fused.addOdometry(p.getX(), p.getY(), p.getHeading(), System.nanoTime());
if (newFrame) {                                    // only when the camera made a new pose
    fused.addVision(visionX, visionY, visionHeading, captureNanoTime, tagCount, avgRangeIn, targetAreaPct);
}
fused.send();                                      // publishes Field/Fused and the Fused/... topics
```

The capture time is the moment of the picture on the `System.nanoTime()` clock, the same clock as `addOdometry`: for a Limelight, now minus the result's staleness and latencies. `KineticVisionExample.java` (in `robot/examples/` of the Kinetic repository) shows a full loop with the Limelight.

**With MegaTag 2, keep vision out of the heading**: call `fused.visionStdDevs(8, 8, 999).maxSpinDegPerSec(30)` once, before the first loop. MegaTag 2 returns the heading that you sent it, a little late. In **APPLY**, a robot that turns would correct its heading with its own old one. The large third number tells the estimator not to trust that heading, so vision moves only x and y. MegaTag 2 works out the position from that late heading too, so `maxSpinDegPerSec(30)` leaves out the frames taken in a faster turn. MegaTag 1 measures the heading itself and does not need this.

**Shadow first, then Apply.** The estimator starts in **SHADOW**: it runs every gate and publishes the fused pose, but its correction methods return 0, so nothing about your robot changes. From library 1.9.29 on, the fused pose drives where the fused heading points, as your localizer does after `setPose`, so Shadow shows the path that Apply would give, also when the start heading was wrong. (Before, a wrong start heading stayed in the direction that the Shadow pose drove.) Watch the **Fusion** card and the fused pose on the [Field card](widgets.md) (a dotted trace and a diamond labeled **Fused**, drawn beside the robots, never as the main pose). When the fused pose tracks the robot, switch to **APPLY**:

```java
fused.mode(KineticPoseEstimator.APPLY);

// every loop, after addVision:
if (fused.correctedThisLoop()) {
    follower.setPose(new Pose(fused.x(), fused.y(), fused.heading()));   // Pedro Pathing
    // Road Runner: drive.localizer.setPose(new Pose2d(fused.x(), fused.y(), fused.heading()));
}
```

**Write back the whole pose**: `x()`, `y()`, and `heading()` together, in the loop where `correctedThisLoop()` is true, and in no other loop: written back in every loop, the pose ran far off the field in some of our simulated runs. Do not add `correctionX()` and `correctionY()` to your own pose, also not together with `correctionHeading()`. The guide of 1.9.31 and 1.9.32 allowed that, and it was wrong: a correction says how far vision moved the **fused** pose, not how far your own pose is from it. When your heading is off, the fused pose has already turned and needs almost no more correction, while your own pose keeps driving in the wrong direction.

- **You keep raw odometry separate** (the localizer you give to `addOdometry` is never corrected): write nothing back. Use `x()`, `y()`, and `heading()` as the robot's pose in every loop.
- **You want to keep your own heading**, for example from a gyro you trust: call `odometryStdDevs(1, 1, 0)` once, before the first loop, and still write back the whole pose. The 0 tells the estimator that your heading is exact, so vision moves only x and y, and `heading()` is your own. The heading must then be right: each degree it is off costs accuracy, as the table shows.

The position error of the robot's own pose in our simulation, in inches: the average, and in parentheses the largest of all runs. The robot drove for 30 seconds at up to 40 in/s with sharp starts and stops, on four paths. The camera sent 10, 25, or 30 frames a second, off by about 0.7 in and 1.5 degrees, and 6% of them were wrong. The odometry had random noise of 0.005, 0.01, or 0.02 in in every loop, and was the corrected pose.

| What your code does | Heading right, noise 0.005 in | Heading right, 0.01 in | Heading right, 0.02 in | 1 degree off, 0.01 in | 5 degrees off, 0.01 in |
|---|---|---|---|---|---|
| **Writes back the whole pose** | 0.5 (4.5) | 0.5 (4.5) | 0.5 (4.5) | 0.5 (4.5) | 0.5 (4.5) |
| Whole pose, with `odometryStdDevs(1, 1, 0)` | 0.5 (4.3) | 0.5 (4.3) | 0.5 (4.4) | 0.5 (4.3) | 0.8 (4.9) |
| Adds all three corrections | 0.6 (4.8) | 0.6 (4.8) | 0.7 (7.1) | 0.6 (4.8) | 0.6 (4.8) |
| Writes back `x()` and `y()`, keeps its own heading | 0.5 (4.3) | 0.5 (4.3) | 0.5 (4.4) | 0.5 (4.3) | 0.8 (11.3) |
| Adds only `correctionX()` and `correctionY()` | 1.0 (9.0) | 1.1 (9.0) | 1.1 (10.3) | 1.4 (11.2) | 6.2 (29.2) |
| No correction at all | 0.2 (0.5) | 0.4 (1.1) | 0.7 (2.2) | 1.5 (4.7) | 7.0 (20.9) |

**When no correction is better**: when your start pose and heading are right and your odometry is good, leave the estimator in Shadow. In the simulation, odometry alone then never was more than 2.2 in off, against 4.5 in with the camera, because each camera frame also brings its own error. **APPLY** pays off when the heading is a degree or more off, when the start pose is uncertain, or when the robot gets bumped or drives for long. Compare both in Shadow with your own robot first.

**Adding the corrections**, also all three, was much worse before 1.9.36, up to 3.1 (25.2) in the table: the estimator missed small corrections in the noise, and that pose never got them back. It now recognizes them once your code has clearly applied a few, but one that is missed still stays. Writing back the whole pose repairs that at the next frame.

Kinetic never calls your localizer: your code decides what to do with the correction, and it must do it in the loop the correction was made. The estimator notices that the next odometry pose jumped by the correction, so it does not count it twice. From library 1.9.36 on, a jump that is lost in odometry noise or a sharp start counts as applied when your code clearly applied the corrections before it. The first ones can still be missed, and count twice until the next frames remove them.

**Frames.** The estimator's own poses are in the frame you give `frame(...)` (`"pedro"` or `"ftc"`; with no call, the frame from `Kinetic.setFieldFrame`). Vision poses are in `visionFrame(...)`, `"ftc"` by default, which is what the Limelight and AprilTag adapters publish. See [Field frames](robot-api.md#field-frames). The conversion needs the field size: the estimator takes it from the Auto Builder project on the robot, so the autos and the camera agree, or from `fieldSizeIn(...)`. With neither, it uses 144 in.

**Name.** The estimator's name (`"Fused"` here) must differ from every vision name (`"Limelight"`, `"Webcam"`), because a name is one set of topics.

**Gates.** Each vision frame gets one decision, and a refused frame never changes the pose:

| Decision | The frame was refused because |
|---|---|
| **Accepted** | It was used |
| **No tags** | It saw no tags |
| **Stale** | It was older than `maxAgeMs` (250 ms by default) |
| **Too old for the buffer** | It was older than the odometry buffer, or its capture time was on another clock |
| **Out of order** | It was captured at or before a frame already accepted |
| **Jump** | It was farther than `maxJumpIn` (12 in) from the fused pose, or turned more than `maxHeadingJumpDeg` (30 degrees) from it; after `recoverFrames` (3) jumps in a row that agree with each other and with how the robot moved in between, the next one is accepted, so a bumped robot recovers. On a moving robot whose pose vision had confirmed, it takes three times as many (see below) |
| **Spinning** | The robot turned faster than `maxSpinDegPerSec` (180 degrees a second) around the capture |
| **Moving** | The robot drove faster than `maxSpeedInPerSec` (off by default) around the capture |
| **Low area** | The target was smaller than `minArea` (off by default) |
| **Tag not allowed** | A tag in view is not in `allowedTags` |
| **High std dev** | A single tag was beyond `maxRangeIn` (120 in), or its std devs cannot be used |
| **Out of field** | The pose was outside `fieldBounds`, or not a number |
| **Rate limit** | It came sooner than `minIntervalMs` after the last accepted frame |
| **Disabled** | You called `enabled(false)` |

**Recovery on a moving robot.** A camera can be wrong several frames in a row, for example when it reads one tag at a steep angle, and those frames agree with each other as well as good ones do. So from library 1.9.29 on, when the robot moves more than 1 in or turns more than 3 degrees during the run of jumps, and vision had confirmed the pose before (`recoverFrames` frames accepted since the last `reset` or recovery), nine jumps come first (3 x `recoverFrames`), and the tenth is accepted. From 1.9.31 on, one frame in between that does not agree is left out and does not start the count again; a second one, also right after it, does. The trade is time: a robot that is bumped while it drives has a wrong fused pose for longer. In our simulation, a 20 in bump was corrected after 2.4 s with a camera at 5 frames a second (before: 1.4 s), 1.3 s at 10 (0.9 s), and 0.7 s at 20 (0.5 s), and a bump that turned the robot by 45 degrees after up to 4 s, 2.6 s, and 1.2 s. With one wrong frame in ten, half of the 20 in bumps were corrected within 2.2 s at 5 frames a second and 1.1 s at 10, and nine in ten within 4 s and 2.1 s. A wrong start pose, which vision never confirmed, and a robot that stands still recover after `recoverFrames` jumps, as before. Wrong frames that agree for longer than that still win: `maxRangeIn`, `minArea`, and `allowedTags` keep them out.

A frame that is accepted pulls the fused pose toward vision by a gain per axis: the more the odometry's std devs exceed the vision's, the more it moves. The vision std devs are the ones you give, or a base value that grows with the distance to the tag and shrinks when two or more tags are in view. Measure your own with the [Accuracy test](#accuracy-test), then call `visionStdDevs(...)`. `tunable(true)` publishes the gates as tunables, so you can change them from the [Tunables page](tuning.md) while you watch the card.

**Topics.** `send()` publishes `Field/<name>` (role `fusedPose`), `<name>/decision` (role `visionDecision`), `<name>/correction` (the correction this loop, `[dx, dy, dHeading]`, shown in both modes), `<name>/counts` (one count per decision), `<name>/mode` (`shadow` or `apply`), and `<name>/stdDevs` (`[vision x, y, heading, odometry x, y, heading]` in inches and radians). The list is in [Vision topics](protocol.md#vision-topics). In competition mode the math still runs and nothing is published.

**Try other settings on a recording.** Before you change the std devs or a gate in your code, the recording viewer's [Vision fusion what-if](logs-replay.md#vision-fusion-what-if) reruns the estimator on a recording with the values you change and compares the fused path and the frames per decision. It also has a chi-square gate to try, which the robot's estimator does not have yet.

## The fusion card

The Fusion card on the Vision page reads those topics for each estimator the robot runs. It reads topics only, so it asks the robot for nothing.

- **Mode** and **Last decision**: **Shadow** or **Apply**, and whether the latest frame was accepted or why it was rejected (hover for the reason in words). In Shadow, a note says that your code applies nothing until you switch to Apply.
- **Frames** and **Accepted**: how many frames the estimator has seen since the robot code started, and the share it used.
- **Latest correction**: in Shadow, **Correction it would make**, the last correction that was not zero, in inches and radians.
- **Frames per reason**: a bar for **Accepted**, then one for every decision that has happened, each with its number. A check mark or a cross comes before each label, so color is never the only cue.
- **Accepted and rejected frames**: the last 30 seconds in 15 steps of 2 seconds, one row for accepted frames and one for rejected frames, built on this laptop from how the counts grew while the card was on screen. A sentence above it sums the window up.
- **Uncertainty (std devs)**: the **Vision** std devs of the latest accepted frame (the base ones before any frame) and the **Odometry** std devs, for x, y, and heading.

With no estimator on the robot, the card does not show. A robot library older than the one that sends `<name>/mode` and `<name>/stdDevs` shows **Not reported** for them: update the library. The simulator runs an estimator in Shadow, so the card works with no robot: start it with `--sim-camera` and raise `Sim/odometryDrift` to watch the counts move.

## Range sensors

A distance sensor (time of flight, ultrasonic, or any sensor that measures a straight line) can show on the [Field card](widgets.md) as a line from the sensor to the point it measured. That makes it easy to see what the sensor is looking at: a wall, a game element, or your own robot's arm. `KineticRangeSensor` draws it for you. Tell it once where the sensor sits on the robot, then give it the robot pose each loop and either the reading your code uses or the reason it does not:

```java
KineticRangeSensor front = new KineticRangeSensor("Front distance")
        .mount(7, 0, 0)          // 7 in ahead of the robot's center, 0 in to the left, pointing forward
        .maxRangeIn(48);         // optional: draw a rejected reading as a dashed line this long

// every loop:
double d = frontSensor.getDistance(DistanceUnit.INCH);
if (d < 48) {
    front.reading(d);
} else {
    front.reject("Out of range");    // your words, shown as you wrote them
}
Pose p = follower.getPose();
front.robotPose(p.getX(), p.getY(), p.getHeading()).send();
```

**Mount.** `mount(forwardIn, leftIn, facingDeg)` is measured from the point your robot pose describes, usually the robot's center. The angle is in degrees, counter-clockwise from the robot's front: 0 points forward, 90 left, 180 back, and -90 right. The robot pose is in inches with the heading in radians, the way Pedro Pathing and Road Runner report it. Call `frame("ftc")` when your poses are in the FTC frame (see [Field frames](robot-api.md#field-frames)).

**The reason is yours.** Kinetic never decides whether a reading is good. Your code checks it (too far, too close, a sudden jump, or the sensor sees your own mechanism) and calls `reject(...)` with a short reason, and Kinetic shows that text as you wrote it. Keep it to a few words, since it is drawn on the field.

**What the Field card shows.**

| Your call | Drawing |
|---|---|
| `reading(d)` | A solid line from the sensor to the measured point, with a small circle there |
| `reject(reason)` with `maxRangeIn` | A dashed line as long as the maximum range, with the reason at its end |
| `reject(reason)` without `maxRangeIn` | The reason at the sensor |

A rejected reading is dashed, so it reads differently from a good one without relying on color. The drawing uses the Field card's default color; `color("#rrggbb")` picks another. Nothing is drawn until the first `robotPose(...)`, and the drawing is sent again only when it changes.

**Topics.** `send()` publishes `<name>/valid` (true after a reading, false after a rejection), `<name>/distanceIn` (in inches, only after a reading), `<name>/reason` (your text, or empty after a reading), and the drawing `Field/<name>`. Plot `<name>/distanceIn` on a graph to watch the sensor's noise. In your own code, `hitX()` and `hitY()` give the field point of the latest reading. The name must differ from your camera and pose estimator names, because a name is one set of topics. In competition mode nothing is published, and `hitX()` and `hitY()` still work.

## Tools

The **Tools** card at the top of the Vision page has a button for each tool, each with one short line that says what it does. They open as dialogs and work with the robot off, except where a tool needs a live camera or vision pose (each section says so). In order: **Tag map**, **Accuracy test**, **Frame library**, **Color tuner**, [Frame runs](#frame-runs), and [Calibration check](#calibration-check).

## Accuracy test

**Accuracy test** measures how far you can trust your robot's vision pose at each distance from a tag, and suggests std devs for the estimator. Place the robot at marks in front of one tag, record its vision pose, and read the error.

1. Choose the **Layout** (a season's tags, or the SDK samples) and the **Tag**. Only tags with a field position are listed. The **Vision pose** is the topic with the `visionPose` role, such as `Field/Limelight`. Connect to the robot first.
2. **Marks for tag** lists 4 marks by default: 24 and 72 inches from the tag, at 0 and 30 degrees, each in floor words such as "24 in straight out from tag 12, facing it". **More marks** adds 48 and 96 inches. Under **Details**, set your own **Distances (in)**, **Angles off the tag (°)**, and **Samples per mark** (30 by default, 5 to 500), and see each mark's x, y, and heading. The test holds up to 24 marks.
3. Put the robot on a mark with its center over the spot and facing the tag, then press **Record in 5 s** on its row and step out of the camera's view. Any key or a click cancels the countdown. When it ends, Kinetic waits until the vision pose holds still for 1 second, records, plays a sound, and selects the next mark; **Esc** or **STOP** stops it, and nothing is kept for that mark. In the simulator, drive the robot onto the mark first. A badge says whether the vision pose is current, and **Record in 5 s** stays off, with **Waiting for a vision pose** beside the selected mark's button, until a current vision pose arrives.
4. Each mark gets a row in **Results**: the **Samples** kept out of the frames taken, the **Dropout** (frames with no valid vision pose), the **Bias** (the mean vision pose minus the mark), the **Std dev** (its spread), and the **Expected error (estimate)**, a pinhole estimate from 1 pixel of tag size and 1 degree of bearing. It is an estimate, not a measurement. A mark with fewer than 5 samples says **Too few**: press **Record again in 5 s**.
5. **Suggested estimator std devs** gives x, y, and heading from the marks, with a `visionStdDevs` line to **Copy** into your code. For MegaTag 2, the third number is always 999, because MegaTag 2 only returns the heading that your robot sent, which looks perfect while the robot stands still and is late in a turn; write 999 yourself when Kinetic sees no `MT1` pose beside yours. Each mark's error is divided by the estimator's distance factor, 1 + d²/kd, before they are averaged, so the suggestion fits one tag in view; the estimator scales it for two or more tags.
6. **Distance scale** says which kd the suggestion used. When the marks' distances span at least 12 inches and the error grows with distance the way the estimator's model expects, Kinetic fits kd from the marks' position error against d². The line then gives the fitted kd and the marks it came from, and the code holds a second line, `distanceScaleIn2(...)`. Copy both lines together, because the std devs were worked out with that kd. Otherwise the line keeps the estimator's default (46,500 in²) and says why: the marks need two distances at least 12 inches apart, the error did not grow with distance, or it grew faster than the model allows (record a mark closer to the tag, or record again).
7. **Export CSV** saves the table. Its suggestion columns end with `kd_in2` and `kd_source`, which reads `fit` for a fitted kd and `default` for the default. **Clear results** starts over.

Positions are in Kinetic's FTC frame, in inches from the field center. A camera pose that is a few degrees off shows up here as a bias that grows with distance: fix [Camera pose](#camera-pose) before you trust the std devs.

## Tag map

**Tag map** shows a season's AprilTag layout on the field and lets you add the tags your team measured on its own field. It works with the robot off.

- Choose the **Layout**. When Kinetic has no layout for your season, it is **My own tags**: only the tags you add here. They stay in the list when your season gets a layout later. Poses are shown in Kinetic's FTC frame; a layout written in another frame is turned for you, and the dialog says so.
- **Team-measured tags** lists your tags: **Add tag** with an id, then edit its **Name**, **Size (in)** (the black square's edge), **X**, **Y**, and **Z** (inches from the field center, Z up from the tiles), **Facing (°)** (the way the tag looks, counterclockwise from +X), and **Tilt (°)** (0 is vertical, 90 lies flat facing up). A team tag replaces the layout's tag with the same id.
- The dialog checks the layout and your tags, and lists what to fix before you export.
- **Copy Java** and **Save Java file** give a builder for the SDK's `AprilTagLibrary`, in inches, to give to `AprilTagProcessor.Builder.setTagLibrary(...)`. Nothing is uploaded.

Your tags are saved in this app on this computer, one list per layout, and one per season without a layout; they do not travel with the project yet. **3D Field**, **Accuracy test**, **Detections**, and the **Camera** card use the same list. When your season has no layout and you saved tags under one, such as last season's, the dialog names it, and **Use here, too** copies them into the list you see. It does the same for **My own tags** when your season got a layout later. The list they come from stays as it is.

## Color tuner

**Color tuner** finds the color bounds and the search region for vision code that thresholds colors (an OpenCV `inRange`, or the SDK's `ColorBlobLocatorProcessor`), on a live picture from the robot's camera, and sends them to the robot's tunables. It needs a connected robot with a camera Kinetic can show (see [Streams and bandwidth](#streams-and-bandwidth)); the camera server must also let the app read the picture, or the dialog says so. Competition mode and replays turn it off.

1. **Pick colors.** Click the thing you want to find in the camera picture. Each click adds a pick, and the bounds grow to cover all of them, widened by the **Margin** (**Tight**, **Normal**, or **Wide**). **Freeze** holds one picture so you can pick from it, and **Freeze in 3 s** freezes it after a countdown, so you can hold the sample in front of the camera first (any key or a click cancels it). **Clear picks** starts over. With the keyboard, move the cursor with the arrow keys (Shift for 10 pixels) and press Enter.
2. **Color space.** **HSV** uses OpenCV's scale: hue 0 to 180, saturation, and value 0 to 255. **YCrCb** uses 0 to 255 for each channel. Choose the one your vision code thresholds in. Red wraps around hue 0, so with HSV the **Two ranges** switch gives Range 1 (high hues) and Range 2 (low hues), each with its own pair of tunables. Edit any bound by hand in the table.
3. **Region of interest.** Choose **Draw region** and drag across the part of the picture to search. A region is a Rect (`org.opencv.core.Rect`, or an `int[4]`): x, y, width, and height in the robot's image pixels. It can also be a `double[4]` in unity-center coordinates: left, top, right, and bottom from -1 to 1, with y up, which the SDK's `ImageRegion.asUnityCenterCoordinates` takes. **Whole picture** clears the region.
4. **Mask preview.** The second picture shows what passes the bounds in white, with the share that passes. It is **approximate**: Kinetic computes it here from the JPEG stream, and JPEG compression and color conversion differ from what your robot sees. **Cleanup** (opening removes specks, closing fills holes) changes the preview only: use the same 3 by 3 steps in your vision code.
5. **Send to robot.** Under **Lower tunable**, **Upper tunable**, and **Region tunable**, choose the robot's tunables that hold the bounds and the region: an OpenCV `Scalar` or a `double[3]` for a bound, and a `Rect` or a `double[4]` for the region. The dialog lists the ones that fit. **Send to robot** writes them, like the [Tunables page](tuning.md), and says if the robot refused a value (a wrong length, or live tuning locked). **Read from robot** loads their values back into the dialog.

The color tuner does not save anything on the robot: use **Keep on robot** and **Write to code** on the Tunables page when the bounds are right. The simulator started with `--sim-camera` has a `Webcam` camera with three colored game pieces and the tunables `Sim/Color.lower`, `upper`, and `roi`, so you can try the dialog with no robot.

**Rebuild the processor when bounds change.** The SDK's `ColorBlobLocatorProcessor` fixes its color range and region when you build it, so a value changed from the app does not reach a running processor. Keep the values in plain tunable fields. Kinetic replaces a `Scalar` or an array on every change, so comparing the object with the one the processor was built from is enough to notice. In INIT, close the `VisionPortal` and build a new one with a new processor when a value changed (after a short wait, so dragging does not reopen the camera each step), and keep that processor after START. `robot/examples/KineticColorTuningExample.java` does exactly that. Code that reads its OpenCV fields every frame, such as your own processor, needs no rebuild.

## Camera video and the frame library

**Recording camera video.** On the **Recordings** tab of the Logs page, the **Record camera video** switch (off by default, in the desktop app only) saves every camera the robot lists with the next recording. Kinetic samples each camera at most 5 times a second, scales the picture to at most 640 pixels wide, and keeps JPEG frames in two files beside the recording (`<recording>.<camera>.mjpeg` and a frame index). The frames stay on this laptop and nothing changes on the robot. All cameras of a recording together stop at 200 MB, and the recording goes on without video. Competition mode stops it too, because the app reads no camera then. See [Camera video](logs-replay.md#camera-video).

**Frame library.** **Frame library** keeps pictures with the telemetry at their moment, to build pipelines and compare runs later. It adds frames three ways:

- **Camera picture** takes a PNG from a robot camera's stream (the Camera card's **Snapshot** button adds its picture here too).
- **Limelight snapshot** asks the Limelight to save a snapshot (the Limelight keeps the picture; the library keeps the moment and its telemetry).
- **Add frames** pulls a number of frames, spread evenly, from a recording with camera video (desktop app only). In the recording viewer, **Add to frame library** adds one frame.

Each frame shows its time, camera, recording, size, and the values the robot sent at that moment (the key ones first, then **All values**). **Save picture** saves one image, **Remove** drops a frame, **Export** writes the whole library as one JSON file with the pictures inside, and **Clear all** empties it after asking. The library keeps the newest 100 frames in memory until you close the app, so export first to keep them.

## Frame runs

**Frame runs** runs a color threshold on saved frames, so you can check one set of bounds against many pictures at once (different lighting, distances, and backgrounds) instead of the one live picture the Color tuner shows. It works with the robot off, and it sends nothing to the robot.

1. **Frames from.** **Frame library** uses the library's frames that have a picture (**Open frame library** adds more). **Recording** pulls 1 to 50 frames, spread evenly, from a recording with camera video (desktop app only), without adding them to the library.
2. **Threshold.** The settings are the Color tuner's: **HSV** or **YCrCb**, two ranges for red in HSV, the bounds of each channel, a region, and the **Cleanup** (opening removes specks, closing fills holes, with 3 by 3 steps). The region is x, y, width, and height in the frame's pixels; a frame of another size uses the same share of its picture. **Read from robot** loads the robot's tunables named `lower`, `upper`, and `roi`, the same way the Color tuner finds them. When the robot has them, the dialog reads them once by itself.
3. **Results.** The selected frame shows its picture with every blob outlined (the 20 largest numbered) and its mask, with a table of the 50 largest blobs: **Area**, **Density**, **Aspect**, **Circularity**, and **Center**. They are the stats the SDK's color blob locator gives: the contour area, the area over the convex hull's, the long side over the short side of the fitted box (**n/a** for a line one pixel wide), and 4π times the area over the perimeter squared. Every frame runs in the background once the settings stop changing, and the frame list shows each one's blob count.
4. **Export for VisionBench** writes a new folder named `Kinetic frame run` with the date and time: the frames as they were recorded (`frame-001.png` or `.jpg`, and so on), `kinetic-frame-run.json` (the settings, the tunable values, and each frame's blob stats), and `README.txt`. The README says how to use the frames as image sources in VisionBench, and has Java field lines with the values to paste into your pipeline, so its tunable fields start where you left them. In a browser, the files download one by one instead, up to 30.

Kinetic runs the frames on the laptop from the saved pictures, so the result is close to what the robot sees but not the same (see the Color tuner's [mask preview](#color-tuner)). Opening the export in VisionBench has not been checked yet.

## Calibration

A camera's calibration (its focal length and lens distortion) decides how accurate a tag's distance and angles are. A webcam's size and lens vary from unit to unit.

- The SDK includes calibrations for many common webcams, so you may not need your own.
- To make your own, use free tools on your laptop: [MRCAL](https://mrcal.secretsauce.net/) or [3DF Zephyr](https://www.3dflow.net/). The [FTC camera calibration guide](https://ftc-docs.firstinspires.org/en/latest/programming_resources/vision/camera_calibration/camera-calibration.html) shows how to give the result to the SDK.
- The Limelight has its own calibration tool in its web page, with a printed ChArUco board.

Kinetic does not calibrate a camera in this version. It checks a webcam calibration you made, and writes it in the SDK's format: see [Calibration check](#calibration-check).

## Calibration check

**Calibration check** reads a webcam calibration, checks its numbers, and writes the entry the FTC SDK reads. It works with the robot off. Kinetic checks a calibration; it does not make one.

1. **Open file** or paste the text: an MRCAL camera model (`.cameramodel`), an SDK calibration XML file, or the values from a 3DF Zephyr calibration. When the file does not give the image size, enter the **Width** and **Height** the camera was calibrated at. An SDK file with several entries gets an **Entry** picker, one per camera and image size. Notes say what was left out, such as MRCAL's thin-prism terms, which the SDK has no place for.
2. Enter what the file may not hold: the **Reprojection error** your calibration tool reported (it replaces one the file gives), and any of the **Datasheet field of view** values (horizontal, vertical, or diagonal, for the same image size).
3. Read the checks. Each has a badge with an icon and a word (**Pass**, **Warning**, **Fail**, or **Not checked**), and one line above them sums them up. A **Values** table shows the size, fx and fy, cx and cy, the distortion, and the field of view the values give.

| Check | What it looks at |
|---|---|
| **Values** | The focal lengths are above 0 and the principal point is inside the image. When they are not, the calibration fails and the other checks are not run. |
| **Reprojection error** | Under 1 pixel is good. Higher: take more images, sharper and at more angles, and calibrate again. |
| **Field of view** | Within about 10 degrees of the datasheet. Further off usually means a calibration for another camera or another image size. |
| **Principal point** | Within 5% of the width and height from the image center. |
| **Aspect (fx / fy)** | From 0.99 to 1.01, since webcam pixels are square. |
| **SDK default** | Warns when fx and fy are both 578.272, the values the SDK uses when it has no calibration for the camera and image size. Tag distances are off until you add a calibration. |

Only values that cannot be used fail; everything else is a warning to read before you use the calibration.

**SDK entry.** Enter the camera's **Vendor id** and **Product id** (filled in from an SDK file). On Windows, Device Manager shows them in the camera's hardware ids (VID and PID). **Copy entry** copies the `<Camera>` entry to paste into a calibration file you already have, and **Save file** saves a whole calibration file named `webcam-calibration-<vid>-<pid>-<w>x<h>.xml` (the ids, then the image width and height in pixels). Upload that file on the Control Hub's Manage page; the SDK then uses it when the camera streams at that size. Both buttons stay off, and the **SDK entry** section says why, while the values cannot be used or an id is not valid. Warnings do not block them.

Kinetic's wording for the upload step, and whether the Manage page takes a file with this name, have not been checked on a Control Hub yet. If the upload refuses the file, follow the [FTC camera calibration guide](https://ftc-docs.firstinspires.org/en/latest/programming_resources/vision/camera_calibration/camera-calibration.html).

For a Limelight, use the calibration tool in its web page: the calibration check does not read a Limelight's calibration in this version.

## Exposure and gain

- **Limelight**: set exposure, gain, and the black level in its web pages (the Limelight card's **Limelight web pages** button).
- **Webcam**: use the SDK's exposure and gain controls on the `VisionPortal`. They work only once the camera is streaming (after the portal reaches its streaming state), and the gain control works only while the exposure is in manual mode. See the SDK's [camera controls guide](https://ftc-docs.firstinspires.org/en/latest/apriltag/vision_portal/visionportal_camera_controls/index.html).

A short exposure (a few milliseconds) keeps tags sharp while the robot moves: the blur in pixels is about the camera's focal length in pixels, times how fast the view turns in radians per second, times the exposure in seconds. Raise the gain to keep the picture bright, as long as it stays clean. Auto exposure in a dim room can lengthen every frame, and the frame rate drops with it: the Health card hints at this under 20 frames per second.

## Decimation

The AprilTag processor can work on a smaller copy of the image. This is its **decimation**: a higher value is faster and uses less CPU, but a tag must be closer to be found. A lower value finds tags from farther away and costs CPU time. Try the lowest value your frame rate can pay for, and watch the Health card's frame rate and the Detections card's margins while you change it. The processor's `setDecimation` can be called while the OpMode runs. See the SDK's [advanced use guide](https://ftc-docs.firstinspires.org/en/latest/apriltag/vision_portal/apriltag_advanced_use/apriltag-advanced-use.html).

## Competition mode

Competition mode keeps Kinetic off the robot's network during events. For vision:

- Kinetic's library publishes nothing (no `Limelight/`, `det/`, or `box/` values), and the app makes no robot connection.
- The **Limelight proxy is off**: it answers 503, and the Limelight card says that Kinetic sends nothing to the Limelight. The Cameras card shows no stream and no counters.
- Streams stop. The Limelight's own pipelines keep running; only Kinetic's view of them stops.

Turn it on and off as described in [Competition mode](robot-api.md#competition-mode) (the robot's side) and [Kinetic is off: competition mode](troubleshooting.md#kinetic-is-off-competition-mode).

## Try it with no robot

The simulator plays a demo Limelight whose results come from its camera's geometry: it reports the goal's tags that the camera would see from where the robot is (in front of it, inside the image, in range, facing the lens, and large enough), with their tx, ty, and ta. Start it with `--sim-camera` to add the per-detection values and publish a second MegaTag pose; `--tag-layout` puts the tags where a layout file says; `Sim/odometryDrift` makes the odometry drift so a pose estimate has something to correct; and `--odometry-error typical` (or `calibrated` or `rough`) makes the odometry err the way dead wheels and an IMU do, growing with distance and turning. With `--sim-camera`, `Field/Truth` gives the true pose. The simulator also answers the Limelight card's requests with a fake Limelight, runs a pose estimator in Shadow (the Fusion card), and, with `--sim-camera`, plays a `Webcam` camera for the Color tuner. A recording of a simulator run started with `--sim-camera` gives the [Vision fusion what-if](logs-replay.md#vision-fusion-what-if) the true pose to compare with. The flags are in the simulator section of the library README (`robot/README.md` in the repository).

The [3D Field](field-3d.md) page checks a camera's placement against what it reports: **Camera check** compares the predicted and measured tx and ty for each tag in view, **Camera view** shows what the camera should see, and the **View cone** switch draws each camera's view on the field.

## Not in this version

- A webcam's image through the robot (see [Streams and bandwidth](#streams-and-bandwidth)).
- Making a calibration: the [Calibration check](#calibration-check) checks one you made with another tool.
- Reading a Limelight's calibration into the calibration check. For now, check a Limelight with the calibration tool in its web page.
- A chi-square gate in the robot's `KineticPoseEstimator`: the gate in the [Vision fusion what-if](logs-replay.md#vision-fusion-what-if) runs only in the app, to see what it would do.
- Range sensors in the 3D Field, in the simulator, or in the pose estimator (see [Range sensors](#range-sensors)).

Kinetic reads the poses you send and never moves your robot: applying a correction from the estimator is your code's call (see [Fusing vision with odometry](#fusing-vision-with-odometry)).
