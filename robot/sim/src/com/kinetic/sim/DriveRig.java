// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.core.GamepadSnapshot;
import com.kinetic.core.GamepadSource;
import com.kinetic.core.HubReader;
import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;
import com.kinetic.core.PowerGuard;
import com.kinetic.core.SimHandler;
import com.kinetic.core.TestHandler;
import com.kinetic.sim.physics.DrivePlant;
import com.kinetic.sim.physics.MotorModel;
import com.kinetic.sim.physics.SimFaults;
import com.kinetic.tuning.KineticTestRunner;
import com.kinetic.tuning.TargetAccess;

import java.lang.reflect.Field;
import java.lang.reflect.InvocationHandler;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.util.Map;

/**
 * {@code --profile drive}: a generic mecanum robot on {@link DrivePlant} (known true values, no team names) behind
 * {@link SimDriveIO}, the Drive Tuning engine
 * ({@code KineticTestRunner.forDrive}, the same as the robot's "Kinetic Drive Tuning" OpMode), the drive and power
 * {@link SimFaults} (the {@code simFault} command), and the compiled fake team classes for {@code testRebuild}
 * ({@code com.kinetic.sim.fakes}, when the run-sim scripts compiled them).
 *
 * <p>It is the {@link TestHandler} the simulator registers while "Kinetic Drive Tuning" is in INIT or running (one
 * fresh runner per INIT, as on a robot), with the simulated hubs as the power guard's {@link HubReader}. Hand tests
 * (PUSH_FORWARD, PUSH_LATERAL, a hand SPIN_OFFSETS, and the OTOS hand runs) need someone to move the robot: gamepad
 * 1's sticks push it (left stick moves, right stick turns), and with {@link #AUTO_PUSH} on (the default) a scripted
 * push does it when the sticks are idle. Thread use: {@link #handle} on the server thread, {@link #step} on the sim
 * thread (the runner locks itself).
 */
public final class DriveRig implements TestHandler {
    /** Toggle (drive profile only): scripted hand pushes for the hand tests when gamepad 1 is idle. */
    public static final String AUTO_PUSH = "Sim/Drive/Auto push";
    /** The fake HardwareMap the fake team factories take (compiled from robot/sim/test by the run-sim scripts). */
    static final String FAKE_HARDWARE_MAP = "com.kinetic.sim.fakes.HardwareMap";
    /** Hand speeds from gamepad 1 at full stick (in/s and rad/s). */
    static final double HAND_IN_PER_S = 30, HAND_RAD_PER_S = 3;

    public final DrivePlant plant;
    public final SimDriveIO io;
    public final SimFaults faults;
    private final HubReader hubs;
    private final GamepadSource pad;
    private final Object hardwareMap;
    private volatile KineticTestRunner runner;
    private volatile Sink sink;
    /** The runner's last prompt, for the Driver Station line. */
    final SimSoloPads.Prompt soloPrompt = new SimSoloPads.Prompt();
    private volatile String startedTest;
    private volatile Map<String, Object> startedParams;
    private volatile boolean autoPush = true;
    // hand script (sim thread only)
    private String scriptTest;
    private double scriptT0;
    private boolean padTookOver;
    private final double[] padBuf = new double[GamepadSnapshot.LENGTH];

    /**
     * A rig over {@code truth}; {@code motor} (null: the catalog fallback), {@code hubs} and {@code pad} may be null.
     */
    public DriveRig(DrivePlant.Truth truth, MotorModel motor, long seed, HubReader hubs, GamepadSource pad) {
        faults = new SimFaults();
        plant = new DrivePlant(truth, motor, faults, seed);
        io = new SimDriveIO(plant);
        this.hubs = hubs;
        this.pad = pad;
        hardwareMap = fakeHardwareMap();
        newRunner();
    }

    /** An instance of the fake HardwareMap when the fakes were compiled in, else null (factories then get null). */
    static Object fakeHardwareMap() {
        try {
            return Class.forName(FAKE_HARDWARE_MAP).getDeclaredConstructor().newInstance();
        } catch (Throwable e) {
            return null;
        }
    }

    public Object hardwareMap() {
        return hardwareMap;
    }

    /** A fresh runner (each INIT of "Kinetic Drive Tuning"), attached to the current sink. */
    public KineticTestRunner newRunner() {
        KineticTestRunner old = runner;
        if (old != null) old.stopNow("The Kinetic Drive Tuning OpMode started again.");
        KineticTestRunner r = KineticTestRunner.forDrive(io, pad, KineticCore.DRIVE_TUNING_OPMODE, hubs, hardwareMap);
        r.attach(sink);
        runner = r;
        return r;
    }

    public KineticTestRunner runner() {
        return runner;
    }

    /** The Driver Station line of "Kinetic Drive Tuning", like the robot's OpMode (KineticDriveTuning.showLine). */
    String telemetryLine(boolean started) {
        KineticTestRunner r = runner;
        String test = r == null ? null : r.runningTest();
        PowerGuard.Trip fault = r == null ? null : r.fault();
        if (test != null) return "Running " + test + ". To stop it, press STOP in Kinetic or on the Driver Station.";
        if (fault != null) return "Stopped by a fault: " + fault.message;
        return "Ready (" + (started ? "running" : "INIT") + "): start a test on Kinetic's Drive Tuning page ("
                + io.motorCount() + (plant.truth().tank ? " tank" : " mecanum") + " motors, localizer "
                + plant.localizerKind() + ", IMU)."; // the simulated drive always has an IMU
    }

    /** The {@code simFault} handler: drive and power flags (and the mechanism ones, which the drive ignores). */
    public SimHandler simHandler() {
        return faults.handler();
    }

    /** True while the {@code brownout} simulator fault is on. */
    public boolean brownout() {
        return faults.isOn(SimFaults.BROWNOUT);
    }

    public void setAutoPush(boolean on) {
        autoPush = on;
    }

    /** One sim step: the hands, the plant ({@code dt} s), then the runner when {@code tuning}. Never throws. */
    public void step(double dt, boolean tuning) {
        try {
            hands();
            plant.advance(dt);
            KineticTestRunner r = runner;
            if (tuning && r != null) r.step();
        } catch (Throwable e) {
            // a broken step must not stop the simulator; the runner zeroes its outputs on its own errors
        }
    }

    // ---- TestHandler (delegates to the current runner)

    @Override
    public String targetKind() {
        return KIND_DRIVE;
    }

    @Override
    public String opModeName() {
        return KineticCore.DRIVE_TUNING_OPMODE;
    }

    @Override
    public HubReader hubReader() {
        return hubs;
    }

    @Override
    public boolean running() {
        KineticTestRunner r = runner;
        return r != null && r.running();
    }

    @Override
    public void attach(Sink s) {
        sink = soloPrompt.wrap(s); // the prompt line reads what the runner sends
        KineticTestRunner r = runner;
        if (r != null) r.attach(sink);
    }

    @Override
    public Object handle(String type, Map<String, Object> msg) throws Exception {
        KineticTestRunner r = runner;
        if (r == null) throw new IllegalStateException("The drive tests are not ready yet.");
        if ("testRebuild".equals(type)) TargetAccess.clearCache(); // the fakes' fields are read again
        Object out = r.handle(type, msg);
        if ("testRebuild".equals(type)) linkFakes();
        if ("testStart".equals(type) && msg != null) {
            Object p = msg.get("params");
            @SuppressWarnings("unchecked")
            Map<String, Object> params = p instanceof Map ? (Map<String, Object>) p : null;
            startedParams = params;
            startedTest = Json.str(msg, "test");
        }
        return out;
    }

    @Override
    public void stopNow(String reason) {
        KineticTestRunner r = runner;
        if (r != null) r.stopNow(reason);
        plant.releaseHand();
    }

    /**
     * Binds the static link of each compiled fake follower (the Pedro 2.x fake Follower.link, and DriveLink.io, which
     * the Pedro 3 path follower and the rr1 drive read) to this rig's drive IO. The Link interfaces live in
     * robot/sim/test, so the simulator reaches them only by name, through a proxy; nothing happens when the fakes are
     * not compiled in. The fake HardwareMap has no motors, so without this the fake followers would read no pose and
     * drive nothing.
     */
    private void linkFakes() {
        final SimDriveIO drive = io;
        String[][] links = {{"com.kinetic.sim.fakes.pedro2.Follower", "link"},
                {"com.kinetic.sim.fakes.DriveLink", "io"}};
        for (String[] link : links) {
            try {
                Field f = Class.forName(link[0]).getField(link[1]);
                Class<?> iface = f.getType();
                if (!iface.isInterface()) continue;
                f.set(null, Proxy.newProxyInstance(iface.getClassLoader(), new Class<?>[]{iface},
                        new InvocationHandler() {
                            @Override
                            public Object invoke(Object proxy, Method m, Object[] a)
                                    throws Throwable {
                                if (m.getDeclaringClass() == Object.class) {
                                    if ("equals".equals(m.getName())) return proxy == a[0];
                                    if ("hashCode".equals(m.getName())) return System.identityHashCode(proxy);
                                    return "simulated drive link";
                                }
                                try {
                                    return SimDriveIO.class.getMethod(m.getName(), m.getParameterTypes())
                                            .invoke(drive, a);
                                } catch (InvocationTargetException e) {
                                    throw e.getCause() == null ? e : e.getCause();
                                }
                            }
                        }));
            } catch (Throwable e) {
                // the fakes are not compiled in, or have no such link: nothing to bind
            }
        }
    }

    // ---- hands

    /** True for a test whose motors stay at zero while someone moves the robot. */
    static boolean handTest(String test, Map<String, Object> params) {
        if ("PUSH_FORWARD".equals(test) || "PUSH_LATERAL".equals(test)) return true;
        boolean hand = params != null && Boolean.TRUE.equals(params.get("hand"));
        if ("SPIN_OFFSETS".equals(test)) return hand;
        if ("OTOS".equals(test)) {
            Object mode = params == null ? null : params.get("mode");
            boolean angular = mode == null || "angular".equals(mode);
            return !angular || params == null || !Boolean.FALSE.equals(params.get("hand"));
        }
        return false;
    }

    /**
     * The scripted push for a hand test {@code s} seconds after it started: robot-frame {forward, left, omega}.
     * PUSH_FORWARD 48 in ahead and PUSH_LATERAL 48 in left over 3 s (the lane the app asks for); SPIN_OFFSETS half
     * a turn counter-clockwise over 3 s; OTOS angular {@code turns} turns (default 10) at 1.2 s each, the other
     * OTOS modes 48 in ahead over 3 s. Each starts after 0.3 s and is a smooth bump (zero speed at both ends); then
     * the robot is held still.
     */
    static void script(String test, Map<String, Object> params, double s, double[] out) {
        out[0] = out[1] = out[2] = 0;
        double t = s - 0.3;
        int axis = 0;
        double dist = 48, dur = 3;
        if ("PUSH_LATERAL".equals(test)) {
            axis = 1;
        } else if ("SPIN_OFFSETS".equals(test)) {
            axis = 2;
            dist = Math.PI;
        } else if ("OTOS".equals(test)) {
            Object mode = params == null ? null : params.get("mode");
            if (mode == null || "angular".equals(mode)) {
                Object n = params == null ? null : params.get("turns");
                double turns = n instanceof Number ? ((Number) n).doubleValue() : 10;
                axis = 2;
                dist = turns * 2 * Math.PI;
                dur = turns * 1.2;
            }
        }
        if (t <= 0 || t >= dur) return;
        out[axis] = dist / dur * (1 - Math.cos(2 * Math.PI * t / dur));
    }

    private final double[] handV = new double[3];

    private void hands() {
        KineticTestRunner r = runner;
        String test = r == null ? null : r.runningTest();
        Map<String, Object> params = startedParams;
        if (test == null || !test.equals(startedTest) || !handTest(test, params)) {
            scriptTest = null;
            plant.releaseHand();
            return;
        }
        if (!test.equals(scriptTest)) {
            scriptTest = test;
            scriptT0 = plant.time();
            padTookOver = false;
        }
        if (padSticks(handV)) padTookOver = true;
        else if (padTookOver || !autoPush) handV[0] = handV[1] = handV[2] = 0;
        else script(test, params, plant.time() - scriptT0, handV);
        plant.setHand(handV[0], handV[1], handV[2]);
    }

    /** Gamepad 1's sticks as hand speeds; false when there is no gamepad or the sticks are centered. */
    private boolean padSticks(double[] out) {
        if (pad == null) return false;
        try {
            if (pad.sample(1, padBuf) == null) return false;
        } catch (Throwable e) {
            return false;
        }
        double f = -padBuf[GamepadSnapshot.LEFT_STICK_Y], l = -padBuf[GamepadSnapshot.LEFT_STICK_X];
        double w = -padBuf[GamepadSnapshot.RIGHT_STICK_X];
        if (Math.abs(f) < 0.05 && Math.abs(l) < 0.05 && Math.abs(w) < 0.05) return false;
        out[0] = f * HAND_IN_PER_S;
        out[1] = l * HAND_IN_PER_S;
        out[2] = w * HAND_RAD_PER_S;
        return true;
    }
}
