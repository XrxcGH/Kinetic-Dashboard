package com.kinetic.testkit;

import com.kinetic.auto.KineticCommands;
import com.kinetic.sim.physics.ArmPlant;
import com.kinetic.sim.physics.BatteryModel;
import com.kinetic.sim.physics.MotorModel;
import com.kinetic.sim.physics.SimMotor;
import com.kinetic.sim.physics.SimpleMotorPlant;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.DcMotorSimple;
import com.qualcomm.robotcore.hardware.DigitalChannel;
import com.qualcomm.robotcore.hardware.HardwareDevice;
import com.qualcomm.robotcore.hardware.VoltageSensor;

import org.firstinspires.ftc.robotcore.external.navigation.AngleUnit;
import org.firstinspires.ftc.robotcore.external.navigation.CurrentUnit;
import org.junit.After;
import org.junit.Test;

import java.util.HashMap;
import java.util.Map;
import java.util.function.BooleanSupplier;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * KineticSimHardware over the SDK stubs' interfaces (robot/sdkstubs): power moves the plant, the encoder and current
 * read back, the run-mode rule, direction, the voltage sensor and limit switch, the default bit-identical to the plain
 * plants, and the opt-in duty clamp and fuse.
 */
public class KineticSimHardwareTest {
    private static final double INERTIA = 0.002; // kg·m², a small made-up wheel

    @After
    public void tearDown() {
        SteppedRunner.uninstall();
    }

    private static MotorModel motor312() {
        return MotorModel.Catalog.builtInOnly().get(MotorModel.FALLBACK_ID);
    }

    @Test
    public void powerTurnsThePlantAndTheEncoderAndCurrentReadBack() {
        KineticSimHardware hw = new KineticSimHardware();
        SimMotor port = hw.motor("wheel", motor312());
        SimpleMotorPlant plant = hw.plant(new SimpleMotorPlant(INERTIA, port));
        DcMotorEx m = hw.get(DcMotorEx.class, "wheel");
        m.setPower(0.5);
        assertEquals(0.5, m.getPower(), 0);
        hw.advance(1.0);
        assertTrue("the wheel turned forward", plant.velocity() > 1);
        assertTrue(m.getCurrentPosition() > 0);
        double cps = m.getVelocity();
        assertTrue(cps > 0);
        assertEquals(cps / port.countsPerRev() * 2 * Math.PI, m.getVelocity(AngleUnit.RADIANS), 1e-9);
        assertEquals(cps / port.countsPerRev() * 360, m.getVelocity(AngleUnit.DEGREES), 1e-9);
        assertTrue(m.getCurrent(CurrentUnit.AMPS) > 0);
        assertEquals(m.getCurrent(CurrentUnit.AMPS) * 1000, m.getCurrent(CurrentUnit.MILLIAMPS), 1e-9);
        assertEquals(1.0, hw.timeS(), 1e-12);
    }

    @Test
    public void defaultStepsBitForBitLikeThePlainPlant() {
        double[] powers = {0.8, 0.8, -0.3, 0, 0.55, 1, -1, 0.2};
        // the plain simulator: SimMotor and the plant, advanced directly
        BatteryModel b1 = new BatteryModel();
        SimMotor plainPort = new SimMotor("wheel", motor312());
        SimpleMotorPlant plain = new SimpleMotorPlant(INERTIA, plainPort);
        // the same through the testkit, with no extras and with an off clamp
        KineticSimHardware hw = new KineticSimHardware(new BatteryModel());
        SimpleMotorPlant kit = hw.plant(new SimpleMotorPlant(INERTIA, hw.motor("wheel", motor312())));
        KineticSimHardware hw2 = new KineticSimHardware(new BatteryModel());
        SimpleMotorPlant kitOff = hw2.plant(new SimpleMotorPlant(INERTIA, hw2.motor("wheel", motor312())));
        hw2.dutyClamp("wheel", DutyClamp.off());
        DcMotor m = hw.get(DcMotor.class, "wheel");
        DcMotor m2 = hw2.get(DcMotor.class, "wheel");
        for (double p : powers) {
            plainPort.setPower(p);
            m.setPower(p);
            m2.setPower(p);
            plain.advance(0.0237, b1);
            hw.advance(0.0237);
            hw2.advance(0.0237);
            assertEquals(Double.doubleToRawLongBits(plain.position()), Double.doubleToRawLongBits(kit.position()));
            assertEquals(Double.doubleToRawLongBits(plain.position()), Double.doubleToRawLongBits(kitOff.position()));
            assertEquals(Double.doubleToRawLongBits(plain.velocity()), Double.doubleToRawLongBits(kitOff.velocity()));
            assertEquals(plainPort.getCurrentPosition(), m.getCurrentPosition());
        }
    }

    @Test
    public void runModesDirectionAndZeroPowerFollowTheSdk() {
        KineticSimHardware hw = new KineticSimHardware();
        SimpleMotorPlant plant = hw.plant(new SimpleMotorPlant(INERTIA, hw.motor("wheel", motor312())));
        DcMotorEx m = hw.get(DcMotorEx.class, "wheel");
        assertSame(DcMotor.RunMode.RUN_WITHOUT_ENCODER, m.getMode());
        assertSame(DcMotorSimple.Direction.FORWARD, m.getDirection());
        assertSame(DcMotor.ZeroPowerBehavior.BRAKE, m.getZeroPowerBehavior());

        m.setDirection(DcMotorSimple.Direction.REVERSE);
        m.setPower(0.6);
        hw.advance(0.5);
        assertTrue("REVERSE turns the wheel backward", plant.velocity() < 0);
        assertTrue("and the encoder still counts up for positive power", m.getCurrentPosition() > 0);

        m.setMode(DcMotor.RunMode.STOP_AND_RESET_ENCODER);
        assertEquals(0, m.getCurrentPosition());
        assertEquals(0, m.getPower(), 0);
        m.setMode(DcMotor.RunMode.RUN_USING_ENCODER);
        assertSame(DcMotor.RunMode.RUN_USING_ENCODER, m.getMode());
        try {
            m.setPower(0.4);
            fail("RUN_USING_ENCODER is not simulated");
        } catch (IllegalStateException e) {
            assertTrue(e.getMessage().contains("RUN_USING_ENCODER"));
        }
        m.setPower(0); // stopping always works
        try {
            m.setVelocity(100);
            fail();
        } catch (UnsupportedOperationException e) {
            assertTrue(e.getMessage().contains("setVelocity"));
        }
        m.setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER);
        m.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.FLOAT);
        assertSame(DcMotor.ZeroPowerBehavior.FLOAT, m.getZeroPowerBehavior());
        assertTrue(m.getPowerFloat());
        try {
            m.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.UNKNOWN);
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage().contains("BRAKE or FLOAT"));
        }
        m.setMotorDisable();
        m.setPower(0.9);
        assertFalse(m.isMotorEnabled());
        assertEquals(0.9, m.getPower(), 0);
        assertEquals("a disabled motor gets no power", 0, hw.appliedPower("wheel"), 0);
        m.setMotorEnable();
        assertEquals(0.9, hw.appliedPower("wheel"), 0);
        assertEquals(0, m.getPortNumber());
    }

    @Test
    public void sensorsSwitchesAndDeviceBasics() {
        final boolean[] pressed = {false};
        KineticSimHardware hw = new KineticSimHardware().limitSwitch("limit", new BooleanSupplier() {
            @Override
            public boolean getAsBoolean() {
                return pressed[0];
            }
        });
        VoltageSensor v = hw.get(VoltageSensor.class, KineticSimHardware.HUB);
        assertEquals(hw.battery().volts(), v.getVoltage(), 0);
        DigitalChannel limit = hw.get(DigitalChannel.class, "limit");
        assertFalse(limit.getState());
        pressed[0] = true;
        assertTrue(limit.getState());
        assertSame(DigitalChannel.Mode.INPUT, limit.getMode());
        assertSame(HardwareDevice.Manufacturer.Other, limit.getManufacturer());

        hw.motor("arm", "no-such-motor-id");
        DcMotorEx arm = hw.get(DcMotorEx.class, "arm");
        assertSame("one proxy per device", arm, hw.get(DcMotor.class, "arm"));
        Map<Object, String> byDevice = new HashMap<Object, String>();
        byDevice.put(arm, "arm");
        byDevice.put(limit, "limit");
        assertEquals("arm", byDevice.get(arm));
        assertNotEquals(arm, limit);
        try {
            arm.getPIDFCoefficients(DcMotor.RunMode.RUN_USING_ENCODER);
            fail();
        } catch (UnsupportedOperationException e) {
            assertTrue(e.getMessage().contains("getPIDFCoefficients"));
        }
        try {
            hw.get(VoltageSensor.class, "arm");
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage().contains("not a VoltageSensor"));
        }
        try {
            hw.get(DcMotorEx.class, "nothing");
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage().contains("No simulated device is named nothing"));
        }
        try {
            hw.motor("arm", "gobilda-5203-312");
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage().contains("already used"));
        }
    }

    @Test
    public void theBundledCatalogHasTheAppsMotors() {
        MotorModel.Catalog c = KineticSimHardware.catalog();
        assertTrue(c.size() > 1);
        assertTrue(c.find("gobilda-5203-117") != null);
        KineticSimHardware hw = new KineticSimHardware();
        assertTrue("an unknown id falls back to an estimate", hw.motor("x", "no-such-motor-id").isEstimate());
    }

    @Test
    public void aDutyClampCapsWhatTheMotorGets() {
        KineticSimHardware hw = new KineticSimHardware();
        SimpleMotorPlant plant = hw.plant(new SimpleMotorPlant(INERTIA, hw.motor("wheel", motor312())));
        hw.dutyClamp("wheel", new DutyClamp().maxDuty(0.4).slewPerSecond(4));
        DcMotorEx m = hw.get(DcMotorEx.class, "wheel");
        m.setPower(1);
        assertEquals("team code reads what it set", 1, m.getPower(), 0);
        assertEquals("the ramp starts at 0", 0, hw.appliedPower("wheel"), 0);
        hw.advance(0.05);
        assertEquals(0.2, hw.appliedPower("wheel"), 1e-9);
        hw.advance(1);
        assertEquals(0.4, hw.appliedPower("wheel"), 0);
        double capped = plant.velocity();
        double free = motor312().freeSpeedRadPerSec(0.4 * hw.battery().volts());
        assertTrue("the wheel runs near the capped free speed", capped < free * 1.01 && capped > free * 0.8);
    }

    @Test
    public void aTrippedFuseCutsItsMotorsUntilReset() {
        KineticSimHardware hw = new KineticSimHardware();
        SimMotor port = hw.motor("arm", motor312());
        // an arm held against its stop stalls: stall current flows (a made-up arm and made-up fuse rating)
        ArmPlant arm = hw.plant(new ArmPlant(0.5, 0.2, -0.5, 0.0, 0.0, port));
        FuseGauge fuse = new FuseGauge(4, 20);
        hw.fuse(fuse, "arm");
        DcMotorEx m = hw.get(DcMotorEx.class, "arm");
        m.setPower(1);
        hw.advance(0.05);
        assertFalse(fuse.tripped());
        assertTrue(m.getCurrent(CurrentUnit.AMPS) > 4);
        hw.advance(1);
        assertTrue(fuse.tripped());
        assertEquals(0, hw.appliedPower("arm"), 0);
        assertEquals(1, m.getPower(), 0);
        assertTrue("with the power cut, gravity takes the arm down", arm.angleRad() < -0.01);
        fuse.reset();
        m.setPower(1);
        assertEquals(1, hw.appliedPower("arm"), 0);
    }

    @Test
    public void aCutSkipsTheClampsRampAndAResetFuseRestoresPower() {
        KineticSimHardware hw = new KineticSimHardware();
        SimMotor port = hw.motor("arm", motor312());
        hw.plant(new ArmPlant(0.5, 0.2, -0.5, 0.0, 0.0, port)); // stalled on its top stop (made-up arm and ratings)
        hw.dutyClamp("arm", new DutyClamp().slewPerSecond(2));
        FuseGauge fuse = new FuseGauge(4, 20);
        hw.fuse(fuse, "arm");
        DcMotorEx m = hw.get(DcMotorEx.class, "arm");
        m.setPower(1);
        hw.advance(0.6);
        assertEquals(1, hw.appliedPower("arm"), 1e-9);
        m.setMotorDisable();
        assertEquals("disabling cuts at once, not along the ramp", 0, hw.appliedPower("arm"), 0);
        m.setMotorEnable();
        hw.advance(2);
        assertTrue(fuse.tripped());
        assertEquals("a trip cuts at once", 0, hw.appliedPower("arm"), 0);
        fuse.reset();
        hw.advance(0.1);
        assertTrue("after a reset the ramp starts again from 0", hw.appliedPower("arm") > 0
                && hw.appliedPower("arm") <= 0.2 + 1e-9);
    }

    @Test
    public void theRunnerStepsLoopsAndIsKineticsClock() {
        KineticSimHardware hw = new KineticSimHardware();
        hw.plant(new SimpleMotorPlant(INERTIA, hw.motor("wheel", motor312())));
        final DcMotorEx m = hw.get(DcMotorEx.class, "wheel");
        SteppedRunner run = new SteppedRunner(hw, 0.02).install();
        final int[] loops = {0};
        Runnable loop = new Runnable() {
            @Override
            public void run() {
                loops[0]++;
                m.setPower(0.5);
            }
        };
        run.run(0.1, loop);
        assertEquals(5, loops[0]);
        assertEquals(0.1, run.timeS(), 1e-12);
        assertEquals(0.1, KineticCommands.nowS(), 1e-12);
        boolean moved = run.runUntil(new BooleanSupplier() {
            @Override
            public boolean getAsBoolean() {
                return m.getCurrentPosition() > 2000;
            }
        }, 5, loop);
        assertTrue(moved);
        assertFalse(run.runUntil(new BooleanSupplier() {
            @Override
            public boolean getAsBoolean() {
                return false;
            }
        }, 0.1, loop));
        SimTestRunner seam = run;
        assertEquals(0.02, seam.loopS(), 0);
    }
}
