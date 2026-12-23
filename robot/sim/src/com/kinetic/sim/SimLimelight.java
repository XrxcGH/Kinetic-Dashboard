// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.Kinetic;
import com.kinetic.KineticRoles;
import com.kinetic.KineticTopic;
import com.kinetic.KineticVision;
import com.kinetic.auto.KineticFrames;
import com.kinetic.core.LimelightApi;
import com.kinetic.sim.DemoConstants.Vision;

import java.io.IOException;
import java.util.Random;

import static com.kinetic.sim.SimMath.clamp;
import static com.kinetic.sim.SimMath.wrap;

/**
 * The demo robot's Limelight: what the simulated camera ({@link SimCamera}, the "Limelight 3A (estimate)" preset) sees
 * of the AprilTags, with or without --sim-camera, published through the Limelight handle, the noisy vision pose, and
 * the fake Limelight REST server that the app's Limelight tools reach through Kinetic's proxy.
 *
 * <p>The camera's outputs ({@code Limelight/det/*}, {@code stdDevs}, {@code captureAgeMs}, and the MegaTag 1 pose
 * "Field/Limelight MT1", noisier than "Field/Limelight") are published only while the Limelight reports a valid target.
 */
final class SimLimelight {
    private final KineticSim sim;
    // read by the camera thread
    volatile double llTx, llTy, llTa, llRange;
    volatile boolean llValid;
    /** Ids of the AprilTags in view, nearest first. */
    volatile int[] llTagIds = new int[0];
    /** The last noisy vision pose (Pedro frame, then x and y in the FTC frame), reused every tick. */
    final double[] visionPedro = new double[3], visionXy = new double[2];
    /** The Limelight topics and the vision pose "Field/Limelight" (role visionPose, FTC frame). */
    KineticVision limelight;
    private KineticTopic llTagsTopic, llRangeTopic;

    SimLimelight(KineticSim sim) {
        this.sim = sim;
    }

    void setUpTopics() {
        limelight = Kinetic.vision("Limelight").leaf(KineticRoles.LATENCY_MS, "ageMs")
                .frame("ftc"); // "Field/Limelight" is in the FTC frame, like a real Limelight's botpose
        // the same handles the vision builder uses for these leaves (cached per name), so the meta matches
        llRangeTopic = Kinetic.topic("Limelight/rangeIn").role(KineticRoles.TARGET_RANGE).group("Limelight").units("in");
        // tag ids stay a string[] (as older robot code publishes them); the vision builder would send numbers
        llTagsTopic = Kinetic.topic("Limelight/tags").role(KineticRoles.TAG_IDS).group("Limelight");
    }

    /** The nearest tag in view (the target), or null. */
    private SimCamera.Obs nearestTag() {
        return simVisibleCount > 0 ? simObs[simVisible[0]] : null;
    }

    /** The field heading the camera looks along (rad). */
    private double cameraHeading() {
        return sim.heading + Math.toRadians(Vision.CAMERA_YAW_DEG);
    }

    /**
     * Looks at the tags from the robot's pose. The target is the nearest tag in view: its tx and ty, and ta, the share
     * of the image it covers. Only tx and ty get noise (from {@link KineticSim#rnd}).
     */
    void look(double range) {
        double camCos = Math.cos(sim.heading), camSin = Math.sin(sim.heading);
        double camX = sim.poseX + Vision.CAMERA_FORWARD_IN * camCos - Vision.CAMERA_LEFT_IN * camSin;
        double camY = sim.poseY + Vision.CAMERA_FORWARD_IN * camSin + Vision.CAMERA_LEFT_IN * camCos;
        double camH = cameraHeading();
        observeSimTags(camX, camY, camH);
        SimCamera.Obs primary = nearestTag();
        boolean seen = primary != null;
        llValid = seen;
        llTx = seen ? primary.limelightTxDeg + sim.rnd.nextGaussian() * 0.15 : 0;
        llTy = seen ? primary.limelightTyDeg + sim.rnd.nextGaussian() * 0.1 : 0;
        SimCamera llCam = limelightCamera();
        llTa = seen ? clamp(100 * primary.areaPx / ((double) llCam.widthPx * llCam.heightPx), 0.01, 100) : 0;
        llRange = range;
        int tagCount = simVisibleCount;
        int[] ids = new int[tagCount];
        for (int i = 0; i < tagCount; i++) ids[i] = simObs[simVisible[i]].id;
        llTagIds = ids;
    }

    /** Publishes what {@link #look} saw, the vision pose, and the camera's outputs. */
    void publish() {
        SimCamera.Obs primary = nearestTag();
        int[] ids = llTagIds;
        int tagCount = ids.length;
        String[] idNames = new String[tagCount];
        for (int i = 0; i < tagCount; i++) idNames[i] = String.valueOf(ids[i]);
        double camH = cameraHeading();
        double bearing = primary != null ? primary.fieldBearingRad : camH, lookN = primary != null ? primary.range : 0;
        // bearing (+ = left, FTC SDK) and yaw of the nearest tag, from the true geometry (before the 180-degree roll flip)
        double bearingDeg = Math.toDegrees(wrap(bearing - camH));
        double tagYawDeg = primary != null ? primary.yawDeg : 0;
        limelight.valid(llValid).target(llTx, llTy, llTa).tagCount(tagCount).status("OK")
                .fps(Math.round(1.0 / KineticSim.DT))
                .latencyMs(Math.round((20 + 4 * Math.sin(sim.simTime * 1.3)) * 10) / 10.0);
        if (llValid) {
            limelight.tag(ids[0], lookN, bearingDeg, tagYawDeg); // the range from the camera to the target tag
            sendVisionPose(lookN, bearing, tagCount);
        }
        if (simCamera != null) stageSimCamera(llValid, ids, tagCount, lookN, bearing);
        limelight.send();
        if (!llValid) llRangeTopic.put(0.0); // tagId, bearing, and yaw keep their last values
        llTagsTopic.put(idNames);
        llView = limelightSnapshot(ids);
        if (simColor != null) simColor.step(sim.simTime);
    }

    /**
     * Range error (1 sigma) as a fraction of the camera-to-tag distance at 60 in. The fraction grows with the distance
     * (a 1 px tag-size error is about 3% at 60 in and 5% at 100 in); this is half a pixel, so 1.5% (0.9 in) at 60 in
     * and 2.5% (2.5 in) at 100 in.
     */
    static final double VISION_RANGE_SIGMA = 0.015;
    /** Bearing error (1 sigma), deg: about 1.3 in sideways at 100 in (1 deg is about 1.75 in there). */
    static final double VISION_BEARING_SIGMA_DEG = 0.75;
    /** Heading error (1 sigma), deg: this much up close plus 1 deg per 100 in. */
    static final double VISION_HEADING_SIGMA_DEG = 0.5;
    /** Frames the pipeline drops while a tag is in view: this many up close, up to 10% at 130 in and beyond. */
    static final double VISION_DROPOUT = 0.02;

    /**
     * Stages the vision pose for "Field/Limelight" while the Limelight block reports a valid target. This is the sim
     * robot's truth plus noise, not a PnP solve: the error grows with the distance to the tag (along the line of sight
     * for range, with the square of the distance; across it for bearing, in proportion) and shrinks with more tags in
     * view, and a few frames drop out, more at long range. Only the pose drops out (as when the solve fails on a
     * frame); "Limelight/valid" and the other leaves are unchanged. Every draw comes from {@link KineticSim#visionRnd},
     * never {@link KineticSim#rnd}.
     */
    void sendVisionPose(double tagDistIn, double bearingRad, int tagCount) {
        double[] p = visionPedro;
        if (!visionPose(sim.poseX, sim.poseY, sim.heading, tagDistIn, bearingRad, tagCount, sim.visionRnd, p)) {
            return; // dropped frame
        }
        KineticFrames.fromPedroInto(KineticFrames.FTC, KineticSim.FIELD, p[0], p[1], visionXy, 0);
        limelight.robotPose(visionXy[0], visionXy[1], wrap(p[2] + Math.PI / 2)); // FTC heading = Pedro heading + 90 deg
        // the estimator gets the pose exactly as published (FTC frame) and converts it itself
        if (sim.odometry.fusion != null) {
            sim.odometry.fusion.vision(visionXy[0], visionXy[1], wrap(p[2] + Math.PI / 2), tagCount, tagDistIn,
                    llTa);
        }
    }

    /**
     * The noisy pose (Pedro frame, inches and radians) a camera would report for the true pose (x, y, h), seeing
     * {@code tagCount} tags {@code tagDistIn} inches away along the field bearing {@code bearingRad}. Writes {x, y, h}
     * into {@code out} and returns true, or returns false (and leaves {@code out}) for a dropped frame. Draws from
     * {@code r} only, always the same number of times.
     */
    static boolean visionPose(double x, double y, double h, double tagDistIn, double bearingRad, int tagCount, Random r,
                              double[] out) {
        double far = clamp((tagDistIn - 60) / 70, 0, 1);
        boolean dropped = r.nextDouble() < VISION_DROPOUT + 0.08 * far;
        double k = 1 / Math.sqrt(Math.max(1, tagCount)); // more tags, less noise
        double along = r.nextGaussian() * VISION_RANGE_SIGMA * (tagDistIn / 60) * tagDistIn * k;
        double across = r.nextGaussian() * Math.toRadians(VISION_BEARING_SIGMA_DEG) * tagDistIn * k;
        double dh = r.nextGaussian() * Math.toRadians(VISION_HEADING_SIGMA_DEG + tagDistIn / 100) * k;
        if (dropped) return false;
        double c = Math.cos(bearingRad), s = Math.sin(bearingRad);
        out[0] = x + along * c - across * s;
        out[1] = y + along * s + across * c;
        out[2] = wrap(h + dh);
        return true;
    }

    /**
     * The simulated camera: null until {@link #setUpSimCamera} (run() calls it), so a sim without it publishes nothing.
     */
    SimCamera simCamera;
    /** --sim-camera: adds the Webcam camera and allows --tag-layout. */
    boolean simCameraGate;
    /**
     * Demo tag geometry: four tags in a row along each alliance's sticker ({@link KineticSim#RED_TAG_X} and the rest,
     * with the sticker normals from the field CAD dimensions), this size in inches, at {@link #STICKER_TAG_OFFSETS_IN}.
     */
    static final double SIM_TAG_SIZE_IN = 3.25;
    SimCamera.Tag[] simTagsRed = demoStickerTags(false), simTagsBlue = demoStickerTags(true);
    /** What the camera saw of each tag of the alliance's cell this loop (reused). */
    SimCamera.Obs[] simObs = {new SimCamera.Obs(), new SimCamera.Obs(), new SimCamera.Obs(), new SimCamera.Obs()};
    /** Indexes into {@link #simObs} of the tags the camera sees, nearest first, and how many. */
    int[] simVisible = new int[4]; // both resized by useTagLayout
    int simVisibleCount;
    final double[] simMeas = new double[7], simPose = new double[3], simXy = new double[2];
    /** The MegaTag 1 pose is this many times noisier than the main pose, plus this much heading noise (1 sigma). */
    static final double MT1_NOISE_SCALE = 2, MT1_HEADING_SIGMA_DEG = 3;

    /** Creates the simulated camera, its demo tags, and the "Sim/odometryDrift" number (before the server starts). */
    void setUpSimCamera() {
        simCamera = SimCamera.limelight3A();
        SimOdometry.drift(); // announces the number
    }

    /** Places the camera on the robot and looks at the alliance's four tags (geometry only: no random draws). */
    void observeSimTags(double camX, double camY, double camH) {
        SimCamera.Tag[] tags = sim.blue ? simTagsBlue : simTagsRed;
        SimCamera cam = limelightCamera(); // the same geometry before setUpSimCamera
        cam.setPose(camX, camY, Vision.CAMERA_HEIGHT_IN, camH, Math.toRadians(Vision.CAMERA_PITCH_UP_DEG),
                Vision.CAMERA_RESULTS_ROLLED_180);
        int n = 0;
        for (int i = 0; i < tags.length; i++) {
            if (!cam.observe(tags[i], simObs[i])) continue;
            int j = n++;
            while (j > 0 && simObs[simVisible[j - 1]].range > simObs[i].range) {
                simVisible[j] = simVisible[j - 1];
                j--;
            }
            simVisible[j] = i;
        }
        simVisibleCount = n;
    }

    /** This loop's observation of tag {@code id}, or null when it is not one of the alliance's tags. */
    SimCamera.Obs simObsFor(int id) {
        for (SimCamera.Obs o : simObs) {
            if (o.id == id) return o;
        }
        return null;
    }

    /**
     * Stages the simulated camera's outputs on the Limelight handle: the pipeline and image size every loop, and, on
     * each new frame while the target is valid, one detection per tag in {@code ids} (camera frame, with the pose that
     * tag gives on its own), the std devs of the main pose, the capture age, and the MegaTag 1 pose
     * ("Field/Limelight MT1", noisier than "Field/Limelight"). Every draw comes from {@link KineticSim#simCameraRnd}.
     */
    void stageSimCamera(boolean valid, int[] ids, int tagCount, double tagDistIn, double bearingRad) {
        SimCamera cam = simCamera;
        limelight.pipeline(simPipeline()).imageSize(cam.widthPx, cam.heightPx);
        if (!valid || tagCount <= 0 || !cam.newFrame(sim.simTime)) return;
        Random r = sim.simCameraRnd;
        double[] m = simMeas;
        for (int i = 0; i < tagCount; i++) {
            SimCamera.Obs o = simObsFor(ids[i]);
            if (o == null) continue;
            cam.measure(o, r, m);
            limelight.detection(o.id, m[0], m[1], m[2], m[3], m[4], m[5], m[6]);
            if (visionPose(sim.poseX, sim.poseY, sim.heading, o.range, o.fieldBearingRad, 1, r, simPose)) {
                KineticFrames.fromPedroInto(KineticFrames.FTC, KineticSim.FIELD, simPose[0], simPose[1], simXy, 0);
                limelight.detectionRobotPose(simXy[0], simXy[1], Math.toDegrees(wrap(simPose[2] + Math.PI / 2)));
            }
        }
        visionStdDevs(tagDistIn, bearingRad, tagCount, m);
        limelight.stdDevs(m[0], m[1], m[2]);
        limelight.captureAgeMs(Math.round(cam.captureAgeMs(r) * 10) / 10.0);
        if (megaTag1Pose(sim.poseX, sim.poseY, sim.heading, tagDistIn, bearingRad, tagCount, r, simPose)) {
            KineticFrames.fromPedroInto(KineticFrames.FTC, KineticSim.FIELD, simPose[0], simPose[1], simXy, 0);
            limelight.robotPoseAlt(simXy[0], simXy[1], wrap(simPose[2] + Math.PI / 2));
        }
    }

    /**
     * Std devs of the main vision pose in the FTC frame, from the sim's error model ({@link #visionPose}): out = {x, y}
     * (inches) and the heading (radians). FTC x runs along Pedro -y and FTC y along Pedro x.
     */
    static void visionStdDevs(double tagDistIn, double bearingRad, int tagCount, double[] out) {
        double k = 1 / Math.sqrt(Math.max(1, tagCount));
        double along = VISION_RANGE_SIGMA * (tagDistIn / 60) * tagDistIn * k;
        double across = Math.toRadians(VISION_BEARING_SIGMA_DEG) * tagDistIn * k;
        double c = Math.cos(bearingRad), s = Math.sin(bearingRad);
        double pedroX = Math.sqrt(along * along * c * c + across * across * s * s);
        double pedroY = Math.sqrt(along * along * s * s + across * across * c * c);
        out[0] = pedroY;
        out[1] = pedroX;
        out[2] = Math.toRadians(VISION_HEADING_SIGMA_DEG + tagDistIn / 100) * k;
    }

    /**
     * The MegaTag 1 pose (Pedro frame): like {@link #visionPose}, {@link #MT1_NOISE_SCALE} times noisier and with
     * {@link #MT1_HEADING_SIGMA_DEG} more heading noise, since MegaTag 1 solves the heading from the tags alone.
     * Returns false for a dropped frame. Always draws 5 values from {@code r}.
     */
    static boolean megaTag1Pose(double x, double y, double h, double tagDistIn, double bearingRad, int tagCount,
            Random r, double[] out) {
        boolean ok = visionPose(x, y, h, tagDistIn, bearingRad, tagCount, r, out);
        double dh = r.nextGaussian() * Math.toRadians(MT1_HEADING_SIGMA_DEG);
        if (!ok) return false;
        out[0] = x + MT1_NOISE_SCALE * (out[0] - x);
        out[1] = y + MT1_NOISE_SCALE * (out[1] - y);
        out[2] = wrap(h + MT1_NOISE_SCALE * wrap(out[2] - h) + dh);
        return true;
    }

    /** False with {@code --no-fake-limelight}. */
    boolean fakeLimelightOn = true;
    /** The fake Limelight REST server, or null (off, not started yet, or in tests). */
    FakeLimelightApi fakeLimelight;
    /** --tag-layout: the layout's posed tags (Pedro frame) that replace the demo tags, or null. */
    SimCamera.Tag[] simLayoutTags;
    /** What the Limelight reported on the last loop (made on the sim thread, read by the fake server and stream). */
    volatile FakeLimelightApi.Snapshot llView;

    /** Replaces the demo tags of both alliances with a layout's tags (after {@link #setUpSimCamera}). */
    void useTagLayout(SimCamera.Tag[] tags) {
        simLayoutTags = tags;
        simTagsRed = tags;
        simTagsBlue = tags;
        SimCamera.Obs[] obs = new SimCamera.Obs[tags.length];
        for (int i = 0; i < obs.length; i++) obs[i] = new SimCamera.Obs();
        simObs = obs;
        simVisible = new int[tags.length];
        simVisibleCount = 0;
    }

    /**
     * Starts the fake Limelight REST server and points a Limelight proxy at it ({@code /limelight/api} on Kinetic's
     * port). The sim keeps running without it when no port can be bound.
     */
    void startFakeLimelight() {
        try {
            fakeLimelight = new FakeLimelightApi(new FakeLimelightApi.Source() {
                @Override
                public FakeLimelightApi.Snapshot snapshot() {
                    return llView;
                }
            });
        } catch (IOException e) {
            System.err.println("The fake Limelight REST server did not start (" + e.getMessage() + "), so"
                    + " /limelight/api answers that the robot has no Limelight proxy.");
            return;
        }
        LimelightApi api = new LimelightApi(sim.core, fakeLimelight.port());
        api.setHost("127.0.0.1");
        api.register();
        System.out.println("Fake Limelight REST server on 127.0.0.1:" + fakeLimelight.port() + ", forwarded at "
                + LimelightApi.ROUTE + " (turn it off with " + SimOptions.NO_FAKE_LIMELIGHT + ")");
    }

    /** The pipeline the Limelight publishes: the fake Limelight's (one volatile read), or 0 without it. */
    int simPipeline() {
        FakeLimelightApi f = fakeLimelight;
        return f != null ? f.pipeline() : 0;
    }

    /**
     * What the Limelight reported this loop, for the fake REST server and the fake stream: the target, the reported
     * tags ({@code ids}, the same as the published detections) with what the camera measured of each (true geometry,
     * no random draws; tx and ty are the Limelight angles, moved by the same noise as the target's), and the last
     * vision pose. A new object every loop, never changed afterward.
     */
    FakeLimelightApi.Snapshot limelightSnapshot(int[] ids) {
        boolean valid = llValid;
        // the target's noise moves every tag's angles alike (as a shaking camera would)
        SimCamera.Obs first = valid && ids.length > 0 ? simObsFor(ids[0]) : null;
        double jitterTx = first != null ? llTx - first.limelightTxDeg : 0;
        double jitterTy = first != null ? llTy - first.limelightTyDeg : 0;
        double[][] rows = new double[ids.length][];
        for (int i = 0; i < ids.length; i++) {
            SimCamera.Obs o = simObsFor(ids[i]);
            if (o == null || !o.inFront) continue;
            double[] r = new double[FakeLimelightApi.ROW_LENGTH];
            r[FakeLimelightApi.ROW_TX] = o.limelightTxDeg + jitterTx;
            r[FakeLimelightApi.ROW_TY] = o.limelightTyDeg + jitterTy;
            r[FakeLimelightApi.ROW_AREA_PX] = o.areaPx;
            r[FakeLimelightApi.ROW_X] = o.x;
            r[FakeLimelightApi.ROW_Y] = o.y;
            r[FakeLimelightApi.ROW_Z] = o.z;
            r[FakeLimelightApi.ROW_YAW] = o.yawDeg;
            r[FakeLimelightApi.ROW_PITCH] = o.pitchDeg;
            r[FakeLimelightApi.ROW_ROLL] = o.rollDeg;
            System.arraycopy(o.corners, 0, r, FakeLimelightApi.ROW_CORNERS, 8);
            r[FakeLimelightApi.ROW_RANGE] = o.range;
            System.arraycopy(o.center, 0, r, FakeLimelightApi.ROW_FIELD_X, 3);
            rows[i] = r;
        }
        // no pose until the first vision frame that was not dropped (visionPedro starts at 0, 0, 0)
        boolean posed = visionPedro[0] != 0 || visionPedro[1] != 0 || visionPedro[2] != 0;
        double[] pose = valid && posed
                ? new double[]{visionXy[0], visionXy[1], Math.toDegrees(wrap(visionPedro[2] + Math.PI / 2))} : null;
        double latency = Math.round((20 + 4 * Math.sin(sim.simTime * 1.3)) * 10) / 10.0;
        SimCamera cam = limelightCamera();
        return new FakeLimelightApi.Snapshot(Math.round(sim.simTime * 1000), valid, llTx, llTy, llTa, latency,
                cam.widthPx, cam.heightPx, ids.clone(), rows, pose, KineticSim.FIELD);
    }

    /**
     * Where each tag of a cell sits along its sticker, inches from the sticker center along the sticker's right axis
     * (tag 34 or 42 first): the SDK offsets the app's 3D field uses ({@code app/src/field/presets/biobuzz2026.3d.ts}
     * {@code tags.offsetsIn}), so the sim's tags and the Camera check's tags are the same tags.
     */
    static final double[] STICKER_TAG_OFFSETS_IN = {-6.5, -2.75, 2.75, 6.5};
    /** The first tag id of each alliance's UP cell at match start (manual 9.9): RED audience cell 34, BLUE far 42. */
    static final int RED_FIRST_TAG = 34, BLUE_FIRST_TAG = 42;
    /** The camera geometry the Limelight block uses before {@link #setUpSimCamera} (tests): nothing published. */
    private SimCamera llGeometry;

    /** The four tags of an alliance's UP cell, in a row along its sticker as the app's 3D field places them. */
    static SimCamera.Tag[] demoStickerTags(boolean blue) {
        return blue
                ? SimCamera.Tag.row(BLUE_FIRST_TAG, KineticSim.BLUE_TAG_X, KineticSim.BLUE_TAG_Y, KineticSim.TAG_Z,
                        0, 0.5, -0.866, SIM_TAG_SIZE_IN, STICKER_TAG_OFFSETS_IN)
                : SimCamera.Tag.row(RED_FIRST_TAG, KineticSim.RED_TAG_X, KineticSim.RED_TAG_Y, KineticSim.TAG_Z,
                        0, -0.5, -0.866, SIM_TAG_SIZE_IN, STICKER_TAG_OFFSETS_IN);
    }

    /**
     * The camera whose geometry the Limelight block reports: the simulated camera once {@link #setUpSimCamera} made it
     * (run() always does), else the same preset kept for geometry only, so the Limelight block is the same either way.
     */
    SimCamera limelightCamera() {
        if (simCamera != null) return simCamera;
        if (llGeometry == null) llGeometry = SimCamera.limelight3A();
        return llGeometry;
    }

    /** --sim-camera: the "Webcam" camera's color target ({@link SimColorTarget}), or null. */
    SimColorTarget simColor;

    /**
     * Creates the color target, registers its Sim/Color tunables, and adds the "Webcam" camera stream (before the
     * server starts, so hello and /api/info list it).
     */
    void setUpSimColor() {
        simColor = new SimColorTarget();
        simColor.registerTunables();
        sim.core.camera(SimColorTarget.CAMERA, new FakeCamera(sim, simColor));
    }
}
