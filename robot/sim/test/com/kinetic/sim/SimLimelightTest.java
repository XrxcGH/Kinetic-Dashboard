// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;
import com.kinetic.core.TopicStore;
import com.kinetic.sim.DemoConstants.Hardware;
import com.kinetic.sim.DemoConstants.Vision;

import org.junit.Test;

import java.io.File;
import java.io.IOException;
import java.net.URISyntaxException;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/**
 * The sim's Limelight from the simulated camera's geometry (sim-ll): the demo robot placed at known poses reports the
 * AprilTags an independent pinhole check says are in view (ids, nearest first) with tx and ty that match the geometry,
 * in the Limelight block and in the fake Limelight's results; the demo tags are where the app's 3D field puts them; and
 * the Camera check's prediction from the demo 3D robot's Camera point (its {@code sim} convention, ported here from
 * {@code app/src/field/cameraModel.ts}) agrees with what the sim measures. Run by robot/sim/run-sim-tests.ps1 (or .sh).
 *
 * <p>Tolerances: {@link #NOISE_TOL_DEG} for the published tx and ty (the sim adds 0.15 and 0.1 degrees of noise, 1
 * sigma, so this is 5 sigma); {@link #GEOMETRY_TOL_DEG} where no noise is added.
 */
public class SimLimelightTest {
    /** Published tx and ty against geometry: 5 sigma of the sim's noise (0.15 degrees for tx, 0.1 for ty). */
    static final double NOISE_TOL_DEG = 0.75;
    /** Noise-free angles against an independent computation. */
    static final double GEOMETRY_TOL_DEG = 1e-6;
    /** Tag positions against the app's 3D field model, inches (its numbers have 3 decimals). */
    static final double POSITION_TOL_IN = 1e-9;

    // ------------------------------------------------------------------------ the repository's app files

    /** The repository root (the folder with app/ and robot/), found from the working folder or the test classes. */
    static File repo() {
        List<File> starts = new ArrayList<File>();
        starts.add(new File(System.getProperty("user.dir")).getAbsoluteFile());
        try {
            starts.add(new File(SimLimelightTest.class.getProtectionDomain().getCodeSource().getLocation().toURI()));
        } catch (URISyntaxException | SecurityException e) {
            // the working folder is enough
        }
        for (File f : starts) {
            for (File d = f; d != null; d = d.getParentFile()) {
                if (new File(d, "app/src/field/presets/biobuzz2026.3d.ts").isFile()
                        && new File(d, "robot/sim/src/com/kinetic/sim/KineticSim.java").isFile()) {
                    return d;
                }
            }
        }
        throw new AssertionError("the repository root (app/ next to robot/) was not found");
    }

    static String read(String rel) throws IOException {
        return new String(Files.readAllBytes(new File(repo(), rel).toPath()), "UTF-8").replace("\r\n", "\n");
    }

    static double[] numbers(String csv) {
        String[] parts = csv.split(",");
        double[] out = new double[parts.length];
        for (int i = 0; i < parts.length; i++) out[i] = Double.parseDouble(parts[i].trim());
        return out;
    }

    /** One cell of the app's BIOBUZZ 3D preset: its tag ids, plate center and normal, and opening normal. */
    static final class Cell {
        double[] ids, center, normal, opening;
    }

    static Cell cell(String preset, String id) {
        Matcher m = Pattern.compile("id: '" + id + "'.*?tagIds: \\[([^\\]]+)\\].*?plate: \\{ center: \\[([^\\]]+)\\],"
                + " normal: \\[([^\\]]+)\\] \\},\\s*openingNormal: \\[([^\\]]+)\\]", Pattern.DOTALL).matcher(preset);
        assertTrue("the preset has cell " + id, m.find());
        Cell c = new Cell();
        c.ids = numbers(m.group(1));
        c.center = numbers(m.group(2));
        c.normal = numbers(m.group(3));
        c.opening = numbers(m.group(4));
        return c;
    }

    static double[] unit(double[] v) {
        double n = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
        return new double[]{v[0] / n, v[1] / n, v[2] / n};
    }

    // ------------------------------------------------------------------------ the demo tags are the 3D field's tags

    @Test
    public void theDemoTagsAreWhereTheAppsThreeDFieldPutsThem() throws IOException {
        String preset = read("app/src/field/presets/biobuzz2026.3d.ts");
        Matcher tags = Pattern.compile("tags: \\{\\s*sizeIn: ([\\d.]+),\\s*offsetsIn: \\[([^\\]]+)\\]").matcher(preset);
        assertTrue(tags.find());
        assertEquals(Double.parseDouble(tags.group(1)), KineticSim.SIM_TAG_SIZE_IN, 0);
        double[] offsets = numbers(tags.group(2));
        assertArrayEquals(offsets, KineticSim.STICKER_TAG_OFFSETS_IN, 0);
        String[][] cases = {{"red1", "false"}, {"blue2", "true"}};
        for (String[] k : cases) {
            Cell c = cell(preset, k[0]);
            SimCamera.Tag[] sim = KineticSim.demoStickerTags(Boolean.parseBoolean(k[1]));
            assertEquals(c.ids.length, sim.length);
            // fieldModel.ts stickerRightAxis: unit(up x opening normal)
            double[] right = unit(new double[]{-c.opening[1], c.opening[0], 0});
            double[] n = unit(c.normal);
            for (int i = 0; i < sim.length; i++) {
                assertEquals(k[0] + " tag " + i, (int) c.ids[i], sim[i].id);
                double[] at = sim[i].center();
                for (int a = 0; a < 3; a++) {
                    assertEquals(k[0] + " tag " + sim[i].id + " axis " + a, c.center[a] + right[a] * offsets[i], at[a],
                            POSITION_TOL_IN);
                    assertEquals(n[a], sim[i].n[a], 1e-12);
                    // the tag's own width axis is the sticker's right axis, so its corners match the app's
                    assertEquals(right[a], sim[i].right[a], 1e-12);
                }
            }
        }
        // the sticker centers the tags line up on are the sim's constants
        Cell red = cell(preset, "red1"), blue = cell(preset, "blue2");
        assertArrayEquals(red.center, new double[]{KineticSim.RED_TAG_X, KineticSim.RED_TAG_Y, KineticSim.TAG_Z}, 0);
        assertArrayEquals(blue.center, new double[]{KineticSim.BLUE_TAG_X, KineticSim.BLUE_TAG_Y, KineticSim.TAG_Z}, 0);
    }

    // ------------------------------------------------------------------------ one camera mount

    /** The demo 3D robot's Camera point of interest (app/src/assets/robot3d/demo-robot3d.json). */
    @SuppressWarnings("unchecked")
    static Map<String, Object> demoCameraPoi() throws IOException {
        Map<String, Object> sidecar = Json.parseObject(read("app/src/assets/robot3d/demo-robot3d.json"));
        for (Object o : (List<Object>) sidecar.get("pois")) {
            Map<String, Object> p = (Map<String, Object>) o;
            if ("camera".equals(p.get("type"))) return p;
        }
        throw new AssertionError("the demo robot has no Camera point");
    }

    @Test
    public void theDemoThreeDRobotsCameraPointIsTheSimsCameraMount() throws IOException {
        Map<String, Object> poi = demoCameraPoi();
        assertEquals(Vision.CAMERA_FORWARD_IN, Json.num(poi, "xIn"), 0);
        assertEquals(Vision.CAMERA_LEFT_IN, Json.num(poi, "yIn"), 0);
        assertEquals(Vision.CAMERA_HEIGHT_IN, Json.num(poi, "zIn"), 0);
        assertEquals(Vision.CAMERA_YAW_DEG, Json.num(poi, "yawDeg"), 0);
        assertEquals(Vision.CAMERA_PITCH_UP_DEG, Json.num(poi, "pitchDeg"), 0);
        assertEquals(Vision.CAMERA_RESULTS_ROLLED_180 ? 180 : 0, Json.num(poi, "rollDeg"), 0);
        @SuppressWarnings("unchecked")
        Map<String, Object> cam = (Map<String, Object>) poi.get("camera");
        SimCamera ll = SimCamera.limelight3A();
        assertEquals(ll.hfovDeg(), Json.num(cam, "hfovDeg"), 1e-9);
        assertEquals(ll.vfovDeg(), Json.num(cam, "vfovDeg"), 1e-9);
    }

    // ------------------------------------------------------------------------ the demo robot at known poses

    /** A demo robot as KineticSim.run maps and registers it (VisionPoseTest's), with the simulated camera. */
    static KineticSim demo() {
        KineticSim s = new KineticSim();
        s.applySeed(KineticSim.defaultSeed(KineticSim.PROFILE_DEMO));
        for (String m : new String[]{Hardware.FRONT_LEFT_MOTOR, Hardware.FRONT_RIGHT_MOTOR, Hardware.BACK_LEFT_MOTOR,
                Hardware.BACK_RIGHT_MOTOR, Hardware.FLYWHEEL, Hardware.INTAKE_MOTOR}) {
            s.motors.put(m, new double[3]);
        }
        for (String c : new String[]{Hardware.FEEDER, Hardware.LEFT_INTAKE_SERVO, Hardware.RIGHT_INTAKE_SERVO}) {
            s.crServos.put(c, new double[3]);
        }
        s.setUpRoleTopics();
        s.setUpSimCamera();
        return s;
    }

    static void setAlliance(String alliance) {
        KineticSim.alliance(); // registers the chooser when missing
        TopicStore store = KineticCore.get().topics();
        store.setValue(store.get("Auto/Alliance"), alliance, KineticCore.now());
    }

    /** The camera's lens (pedro inches) and field yaw (radians) for a robot pose: the mount in DemoConstants.Vision. */
    static double[] lens(double x, double y, double h) {
        return new double[]{x + Vision.CAMERA_FORWARD_IN * Math.cos(h) - Vision.CAMERA_LEFT_IN * Math.sin(h),
                y + Vision.CAMERA_FORWARD_IN * Math.sin(h) + Vision.CAMERA_LEFT_IN * Math.cos(h),
                Vision.CAMERA_HEIGHT_IN, h + Math.toRadians(Vision.CAMERA_YAW_DEG)};
    }

    /** The robot pose {x, y, h} that puts the lens at (camX, camY) looking along {@code camH}. */
    static double[] poseForLens(double camX, double camY, double camH) {
        double h = KineticSim.wrap(camH - Math.toRadians(Vision.CAMERA_YAW_DEG));
        return new double[]{camX - Vision.CAMERA_FORWARD_IN * Math.cos(h) + Vision.CAMERA_LEFT_IN * Math.sin(h),
                camY - Vision.CAMERA_FORWARD_IN * Math.sin(h) - Vision.CAMERA_LEFT_IN * Math.cos(h), h};
    }

    /** What an independent pinhole check expects of one tag: in view or not, its range, and its Limelight angles. */
    static final class Expect {
        int id;
        boolean visible;
        double range, tx, ty;
    }

    /**
     * An independent check of one tag from a lens pose (written here, not SimCamera's code): every corner in front
     * of the lens and inside the image, the face turned less than 65 degrees from the lens, within the camera's range,
     * and at least its minimum area; the angles in the {@code sim} convention (field/cameraModel.ts predictTxTy).
     */
    static Expect expect(SimCamera cam, SimCamera.Tag t, double[] l) {
        double yaw = l[3], pitch = Math.toRadians(Vision.CAMERA_PITCH_UP_DEG);
        boolean rolled = Vision.CAMERA_RESULTS_ROLLED_180;
        double[] f = {Math.cos(yaw) * Math.cos(pitch), Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch)};
        double[] r = {Math.sin(yaw), -Math.cos(yaw), 0}; // right, upright
        double[] u = {r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]};
        double sign = rolled ? -1 : 1;
        double[] us = new double[4], vs = new double[4];
        boolean inImage = true;
        double[] corner = new double[3];
        for (int k = 0; k < 4; k++) {
            t.corner(k, corner);
            double dx = corner[0] - l[0], dy = corner[1] - l[1], dz = corner[2] - l[2];
            double xc = sign * (dx * r[0] + dy * r[1] + dz * r[2]), yc = dx * f[0] + dy * f[1] + dz * f[2];
            double zc = sign * (dx * u[0] + dy * u[1] + dz * u[2]);
            if (yc < 0.1) return notVisible(t);
            us[k] = cam.cx + cam.fx * xc / yc;
            vs[k] = cam.cy - cam.fy * zc / yc;
            if (us[k] < 0 || us[k] > cam.widthPx || vs[k] < 0 || vs[k] > cam.heightPx) inImage = false;
        }
        double area = 0;
        for (int k = 0; k < 4; k++) area += us[k] * vs[(k + 1) % 4] - us[(k + 1) % 4] * vs[k];
        area = Math.abs(area) / 2;
        double[] c = t.center();
        double dx = c[0] - l[0], dy = c[1] - l[1], dz = c[2] - l[2];
        Expect e = new Expect();
        e.id = t.id;
        e.range = Math.sqrt(dx * dx + dy * dy + dz * dz);
        double face = -(t.n[0] * dx + t.n[1] * dy + t.n[2] * dz) / e.range;
        double incidence = Math.toDegrees(Math.acos(Math.max(-1, Math.min(1, face))));
        e.visible = inImage && e.range <= cam.maxRangeIn && incidence < SimCamera.MAX_INCIDENCE_DEG
                && area >= cam.minAreaPx;
        // the sim convention, then the roll
        double tx = -Math.toDegrees(KineticSim.wrap(Math.atan2(dy, dx) - yaw));
        double ty = Math.toDegrees(Math.atan2(dz, Math.hypot(dx, dy))) - Vision.CAMERA_PITCH_UP_DEG;
        e.tx = rolled ? -tx : tx;
        e.ty = rolled ? -ty : ty;
        return e;
    }

    static Expect notVisible(SimCamera.Tag t) {
        Expect e = new Expect();
        e.id = t.id;
        return e;
    }

    /** The tags in view from a lens pose, nearest first (the order the sim reports them). */
    static List<Expect> inView(SimCamera cam, SimCamera.Tag[] tags, double[] l) {
        List<Expect> out = new ArrayList<Expect>();
        for (SimCamera.Tag t : tags) {
            Expect e = expect(cam, t, l);
            if (!e.visible) continue;
            int j = out.size();
            while (j > 0 && out.get(j - 1).range > e.range) j--;
            out.add(j, e);
        }
        return out;
    }

    /**
     * The Camera check's prediction (field/3d/cameraCheck.ts cameraAtPose with field/cameraModel.ts predictTxTy, the
     * {@code sim} convention, ported): the Camera point (robot frame: +x forward, +y left) placed on the robot at its
     * pedro pose, then tx = -(bearing - yaw) and ty = elevation - pitch, turned by the point's roll. Returns {tx, ty}.
     */
    static double[] cameraCheckPredicts(Map<String, Object> poi, double x, double y, double h, double[] target) {
        double px = Json.num(poi, "xIn"), py = Json.num(poi, "yIn"), pz = Json.num(poi, "zIn");
        double cx = x + px * Math.cos(h) - py * Math.sin(h), cy = y + px * Math.sin(h) + py * Math.cos(h);
        double yaw = h + Math.toRadians(Json.num(poi, "yawDeg")), pitch = Math.toRadians(Json.num(poi, "pitchDeg"));
        double roll = Math.toRadians(Json.num(poi, "rollDeg"));
        double dx = target[0] - cx, dy = target[1] - cy, dz = target[2] - pz;
        double tx0 = -Math.toDegrees(KineticSim.wrap(Math.atan2(dy, dx) - yaw));
        double ty0 = Math.toDegrees(Math.atan2(dz, Math.max(1e-6, Math.hypot(dx, dy))) - pitch);
        double c = Math.cos(roll), s = Math.sin(roll);
        return new double[]{tx0 * c - ty0 * s, tx0 * s + ty0 * c};
    }

    static SimCamera.Tag tagById(SimCamera.Tag[] tags, int id) {
        for (SimCamera.Tag t : tags) {
            if (t.id == id) return t;
        }
        return null;
    }

    /** One known pose: a name, the alliance, and the robot pose (pedro inches and radians). */
    static final class Place {
        final String name;
        final boolean blue;
        final double x, y, h;

        Place(String name, boolean blue, double[] pose) {
            this.name = name;
            this.blue = blue;
            x = pose[0];
            y = pose[1];
            h = pose[2];
        }
    }

    /** The lens {@code d} in back from the red sticker along the ground and {@code side} in along +x, aimed at it. */
    static double[] facingRedSticker(double d, double side) {
        double camX = KineticSim.RED_TAG_X + side, camY = KineticSim.RED_TAG_Y - d;
        return poseForLens(camX, camY, Math.atan2(KineticSim.RED_TAG_Y - camY, KineticSim.RED_TAG_X - camX));
    }

    static List<Place> places() {
        List<Place> out = new ArrayList<Place>();
        double[] start = {KineticSim.RED_START_X, KineticSim.RED_START_Y, KineticSim.RED_START_H};
        out.add(new Place("red start", false, start));
        out.add(new Place("red start turned 12 degrees left", false,
                new double[]{start[0], start[1], start[2] + Math.toRadians(12)}));
        out.add(new Place("red start turned 20 degrees right", false,
                new double[]{start[0], start[1], start[2] - Math.toRadians(20)}));
        out.add(new Place("40 in back, 35 in toward +x", false, facingRedSticker(40, 35)));
        out.add(new Place("30 in back, 45 in toward -x", false, facingRedSticker(30, -45)));
        out.add(new Place("20 in back", false, facingRedSticker(20, 0)));
        out.add(new Place("blue start (the red start's half turn)", true, new double[]{KineticSim.FIELD - start[0],
                KineticSim.FIELD - start[1], KineticSim.wrap(start[2] + Math.PI)}));
        out.add(new Place("red start facing the sticker (camera looking away)", false,
                new double[]{start[0], start[1], start[2] + Math.PI}));
        out.add(new Place("right under the red cell", false, facingRedSticker(8, 0)));
        return out;
    }

    @Test
    @SuppressWarnings("unchecked")
    public void atKnownPosesTheLimelightReportsTheTagsInViewWithTheirGeometry() throws IOException {
        KineticSim s = demo();
        TopicStore store = KineticCore.get().topics();
        Map<String, Object> poi = demoCameraPoi();
        FakeLimelightApi fake = new FakeLimelightApi(new FakeLimelightApi.Source() {
            @Override
            public FakeLimelightApi.Snapshot snapshot() {
                return null;
            }
        });
        int seen = 0, unseen = 0, k = 0;
        StringBuilder report = new StringBuilder();
        try {
            for (Place p : places()) {
                setAlliance(p.blue ? "BLUE" : "RED");
                s.poseX = p.x;
                s.poseY = p.y;
                s.heading = p.h;
                s.step(k++);
                // every pose is on the field (the sim keeps the robot 9 in off the walls) and the robot stands still
                assertEquals(p.name + ": x", p.x, s.poseX, 1e-9);
                assertEquals(p.name + ": y", p.y, s.poseY, 1e-9);
                assertEquals(p.name + ": heading", KineticSim.wrap(p.h), s.heading, 1e-9);
                SimCamera.Tag[] tags = p.blue ? KineticSim.demoStickerTags(true) : KineticSim.demoStickerTags(false);
                double[] l = lens(p.x, p.y, p.h);
                List<Expect> want = inView(SimCamera.limelight3A(), tags, l);
                String[] ids = (String[]) store.get("Limelight/tags").value();
                boolean valid = (Boolean) store.get("Limelight/valid").value();
                report.append(p.name).append(": ").append(java.util.Arrays.toString(ids)).append('\n');
                assertEquals(p.name + ": valid", !want.isEmpty(), valid);
                assertEquals(p.name + ": how many tags", want.size(), ids.length);
                assertEquals(p.name + ": tagCount", (double) want.size(), store.get("Limelight/tagCount").value());
                for (int i = 0; i < want.size(); i++) {
                    assertEquals(p.name + ": tag " + i + " (nearest first)", String.valueOf(want.get(i).id), ids[i]);
                }
                FakeLimelightApi.Snapshot view = s.llView;
                assertNotNull(view);
                Map<String, Object> results = fake.results(view);
                List<Object> fid = (List<Object>) results.get("Fiducial");
                assertEquals(p.name + ": one Fiducial per tag", want.size(), fid.size());
                if (want.isEmpty()) {
                    unseen++;
                    assertEquals(0, Json.num(results, "v"), 0);
                    continue;
                }
                seen++;
                Expect first = want.get(0);
                double tx = (Double) store.get("Limelight/tx").value(), ty = (Double) store.get("Limelight/ty").value();
                // the target is the nearest tag in view: its geometry, within the noise
                assertEquals(p.name + ": tx", first.tx, tx, NOISE_TOL_DEG);
                assertEquals(p.name + ": ty", first.ty, ty, NOISE_TOL_DEG);
                assertEquals(p.name + ": tagId", (double) first.id, store.get("Limelight/tagId").value());
                assertEquals(p.name + ": rangeIn", first.range, (Double) store.get("Limelight/rangeIn").value(), 1e-6);
                SimCamera.Obs o = s.simObsFor(first.id);
                assertEquals(p.name + ": noise-free tx", first.tx, o.limelightTxDeg, GEOMETRY_TOL_DEG);
                assertEquals(p.name + ": noise-free ty", first.ty, o.limelightTyDeg, GEOMETRY_TOL_DEG);
                double taPct = 100 * o.areaPx / (640.0 * 480);
                assertEquals(p.name + ": ta", taPct, (Double) store.get("Limelight/ta").value(), 1e-9);
                // the fake Limelight's results, in Limelight's key names: the same tags, angles, and target
                assertEquals(1, Json.num(results, "v"), 0);
                assertEquals(round3(tx), Json.num(results, "tx"), 0);
                assertEquals(round3(ty), Json.num(results, "ty"), 0);
                assertEquals(Json.num(results, "tx"), Json.num(results, "txnc"), 0);
                double dTx = tx - first.tx, dTy = ty - first.ty; // the camera's noise moves every tag alike
                for (int i = 0; i < want.size(); i++) {
                    Map<String, Object> f = (Map<String, Object>) fid.get(i);
                    Expect e = want.get(i);
                    assertEquals(p.name + ": fID " + i, e.id, Json.num(f, "fID"), 0);
                    assertEquals(p.name + ": Fiducial tx of " + e.id, e.tx + dTx, Json.num(f, "tx"), 1e-3);
                    assertEquals(p.name + ": Fiducial ty of " + e.id, e.ty + dTy, Json.num(f, "ty"), 1e-3);
                    assertEquals(4, ((List<Object>) f.get("pts")).size());
                    assertTrue(Json.num(f, "ta") > 0);
                }
                // the Camera check: its prediction from the demo 3D robot's Camera point agrees with the measured
                // angles for the reported tag, well inside its 1 degree flag
                double[] predicted = cameraCheckPredicts(poi, p.x, p.y, p.h, tagById(tags, first.id).center());
                assertEquals(p.name + ": Camera check tx", predicted[0], tx, NOISE_TOL_DEG);
                assertEquals(p.name + ": Camera check ty", predicted[1], ty, NOISE_TOL_DEG);
                assertEquals(p.name + ": Camera check tx, noise-free", predicted[0], o.limelightTxDeg, 1e-9);
                assertEquals(p.name + ": Camera check ty, noise-free", predicted[1], o.limelightTyDeg, 1e-9);
            }
        } finally {
            fake.close();
        }
        assertTrue("the poses saw tags and lost them:\n" + report, seen >= 4 && unseen >= 1);
    }

    @Test
    public void atTheRedStartTheNearestTagIsTheTargetNotTheStickerCenter() {
        KineticSim s = demo();
        setAlliance("RED");
        s.poseX = KineticSim.RED_START_X;
        s.poseY = KineticSim.RED_START_Y;
        s.heading = KineticSim.RED_START_H;
        s.step(0);
        TopicStore store = KineticCore.get().topics();
        // every tag of the red audience cell is in view; 35 is nearest (the robot starts 0.008 in off the cell's axis,
        // toward tag 35)
        assertArrayEquals(new String[]{"35", "36", "34", "37"}, (String[]) store.get("Limelight/tags").value());
        assertEquals(35.0, store.get("Limelight/tagId").value());
        // the old sim aimed at the sticker center: tag 35 is 2.75 in from it, a few degrees of tx at about 58 in
        double[] l = lens(s.poseX, s.poseY, s.heading);
        Expect e35 = expect(SimCamera.limelight3A(), tagById(KineticSim.demoStickerTags(false), 35), l);
        SimCamera.Tag center = new SimCamera.Tag(0, KineticSim.RED_TAG_X, KineticSim.RED_TAG_Y, KineticSim.TAG_Z, 0,
                -0.5, -0.866, KineticSim.SIM_TAG_SIZE_IN);
        Expect mid = expect(SimCamera.limelight3A(), center, l);
        assertTrue(Math.abs(e35.tx - mid.tx) > 2);
        assertEquals(e35.tx, (Double) store.get("Limelight/tx").value(), NOISE_TOL_DEG);
        assertFalse(Math.abs(mid.tx - (Double) store.get("Limelight/tx").value()) < 1);
    }

    @Test
    public void theFakeLimelightAddsBotposeInEveryFrameTheRealOneHas() throws IOException {
        double[] row = new double[FakeLimelightApi.ROW_LENGTH];
        row[FakeLimelightApi.ROW_AREA_PX] = 3072;
        row[FakeLimelightApi.ROW_RANGE] = 50;
        double[] other = row.clone();
        other[FakeLimelightApi.ROW_RANGE] = 70;
        other[FakeLimelightApi.ROW_FIELD_X] = 3;
        other[FakeLimelightApi.ROW_FIELD_X + 1] = 4;
        FakeLimelightApi.Snapshot snap = new FakeLimelightApi.Snapshot(1000, true, 1, 2, 1, 20, 640, 480,
                new int[]{1, 2}, new double[][]{row, other}, new double[]{10, -20, 90}, 100);
        FakeLimelightApi fake = new FakeLimelightApi(new FakeLimelightApi.Source() {
            @Override
            public FakeLimelightApi.Snapshot snapshot() {
                return null;
            }
        });
        try {
            Map<String, Object> r = fake.results(snap);
            assertArrayEquals(new double[]{0.254, -0.508, 0, 0, 0, 90}, (double[]) r.get("botpose"), 1e-9);
            // blue from the corner at negative x and y (50 in to each wall here), red from the opposite corner
            assertArrayEquals(new double[]{1.524, 0.762, 0, 0, 0, 90}, (double[]) r.get("botpose_wpiblue"), 1e-9);
            assertArrayEquals(new double[]{1.016, 1.778, 0, 0, 0, -90}, (double[]) r.get("botpose_wpired"), 1e-9);
            assertEquals(2, Json.num(r, "botpose_tagcount"), 0);
            assertEquals(0.127, Json.num(r, "botpose_span"), 1e-9); // 5 in between the two tags
            assertEquals(1.524, Json.num(r, "botpose_avgdist"), 1e-9); // 60 in
            assertEquals(1.0, Json.num(r, "botpose_avgarea"), 1e-9);
            assertEquals("pipe_fiducial", r.get("pTYPE"));
        } finally {
            fake.close();
        }
    }

    private static double round3(double v) {
        return Math.round(v * 1000) / 1000.0;
    }
}
