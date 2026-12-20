package com.kinetic.desktop.physics;

import com.kinetic.desktop.hardware.SimHardware;
import com.kinetic.desktop.hardware.SimHardwareBuilder;
import com.kinetic.sim.physics.MotorModel;
import com.qualcomm.hardware.motors.GoBILDA5202Series;
import com.qualcomm.hardware.motors.RevRoboticsUltraPlanetaryHdHexMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;

/**
 * The physics tests' robot: a Control Hub with a two-motor lift (REV UltraPlanetary 20:1, clockwise), a turret on a
 * goBILDA motor (counterclockwise in FIRST's motor type), a spare motor with no mechanism, a servo, a continuous
 * rotation servo, and the lift's bottom limit switch; and an Expansion Hub with one motor the sim file does not
 * describe. Generic: no team data. The sim file is {@code lift-kinetic-sim.json} beside this class.
 */
final class PhysicsBench {
    /** The loop period the tests drive the robot with (s), like a robot loop with a few hub calls. */
    static final double LOOP_S = 0.020;

    final SimHardware hardware;
    final SimPhysics physics;

    PhysicsBench(String simJson) {
        hardware = robot();
        physics = SimPhysics.bind(hardware, SimFile.parse(simJson), catalog());
    }

    PhysicsBench() {
        this(fixture());
    }

    static SimHardware robot() {
        return new SimHardwareBuilder()
                .controlHub("Control Hub")
                    .motor(0, "liftLeft", RevRoboticsUltraPlanetaryHdHexMotor.class)
                    .motor(1, "liftRight", RevRoboticsUltraPlanetaryHdHexMotor.class)
                    .motor(2, "turret", GoBILDA5202Series.class)
                    .motor(3, "spare", RevRoboticsUltraPlanetaryHdHexMotor.class)
                    .servo(0, "claw")
                    .crServo(1, "intake")
                    .touchSensor(0, "liftDown")
                .expansionHub("Expansion Hub 2", 2)
                    .motor(0, "extra", RevRoboticsUltraPlanetaryHdHexMotor.class)
                .build();
    }

    DcMotorEx motor(String name) {
        return hardware.hardwareMap().get(DcMotorEx.class, name);
    }

    /** Runs {@code seconds} of robot loops: {@code loop} (may be null) then one loop period of physics. */
    void run(double seconds, Runnable loop) {
        int n = (int) Math.round(seconds / LOOP_S);
        for (int i = 0; i < n; i++) {
            if (loop != null) loop.run();
            physics.step(LOOP_S);
        }
    }

    static File testDir() {
        return new File(System.getProperty("kinetic.desktop.testDir", "robot/desktop/test"));
    }

    static String fixture() {
        return read(new File(testDir(), "com/kinetic/desktop/physics/lift-kinetic-sim.json"));
    }

    /** Kinetic's motor catalog, app/shared/motorCatalog.json (the tests need its real rows, not the fallback). */
    static MotorModel.Catalog catalog() {
        File f = new File(testDir(), "../../../app/shared/motorCatalog.json");
        MotorModel.Catalog c = MotorModel.Catalog.load(f);
        if (c.find("rev-hd-hex-up-20") == null) throw new AssertionError("motor catalog not found at " + f + ": " + c.warnings());
        return c;
    }

    static String read(File f) {
        try {
            InputStream in = new FileInputStream(f);
            try {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] b = new byte[8192];
                int n;
                while ((n = in.read(b)) > 0) out.write(b, 0, n);
                return new String(out.toByteArray(), "UTF-8");
            } finally {
                in.close();
            }
        } catch (IOException e) {
            throw new AssertionError("cannot read " + f + ": " + e);
        }
    }
}
