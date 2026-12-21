// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.Kinetic;
import com.kinetic.core.DeviceInfo;
import com.kinetic.core.TesterWatch;

import java.util.ArrayList;
import java.util.List;

/**
 * The simulator's sensors for the Robot Check (DIAGNOSTICS-SPEC §5 and §4.11, item 11 S19): the sim Device Tester's
 * {@code watch} goes to the library's {@link TesterWatch} (the limit of 4, the 10 Hz gate, and the 2 s expiry: one
 * implementation with the robot), and this class reads the simulated sensors for it. Synthetic names only:
 * <ul>
 * <li>the demo robot's IMU ({@code imu}): yaw follows the simulated heading, and the yaw rate is its change per step;</li>
 * <li>a touch sensor ({@link #TOUCH}): pressed while the {@link #TOUCH_TOGGLE} toggle is on;</li>
 * <li>a distance sensor ({@link #DISTANCE}): reads the {@link #DISTANCE_NUMBER} number;</li>
 * <li>with {@code --profile mechanisms}, its lift's bottom switch (a digital channel) as well.</li>
 * </ul>
 * The two inputs are plain topics the app can change while the simulator runs. Reads only: no motor or servo moves.
 */
final class SimTesterSensors {
    /** The simulated touch sensor's configured name. */
    static final String TOUCH = "touchSensor";
    /** The simulated distance sensor's configured name. */
    static final String DISTANCE = "distanceSensor";
    /** The toggle that presses the simulated touch sensor. */
    static final String TOUCH_TOGGLE = "Sim/Sensor/touch";
    /** The number the simulated distance sensor reads, in mm. */
    static final String DISTANCE_NUMBER = "Sim/Sensor/distance mm";
    /** The distance reading at start, and the number's range, in mm. */
    static final double DISTANCE_DEFAULT_MM = 300, DISTANCE_MAX_MM = 2000;
    private static final String TOUCH_HELP = "Presses the simulated touch sensor \"" + TOUCH + "\" (the Robot Check's"
            + " switch test).";
    private static final String DISTANCE_HELP = "What the simulated distance sensor \"" + DISTANCE + "\" reads (the"
            + " Robot Check's distance test).";

    private final KineticSim sim;
    final TesterWatch watch = new TesterWatch();
    // sim thread: the inputs and the IMU, updated every step
    private volatile boolean touch;
    private volatile double distanceMm = DISTANCE_DEFAULT_MM;
    private volatile double yawDeg, rateDegPerSec;
    private double lastHeading = Double.NaN;
    private long lastMs;

    SimTesterSensors(KineticSim sim) {
        this.sim = sim;
        watch.reader(TesterWatch.KIND_IMU, new TesterWatch.Reader() {
            @Override
            public int read(Object device, double[] out) {
                out[TesterWatch.YAW] = yawDeg;
                out[TesterWatch.ANGULAR_VELOCITY] = rateDegPerSec;
                return 0;
            }
        });
        watch.reader(TesterWatch.KIND_DISTANCE, new TesterWatch.Reader() {
            @Override
            public int read(Object device, double[] out) {
                if (!DISTANCE.equals(device)) return 1 << TesterWatch.DISTANCE;
                out[TesterWatch.DISTANCE] = distanceMm;
                return 0;
            }
        });
        watch.reader(TesterWatch.KIND_SWITCH, new TesterWatch.Reader() {
            @Override
            public int read(Object device, double[] out) {
                boolean on;
                if (TOUCH.equals(device)) {
                    on = touch;
                } else if (KineticSim.MechanismRig.LIFT_DOWN.equals(device) && SimTesterSensors.this.sim.mechRig != null) {
                    on = SimTesterSensors.this.sim.mechRig.liftDown();
                } else {
                    return 1 << TesterWatch.STATE;
                }
                out[TesterWatch.STATE] = on ? 1 : 0;
                return 0;
            }
        });
    }

    /** The touch and distance sensors, added to the demo robot's configured devices. */
    static List<DeviceInfo> devices() {
        List<DeviceInfo> l = new ArrayList<DeviceInfo>();
        l.add(new DeviceInfo(TOUCH, "TouchSensor", "com.qualcomm.hardware.rev.RevTouchSensor",
                "Control Hub, digital port 1", 1));
        l.add(new DeviceInfo(DISTANCE, "DistanceSensor", "com.qualcomm.hardware.rev.Rev2mDistanceSensor",
                "Control Hub, I2C bus 2, address 0x29", null));
        return l;
    }

    /** The Robot Check kinds of a configured device type (0 for one it does not read). */
    static int kindsOf(String type) {
        if ("IMU".equals(type)) return TesterWatch.KIND_IMU;
        if ("DistanceSensor".equals(type)) return TesterWatch.KIND_DISTANCE;
        if ("TouchSensor".equals(type) || "DigitalChannel".equals(type)) return TesterWatch.KIND_SWITCH;
        return 0;
    }

    /**
     * The sim Device Tester's {@code watch} (server thread), with the robot's texts: value 0 ends it; value 1 keeps it
     * (a resend) or finds the sensor in {@code devices} (the active configuration) and starts it.
     */
    String watchCommand(String name, double value, long nowMs) {
        if (value != 0 && value != 1) throw new IllegalArgumentException(TesterWatch.badValue(value));
        if (value == 0) return watch.unwatch(name);
        if (watch.refresh(name, nowMs)) return "Watching " + name;
        DeviceInfo found = null;
        for (DeviceInfo d : sim.devices()) {
            if (d.name.equals(name)) {
                found = d;
                break;
            }
        }
        if (found == null) throw new IllegalArgumentException(TesterWatch.noSensor(name));
        // the device a reader gets is its name (the simulated values live here and in the rig)
        return watch.watch(name, kindsOf(found.type), name, nowMs);
    }

    /**
     * One sim step (sim thread): reads the two inputs (so they appear in the app), follows the heading, and, while the
     * Device Tester is in INIT or running and competition mode is off ({@code testerOn}), reads and publishes the watched
     * sensors; otherwise every watch ends. {@code heading} in radians (counterclockwise); {@code nowMs} the sim's clock
     * ({@code clockMs()}, the one the handler's resends use).
     */
    void step(boolean testerOn, double heading, long nowMs) {
        touch = Kinetic.topic(TOUCH_TOGGLE).description(TOUCH_HELP).toggle(false);
        distanceMm = Kinetic.topic(DISTANCE_NUMBER).description(DISTANCE_HELP).units("mm").min(0).max(DISTANCE_MAX_MM)
                .step(10).number(DISTANCE_DEFAULT_MM);
        stepWatches(testerOn, heading, nowMs);
    }

    /**
     * {@link #step} without the touch and distance inputs (the template profile has neither): follows the heading for
     * the IMU, and steps or ends the watches.
     */
    void stepWatches(boolean testerOn, double heading, long nowMs) {
        double deg = Math.toDegrees(KineticSim.wrap(heading));
        if (!Double.isNaN(lastHeading) && nowMs > lastMs) {
            rateDegPerSec = Math.toDegrees(KineticSim.wrap(heading - lastHeading)) * 1000.0 / (nowMs - lastMs);
        }
        lastHeading = heading;
        lastMs = nowMs;
        yawDeg = deg;
        if (!testerOn) {
            watch.clear();
            return;
        }
        watch.step(nowMs, sink);
    }

    /** Ends every watch (the Device Tester stopped). */
    void clear() {
        watch.clear();
    }

    private final TesterWatch.Sink sink = new TesterWatch.Sink() {
        @Override
        public void number(String topic, double value, String units) {
            if (units.isEmpty()) Kinetic.put(topic, value);
            else Kinetic.put(topic, value, units);
        }

        @Override
        public void state(String topic, boolean value) {
            Kinetic.put(topic, value);
        }

        @Override
        public void note(String name, String text) {
            sim.testerLast = name + ": " + text;
            sim.core.log("info", "tester", "Robot Check: " + name + ": " + text);
        }
    };
}
