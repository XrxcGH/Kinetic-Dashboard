// SPDX-License-Identifier: Apache-2.0
package com.kinetic.adapt;

import com.kinetic.Kinetic;
import com.kinetic.KineticRoles;
import com.kinetic.KineticVision;
import com.kinetic.adapt.AdapterPose3d.P3;

import java.lang.reflect.Method;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;

import static com.kinetic.adapt.AdapterPose3d.P3S;
import static com.kinetic.adapt.AdapterPose3d.readPose3d;
import static com.kinetic.adapt.AdapterShapes.nameOr;
import static com.kinetic.adapt.AdapterShapes.visionHandle;

/** The Limelight 3A: targets, tags, latency, status, and MegaTag robot poses. */
final class LimelightAdapter {
    private LimelightAdapter() {
    }

    private static final class LimelightAccess {
        final Method latest, connected, running;
        final String key;

        LimelightAccess(Class<?> c) {
            key = "Kinetic.limelight: " + c.getName();
            latest = Reflect.method(c, "getLatestResult", 0);
            connected = Reflect.method(c, "isConnected", 0);
            running = Reflect.method(c, "isRunning", 0);
            if (latest == null) Reflect.note(key, key + " has no getLatestResult(); nothing published");
        }
    }

    private static final class LLResultAccess {
        final Method valid, tx, ty, ta, fiducials, captureLatency, targetingLatency, staleness, stamp, botposeTagCount,
                botpose, botposeMt2, stddevMt1, stddevMt2, pipelineIndex;
        final String key;

        LLResultAccess(Class<?> c) {
            key = "Kinetic.limelight: " + c.getName();
            valid = Reflect.method(c, "isValid", 0);
            tx = Reflect.method(c, "getTx", 0);
            ty = Reflect.method(c, "getTy", 0);
            ta = Reflect.method(c, "getTa", 0);
            fiducials = Reflect.method(c, "getFiducialResults", 0);
            captureLatency = Reflect.method(c, "getCaptureLatency", 0);
            targetingLatency = Reflect.method(c, "getTargetingLatency", 0);
            staleness = Reflect.method(c, "getStaleness", 0);
            stamp = Reflect.method(c, "getControlHubTimeStamp", 0);
            botposeTagCount = Reflect.method(c, "getBotposeTagCount", 0);
            botpose = Reflect.method(c, "getBotpose", 0);
            botposeMt2 = Reflect.method(c, "getBotpose_MT2", 0);
            stddevMt1 = Reflect.method(c, "getStddevMt1", 0);
            stddevMt2 = Reflect.method(c, "getStddevMt2", 0);
            pipelineIndex = Reflect.method(c, "getPipelineIndex", 0);
        }
    }

    private static final class FiducialAccess {
        final Method id, targetPoseRobotSpace, txDeg;
        final String key;

        FiducialAccess(Class<?> c) {
            key = "Kinetic.limelight: " + c.getName();
            id = Reflect.method(c, "getFiducialId", 0);
            targetPoseRobotSpace = Reflect.method(c, "getTargetPoseRobotSpace", 0);
            txDeg = Reflect.method(c, "getTargetXDegrees", 0);
        }
    }

    private static final ConcurrentHashMap<Class<?>, LimelightAccess> LL = new ConcurrentHashMap<Class<?>, LimelightAccess>();
    private static final ConcurrentHashMap<Class<?>, LLResultAccess> LL_RESULTS = new ConcurrentHashMap<Class<?>, LLResultAccess>();
    private static final ConcurrentHashMap<Class<?>, FiducialAccess> LL_FIDUCIALS = new ConcurrentHashMap<Class<?>, FiducialAccess>();

    /** Limelight status after this many milliseconds without a new result. */
    static final double LIMELIGHT_STALE_MS = 1000;

    /** See {@link KineticAdapters#limelight(Object, String, boolean)}. */
    static void publish(Object limelight3A, String name, boolean megaTag2) {
        if (Reflect.off()) return;
        KineticVision kv = null;
        try {
            if (limelight3A == null) {
                Reflect.note("limelight:null", "Kinetic.limelight: the Limelight is null; nothing published");
                return;
            }
            Class<?> c = limelight3A.getClass();
            LimelightAccess a = LL.get(c);
            if (a == null) {
                a = new LimelightAccess(c);
                LL.putIfAbsent(c, a);
            }
            if (a.latest == null) return;
            String vname = nameOr(name, "Limelight");
            Out.Vision v = Out.vision(vname);
            v.headingAge(LimelightHeading.ageMs(limelight3A), LimelightHeading.notTaken(limelight3A));
            boolean running = a.running == null || Reflect.invokeBool(limelight3A, a.running, a.key, true);
            boolean connected = a.connected == null || Reflect.invokeBool(limelight3A, a.connected, a.key, true);
            Object r = Reflect.invoke(limelight3A, a.latest, Reflect.NO_ARGS, a.key);
            if (r == null) {
                v.valid.put(false);
                v.status.put(!running ? "STOPPED" : !connected ? "DISCONNECTED" : "NO_RESULT");
                return;
            }
            Class<?> rc = r.getClass();
            LLResultAccess ra = LL_RESULTS.get(rc);
            if (ra == null) {
                ra = new LLResultAccess(rc);
                LL_RESULTS.putIfAbsent(rc, ra);
            }
            kv = visionHandle(vname);
            boolean valid = Reflect.invokeBool(r, ra.valid, ra.key, false);
            v.valid.put(valid);
            double pipe = Reflect.invokeDouble(r, ra.pipelineIndex, ra.key);
            if (!Double.isNaN(pipe)) kv.pipeline((int) pipe);
            if (valid) {
                v.tx.put(Reflect.invokeDouble(r, ra.tx, ra.key));
                v.ty.put(Reflect.invokeDouble(r, ra.ty, ra.key));
                v.ta.put(Reflect.invokeDouble(r, ra.ta, ra.key));
            }

            // fiducials: ids, count, nearest tag
            Object fl = Reflect.invoke(r, ra.fiducials, Reflect.NO_ARGS, ra.key);
            if (fl instanceof List) {
                List<?> list = (List<?>) fl;
                int n = list.size();
                v.ensureIds(n);
                P3 p3 = P3S.get()[0];
                double best = Double.POSITIVE_INFINITY, bestId = Double.NaN, bestBearing = Double.NaN, bestYaw = Double.NaN;
                int k = 0;
                for (int i = 0; i < n; i++) {
                    Object f = list.get(i);
                    if (f == null) continue;
                    Class<?> fc = f.getClass();
                    FiducialAccess fa = LL_FIDUCIALS.get(fc);
                    if (fa == null) {
                        fa = new FiducialAccess(fc);
                        LL_FIDUCIALS.putIfAbsent(fc, fa);
                    }
                    double id = Reflect.invokeDouble(f, fa.id, fa.key);
                    if (!Double.isNaN(id)) v.ids[k++] = id;
                    Object tagPose = Reflect.invoke(f, fa.targetPoseRobotSpace, Reflect.NO_ARGS, fa.key);
                    if (readPose3d(tagPose, p3, Kinetic.Units.IN_PER_M)) {
                        double range = Math.sqrt(p3.x * p3.x + p3.y * p3.y + p3.z * p3.z);
                        if (range < best) {
                            best = range;
                            bestId = id;
                            bestBearing = -Reflect.invokeDouble(f, fa.txDeg, fa.key);
                            bestYaw = p3.yawDeg;
                        }
                    }
                }
                v.tags(k, n);
                if (best < Double.POSITIVE_INFINITY) {
                    v.tagId.put(bestId);
                    v.rangeIn.put(best);
                    v.bearingDeg.put(bestBearing);
                    v.yawDeg.put(bestYaw);
                }
            }

            double stale = Reflect.invokeDouble(r, ra.staleness, ra.key);
            double lat = Reflect.invokeDouble(r, ra.captureLatency, ra.key)
                    + Reflect.invokeDouble(r, ra.targetingLatency, ra.key) + (Double.isNaN(stale) ? 0 : stale);
            if (!Double.isNaN(lat)) v.latencyMs.put(lat);
            // the frame's age from the Limelight's own latencies (never the wall-clock hub timestamp)
            if (!Double.isNaN(lat) && !Double.isNaN(stale)) kv.captureAgeMs(lat);
            Object stamp = Reflect.invoke(r, ra.stamp, Reflect.NO_ARGS, ra.key);
            if (stamp instanceof Number) {
                double fps = v.frame(((Number) stamp).longValue(), System.nanoTime());
                if (!Double.isNaN(fps)) v.fps.put(fps);
            }
            v.status.put(!running ? "STOPPED" : !connected ? "DISCONNECTED"
                    : stale > LIMELIGHT_STALE_MS ? "STALE" : "OK");

            double tagCount = Reflect.invokeDouble(r, ra.botposeTagCount, ra.key);
            if (tagCount > 0) {
                boolean mt2 = megaTag2 && ra.botposeMt2 != null;
                Method bp = mt2 ? ra.botposeMt2 : ra.botpose;
                P3 p3 = P3S.get()[1];
                if (readPose3d(Reflect.invoke(r, bp, Reflect.NO_ARGS, ra.key), p3, Kinetic.Units.IN_PER_M)
                        && !Double.isNaN(p3.yawRad)) {
                    v.robotPose(p3.x, p3.y, p3.yawRad, (int) tagCount);
                    stageStdDevs(kv, Reflect.invoke(r, mt2 ? ra.stddevMt2 : ra.stddevMt1, Reflect.NO_ARGS, ra.key));
                }
                // the MegaTag pose that was not selected (all zero = not computed, for example MegaTag 2 without
                // limelightHeading)
                Method alt = mt2 ? ra.botpose : ra.botposeMt2;
                P3 alt3 = P3S.get()[0];
                if (alt != null && readPose3d(Reflect.invoke(r, alt, Reflect.NO_ARGS, ra.key), alt3,
                        Kinetic.Units.IN_PER_M) && !Double.isNaN(alt3.yawRad) && !(alt3.x == 0 && alt3.y == 0 && alt3.yawRad == 0)) {
                    altPoseName(kv, vname, mt2);
                    kv.robotPoseAlt(alt3.x, alt3.y, alt3.yawRad);
                }
            }
        } catch (Throwable t) {
            Reflect.fail("Kinetic.limelight", t);
        } finally {
            if (kv != null) kv.send();
        }
    }

    /**
     * The Limelight's MegaTag standard deviations ({@code double[6]}: x, y, z in meters, then roll, pitch, yaw in
     * degrees) staged as {@code stdDevs}: x and y in inches, yaw in radians. Anything shorter or not finite is skipped.
     */
    private static void stageStdDevs(KineticVision kv, Object stddev) {
        if (!(stddev instanceof double[])) return;
        double[] s = (double[]) stddev;
        if (s.length < 6) return;
        double x = s[0] * Kinetic.Units.IN_PER_M, y = s[1] * Kinetic.Units.IN_PER_M, h = Math.toRadians(s[5]);
        if (Double.isNaN(x) || Double.isNaN(y) || Double.isNaN(h)) return;
        kv.stdDevs(x, y, h);
    }

    /** The two alternate pose names of one Limelight, built once, and which one its handle has now. */
    private static final class AltNames {
        final String mt1, mt2;
        /** 0 = never set, 1 = "MT1", 2 = "MT2". */
        volatile int applied;

        AltNames(String name) {
            mt1 = name + " MT1";
            mt2 = name + " MT2";
        }
    }

    private static final ConcurrentHashMap<String, AltNames> ALT_NAMES = new ConcurrentHashMap<String, AltNames>();

    /**
     * Names the handle's alternate pose after the MegaTag that was not selected ({@code Field/<name> MT1} when the
     * main pose is MegaTag 2, else {@code Field/<name> MT2}); renames only when that changes.
     */
    private static void altPoseName(KineticVision kv, String name, boolean mainIsMt2) {
        AltNames a = ALT_NAMES.get(name);
        if (a == null) {
            AltNames n = new AltNames(name);
            a = ALT_NAMES.putIfAbsent(name, n);
            if (a == null) a = n;
        }
        int want = mainIsMt2 ? 1 : 2;
        if (a.applied != want) {
            kv.leaf(KineticRoles.VISION_POSE_ALT, want == 1 ? a.mt1 : a.mt2);
            a.applied = want;
        }
    }
}
