// SPDX-License-Identifier: Apache-2.0
package com.kinetic.adapt;

import com.kinetic.KineticVision;
import com.kinetic.adapt.AdapterPose3d.P3;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;

import static com.kinetic.adapt.AdapterPose3d.P3S;
import static com.kinetic.adapt.AdapterPose3d.readPose3d;
import static com.kinetic.adapt.AdapterShapes.NO_METHOD;
import static com.kinetic.adapt.AdapterShapes.nameOr;
import static com.kinetic.adapt.AdapterShapes.publicField;
import static com.kinetic.adapt.AdapterShapes.publicNumberField;
import static com.kinetic.adapt.AdapterShapes.visionHandle;

/** VisionPortal AprilTags: single tags, SDK 12 clusters, and the robot pose. */
final class AprilTagAdapter {
    private AprilTagAdapter() {
    }

    /**
     * One AprilTag detection class. SDK 12 keeps {@code id}, {@code decisionMargin}, and {@code metadata}
     * ({@code AprilTagMetadata}) on AprilTagSingleDetection, and {@code percentClusterFound} and {@code metadata}
     * ({@code AprilTagClusterMetadata}) on AprilTagClusterDetection (verified with javap against 12.0.0). Older SDKs
     * have no clusters and keep {@code id}, {@code decisionMargin}, and {@code metadata} on AprilTagDetection itself,
     * where {@code getField} finds them too. A detection class with no {@code metadata} field is read without it. Every
     * SDK keeps {@code rawPose} ({@code AprilTagPoseRaw}: public {@code x}, {@code y}, {@code z} in the detection's
     * {@code distanceUnit}) on AprilTagDetection.
     */
    private static final class DetectionAccess {
        final Field id, ftcPose, rawPose, robotPose, stamp, distanceUnit, metadata, margin, percent;
        /** A cluster detection (it has {@code percentClusterFound}). */
        final boolean cluster;
        final String key;

        DetectionAccess(Class<?> c) {
            key = "Kinetic.aprilTags: " + c.getName();
            id = publicNumberField(c, new String[]{"id"});
            ftcPose = publicField(c, "ftcPose");
            rawPose = publicField(c, "rawPose");
            robotPose = publicField(c, "robotPose");
            distanceUnit = publicField(c, "distanceUnit");
            metadata = publicField(c, "metadata");
            stamp = publicNumberField(c, new String[]{"frameAcquisitionNanoTime"});
            margin = publicNumberField(c, new String[]{"decisionMargin"});
            percent = publicNumberField(c, new String[]{"percentClusterFound"});
            cluster = percent != null;
        }
    }

    /**
     * Tag or cluster metadata ({@code AprilTagMetadata}, {@code AprilTagClusterMetadata}): public {@code fieldPosition}
     * ({@code VectorF}) and {@code fieldOrientation} ({@code Quaternion}); a cluster's members are the package-private
     * {@code clusterMembers} list or the protected {@code getMemberIds()}, both read with setAccessible.
     */
    private static final class TagMetaAccess {
        final Field position, orientation, members;
        final Method memberIds;
        final String key;
        /** The "no readable member list" note was written (it is logged once per class). */
        volatile boolean membersNoted;

        TagMetaAccess(Class<?> c) {
            key = "Kinetic.aprilTags: " + c.getName();
            position = publicField(c, "fieldPosition");
            orientation = publicField(c, "fieldOrientation");
            members = Reflect.field(c, "clusterMembers");
            memberIds = members != null ? null : declaredMethod(c, "getMemberIds");
        }
    }

    /** {@code VectorF}: {@code getData()} returns its float components. */
    private static final class VectorAccess {
        final Method data;
        final String key;

        VectorAccess(Class<?> c) {
            key = "Kinetic.aprilTags: " + c.getName();
            data = Reflect.method(c, "getData", 0);
        }
    }

    /** {@code Quaternion}: public float {@code w, x, y, z}. */
    private static final class QuatAccess {
        final Field w, x, y, z;
        final String key;

        QuatAccess(Class<?> c) {
            key = "Kinetic.aprilTags: " + c.getName();
            w = publicNumberField(c, new String[]{"w"});
            x = publicNumberField(c, new String[]{"x"});
            y = publicNumberField(c, new String[]{"y"});
            z = publicNumberField(c, new String[]{"z"});
        }
    }

    /** A no-argument method declared on {@code c} or a superclass, any access, made accessible; null when absent. */
    private static Method declaredMethod(Class<?> c, String name) {
        for (Class<?> k = c; k != null && k != Object.class; k = k.getSuperclass()) {
            try {
                Method m = k.getDeclaredMethod(name);
                m.setAccessible(true);
                return m;
            } catch (Throwable ignored) {
            }
        }
        return null;
    }

    static final ConcurrentHashMap<Class<?>, TagMetaAccess> TAG_METAS = new ConcurrentHashMap<Class<?>, TagMetaAccess>();
    private static final ConcurrentHashMap<Class<?>, VectorAccess> VECTORS = new ConcurrentHashMap<Class<?>, VectorAccess>();
    private static final ConcurrentHashMap<Class<?>, QuatAccess> QUATS = new ConcurrentHashMap<Class<?>, QuatAccess>();
    /** Below this, a field position component is zero and a quaternion component is 0 or 1. */
    private static final double META_EPS = 1e-6;

    private static TagMetaAccess tagMeta(Class<?> c) {
        TagMetaAccess a = TAG_METAS.get(c);
        if (a == null) {
            a = new TagMetaAccess(c);
            TAG_METAS.putIfAbsent(c, a);
        }
        return a;
    }

    /**
     * True when the tag or cluster metadata places it on the field. The SDK gives a tag that its library has no field
     * position for a position of zero and an identity orientation (or null), which makes {@code robotPose} relative to
     * the tag; such a detection is not used for the robot pose. Null metadata has no field pose. Metadata of an unknown
     * shape (neither field present) counts as placed, so nothing is dropped that could not be checked.
     */
    static boolean hasFieldPose(Object meta) {
        if (meta == null) return false;
        TagMetaAccess ma = tagMeta(meta.getClass());
        if (ma.position == null && ma.orientation == null) return true;
        Object pos = Reflect.get(meta, ma.position, ma.key);
        Object rot = Reflect.get(meta, ma.orientation, ma.key);
        return !isZeroVector(pos) || !isIdentity(rot);
    }

    /** Null, or every component within {@link #META_EPS} of 0. An unreadable vector is not zero. */
    private static boolean isZeroVector(Object v) {
        if (v == null) return true;
        Class<?> c = v.getClass();
        VectorAccess va = VECTORS.get(c);
        if (va == null) {
            va = new VectorAccess(c);
            VECTORS.putIfAbsent(c, va);
        }
        Object data = Reflect.invoke(v, va.data, Reflect.NO_ARGS, va.key);
        if (!(data instanceof float[])) return false;
        for (float f : (float[]) data) if (!(Math.abs(f) <= META_EPS)) return false;
        return true;
    }

    /** Null, the identity (w = ±1, x = y = z = 0), or all zero (unset). An unreadable quaternion is not identity. */
    private static boolean isIdentity(Object q) {
        if (q == null) return true;
        Class<?> c = q.getClass();
        QuatAccess qa = QUATS.get(c);
        if (qa == null) {
            qa = new QuatAccess(c);
            QUATS.putIfAbsent(c, qa);
        }
        double w = Reflect.getDouble(q, qa.w, qa.key), x = Reflect.getDouble(q, qa.x, qa.key),
                y = Reflect.getDouble(q, qa.y, qa.key), z = Reflect.getDouble(q, qa.z, qa.key);
        if (!(Math.abs(x) <= META_EPS) || !(Math.abs(y) <= META_EPS) || !(Math.abs(z) <= META_EPS)) return false;
        return Math.abs(Math.abs(w) - 1) <= META_EPS || Math.abs(w) <= META_EPS;
    }

    /**
     * The number of member tags of a cluster's metadata, or -1 when it cannot be read (no metadata, or the member
     * list is not accessible: logged once per class).
     */
    static int clusterMembers(Object meta) {
        if (meta == null) return -1;
        TagMetaAccess ma = tagMeta(meta.getClass());
        Object list = ma.members != null ? Reflect.get(meta, ma.members, ma.key)
                : Reflect.invoke(meta, ma.memberIds, Reflect.NO_ARGS, ma.key);
        if (list instanceof java.util.Collection) return ((java.util.Collection<?>) list).size();
        if (!ma.membersNoted) {
            ma.membersNoted = true;
            Reflect.note("aprilTags:members:" + meta.getClass().getName(), ma.key
                    + " has no readable member list; each cluster counts as 1 tag");
        }
        return -1;
    }

    /**
     * The tags of a cluster detection seen in this frame: its member count times {@code percentClusterFound}
     * percent, rounded, at least 1 and at most the member count; the member count when the percent is missing; 1 when
     * the members cannot be read.
     */
    static int clusterTagsFound(int members, double percent) {
        if (members <= 0) return 1;
        if (Double.isNaN(percent)) return members;
        long found = Math.round(members * percent / 100.0);
        return (int) Math.max(1, Math.min(members, found));
    }

    /**
     * True when detection A should give the robot pose rather than detection B. The order is a constant: (1) a
     * cluster before a single tag, and among clusters the one with more tags found; (2) the smaller
     * {@code ftcPose.range} (a missing range is farthest); (3) among single tags, the larger decision margin (clusters
     * have none). A full tie keeps B (the earlier detection).
     */
    static boolean betterPose(boolean aCluster, int aFound, double aRange, double aMargin, boolean bCluster, int bFound,
            double bRange, double bMargin) {
        if (aCluster != bCluster) return aCluster;
        if (aCluster && aFound != bFound) return aFound > bFound;
        double ar = Double.isNaN(aRange) ? Double.POSITIVE_INFINITY : aRange;
        double br = Double.isNaN(bRange) ? Double.POSITIVE_INFINITY : bRange;
        if (ar != br) return ar < br;
        if (!aCluster) {
            double am = Double.isNaN(aMargin) ? Double.NEGATIVE_INFINITY : aMargin;
            double bm = Double.isNaN(bMargin) ? Double.NEGATIVE_INFINITY : bMargin;
            if (am != bm) return am > bm;
        }
        return false;
    }

    /** AprilTagPoseFtc: public fields {@code x, y, z, yaw, pitch, roll, range, bearing, elevation}. */
    private static final class FtcPoseAccess {
        final Field range, bearing, elevation, yaw;
        final String key;

        FtcPoseAccess(Class<?> c) {
            key = "Kinetic.aprilTags: " + c.getName();
            range = publicNumberField(c, new String[]{"range"});
            bearing = publicNumberField(c, new String[]{"bearing"});
            elevation = publicNumberField(c, new String[]{"elevation"});
            yaw = publicNumberField(c, new String[]{"yaw"});
        }
    }

    /** {@code getDetections()} per processor class; NO_METHOD = none. */
    private static final ConcurrentHashMap<Class<?>, Method> TAG_SOURCES = new ConcurrentHashMap<Class<?>, Method>();
    private static final ConcurrentHashMap<Class<?>, DetectionAccess> DETECTIONS = new ConcurrentHashMap<Class<?>, DetectionAccess>();
    private static final ConcurrentHashMap<Class<?>, FtcPoseAccess> FTC_POSES = new ConcurrentHashMap<Class<?>, FtcPoseAccess>();
    private static final ConcurrentHashMap<Class<?>, Method[]> PORTALS = new ConcurrentHashMap<Class<?>, Method[]>();

    /** See {@link KineticAdapters#aprilTags(Object, String, boolean, Object)}. */
    static void publish(Object processorOrDetections, String name, boolean anglesInRadians, Object visionPortal) {
        if (Reflect.off()) return;
        KineticVision kv = null;
        try {
            if (processorOrDetections == null) {
                Reflect.note("aprilTags:null", "Kinetic.aprilTags: the processor is null; nothing published");
                return;
            }
            List<?> list;
            if (processorOrDetections instanceof List) {
                list = (List<?>) processorOrDetections;
            } else {
                Class<?> c = processorOrDetections.getClass();
                Method m = TAG_SOURCES.get(c);
                if (m == null) {
                    Method found = Reflect.method(c, "getDetections", 0);
                    m = found == null ? NO_METHOD : found;
                    TAG_SOURCES.putIfAbsent(c, m);
                    if (found == null) {
                        Reflect.note("aprilTags:" + c.getName(), "Kinetic.aprilTags: " + c.getName()
                                + " has no getDetections() and is not a List; nothing published");
                    }
                }
                if (m == NO_METHOD) return;
                Object o = Reflect.invoke(processorOrDetections, m, Reflect.NO_ARGS,
                        "Kinetic.aprilTags: getDetections");
                list = o instanceof List ? (List<?>) o : null;
            }
            String vname = nameOr(name, "AprilTags");
            Out.Vision v = Out.vision(vname);
            kv = visionHandle(vname);
            int n = list == null ? 0 : list.size();
            v.ensureIds(n);
            double angScale = anglesInRadians ? 180.0 / Math.PI : 1.0;
            // per-detection arrays (up to KineticVision's cap) and the cluster with the most tags found
            int staged = 0;
            boolean haveCluster = false;
            Object clusterMeta = null;
            int clusterFound = 0;
            double clusterPct = Double.NaN, clusterRange = Double.NaN;
            double best = Double.POSITIVE_INFINITY, bestId = Double.NaN, bestBearing = Double.NaN,
                    bestElev = Double.NaN, bestYaw = Double.NaN;
            long newest = 0;
            int k = 0;
            int tagCount = 0;
            // the robot pose: the best detection with a usable pose and the tags behind every usable pose
            Object robotPose = null;
            int poseTags = 0;
            boolean poseCluster = false;
            int poseFound = 0;
            double poseRange = Double.NaN, poseMargin = Double.NaN;
            for (int i = 0; i < n; i++) {
                Object d = list.get(i);
                if (d == null) continue;
                Class<?> dc = d.getClass();
                DetectionAccess da = DETECTIONS.get(dc);
                if (da == null) {
                    da = new DetectionAccess(dc);
                    DETECTIONS.putIfAbsent(dc, da);
                }
                double id = da.id == null ? Double.NaN : Reflect.getDouble(d, da.id, da.key);
                if (!Double.isNaN(id)) v.ids[k++] = id;
                if (da.stamp != null) {
                    long s = (long) Reflect.getDouble(d, da.stamp, da.key);
                    if (s > newest) newest = s;
                }
                Object meta = da.metadata == null ? null : Reflect.get(d, da.metadata, da.key);
                // a cluster counts the tags of it found in this frame
                double pct = da.cluster ? Reflect.getDouble(d, da.percent, da.key) : Double.NaN;
                int tags = da.cluster ? clusterTagsFound(clusterMembers(meta), pct) : 1;
                tagCount += tags;
                Object fp = Reflect.get(d, da.ftcPose, da.key);
                FtcPoseAccess fa = null;
                double range = Double.NaN;
                double unit = Reflect.inchesPer(Reflect.enumName(Reflect.get(d, da.distanceUnit, da.key)));
                if (Double.isNaN(unit)) unit = 1.0;
                if (fp != null) {
                    fa = FTC_POSES.get(fp.getClass());
                    if (fa == null) {
                        fa = new FtcPoseAccess(fp.getClass());
                        FTC_POSES.putIfAbsent(fp.getClass(), fa);
                    }
                    range = Reflect.getDouble(fp, fa.range, fa.key) * unit;
                }
                // a tag with no field pose (zero position, identity orientation) gives a tag-relative robotPose
                Object rp = Reflect.get(d, da.robotPose, da.key);
                boolean usable = rp != null && (da.metadata == null || hasFieldPose(meta));
                if (staged < KineticVision.MAX_DETECTIONS) {
                    stageDetection(kv, d, da, fp, id, unit, angScale, usable ? rp : null);
                    staged++;
                }
                if (da.cluster && (!haveCluster || tags > clusterFound || (tags == clusterFound
                        && (Double.isNaN(clusterRange) ? !Double.isNaN(range) : range < clusterRange)))) {
                    haveCluster = true;
                    clusterMeta = meta;
                    clusterFound = tags;
                    clusterPct = pct;
                    clusterRange = range;
                }
                if (usable) {
                    poseTags += tags;
                    double margin = da.margin == null ? Double.NaN : Reflect.getDouble(d, da.margin, da.key);
                    if (robotPose == null || betterPose(da.cluster, tags, range, margin, poseCluster, poseFound,
                            poseRange, poseMargin)) {
                        robotPose = rp;
                        poseCluster = da.cluster;
                        poseFound = tags;
                        poseRange = range;
                        poseMargin = margin;
                    }
                }
                // the nearest detection's ftcPose leaves, with or without a field pose
                if (fa != null && range < best) {
                    best = range;
                    bestId = id;
                    bestBearing = Reflect.getDouble(fp, fa.bearing, fa.key) * angScale;
                    bestElev = Reflect.getDouble(fp, fa.elevation, fa.key) * angScale;
                    bestYaw = Reflect.getDouble(fp, fa.yaw, fa.key) * angScale;
                }
            }
            v.valid.put(n > 0);
            v.tags(k, tagCount);
            if (best < Double.POSITIVE_INFINITY) {
                v.tagId.put(bestId);
                v.rangeIn.put(best);
                v.bearingDeg.put(bestBearing);
                v.yawDeg.put(bestYaw);
                v.tx.put(-bestBearing);
                v.ty.put(bestElev);
            }
            long now = System.nanoTime();
            if (newest > 0) {
                v.latencyMs.put((now - newest) / 1e6);
                kv.captureAgeMs((now - newest) / 1e6);
            }
            if (haveCluster) kv.cluster(clusterName(clusterMeta), clusterPct);

            Method[] pm = null;
            if (visionPortal != null) {
                Class<?> pc = visionPortal.getClass();
                pm = PORTALS.get(pc);
                if (pm == null) {
                    pm = new Method[]{Reflect.method(pc, "getFps", 0), Reflect.method(pc, "getCameraState", 0)};
                    PORTALS.putIfAbsent(pc, pm);
                }
            }
            double fps = pm != null && pm[0] != null ? Reflect.invokeDouble(visionPortal, pm[0], "Kinetic.aprilTags: getFps")
                    : newest > 0 ? v.frame(newest, now) : Double.NaN;
            if (!Double.isNaN(fps)) v.fps.put(fps);
            String state = pm != null && pm[1] != null
                    ? Reflect.enumName(Reflect.invoke(visionPortal, pm[1], Reflect.NO_ARGS,
                            "Kinetic.aprilTags: getCameraState"))
                    : null;
            v.status.put(state != null ? state : n > 0 ? "OK" : "NO_TAGS");

            if (robotPose != null) {
                P3 p3 = P3S.get()[1];
                if (readPose3d(robotPose, p3, 1.0) && !Double.isNaN(p3.yawRad)) {
                    v.robotPose(p3.x, p3.y, p3.yawRad, poseTags);
                }
            }
        } catch (Throwable t) {
            Reflect.fail("Kinetic.aprilTags", t);
        } finally {
            if (kv != null) kv.send();
        }
    }

    /** {@code AprilTagPoseRaw}: public {@code x}, {@code y}, {@code z} in the detection's {@code distanceUnit}. */
    private static final class RawPoseAccess {
        final Field x, y, z;
        final String key;

        RawPoseAccess(Class<?> c) {
            key = "Kinetic.aprilTags: " + c.getName();
            x = publicNumberField(c, new String[]{"x"});
            y = publicNumberField(c, new String[]{"y"});
            z = publicNumberField(c, new String[]{"z"});
        }
    }

    /** {@code AprilTagPoseFtc} angles: public {@code yaw}, {@code pitch}, {@code roll}. */
    private static final class FtcAnglesAccess {
        final Field yaw, pitch, roll;
        final String key;

        FtcAnglesAccess(Class<?> c) {
            key = "Kinetic.aprilTags: " + c.getName();
            yaw = publicNumberField(c, new String[]{"yaw"});
            pitch = publicNumberField(c, new String[]{"pitch"});
            roll = publicNumberField(c, new String[]{"roll"});
        }
    }

    /** {@code AprilTagClusterMetadata}: public {@code name} and {@code shortName}. */
    private static final class ClusterNameAccess {
        final Field name, shortName;
        final String key;

        ClusterNameAccess(Class<?> c) {
            key = "Kinetic.aprilTags: " + c.getName();
            name = publicField(c, "name");
            shortName = publicField(c, "shortName");
        }
    }

    private static final ConcurrentHashMap<Class<?>, RawPoseAccess> RAW_POSES = new ConcurrentHashMap<Class<?>, RawPoseAccess>();
    private static final ConcurrentHashMap<Class<?>, FtcAnglesAccess> FTC_ANGLES = new ConcurrentHashMap<Class<?>, FtcAnglesAccess>();
    private static final ConcurrentHashMap<Class<?>, ClusterNameAccess> CLUSTER_NAMES = new ConcurrentHashMap<Class<?>, ClusterNameAccess>();

    /** The id {@code det/id} carries for a detection without one (an SDK 12 cluster detection). */
    static final int NO_DETECTION_ID = -1;

    /**
     * Stages one detection on {@code kv}: the {@code rawPose} translation in inches ({@code inPer} inches per
     * {@code distanceUnit}), the {@code ftcPose} angles in degrees ({@code angScale} degrees per reported unit), the
     * decision margin (NaN for a cluster), and, when {@code usablePose} is not null, that detection's robot pose.
     */
    private static void stageDetection(KineticVision kv, Object d, DetectionAccess da, Object fp, double id,
            double inPer, double angScale, Object usablePose) {
        double x = Double.NaN, y = Double.NaN, z = Double.NaN;
        Object raw = Reflect.get(d, da.rawPose, da.key);
        if (raw != null) {
            Class<?> rc = raw.getClass();
            RawPoseAccess ra = RAW_POSES.get(rc);
            if (ra == null) {
                ra = new RawPoseAccess(rc);
                RAW_POSES.putIfAbsent(rc, ra);
            }
            x = Reflect.getDouble(raw, ra.x, ra.key) * inPer;
            y = Reflect.getDouble(raw, ra.y, ra.key) * inPer;
            z = Reflect.getDouble(raw, ra.z, ra.key) * inPer;
        }
        double yaw = Double.NaN, pitch = Double.NaN, roll = Double.NaN;
        if (fp != null) {
            Class<?> fc = fp.getClass();
            FtcAnglesAccess aa = FTC_ANGLES.get(fc);
            if (aa == null) {
                aa = new FtcAnglesAccess(fc);
                FTC_ANGLES.putIfAbsent(fc, aa);
            }
            yaw = Reflect.getDouble(fp, aa.yaw, aa.key) * angScale;
            pitch = Reflect.getDouble(fp, aa.pitch, aa.key) * angScale;
            roll = Reflect.getDouble(fp, aa.roll, aa.key) * angScale;
        }
        double margin = da.cluster || da.margin == null ? Double.NaN : Reflect.getDouble(d, da.margin, da.key);
        kv.detection(Double.isNaN(id) ? NO_DETECTION_ID : (int) id, x, y, z, yaw, pitch, roll, margin);
        if (usablePose != null) {
            P3 p3 = P3S.get()[0];
            if (readPose3d(usablePose, p3, 1.0) && !Double.isNaN(p3.yawDeg)) {
                kv.detectionRobotPose(p3.x, p3.y, p3.yawDeg);
            }
        }
    }

    /** A cluster's {@code name}, else its {@code shortName}, else empty (no metadata or neither field). */
    private static String clusterName(Object meta) {
        if (meta == null) return "";
        Class<?> c = meta.getClass();
        ClusterNameAccess a = CLUSTER_NAMES.get(c);
        if (a == null) {
            a = new ClusterNameAccess(c);
            CLUSTER_NAMES.putIfAbsent(c, a);
        }
        Object n = Reflect.get(meta, a.name, a.key);
        if (!(n instanceof String) || ((String) n).isEmpty()) n = Reflect.get(meta, a.shortName, a.key);
        return n instanceof String ? (String) n : "";
    }
}
