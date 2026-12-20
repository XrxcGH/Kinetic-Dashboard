package com.kinetic.desktop.physics;

import com.kinetic.desktop.hardware.SimHub;
import com.kinetic.sim.physics.ElevatorPlant;
import com.qualcomm.hardware.lynx.LynxModule;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.TouchSensor;
import com.qualcomm.robotcore.hardware.VoltageSensor;

import org.firstinspires.ftc.robotcore.external.navigation.CurrentUnit;
import org.firstinspires.ftc.robotcore.external.navigation.VoltageUnit;
import org.junit.Before;
import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/** The battery on the hubs and the voltage sensors (BatteryModel sag), brownout under stall, and limit switches. */
public class BatteryBrownoutTest {
    @Before
    public void needsAndroidShims() {
        com.kinetic.desktop.AndroidShims.assume(getClass());
    }

    private static VoltageSensor voltage(PhysicsBench b) {
        return b.hardware.hardwareMap().voltageSensor.get("Control Hub");
    }

    @Test
    public void voltageSensorAndHubReadTheBatteryAndSagUnderLoad() {
        PhysicsBench b = new PhysicsBench();
        b.run(0.1, null);
        double idle = voltage(b).getVoltage();
        assertEquals(13.0, idle, 0.05);
        LynxModule hub = b.hardware.module("Control Hub");
        assertEquals(idle, hub.getInputVoltage(VoltageUnit.VOLTS), 1e-9);
        // drive the lift into its top stop: both motors stall
        for (String n : new String[]{"liftLeft", "liftRight"}) b.motor(n).setPower(1);
        b.run(2.0, null);
        ElevatorPlant lift = (ElevatorPlant) b.physics.mechanism("Lift");
        assertTrue(lift.atUpperStop());
        double amps = hub.getCurrent(CurrentUnit.AMPS);
        assertTrue("hub current " + amps, amps > 15);
        DcMotorEx m = b.motor("liftLeft");
        assertTrue(m.getCurrent(CurrentUnit.AMPS) > 7.5);
        double loaded = voltage(b).getVoltage();
        // terminal volts less the hub's wiring, as BatteryModel computes them
        assertEquals(b.physics.battery().hubInputVolts(amps), loaded, 1e-9);
        assertTrue("sagged to " + loaded, loaded < idle - 0.5);
        assertEquals(0, b.physics.brownouts("Control Hub"));
        // the over-current alert the code sets reads the stall
        m.setCurrentAlert(5, CurrentUnit.AMPS);
        assertTrue(m.isOverCurrent());
    }

    @Test
    public void brownoutUnderStallResetsTheHub() {
        // a worn battery: high internal resistance
        PhysicsBench b = new PhysicsBench(PhysicsBench.fixture().replace("\"internalOhms\": 0.03", "\"internalOhms\": 0.4"));
        LynxModule module = b.hardware.module("Control Hub");
        SimHub hub = b.hardware.hub("Control Hub");
        DcMotorEx left = b.motor("liftLeft");
        for (String n : new String[]{"liftLeft", "liftRight", "spare"}) b.motor(n).setPower(1);
        b.motor("turret").setPower(1);
        // run until the hub browns out (the lift stalls at the top, the turret at its stop)
        double t = 0;
        while (b.physics.brownouts("Control Hub") == 0 && t < 5) {
            b.physics.step(0.001);
            t += 0.001;
        }
        assertEquals(1, b.physics.brownouts("Control Hub"));
        assertTrue(b.physics.minInputVolts("Control Hub") < SimPhysics.BROWNOUT_VOLTS);
        assertTrue(b.physics.minInputVolts("Control Hub") <= 9.0); // Kinetic's guard sees its brownout sign too
        // while it resets: nothing driven, the hub does not respond and says why
        b.run(0.2, null);
        assertTrue(b.physics.isResetting("Control Hub"));
        assertTrue(module.isNotResponding());
        assertTrue(hub.warnings().get(0).contains("reset"));
        assertEquals(0, b.physics.motor("liftLeft").appliedPower(), 0);
        assertEquals(0, left.getCurrent(CurrentUnit.AMPS), 1e-9);
        // the battery sags for every hub: the Expansion Hub, on the same battery, sees the same dip
        assertTrue(b.physics.minInputVolts("Expansion Hub 2") < 9.0);
        // the lift falls with nothing driving it; the battery recovers
        ElevatorPlant lift = (ElevatorPlant) b.physics.mechanism("Lift");
        assertTrue(lift.heightM() < lift.upperStop() * lift.spoolRadiusM());
        assertTrue(voltage(b).getVoltage() > 12.5);
        // after the reset the encoders start again at zero, and the code's power (still 1) stalls it again
        while (b.physics.isResetting("Control Hub")) b.physics.step(0.001);
        assertFalse(module.isNotResponding());
        assertTrue(hub.warnings().isEmpty());
        assertEquals(0, left.getCurrentPosition(), 5);
        b.run(3.0, null);
        assertTrue(b.physics.brownouts("Control Hub") >= 2);
    }

    @Test
    public void limitSwitchReadsPressedAtItsStop() {
        PhysicsBench b = new PhysicsBench();
        TouchSensor down = b.hardware.hardwareMap().touchSensor.get("liftDown");
        b.run(0.1, null);
        assertTrue(down.isPressed()); // the lift starts at the bottom
        for (String n : new String[]{"liftLeft", "liftRight"}) b.motor(n).setPower(0.8);
        b.run(0.3, null);
        assertFalse(down.isPressed());
        for (String n : new String[]{"liftLeft", "liftRight"}) {
            b.motor(n).setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.FLOAT);
            b.motor(n).setPower(-0.5);
        }
        b.run(1.5, null);
        assertTrue(down.isPressed());
    }
}
