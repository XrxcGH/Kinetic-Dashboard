// SPDX-License-Identifier: Apache-2.0
package com.kinetic;

/**
 * Drivetrain readouts for the app's Mecanum widget and Driver page. Get one with {@link Kinetic#drive(String)}; stage
 * values each loop, then {@link #send()}:
 *
 * <pre>
 *   KineticDrive drive = Kinetic.drive("Drive");
 *   // every loop:
 *   drive.wheels(fl.getPower(), fr.getPower(), bl.getPower(), br.getPower())
 *        .wheelVelocities(fl.getVelocity(), fr.getVelocity(), bl.getVelocity(), br.getVelocity())
 *        .command(forward, strafe, turn).send();
 * </pre>
 *
 * <p>Leaves under "&lt;name&gt;/": {@code frontLeft/power}, {@code frontRight/power}, {@code backLeft/power},
 * {@code backRight/power} (role wheelPower, {@code meta.wheel} fl, fr, bl, br), or {@code left/power} and
 * {@code right/power} for a tank drive (l, r); the same with {@code /velocity} (role wheelVelocity, units from
 * {@link #velocityUnits(String)}, default ticks/s); {@code Chassis} = [vx, vy, omega] measured robot-relative speeds (role
 * chassisSpeeds, in/s and rad/s, converted from {@link #inMeters()} and {@link #degrees()}); {@code Command} = [forward,
 * strafe, turn] commanded powers (role chassisCommand). Every leaf has {@code meta.group = name}.
 *
 * <p>One instance per name, used from one thread. No allocation per loop when values are unchanged. Never throws; a
 * no-op in competition mode.
 */
public final class KineticDrive {
    private static final String[] MECANUM = {"frontLeft", "frontRight", "backLeft", "backRight"};
    private static final String[] MECANUM_IDS = {"fl", "fr", "bl", "br"};
    private static final String[] TANK = {"left", "right"};
    private static final String[] TANK_IDS = {"l", "r"};

    private final String name;
    private final KineticTopic[] mecPower = new KineticTopic[4], mecVel = new KineticTopic[4];
    private final KineticTopic[] tankPower = new KineticTopic[2], tankVel = new KineticTopic[2];
    private KineticTopic chassisT, commandT;
    private String velocityUnits = "ticks/s";
    private double lin = 1, ang = 1;

    private final double[] power = new double[4], vel = new double[4];
    private int powerN, velN; // 0 = not set, 2 = tank, 4 = mecanum
    private double cvx, cvy, cw, cf, cs, ct;
    private boolean hasChassis, hasCommand;

    KineticDrive(String name) {
        this.name = name;
    }

    /** The name given to {@link Kinetic#drive(String)}. */
    public String name() {
        return name;
    }

    /** Units of the wheel velocities (default "ticks/s"). */
    public KineticDrive velocityUnits(String units) {
        velocityUnits = units;
        for (KineticTopic h : mecVel) if (h != null) h.units(units);
        for (KineticTopic h : tankVel) if (h != null) h.units(units);
        return this;
    }

    /** Linear chassis speeds you pass are in m/s. */
    public KineticDrive inMeters() {
        lin = Kinetic.Units.IN_PER_M;
        return this;
    }

    /** Linear chassis speeds you pass are in in/s (the default). */
    public KineticDrive inInches() {
        lin = 1;
        return this;
    }

    /** The chassis turn rate you pass is in deg/s. */
    public KineticDrive degrees() {
        ang = Math.PI / 180.0;
        return this;
    }

    /** The chassis turn rate you pass is in rad/s (the default). */
    public KineticDrive radians() {
        ang = 1;
        return this;
    }

    /** Mecanum or X-drive wheel powers. */
    public KineticDrive wheels(double fl, double fr, double bl, double br) {
        power[0] = fl;
        power[1] = fr;
        power[2] = bl;
        power[3] = br;
        powerN = 4;
        return this;
    }

    /** Tank (two-sided) wheel powers. */
    public KineticDrive wheels(double left, double right) {
        power[0] = left;
        power[1] = right;
        powerN = 2;
        return this;
    }

    /** Mecanum wheel velocities (in {@link #velocityUnits(String)}). */
    public KineticDrive wheelVelocities(double fl, double fr, double bl, double br) {
        vel[0] = fl;
        vel[1] = fr;
        vel[2] = bl;
        vel[3] = br;
        velN = 4;
        return this;
    }

    /** Tank wheel velocities. */
    public KineticDrive wheelVelocities(double left, double right) {
        vel[0] = left;
        vel[1] = right;
        velN = 2;
        return this;
    }

    /** Measured robot-relative chassis speeds: vx forward, vy left, omega counter-clockwise. */
    public KineticDrive chassis(double vx, double vy, double omega) {
        cvx = vx * lin;
        cvy = vy * lin;
        cw = omega * ang;
        hasChassis = true;
        return this;
    }

    /** Commanded chassis powers (forward, strafe, turn; -1..1). */
    public KineticDrive command(double forward, double strafe, double turn) {
        cf = forward;
        cs = strafe;
        ct = turn;
        hasCommand = true;
        return this;
    }

    private KineticTopic wheel(KineticTopic[] cache, int i, String[] leaves, String[] ids, String prop, String role,
            String units) {
        KineticTopic h = cache[i];
        if (h == null) {
            h = Kinetic.topic(name + "/" + leaves[i] + "/" + prop).role(role).group(name).units(units)
                    .meta(KineticRoles.META_WHEEL, ids[i]);
            cache[i] = h;
        }
        return h;
    }

    /** Publishes what was set since the last send, then forgets it. */
    public void send() {
        int pn = powerN, vn = velN;
        boolean ch = hasChassis, cm = hasCommand;
        powerN = 0;
        velN = 0;
        hasChassis = false;
        hasCommand = false;
        if (name == null || Kinetic.off()) return;
        try {
            for (int i = 0; i < pn; i++) {
                if (pn == 4) wheel(mecPower, i, MECANUM, MECANUM_IDS, "power", KineticRoles.WHEEL_POWER, "power").put(power[i]);
                else wheel(tankPower, i, TANK, TANK_IDS, "power", KineticRoles.WHEEL_POWER, "power").put(power[i]);
            }
            for (int i = 0; i < vn; i++) {
                if (vn == 4) {
                    wheel(mecVel, i, MECANUM, MECANUM_IDS, "velocity", KineticRoles.WHEEL_VELOCITY, velocityUnits).put(vel[i]);
                } else {
                    wheel(tankVel, i, TANK, TANK_IDS, "velocity", KineticRoles.WHEEL_VELOCITY, velocityUnits).put(vel[i]);
                }
            }
            if (ch) {
                if (chassisT == null) {
                    chassisT = Kinetic.topic(name + "/Chassis").role(KineticRoles.CHASSIS_SPEEDS).group(name)
                            .units("in/s, in/s, rad/s").meta(KineticRoles.META_RELATIVE, "robot");
                }
                chassisT.putVector(cvx, cvy, cw);
            }
            if (cm) {
                if (commandT == null) {
                    commandT = Kinetic.topic(name + "/Command").role(KineticRoles.CHASSIS_COMMAND).group(name)
                            .units("power").meta(KineticRoles.META_RELATIVE, "robot");
                }
                commandT.putVector(cf, cs, ct);
            }
        } catch (Throwable t) {
            Kinetic.failOnce("drive.send", name, t);
        }
    }

    @Override
    public String toString() {
        return "KineticDrive(" + name + ")";
    }
}
