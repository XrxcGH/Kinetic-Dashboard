# Vision

How Kinetic works with a Limelight 3A or a USB webcam: what the rules allow, what the **Vision** page shows, and the conventions behind the numbers (MegaTag 1 and 2, AprilTag frames, camera pose, calibration, exposure, and decimation). It is for any FTC team. Your robot code sends the values; see [Robot library API](robot-api.md#vision) for the calls.

Kinetic is a practice, test-day, and pit tool. Streams and the Limelight tools stop in competition mode (see [Competition mode](#competition-mode)).

## Contents

- [What the rules allow](#what-the-rules-allow)
- [Limelight 3A or a webcam](#limelight-3a-or-a-webcam)
- [Streams and bandwidth](#streams-and-bandwidth)
- [The Vision page](#the-vision-page)
- [MegaTag 1 and MegaTag 2](#megatag-1-and-megatag-2)
- [AprilTag frames](#apriltag-frames)
- [Camera pose](#camera-pose)
- [Calibration](#calibration)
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
| Image in Kinetic | Yes: the Cameras card and the Camera widget (`/camera/limelight`) | **No webcam image yet** (see [Streams and bandwidth](#streams-and-bandwidth)) |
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

**Vision** appears in the navigation when the robot has a camera or sends a topic with a vision role (for example `Limelight/tx`). Kinetic remembers that the last robot had them, so the page stays listed while the robot is off. It has five cards, in this order:

| Card | What it shows | When it appears |
|---|---|---|
| **Limelight** | The Limelight's temperature, CPU use, frame rate, and active pipeline; the **Pipelines** list with a **Switch** button; **Live results** (target found, tx, ty, latency, the Limelight's own robot pose, and a table of the AprilTags it sees); **Capture snapshot**; and buttons for the Limelight's web pages and camera stream | The robot has a Limelight (a camera or `Limelight/` topics, or a Limelight 3A in the hardware configuration), and in competition mode too, to say its proxy is off |
| **MegaTag and odometry** | A map of the robot near itself or on the whole field with the MegaTag 1, MegaTag 2, and odometry poses, and a chart of each camera pose's position error against odometry. With no camera pose from the robot, it says why and what sends one (see [MegaTag 1 and MegaTag 2](#megatag-1-and-megatag-2)) | The robot has a Limelight |
| **Cameras** | Each camera with its caps and live counters, the total data rate and its warning, and the one-viewer advice | The robot lists a camera or sends a vision topic |
| **Health** | Per camera: capture age, frame rate, dropped frames, and image size, with USB, exposure, and gain hints | The robot lists a camera or sends a vision topic |
| **Detections** | One row per tag the camera detects, with its position, angles, decision margin, and range | The robot sends `<name>/det/` arrays |

The Limelight card reads the Limelight through the robot, one request at a time: the status every 2 seconds and the results twice a second, only while the card is on screen. The requests go through the robot's [Limelight proxy](robot-api.md#limelight-rest-proxy), which allows only a short list of them.

- **Switch** asks first, because it changes what the Limelight does. It is for practice only: robot code can switch the pipeline back.
- Robot code often works with one pipeline only (for example, an aim tuned on pipeline 0), and a switch from Kinetic breaks it until the robot code switches back. So while an OpMode is in INIT or running, **Switch** asks "Switch to pipeline 2? Your OpMode may expect pipeline 0." The pipeline Kinetic remembers is the one that was active when you opened the Vision page (or that the robot code chose before your first switch). When you leave the Vision page or the OpMode stops, Kinetic switches back to it and says **Restored pipeline 0** in a message, and the Pipelines list says so while a restore is waiting. Clear **Restore pipeline 0 when I leave the Vision page or the OpMode stops** in the question to keep the new pipeline; Kinetic remembers that choice on this laptop until you check it again. Kinetic leaves the pipeline alone when the robot code has already switched it to another one, and when the robot is not connected.
- **Capture snapshot** saves the Limelight's current camera image on the Limelight, to build pipelines from later.
- When the card cannot read the Limelight, its title says why: **No Limelight proxy on this robot** (the robot's Kinetic library is older than the proxy), **Limelight proxy is off** (no Limelight 3A found, or competition mode), **The robot refused the request**, or **The robot did not answer**. **Try again** reads it once more. The answers are in [Limelight REST proxy](robot-api.md#limelight-rest-proxy) and [Troubleshooting](troubleshooting.md#the-vision-pages-limelight-card-does-not-show-the-limelight).

The **Health** card gives hints, not verdicts, because Kinetic cannot see the camera's format or settings:

- For a webcam image larger than about 640 x 360, an uncompressed (YUY2) stream may need more USB bandwidth than a shared hub has: try MJPEG or a smaller size. Below about 432 x 240, MJPEG adds decoding work for little gain. The hints need the image size, so send it with `imageSize` in your robot code.
- Under 20 frames per second, auto exposure in a dim room may be lengthening every frame. See [Exposure and gain](#exposure-and-gain).
- No robot topic carries dropped frames yet, so that reading says **Not reported**.

The **Detections** card shows the rows as your robot code sent them:

- The array values are kept after the camera loses the target, so the table says **Not current** while the camera sees no target and after its data is a second old, like the Camera widget's overlays.
- A row with the tag id **Cluster** is a group of tags measured as one target (see [AprilTag frames](#apriltag-frames)).
- **Tag has no field pose** marks a tag that the current season's tag layout does not place on the field. Such a tag cannot give a robot pose.
- The axes depend on who sent the row (see [AprilTag frames](#apriltag-frames)), so check one tag by hand before you rely on x, y, and z.

The Link and power widget's **Open vision health** button opens the Health card.

## MegaTag 1 and MegaTag 2

The Limelight can turn the AprilTags it sees into a robot pose on the field, in two ways:

| | MegaTag 1 | MegaTag 2 |
|---|---|---|
| What it uses | The tags' shapes alone | The tags, plus the robot heading your code sends |
| Needs from your code | Nothing | `limelight.updateRobotOrientation(yawDegrees)` **every loop**, before you read the result |
| Strength | Works from the tags alone | Steadier position, especially with one tag in view |
| Weakness | Its heading is noisier | Wrong when the heading you send is wrong or old |

`KineticAdapters.limelight(limelight, "Limelight", megaTag2)` publishes the pose you choose as `Field/<name>` (role `visionPose`) and the other one as `Field/<name> MT1` or `Field/<name> MT2` (role `visionPoseAlt`), so the **MegaTag and odometry** card can compare them. It also publishes the standard deviations of the pose you chose (`<name>/stdDevs`: x, y, and heading, in inches, inches, and radians), which say how far to trust it. A pose that the Limelight did not compute reads all zero, and Kinetic leaves it out.

**No MegaTag pose from the robot.** The card needs the camera's pose on the field (role `visionPose`). Robot code that aims from `tx` and `ty` alone sends none, so the card says that the robot sends what the camera sees but no camera pose. The Limelight adapter sends the pose only while the camera sees AprilTags, so a robot that uses it shows the same message until the camera sees a tag. **Show me how** gives the code: the adapter above, or your own pose with `Kinetic.vision(name).robotPose(x, y, heading)` (see [Vision](robot-api.md#vision)).

**MegaTag 2 needs the robot heading every frame.** When MegaTag 1 is published but MegaTag 2 is missing, the card says so: send the heading to the Limelight every loop. The **MegaTag and odometry** card draws a camera pose as stale (dashed and hollow) when its camera sees no target, when its capture age reaches a second, or when it has had no new value for a second.

Both poses are in the `ftc` field frame; the app converts them to the frame of the field it shows (see [Field frames](robot-api.md#field-frames)). The Limelight widget shows the same two poses and the standard deviations as rows (see [Widgets](widgets.md)). More: [Limelight's MegaTag guide](https://docs.limelightvision.io/docs/docs-limelight/pipeline-apriltag/apriltag-robot-localization-megatag2).

## AprilTag frames

An AprilTag detection from the FTC SDK carries its position twice, in two sets of axes. Both have x to the right of the camera, and the axes differ after that:

| Pose | x | y | z | Where it comes from |
|---|---|---|---|---|
| `ftcPose` | right | out of the lens | up | The SDK's FTC convention. `bearing` is positive to the **left**; `range` is the distance from the camera to the tag |
| `rawPose` | right | down | out of the lens | The SDK's raw camera frame |

`KineticAdapters.aprilTags` reads the nearest tag's `ftcPose` for `rangeIn`, `bearingDeg`, `yawDeg`, `tx` (minus the bearing, so positive is right like the Limelight's), and `ty` (the elevation). For the per-detection arrays (`<name>/det/x`, `y`, and `z`) it publishes the **`rawPose`** position, and the `ftcPose` yaw, pitch, and roll. The simulator's camera publishes the `ftcPose` axes in those arrays instead. The Detections card and the Camera widget's tag outlines work from either: they tell the two apart from the numbers.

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

## Calibration

A camera's calibration (its focal length and lens distortion) decides how accurate a tag's distance and angles are. A webcam's size and lens vary from unit to unit.

- The SDK includes calibrations for many common webcams, so you may not need your own.
- To make your own, use free tools on your laptop: [MRCAL](https://mrcal.secretsauce.net/) or [3DF Zephyr](https://www.3dflow.net/). The [FTC camera calibration guide](https://ftc-docs.firstinspires.org/en/latest/programming_resources/vision/camera_calibration/camera-calibration.html) shows how to give the result to the SDK.
- The Limelight has its own calibration tool in its web page, with a printed ChArUco board.

Kinetic does not calibrate a camera in this version.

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

The simulator plays a demo Limelight. Start it with `--sim-camera` to make the simulated camera decide which tags are seen, add the per-detection values, and publish a second MegaTag pose; `--tag-layout` puts the tags where a layout file says; and `Sim/odometryDrift` makes the odometry drift so a pose estimate has something to correct. The simulator also answers the Limelight card's requests with a fake Limelight. The flags are in the simulator section of the library README (`robot/README.md` in the repository).

## Not in this version

- A webcam's image through the robot (see [Streams and bandwidth](#streams-and-bandwidth)).
- Fusing vision with odometry in Kinetic, and the tools for camera pose, tag maps, color tuning, and calibration checks.

Your own code can still fuse a vision pose with odometry: read `Field/<name>` and `<name>/stdDevs` from the same values you send to Kinetic.
