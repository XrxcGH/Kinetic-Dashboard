package com.kinetic.desktop.physics;

import com.kinetic.sim.physics.ElevatorPlant;
import com.kinetic.sim.physics.MotorModel;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.VoltageSensor;

import org.junit.Before;
import org.junit.Test;

import static org.junit.Assert.assertEquals;

/**
 * FS4 acceptance, the plant-level part: a lift from the fixture sim file, driven only through what team code sees
 * ({@code DcMotorEx} powers, {@code getVelocity}, and the hub's {@code VoltageSensor}), gives back the plant's true
 * gains within 15%. The fit is the one Mechanism Tuning makes from steady speeds: {@code V = kG + kS·sign(v) + kV·v}.
 * The end-to-end part (Kinetic's Mechanism Tuning OpMode through the simulator host) is
 * {@link MechanismTuningEndToEnd}, which needs FS2's host.
 */
public class LiftIdentificationTest {
    @Before
    public void needsAndroidShims() {
        com.kinetic.desktop.AndroidShims.assume(getClass());
    }

    @Test
    public void steadySpeedsGiveTheLiftsTrueGainsWithin15Percent() {
        PhysicsBench b = new PhysicsBench();
        ElevatorPlant lift = (ElevatorPlant) b.physics.mechanism("Lift");
        DcMotorEx left = b.motor("liftLeft"), right = b.motor("liftRight");
        VoltageSensor battery = b.hardware.hardwareMap().voltageSensor.get("Control Hub");
        for (DcMotorEx m : new DcMotorEx[]{left, right}) m.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.BRAKE);

        double[] powers = {0.35, 0.45, 0.55, 0.65, -0.05, -0.15, -0.25, -0.35};
        double[][] rows = new double[powers.length][];
        for (int i = 0; i < powers.length; i++) {
            lift.placeAt(powers[i] > 0 ? 0.05 : 0.65);
            left.setPower(powers[i]);
            right.setPower(powers[i]);
            b.run(0.3, null); // to steady speed
            double v = 0, volts = 0;
            int n = 10;
            for (int k = 0; k < n; k++) {
                b.physics.step(PhysicsBench.LOOP_S);
                v += left.getVelocity();
                volts += powers[i] * battery.getVoltage();
            }
            rows[i] = new double[]{volts / n, v / n};
        }
        left.setPower(0);
        right.setPower(0);

        // least squares: V = kG + kS·sign(v) + kV·v
        double[][] ata = new double[3][3];
        double[] atb = new double[3];
        for (double[] r : rows) {
            double[] x = {1, Math.signum(r[1]), r[1]};
            for (int i = 0; i < 3; i++) {
                atb[i] += x[i] * r[0];
                for (int j = 0; j < 3; j++) ata[i][j] += x[i] * x[j];
            }
        }
        double[] k = MechanismTuningEndToEnd.LiftMath.solve3(ata, atb);

        // truth from the plant: volts on each motor; kV from the motor model at the spool (volts per tick/s)
        double kG = lift.gravityHoldVolts(0.3);
        double kS = lift.staticFrictionVolts();
        MotorModel motor = b.physics.motor("liftLeft").model();
        double ticksPerRad = lift.countsPerUnit(0);
        double kV = motor.gearing / motor.kvRadPerSecPerVolt / ticksPerRad;
        assertEquals("kG", kG, k[0], 0.15 * kG);
        assertEquals("kS", kS, k[1], 0.15 * kS);
        assertEquals("kV", kV, k[2], 0.15 * kV);
    }
}
