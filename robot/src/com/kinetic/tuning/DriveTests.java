// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import com.kinetic.core.GamepadSource;
import com.kinetic.core.Json;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;

/**
 * The drive side of the tuning engine: builds one {@link TestProcedure} per drive test
 * kind over a {@link DriveIO}, and answers the drive {@code testApply}, {@code testRead}, and {@code testRebuild}
 * commands through {@link TargetAccess} and {@link FollowerBridge}. The runner ({@code KineticTestRunner}) owns the
 * guards that are the same for every test (STOP, heartbeat, hold-to-run, its own time cap, and the {@code PowerGuard});
 * the procedures here add the drive guards (time caps on every phase, geofence, overrun and drift, NaN readings, and the
 * power cap) and never wait on a condition that may never come. Fitting happens in the app; the robot only drives,
 * guards, and streams. Internal: not a team API. Java 8, no lambdas.
 *
 * <p>Families (package-private): {@code DriveSetupTests} (IMU, DIRECTIONS, PUSH_FORWARD, PUSH_LATERAL, SPIN_OFFSETS,
 * OTOS, ODOMETRY_CHECK, LOCALIZATION, and OCTOQUAD), {@code DriveRampTests} (RAMP_FORWARD, RAMP_LATERAL,
 * RAMP_ANGULAR), {@code DriveCoastTests} (VMAX, DECEL, HEADING_BRAKE, HEADING_ID, BRAKE, TRANSLATIONAL_ID),
 * {@code DriveFfCheck} (FF_CHECK), {@code DriveFollowTests} and {@code DriveTeamFollowTests} (FEEDBACK, VALIDATE), and
 * {@code DriveLoopTests} (PREDICTIVE_BRAKE, PIDF_LOOP, and CENTRIPETAL, for Pedro Pathing 2.x).
 *
 * <p><b>Motor order.</b> Mecanum: {@code fl, fr, bl, br} (the {@code KineticMecanum} order). Tank: the left side's
 * motors (or groups) first, then the right side's, half and half. A positive power drives that wheel forward.
 * Directions: x forward, y left, heading counter-clockwise positive.
 */
public final class DriveTests {
    /**
     * Test kinds this robot runs (protocol.ts {@code DriveTestKind}): the shared kinds, then the Pedro 2.x
     * kinds, then the OctoQuad calibration.
     */
    public static final List<String> KINDS = Collections.unmodifiableList(Arrays.asList(
            "IMU", "DIRECTIONS", "PUSH_FORWARD", "PUSH_LATERAL", "SPIN_OFFSETS", "OTOS",
            "RAMP_FORWARD", "RAMP_LATERAL", "RAMP_ANGULAR",
            "VMAX", "DECEL", "HEADING_BRAKE", "HEADING_ID", "BRAKE", "TRANSLATIONAL_ID",
            "FF_CHECK", "FEEDBACK", "ODOMETRY_CHECK", "LOCALIZATION", "VALIDATE",
            "PREDICTIVE_BRAKE", "PIDF_LOOP", "CENTRIPETAL", "OCTOQUAD"));
    /** Reserved names (a later phase): refused with a message. None today. */
    public static final List<String> RESERVED = Collections.unmodifiableList(Arrays.<String>asList());

    private final DriveIO io;
    private final GamepadSource gamepad;
    private DriveProc active;
    private Object follower;

    /** Tests over {@code io} with no gamepad (LOCALIZATION and the FF_CHECK reposition then refuse). */
    public DriveTests(DriveIO io) {
        this(io, null);
    }

    /** Tests over {@code io}; {@code gamepad} (gamepad1, may be null) drives LOCALIZATION and the FF_CHECK reposition. */
    public DriveTests(DriveIO io, GamepadSource gamepad) {
        if (io == null) throw new IllegalArgumentException("DriveTests needs a DriveIO");
        this.io = io;
        this.gamepad = gamepad;
    }

    public DriveIO io() {
        return io;
    }

    /** True for a kind this robot runs. */
    public static boolean isKind(String kind) {
        return kind != null && KINDS.contains(kind);
    }

    /** True while a procedure this object built is started and not finished or stopped. */
    public synchronized boolean busy() {
        return active != null && active.isActive();
    }

    /** The team follower or drive from the last {@link #rebuild}, or null. */
    public synchronized Object follower() {
        return follower;
    }

    /**
     * A new procedure for {@code kind}. Throws with a readable message for an unknown or reserved kind, or while
     * another drive test is still running.
     */
    synchronized TestProcedure create(String kind) throws Exception {
        if (kind == null || kind.length() == 0) throw new IllegalArgumentException("No drive test was named.");
        if (busy()) throw new IllegalStateException("A drive test is already running: stop it first.");
        DriveProc p;
        if ("IMU".equals(kind)) p = new DriveSetupTests.Imu(this);
        else if ("DIRECTIONS".equals(kind)) p = new DriveSetupTests.Directions(this);
        else if ("PUSH_FORWARD".equals(kind)) p = new DriveSetupTests.Push(this, kind, false);
        else if ("PUSH_LATERAL".equals(kind)) p = new DriveSetupTests.Push(this, kind, true);
        else if ("SPIN_OFFSETS".equals(kind)) p = new DriveSetupTests.SpinOffsets(this);
        else if ("OTOS".equals(kind)) p = new DriveSetupTests.Otos(this);
        else if ("ODOMETRY_CHECK".equals(kind)) p = new DriveSetupTests.OdometryCheck(this);
        else if ("LOCALIZATION".equals(kind)) p = new DriveSetupTests.Localization(this);
        else if ("OCTOQUAD".equals(kind)) p = new DriveSetupTests.OctoQuadPods(this);
        else if ("RAMP_FORWARD".equals(kind)) p = new DriveRampTests.Ramp(this, kind, DriveRampTests.FORWARD);
        else if ("RAMP_LATERAL".equals(kind)) p = new DriveRampTests.Ramp(this, kind, DriveRampTests.LATERAL);
        else if ("RAMP_ANGULAR".equals(kind)) p = new DriveRampTests.Ramp(this, kind, DriveRampTests.ANGULAR);
        else if ("VMAX".equals(kind)) p = new DriveCoastTests.Vmax(this);
        else if ("DECEL".equals(kind)) p = new DriveCoastTests.Decel(this);
        else if ("HEADING_BRAKE".equals(kind)) p = new DriveCoastTests.HeadingBrake(this);
        else if ("HEADING_ID".equals(kind)) p = new DriveCoastTests.HeadingId(this);
        else if ("BRAKE".equals(kind)) p = new DriveCoastTests.Brake(this);
        else if ("TRANSLATIONAL_ID".equals(kind)) p = new DriveCoastTests.TranslationalId(this);
        else if ("FF_CHECK".equals(kind)) p = new DriveFfCheck(this);
        else if ("FEEDBACK".equals(kind)) p = new DriveFollowTests.ByFollower(this, kind); // params.follower picks
        else if ("VALIDATE".equals(kind)) p = new DriveFollowTests.ByFollower(this, kind); // kinetic or the team's
        else if ("PREDICTIVE_BRAKE".equals(kind)) p = new DriveLoopTests.PredictiveBrake(this);
        else if ("PIDF_LOOP".equals(kind)) p = new DriveLoopTests.PidfLoop(this);
        else if ("CENTRIPETAL".equals(kind)) p = new DriveLoopTests.Centripetal(this);
        else if (RESERVED.contains(kind)) {
            throw new IllegalArgumentException(kind + " is not built into this version of Kinetic yet: update Kinetic "
                    + "on the robot when a version with it is out.");
        } else {
            throw new IllegalArgumentException("\"" + kind + "\" is not a drive test.");
        }
        active = p;
        return p;
    }

    /**
     * {@code testApply}: sets one target-map value live and reads it back. {@code target} is
     * {@code {id, path, kind, applies, valid: {min, max}}}. Returns {@code {target, before, after, readBack, applies,
     * error}}. Refused (error set, nothing changed) while a drive test runs. Never throws.
     */
    public Map<String, Object> apply(Map<String, Object> target, Object value) {
        Map<String, Object> t = target == null ? Collections.<String, Object>emptyMap() : target;
        String path = Json.str(t, "path");
        String kind = Json.str(t, "kind");
        if (busy()) {
            return answer(t, null, null, null, applies(t, kind), "Stop the running test before applying a value.");
        }
        double[][] valid = valid(t.get("valid"));
        TargetAccess.Result r = TargetAccess.apply(path, kind, value, valid[0], valid[1]);
        return answer(t, r.before, r.after, r.readBack, applies(t, r.applies), r.error);
    }

    /** {@code testRead}: reads one target-map value ({@code before = after = readBack}). Never throws. */
    public Map<String, Object> read(Map<String, Object> target) {
        Map<String, Object> t = target == null ? Collections.<String, Object>emptyMap() : target;
        TargetAccess.Result r = TargetAccess.read(Json.str(t, "path"), Json.str(t, "kind"));
        return answer(t, r.readBack, r.readBack, r.readBack, applies(t, r.applies), r.error);
    }

    /**
     * {@code testRebuild}: builds the team's follower or drive again with {@link FollowerBridge#create} so values
     * marked {@code rebuild} take effect, and binds it as the {@code follower} root for {@link TargetAccess} setters.
     * Returns {@code {factory, ok, className, error}}. Refused while a test runs. Never throws.
     */
    public Map<String, Object> rebuild(String factory, Object hardwareMap) {
        if (busy()) {
            return Json.obj("factory", factory, "ok", false, "className", null, "error",
                    "Stop the running test before rebuilding the drive.");
        }
        String[] err = new String[1];
        Object made = FollowerBridge.create(factory, hardwareMap, err);
        if (made == null) {
            return Json.obj("factory", factory, "ok", false, "className", null, "error", err[0]);
        }
        synchronized (this) {
            follower = made;
        }
        TargetAccess.bindRoot(TargetAccess.FOLLOWER_ROOT, made);
        return Json.obj("factory", factory, "ok", true, "className", made.getClass().getName(), "error", null);
    }

    /**
     * Stops the running drive test now: zeroes the drive motors directly (never only through a team follower) and
     * restores the test's motor and localizer settings. Never throws.
     */
    public void stopNow() {
        DriveProc p;
        synchronized (this) {
            p = active;
        }
        FollowerBridge.stopDirect(io);
        if (p != null) p.stopOutputs();
    }

    GamepadSource gamepad() {
        return gamepad;
    }

    private static String applies(Map<String, Object> t, String fallback) {
        String a = Json.str(t, "applies");
        if ("immediate".equals(a) || "nextInit".equals(a) || "rebuild".equals(a) || "deploy".equals(a)) return a;
        return fallback;
    }

    private static Map<String, Object> answer(Map<String, Object> target, Object before, Object after, Object readBack,
            String applies, String error) {
        return Json.obj("target", target, "before", before, "after", after, "readBack", readBack, "applies", applies,
                "error", error);
    }

    /** {@code valid: {min, max}} (numbers, or arrays per component) to {min[], max[]}; null = no bound. */
    @SuppressWarnings("unchecked")
    static double[][] valid(Object v) {
        double[][] out = new double[2][];
        if (!(v instanceof Map)) return out;
        Map<String, Object> m = (Map<String, Object>) v;
        out[0] = bounds(m.get("min"));
        out[1] = bounds(m.get("max"));
        return out;
    }

    private static double[] bounds(Object o) {
        if (o instanceof Number) return new double[]{((Number) o).doubleValue()};
        if (o instanceof List) {
            List<?> l = (List<?>) o;
            double[] d = new double[l.size()];
            for (int i = 0; i < d.length; i++) {
                Object e = l.get(i);
                d[i] = e instanceof Number ? ((Number) e).doubleValue() : Double.NaN;
            }
            return d;
        }
        return null;
    }

    // ------------------------------------------------------------------------------------------------ params

    @SuppressWarnings("unchecked")
    static Map<String, Object> obj(Map<String, Object> m, String k) {
        Object o = m == null ? null : m.get(k);
        return o instanceof Map ? (Map<String, Object>) o : Collections.<String, Object>emptyMap();
    }

    static double num(Map<String, Object> m, String k, double def) {
        Object o = m == null ? null : m.get(k);
        if (!(o instanceof Number)) return def;
        double d = ((Number) o).doubleValue();
        return Double.isNaN(d) || Double.isInfinite(d) ? def : d;
    }

    static boolean bool(Map<String, Object> m, String k, boolean def) {
        Object o = m == null ? null : m.get(k);
        return o instanceof Boolean ? (Boolean) o : def;
    }

    static String str(Map<String, Object> m, String k, String def) {
        Object o = m == null ? null : m.get(k);
        return o instanceof String ? (String) o : def;
    }

    /** A list of finite numbers, or {@code def} when absent; throws with a message for a bad entry. */
    static double[] nums(Map<String, Object> m, String k, double[] def) {
        Object o = m == null ? null : m.get(k);
        if (!(o instanceof List)) return def;
        List<?> l = (List<?>) o;
        if (l.isEmpty()) return def;
        double[] d = new double[l.size()];
        for (int i = 0; i < d.length; i++) {
            Object e = l.get(i);
            double v = e instanceof Number ? ((Number) e).doubleValue() : Double.NaN;
            if (Double.isNaN(v) || Double.isInfinite(v)) {
                throw new IllegalArgumentException(k + " must be a list of numbers.");
            }
            d[i] = v;
        }
        return d;
    }

    /** Tank when {@code params.motors} has {@code left}/{@code right}; else mecanum when the IO has 4 motors. */
    static boolean isTank(Map<String, Object> params, int motorCount) {
        Map<String, Object> motors = obj(params, "motors");
        if (motors.containsKey("left") || motors.containsKey("right")) return true;
        if (motors.containsKey("fl") || motors.containsKey("fr")) return false;
        return motorCount != 4;
    }

    static boolean finite(double v) {
        return !Double.isNaN(v) && !Double.isInfinite(v);
    }

    /** Angle wrapped to (-pi, pi]. */
    static double wrap(double a) {
        if (!finite(a)) return a;
        double r = a % (2 * Math.PI);
        if (r > Math.PI) r -= 2 * Math.PI;
        if (r <= -Math.PI) r += 2 * Math.PI;
        return r;
    }

    /** Whole inches or degrees for a message. */
    static String round(double v) {
        return finite(v) ? String.valueOf(Math.round(v)) : "?";
    }
}
