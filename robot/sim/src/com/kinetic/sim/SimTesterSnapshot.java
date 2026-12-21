package com.kinetic.sim;

import com.kinetic.Kinetic;
import com.kinetic.core.TesterSnapshot;
import com.kinetic.sim.physics.SimMotor;

/**
 * The simulator's Device Tester settings snapshot (MECHANISM-TOOLS-SPEC T25, item 11 S47), the mirror of
 * {@code KineticDeviceTester}'s {@code snapshot}: the request is checked on the server thread with the robot's text,
 * then the sim thread reads the device and publishes {@code Tester/Snapshot/<name>} once through the library's
 * {@link TesterSnapshot} (one JSON builder with the robot). Competition mode drops a queued request (R704).
 *
 * <p>What the simulator reports: a motor's run mode, direction, and zero-power behavior (a mechanism port's simulated
 * motor when there is one; otherwise the simulated motor's defaults, with RUN_USING_ENCODER while the tester holds a
 * velocity); a servo's or continuous servo's direction (FORWARD: the simulator does not model a reversed servo) and its
 * simulated PWM range when its port supports one. The simulator has no PIDF or position tolerance, so they are left
 * out. Reads only: no motor or servo moves.
 */
final class SimTesterSnapshot {
    private SimTesterSnapshot() {
    }

    /** True for the hwSet prop that asks for a snapshot. */
    static boolean handles(String prop) {
        return TesterSnapshot.PROP.equals(prop);
    }

    /** snapshot on the server thread: refused with the robot's text unless the device is a motor or a servo. */
    static String command(final KineticSim s, final String name) {
        if (type(s, name) == null) {
            throw new IllegalArgumentException("No motor, servo, or continuous servo named '" + name
                    + "' in the active configuration");
        }
        s.commands.add(new Runnable() {
            @Override
            public void run() {
                if (s.core.off()) return; // competition mode drops queued device commands (R704)
                publish(s, name);
            }
        });
        return TesterSnapshot.accepted(name);
    }

    /** The DeviceInfo type of a device the Device Tester drives, or null for any other name. */
    static String type(KineticSim s, String name) {
        if (name == null) return null;
        if (s.motors.containsKey(name)) return "DcMotor";
        if (s.crServos.containsKey(name)) return "CRServo";
        if (s.servos.containsKey(name)) return "Servo";
        return null;
    }

    /** The JSON of one device's simulated settings, read at sim time {@code t} (ms); null for an unknown device. */
    static String json(KineticSim s, String name, long t) {
        String type = type(s, name);
        if (type == null) return null;
        TesterSnapshot snap = new TesterSnapshot(name, type, t);
        if ("DcMotor".equals(type)) {
            SimMotor m = s.mechRig == null ? null : s.mechRig.snapshotPort(name); // --- m3-snap ---
            if (m != null) {
                snap.mode(m.mode().name()).direction(m.direction().name()).zeroPower(m.zeroPowerBehavior().name());
            } else {
                double[] c = s.testerCmds.get(name);
                boolean velocity = c != null && c[0] == KineticSim.P_VELOCITY;
                // the simulated motor's defaults (SimMotor): RUN_WITHOUT_ENCODER, FORWARD, BRAKE
                snap.mode(velocity ? "RUN_USING_ENCODER" : "RUN_WITHOUT_ENCODER").direction("FORWARD").zeroPower("BRAKE");
            }
        } else {
            snap.direction("FORWARD");
            if (s.testerPwmCapable(name)) {
                double[] p = s.pwmOf(name);
                snap.pwm(p[0], p[1]);
            }
        }
        return snap.json();
    }

    /** Sim thread: publishes the snapshot once and sets the tester's last line. */
    static void publish(KineticSim s, String name) {
        String json = json(s, name, Math.round(s.simTime * 1000));
        if (json == null) return;
        Kinetic.put(TesterSnapshot.topic(name), json);
        s.testerLast = TesterSnapshot.published(name);
    }
}
