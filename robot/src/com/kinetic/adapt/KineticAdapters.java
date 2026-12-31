// SPDX-License-Identifier: Apache-2.0
package com.kinetic.adapt;

/**
 * One-line publishers for the libraries FTC teams already use: Pedro Pathing (including Ivy), Road Runner, the goBILDA
 * Pinpoint, the SparkFun OTOS, the Limelight 3A, VisionPortal AprilTags, FTC Dashboard's {@code TelemetryPacket}, and
 * any motor or servo. Call one per loop after the team's own {@code update()}:
 *
 * <pre>
 *   follower.update();
 *   KineticAdapters.pedro(follower);                    // Field/Robot, Robot/Velocity, Robot/HeadingDeg, Field/Path
 *   KineticAdapters.limelight(limelight, "Limelight");  // Limelight/valid, tx, ty, ta, tags, ... and Field/Limelight
 *   KineticAdapters.motor("Shooter", flywheel, false);  // Shooter/power, Shooter/position, Shooter/velocity
 * </pre>
 *
 * <h2>Rules every adapter follows</h2>
 * <ul>
 *   <li><b>Reflection only.</b> This class imports nothing from Pedro Pathing, Road Runner, FTC Dashboard, or the FTC
 *   SDK, so it compiles everywhere the rest of Kinetic does (Android Studio and OnBot Java) whether or not a team has
 *   those libraries. Members are found by name and parameter list, never by package. Unit arguments such as
 *   {@code DistanceUnit.INCH} or {@code AngleUnit.RADIANS} are found through the method's own parameter type.</li>
 *   <li><b>Never throws.</b> A null argument, or an object without the expected members, returns quietly and logs one
 *   warning per adapter and class to the Kinetic log ("Kinetic.pedro: com.example.Foo has no pose() or getPose();
 *   nothing published"). A member that throws is logged once, then at most once per 10 seconds; a value that cannot be
 *   read is skipped, never guessed.</li>
 *   <li><b>No side effects.</b> Adapters only read (except {@link #limelightHeading}, which sends). They
 *   never call {@code update()}, {@code follow()}, {@code setPose()}, {@code start()}, {@code pipelineSwitch()},
 *   {@code getFreshDetections()}, or the Limelight's {@code getStatus()} (an HTTP request to the camera on every
 *   call). Keep calling your own {@code update()}.</li>
 *   <li><b>Cheap per loop.</b> Members are looked up once per class and cached; topics are cached per name; a value
 *   that did not change allocates nothing. Reflection boxes each primitive a method returns (a few small objects per
 *   call), and the vendor's own getters may allocate (for example {@code getDetections()} copies its list).</li>
 *   <li><b>Threading.</b> Any thread may call any adapter, but drive each source (one follower, one camera, one
 *   name) from one thread, normally the OpMode thread: a source's small scratch buffers are not shared.</li>
 *   <li><b>Competition mode.</b> When the core has competition mode on, every adapter returns at once, except
 *   {@link #limelightHeading}, which your aiming may need.</li>
 * </ul>
 *
 * <h2>Wire shape</h2>
 * Field values are inches and radians. An odometry source named {@code N} publishes {@code Field/N} (kind
 * {@code pose}, {@code [x, y, heading]}), {@code N/Velocity} ({@code [vx, vy, omega]}, role {@code chassisSpeeds},
 * {@code meta.relative} = {@code field} or {@code robot}), and {@code N/HeadingDeg} (role {@code heading}). A camera
 * named {@code N} publishes {@code N/valid}, {@code tx}, {@code ty}, {@code ta}, {@code tags}, {@code tagCount},
 * {@code tagId}, {@code rangeIn}, {@code bearingDeg}, {@code yawDeg}, {@code latencyMs}, {@code fps}, {@code status},
 * and its robot pose as {@code Field/N} (role {@code visionPose}). Each topic carries {@code meta.role} and
 * {@code meta.group = N}, so the dashboard's cards find them without typing names.
 *
 * <h2>Field frames</h2>
 * Pedro poses and paths carry {@code meta.frame = "pedro"}; Road Runner, Limelight, and AprilTag poses carry
 * {@code "ftc"}. When that frame is the one named with {@code Kinetic.setFieldFrame}, the pose goes through
 * {@code Kinetic.pose} so {@code Kinetic.setRobotSize} applies too; otherwise the topic gets its own frame and the
 * dashboard's robot size setting. Pinpoint and OTOS poses are in whatever frame the team set the sensor up in, so they
 * follow {@code Kinetic.setFieldFrame}.
 */
public final class KineticAdapters {
    private KineticAdapters() {
    }

    /**
     * Publishes a Pedro Pathing {@code Follower} as pose {@code "Robot"} and its current path as {@code "Path"}.
     * Same as {@code pedro(follower, "Robot", "Path")}.
     *
     * @param follower the team's {@code Follower} (Pedro 3.x, 2.x, or 1.x). Ivy teams pass the same Follower they give
     *                 {@code PedroCommands.follow}; Ivy has no pose API of its own.
     */
    public static void pedro(Object follower) {
        pedro(follower, "Robot", "Path");
    }

    /**
     * Publishes a Pedro Pathing {@code Follower}: {@code Field/<poseName>} (inches, radians, {@code meta.frame =
     * "pedro"}), {@code <poseName>/Velocity} ({@code [vx, vy, omega]}, field-relative), {@code <poseName>/HeadingDeg},
     * and, when {@code pathName} is not null, the current path as {@code Field/<pathName>} (33 points sampled from
     * t = 0 to 1, published again only when the follower switches to a different path object; the last path stays
     * drawn when the follower is idle).
     *
     * <p>Members read (the Pedro 3 name first, then the 1.x/2.x name): {@code pose()} / {@code getPose()} with
     * {@code x()}, {@code y()}, {@code heading()} or {@code getX()}, {@code getY()}, {@code getHeading()};
     * {@code velocity()} (fields {@code vx}, {@code vy}, {@code omega}) / {@code getVelocity()} ({@code getXComponent()},
     * {@code getYComponent()}, with {@code getAngularVelocity()} on 2.x); {@code currentPath()} with {@code get(t)} /
     * {@code getCurrentPath()} with {@code getPoint(t)}. Velocity is published as field-relative: true for Pedro 3 with
     * the Pinpoint localizer; other localizers are assumed to match. Never calls {@code update()}.
     *
     * <p><b>Target pose.</b> While the follower has a current path, the point it drives toward (the closest point on
     * the path) is published as {@code Field/<poseName>Target} (kind {@code pose}, {@code meta.role = "targetPose"},
     * {@code meta.group = <poseName>}, {@code meta.frame = "pedro"}), which the dashboard draws as a dashed outline
     * labeled "Target". Members read: {@code closestPose()} (Pedro 3) or {@code getClosestPose()} (Pedro 1.x and 2.x;
     * a 2.x {@code PathPoint} is read through its {@code getPose()}), with the heading from
     * {@code getClosestPointHeadingGoal()} when the follower has it. A follower without these members logs once and
     * publishes no target; the last target stays drawn when the follower is idle.
     *
     * @param follower the team's Follower; null logs once and returns
     * @param poseName odometry name (null = "Robot")
     * @param pathName path topic leaf under {@code Field/}, or null for no path
     */
    public static void pedro(Object follower, String poseName, String pathName) {
        PedroAdapter.publish(follower, poseName, pathName);
    }

    /**
     * Publishes a Road Runner pose as {@code "Robot"}. Same as {@code roadRunner(poseSource, null, "Robot")}.
     *
     * @param poseSource a {@code Pose2d}, a localizer with {@code getPose()}, or a drive ({@code MecanumDrive},
     *                   {@code TankDrive}) with a {@code localizer} or {@code pose} field
     */
    public static void roadRunner(Object poseSource) {
        roadRunner(poseSource, null, "Robot");
    }

    /**
     * Publishes a Road Runner pose: {@code Field/<poseName>} (inches, radians, {@code meta.frame = "ftc"}),
     * {@code <poseName>/HeadingDeg}, and, when {@code poseVelocity} is given, {@code <poseName>/Velocity} as
     * robot-relative {@code [vx, vy, omega]}.
     *
     * <p>{@code poseSource} may be a Road Runner 1.0 {@code Pose2d} (fields {@code position} → {@code Vector2d} with
     * {@code x}, {@code y}; {@code heading} → {@code Rotation2d} with {@code real}, {@code imag}, read as
     * {@code atan2(imag, real)}, the same as {@code toDouble()}), a localizer with {@code getPose()}, a drive with a
     * {@code localizer} field (2024 quickstart) or a public {@code pose} field (older quickstart), or a Road Runner 0.5
     * {@code Pose2d} ({@code getX()}, {@code getY()}, {@code getHeading()}) or drive ({@code getPoseEstimate()}). Kotlin
     * properties without {@code @JvmField} are read through their getters.
     *
     * <p>{@code poseVelocity} is the {@code PoseVelocity2d} the team's own {@code updatePoseEstimate()} or
     * {@code localizer.update()} returned (fields {@code linearVel}, {@code angVel}); this adapter never calls those
     * methods itself. Road Runner 1.0 names come from its published sources; a wrong name only skips that
     * value.
     *
     * @param poseSource   pose, localizer, or drive; null logs once and returns
     * @param poseVelocity the latest {@code PoseVelocity2d}, or null for no velocity
     * @param poseName     odometry name (null = "Robot")
     */
    public static void roadRunner(Object poseSource, Object poseVelocity, String poseName) {
        RoadRunnerAdapter.publish(poseSource, poseVelocity, poseName);
    }

    /**
     * Publishes the pose, error, and target of a Road Runner 1.0 trajectory from the team's FTC Dashboard
     * {@code TelemetryPacket}. Same as {@code roadRunnerPacket(telemetryPacket, null)}: the topics use the group
     * {@code Dash}, the same group as {@code ftcDashboardPacket}'s field drawing.
     *
     * @param telemetryPacket the packet the team passed to its action's {@code run}; null logs once and returns
     */
    public static void roadRunnerPacket(Object telemetryPacket) {
        roadRunnerPacket(telemetryPacket, null);
    }

    /**
     * Publishes the pose, error, and target of a Road Runner 1.0 trajectory from the team's FTC Dashboard
     * {@code TelemetryPacket}, so the dashboard can draw where the robot is and where it is trying to be. Call it each
     * loop after the action's {@code run(packet)}, next to (or instead of) {@code ftcDashboardPacket}:
     *
     * <pre>
     *   TelemetryPacket packet = new TelemetryPacket();
     *   boolean running = action.run(packet);
     *   KineticAdapters.roadRunnerPacket(packet, "Drive");
     * </pre>
     *
     * <p>The quickstart's {@code FollowTrajectoryAction} puts {@code x}, {@code y}, and {@code heading (deg)} (the
     * localizer's current pose) and {@code xError}, {@code yError}, and {@code headingError (deg)} (the trajectory's
     * target as seen from the robot: target minus pose, in the robot's frame). From those keys this publishes
     * <ul>
     *   <li>{@code Field/<group>/Pose}: {@code [x, y, heading]} (kind {@code pose}, inches and radians,
     *   {@code meta.frame = "ftc"}), when the three pose keys are present;</li>
     *   <li>{@code <group>/Error}: {@code [xError, yError, headingError]} (inches, inches, radians,
     *   {@code meta.role = "poseError"}), when the three error keys are present too;</li>
     *   <li>{@code Field/<group>/Target}: the pose composed with that error (kind {@code pose},
     *   {@code meta.role = "targetPose"}), which the dashboard draws as a dashed outline labeled "Target".</li>
     * </ul>
     * Each topic carries {@code meta.group = <group>}. A packet without these keys (a turn, or no trajectory running)
     * publishes nothing, so the last values stay. Values may be text (what {@code put} stores) or numbers.
     *
     * <p>Reads only the packet's private {@code data} map (or {@code getData()}); calls nothing on the packet and never
     * sends it. Cost: six map lookups and up to six number parses per call; an unchanged value allocates nothing in
     * Kinetic. Does nothing in competition mode.
     *
     * @param telemetryPacket the packet the team passed to its action's {@code run}; null logs once and returns
     * @param prefix          the group (for example "Drive"); null or empty = "Dash"; a trailing "/" is ignored
     */
    public static void roadRunnerPacket(Object telemetryPacket, String prefix) {
        RoadRunnerAdapter.publishPacket(telemetryPacket, prefix);
    }

    /** Publishes a goBILDA Pinpoint as pose {@code "Pinpoint"}. Same as {@code pinpoint(driver, "Pinpoint")}. */
    public static void pinpoint(Object driver) {
        pinpoint(driver, "Pinpoint");
    }

    /**
     * Publishes a goBILDA Pinpoint ({@code GoBildaPinpointDriver}): {@code Field/<poseName>} (inches, radians, in the
     * frame named with {@code Kinetic.setFieldFrame}), {@code <poseName>/Velocity} (field-relative in/s and rad/s),
     * {@code <poseName>/HeadingDeg}, and {@code <poseName>/Status} (the device status name, for example {@code READY}).
     *
     * <p>Reads the values the team's own {@code update()} fetched, so it adds no I2C traffic: SDK 10+ (verified against
     * SDK 12.0.0) {@code getPosX(DistanceUnit.INCH)}, {@code getPosY(INCH)}, {@code getHeading(AngleUnit.RADIANS)},
     * {@code getVelX(INCH)}, {@code getVelY(INCH)}, {@code getHeadingVelocity(UnnormalizedAngleUnit.RADIANS)},
     * {@code getDeviceStatus()}; the older goBILDA driver's no-argument getters (millimeters and radians) otherwise.
     *
     * @param driver   the Pinpoint driver; null logs once and returns
     * @param poseName odometry name (null = "Pinpoint")
     */
    public static void pinpoint(Object driver, String poseName) {
        PinpointAdapter.publish(driver, poseName);
    }

    /** Publishes a SparkFun OTOS as pose {@code "OTOS"}. Same as {@code otos(sensor, "OTOS")}. */
    public static void otos(Object sensor) {
        otos(sensor, "OTOS");
    }

    /**
     * Publishes a SparkFun OTOS ({@code SparkFunOTOS}): {@code Field/<poseName>} (inches, radians, in the frame named
     * with {@code Kinetic.setFieldFrame}), {@code <poseName>/Velocity} (field-relative), and
     * {@code <poseName>/HeadingDeg}.
     *
     * <p>Reads position and velocity with one {@code getPosVelAcc(Pose2D, Pose2D, Pose2D)} burst into three buffers
     * this adapter creates once per sensor (public fields {@code x}, {@code y}, {@code h}); without that method, with
     * {@code getPosition()} and {@code getVelocity()}. Units come from {@code getLinearUnit()} and
     * {@code getAngularUnit()} (driver-side settings, no I2C), read on the first call; the SDK's defaults, inches and
     * degrees, are assumed when they cannot be read. Cost: one I2C read of about 1 ms per call, so call it once per
     * loop. Verified against FTC SDK 12.0.0.
     *
     * @param sensor   the OTOS; null logs once and returns
     * @param poseName odometry name (null = "OTOS")
     */
    public static void otos(Object sensor, String poseName) {
        OtosAdapter.publish(sensor, poseName);
    }

    /** Publishes a Limelight 3A with MegaTag 1 robot poses. Same as {@code limelight(limelight3A, name, false)}. */
    public static void limelight(Object limelight3A, String name) {
        limelight(limelight3A, name, false);
    }

    /**
     * Publishes a Limelight 3A ({@code Limelight3A}) as camera {@code name} (null = "Limelight"):
     * <ul>
     *   <li>{@code valid}, {@code tx}, {@code ty} (degrees, + = target right and up), {@code ta} (% of the image);</li>
     *   <li>{@code tags} (AprilTag ids in view) and {@code tagCount};</li>
     *   <li>the nearest tag: {@code tagId}, {@code rangeIn} (straight-line distance from the robot origin to the tag,
     *   from {@code getTargetPoseRobotSpace()}), {@code bearingDeg} (+ = left, so {@code -getTargetXDegrees()}), and
     *   {@code yawDeg} (the tag pose's yaw in robot space);</li>
     *   <li>{@code latencyMs} = capture + targeting latency + staleness; {@code fps} = distinct
     *   {@code getControlHubTimeStamp()} values per second (counted here);</li>
     *   <li>{@code headingAgeMs}, once your code calls {@link #limelightHeading}: how long ago the camera last accepted a
     *   heading (NaN while you send none). Above 500, do not trust MegaTag 2 while the robot turns;</li>
     *   <li>{@code headingNotTaken}, with it: true from the log's warning that the camera accepts no heading until it
     *   answers within 0.5 s again (a camera that needs 0.3 s for each answer and accepts them all stays false);</li>
     *   <li>{@code status}: {@code OK}, {@code STALE} (no new result for 1 s), {@code NO_RESULT}, {@code DISCONNECTED}
     *   ({@code isConnected()} false), or {@code STOPPED} ({@code isRunning()} false);</li>
     *   <li>when {@code getBotposeTagCount() > 0}: the robot pose {@code getBotpose()} (or {@code getBotpose_MT2()} with
     *   {@code megaTag2}) as {@code Field/<name>} (inches, radians, frame {@code ftc}, role {@code visionPose}), so the
     *   Field card can draw it next to odometry.</li>
     * </ul>
     * Through {@code Kinetic.vision(name)} (see {@link com.kinetic.KineticVision}; the adapter sets that handle to
     * inches, radian pose headings, and frame {@code ftc} on every call, so leave its units alone) it also publishes:
     * <ul>
     *   <li>{@code pipeline}: {@code getPipelineIndex()};</li>
     *   <li>{@code captureAgeMs}: {@code getStaleness() + getCaptureLatency() + getTargetingLatency()} in milliseconds,
     *   so the capture time is {@code System.nanoTime()} minus that age ({@code getControlHubTimeStampNanos()} is
     *   wall-clock time and is not used);</li>
     *   <li>with the robot pose: the other MegaTag pose as {@code Field/<name> MT2} (or {@code Field/<name> MT1} with
     *   {@code megaTag2}; role {@code visionPoseAlt}, inches, radians, frame {@code ftc}; skipped while it is all zero,
     *   which the Limelight reports when it did not compute it), and {@code stdDevs} (role
     *   {@code visionStdDevs}): the selected pose's {@code getStddevMt1()} or {@code getStddevMt2()} x and y (meters,
     *   published in inches) and yaw (degrees, published in radians).</li>
     * </ul>
     * A null result publishes {@code valid = false} and the status only. Never calls {@code getStatus()} (an HTTP request
     * to the camera on every call), {@code start()}, or {@code pipelineSwitch()}. Verified against FTC SDK 12.0.0.
     *
     * @param limelight3A the Limelight; null logs once and returns
     * @param name        camera name (null = "Limelight")
     * @param megaTag2    true to publish {@code getBotpose_MT2()} (needs {@link #limelightHeading} each loop)
     */
    public static void limelight(Object limelight3A, String name, boolean megaTag2) {
        LimelightAdapter.publish(limelight3A, name, megaTag2);
    }

    /**
     * Sends the robot heading to a Limelight 3A, which MegaTag 2 needs in every loop, without ever waiting for the
     * camera. Use it instead of {@code limelight.updateRobotOrientation(yawDeg)}: that call waits for the camera's
     * answer, up to 15 seconds when a camera hangs, and the motors keep their last power for that long.
     *
     * <pre>
     *   KineticAdapters.limelightHeading(limelight, imu.getRobotYawPitchRollAngles().getYaw(AngleUnit.DEGREES));
     * </pre>
     *
     * <p>A background thread, one per Limelight, makes the call with the newest heading; a heading that a newer one
     * overtakes is not sent. It sends nothing while {@code isConnected()} is false, so call {@code limelight.start()}
     * first, and nothing once your loop has stopped calling: the thread ends half a second after the last call
     * (when a request still waits for a camera that hangs, as soon as that request ends). It works in competition
     * mode, too, and allocates nothing in your loop. The other adapters only read; this one only
     * sends the heading. When the camera accepts none for 0.5 s, the log says so once, and {@link #limelight} publishes
     * the age as {@code <name>/headingAgeMs}. One request that hangs can hold the headings back for up to 15 seconds.
     *
     * @param limelight3A the Limelight; null logs once and returns
     * @param yawDeg      the robot heading in degrees, counterclockwise, in the field frame of the Limelight's robot pose; a
     *                    value that is not a number is ignored
     */
    public static void limelightHeading(Object limelight3A, double yawDeg) {
        LimelightHeading.offer(limelight3A, yawDeg);
    }

    /** Publishes VisionPortal AprilTags with angles in degrees. Same as {@code aprilTags(source, name, false, null)}. */
    public static void aprilTags(Object processorOrDetections, String name) {
        aprilTags(processorOrDetections, name, false, null);
    }

    /** Same as {@code aprilTags(source, name, anglesInRadians, null)}. */
    public static void aprilTags(Object processorOrDetections, String name, boolean anglesInRadians) {
        aprilTags(processorOrDetections, name, anglesInRadians, null);
    }

    /**
     * Publishes VisionPortal AprilTag detections as camera {@code name} (null = "AprilTags"):
     * <ul>
     *   <li>{@code valid} (any detection), {@code tags} (ids; cluster detections have none), {@code tagCount} (every
     *   tag in view: a cluster counts the members found, its member count from the metadata times
     *   {@code percentClusterFound}, or 1 when the metadata cannot be read);</li>
     *   <li>the nearest tag with an {@code ftcPose}: {@code tagId} (NaN for a cluster), {@code rangeIn},
     *   {@code bearingDeg} (+ = left, the SDK convention), {@code yawDeg}, {@code tx = -bearing} (+ = right, the
     *   Limelight convention), and {@code ty = elevation};</li>
     *   <li>{@code latencyMs} from the newest {@code frameAcquisitionNanoTime} to now;</li>
     *   <li>{@code fps} and {@code status} from {@code visionPortal} when given ({@code getFps()},
     *   {@code getCameraState()} name); otherwise fps counted from distinct frame times while tags are in view, and
     *   status {@code OK} or {@code NO_TAGS};</li>
     *   <li>the robot pose when a detection has {@code robotPose} (SDK 10.1+ with a camera pose set) as
     *   {@code Field/<name>} (inches, radians, frame {@code ftc}, role {@code visionPose}), with the tags behind every
     *   usable pose as the tag count. A detection whose metadata has no field pose (position zero and orientation
     *   identity, or null, such as DECODE's obelisk tags) is never used for it, though its {@code ftcPose} leaves are
     *   still published. Among the rest the pose comes from, in this fixed order: a cluster before a single tag (the
     *   cluster with the most tags found first), then the smallest {@code ftcPose.range}, then (single tags) the larger
     *   {@code decisionMargin}.</li>
     * </ul>
     * Through {@code Kinetic.vision(name)} (see {@link com.kinetic.KineticVision}; the adapter sets that handle to
     * inches, radian pose headings, and frame {@code ftc} on every call, so leave its units alone) it also publishes:
     * <ul>
     *   <li>per detection, for the first {@value com.kinetic.KineticVision#MAX_DETECTIONS} in list order, the parallel
     *   arrays under {@code <name>/det/}: {@code id} (-1 for a cluster, which has no id), {@code x}, {@code y}, and
     *   {@code z} (the {@code rawPose} translation in inches, in the SDK's camera frame: x right, y down, z forward),
     *   {@code yaw}, {@code pitch}, and {@code roll} (the {@code ftcPose} angles in degrees), and {@code margin} (the
     *   decision margin; NaN for a cluster); plus {@code rx}, {@code ry}, and {@code rh} (that detection's own
     *   {@code robotPose} in inches and degrees, frame {@code ftc}), which are NaN for a detection with no
     *   {@code robotPose} or no field pose (the same rule as the robot pose above);</li>
     *   <li>{@code cluster} and {@code clusterPct}: the name ({@code AprilTagClusterMetadata.name}, else its
     *   {@code shortName}, else empty) and {@code percentClusterFound} of the cluster detection with the most tags
     *   found (then the nearest);</li>
     *   <li>{@code captureAgeMs}: the age of the newest frame, now minus {@code frameAcquisitionNanoTime} (the
     *   {@code System.nanoTime()} clock for UVC webcams).</li>
     * </ul>
     * When nothing is in view the {@code det/} arrays keep their last values; read {@code valid} first.
     *
     * <p>Reads {@code getDetections()} (never {@code getFreshDetections()}, which would take fresh frames away from the
     * team's code). Distances use the detection's {@code distanceUnit} (inches by default); angles are degrees unless
     * the processor was built with radians ({@code anglesInRadians}). Verified against FTC SDK 12.0.0, where {@code id}
     * moved from {@code AprilTagDetection} to {@code AprilTagSingleDetection}; older SDKs are read the same way.
     *
     * @param processorOrDetections an {@code AprilTagProcessor} or a {@code List} of {@code AprilTagDetection}; null
     *                              logs once and returns
     * @param name                  camera name (null = "AprilTags")
     * @param anglesInRadians       true when the processor reports angles in radians
     * @param visionPortal          the {@code VisionPortal}, for fps and camera state, or null
     */
    public static void aprilTags(Object processorOrDetections, String name, boolean anglesInRadians, Object visionPortal) {
        AprilTagAdapter.publish(processorOrDetections, name, anglesInRadians, visionPortal);
    }

    /**
     * Publishes the color blobs of an FTC SDK 12 {@code ColorBlobLocatorProcessor} as camera {@code name} (null =
     * "ColorBlobs") through {@code Kinetic.vision(name)} (see {@link com.kinetic.KineticVision}):
     * <ul>
     *   <li>{@code valid}: true when at least one blob gave a box this loop (blobs without a readable box do not
     *   count, so {@code valid} never vouches for last loop's boxes);</li>
     *   <li>per blob, for the first {@value com.kinetic.KineticVision#MAX_DETECTIONS} in list order (sort or
     *   filter the list first to choose which ones), the parallel arrays under
     *   {@code <name>/box/}: {@code cx}, {@code cy}, {@code w}, {@code h} (pixels), and {@code angle} (degrees) from
     *   {@code getBoxFit()} (an OpenCV {@code RotatedRect}: {@code center}, {@code size}, {@code angle}).</li>
     * </ul>
     * The blob list carries no frame size, so call {@code Kinetic.vision(name).imageSize(width, height)} once with the
     * camera resolution; the app needs it to scale the boxes over the camera stream. When no blob is in view the
     * {@code box/} arrays keep their last values; read {@code valid} first. A blob class without {@code getBoxFit()}, or
     * a box without public {@code center}, {@code size}, and {@code angle} fields, is skipped and logged once. Use a
     * name of its own (not the name of an AprilTag or Limelight camera), since {@code valid} would be shared.
     *
     * <pre>
     *   List&lt;ColorBlobLocatorProcessor.Blob&gt; blobs = colorLocator.getBlobs();
     *   KineticAdapters.colorBlobs(blobs, "ColorBlobs");
     * </pre>
     * Reads only; never calls anything that changes the processor. Verified against FTC SDK 12.0.0.
     *
     * @param blobList a {@code List} of {@code ColorBlobLocatorProcessor.Blob} (from {@code getBlobs()}); null logs once
     *                 and returns
     * @param name     camera name (null = "ColorBlobs")
     */
    public static void colorBlobs(Object blobList, String name) {
        ColorBlobAdapter.publish(blobList, name);
    }

    /** Mirrors an FTC Dashboard {@code TelemetryPacket}: its keys as topic names, its drawing as Field/Dash/Overlay. */
    public static void ftcDashboardPacket(Object telemetryPacket) {
        ftcDashboardPacket(telemetryPacket, null, null);
    }

    /**
     * Same as {@code ftcDashboardPacket(telemetryPacket, prefix, "ftc")}: the packet's field drawing is in FTC
     * Dashboard's own coordinates.
     *
     * @param telemetryPacket the packet; null logs once and returns
     * @param prefix          topic prefix (for example "Dash"), or null for none
     */
    public static void ftcDashboardPacket(Object telemetryPacket, String prefix) {
        ftcDashboardPacket(telemetryPacket, prefix, null);
    }

    /**
     * Mirrors an FTC Dashboard {@code TelemetryPacket} ({@code com.acmerobotics.dashboard.telemetry}) into Kinetic
     * topics, so a team can keep its {@code packet.put(...)} calls and its {@code packet.fieldOverlay()} drawing.
     *
     * <p><b>Values.</b> Each key becomes a topic (under {@code prefix + "/"} when a prefix is given). {@code put} has
     * already turned every value into text, so each one is published as a number when it parses as one ({@code NaN}
     * and {@code Infinity} included, so a value never flips type), as a boolean for {@code true}/{@code false}, and as
     * text otherwise. Lines added with {@code addLine} go to the Kinetic log ({@code info}, source {@code dashboard})
     * when they change.
     *
     * <p><b>Field drawing.</b> The packet's {@code field} canvas, then its {@code fieldOverlay()} canvas, is published
     * as topic {@code Field/<prefix>/Overlay} ({@code Field/Dash/Overlay} without a prefix): kind {@code field}, a
     * field overlay whose {@code canvas} list holds FTC Dashboard's own operations (circle, polygon, polyline, stroke,
     * fill, stroke width, alpha, translate, rotation, scale, text, grid, and spline) with {@code meta.role}
     * {@code fieldOverlay} and {@code meta.group} = the prefix. The Field card draws it with FTC Dashboard's rules.
     * FTC Dashboard's default field (its season image and grid) is left out, because Kinetic draws its own field;
     * other images are skipped too, since they point at files FTC Dashboard hosts. The drawing is converted at most
     * every 100 ms per prefix (FTC Dashboard's own batching) and only when it is not empty, so the latest drawing
     * stays up; at most 2,000 operations are kept (the rest are skipped and logged once). Within those 100 ms a call
     * reads nothing from the canvases and allocates nothing for the drawing.
     *
     * <p>Reads the packet's private {@code data} map (a {@code SortedMap<String, String>}, else a {@code getData()}
     * method), its {@code log} list, and the private {@code ops} list of each canvas, by reflection; it calls nothing
     * else on the packet and nothing on its canvases. Operation types are matched by the {@code SerializedName} names FTC Dashboard
     * sends to its own page. Cost: one string parse per key per call; call it where you call
     * {@code sendTelemetryPacket}. Does not send the packet to FTC Dashboard. Does nothing in competition mode.
     *
     * @param telemetryPacket the packet; null logs once and returns
     * @param prefix          topic prefix (for example "Dash"), or null for none
     * @param frame           the coordinates the drawing uses: "ftc" (FTC Dashboard's own, the default; null means
     *                        the same) or "pedro" (Pedro Pathing coordinates, as Pedro Pathing 1.x {@code Drawing}
     *                        draws on FTC Dashboard)
     */
    public static void ftcDashboardPacket(Object telemetryPacket, String prefix, String frame) {
        DashboardAdapter.publish(telemetryPacket, prefix, frame);
    }

    /** Same as {@code motor(name, motor, false)} (no current reading). */
    public static void motor(String name, Object motor) {
        motor(name, motor, false);
    }

    /**
     * Publishes a motor or servo under {@code name}: {@code <name>/power} ({@code getPower()}, role {@code output},
     * units {@code power}), {@code <name>/position} ({@code getCurrentPosition()}, role {@code position}, units
     * {@code ticks}; a servo's {@code getPosition()} with units {@code 0..1}), {@code <name>/velocity}
     * ({@code getVelocity()}, DcMotorEx only, role {@code velocity}, {@code ticks/s}), and, when {@code current} is
     * true, {@code <name>/current} ({@code getCurrent(CurrentUnit.AMPS)}, role {@code current}, {@code A}). A CRServo
     * publishes power only. The lowercase leaves match the hardware monitor's {@code HW/<device>/<prop>} names.
     *
     * <p>Cost: each read is a hub transaction unless the team turned on bulk caching; {@code getCurrent} is never part
     * of bulk data (one extra command, about 1 to 3 ms), which is why it is opt-in.
     *
     * @param name    topic prefix, for example "Shooter"; null or empty logs once and returns
     * @param motor   a {@code DcMotor}, {@code DcMotorEx}, {@code Servo}, or {@code CRServo}; null logs once and returns
     * @param current true to read the motor current too
     */
    public static void motor(String name, Object motor, boolean current) {
        MotorAdapter.publish(name, motor, current);
    }

    /** Forgets cached per-name state and logged notes (tests only; member caches per class are kept). */
    static void resetForTests() {
        Out.resetForTests();
        Reflect.resetLogForTests();
        DashboardAdapter.PACKET_STATES.clear();
        DashboardAdapter.PACKET_STATES_BY_PREFIX.clear();
        AprilTagAdapter.TAG_METAS.clear();
        RoadRunnerAdapter.RR_KEYS.clear();
        PedroAdapter.PEDRO_TARGETS.clear();
    }
}
