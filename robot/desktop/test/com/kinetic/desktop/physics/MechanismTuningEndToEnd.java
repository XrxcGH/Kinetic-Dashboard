package com.kinetic.desktop.physics;

import com.kinetic.sim.physics.ElevatorPlant;
import com.kinetic.sim.physics.MotorModel;

import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/**
 * FS4 acceptance, end to end: Kinetic's Mechanism Tuning OpMode ({@code KineticMechanismTuning}, the team copy's) runs
 * on the simulator host against the fixture lift ({@code lift-kinetic-sim.json}) and its RAMP test's samples give gains
 * within 15% of the plant's true values (the same truth as {@link LiftIdentificationTest}).
 *
 * <p>NOT RUN YET: it needs FS2's host, which starts the core, runs an OpMode on a bound robot in lockstep, and carries
 * protocol messages the way the app sends them. The class name does not end in "Test", so the build compiles it and
 * does not run it. When FS2 lands: implement {@link Host} over the host, name the class in the system property
 * {@code kinetic.desktop.e2eHost}, and rename this file to {@code MechanismTuningEndToEndTest.java}.
 */
public class MechanismTuningEndToEnd {
    /** What the test needs from FS2's host. */
    public interface Host {
        /** Binds the host to {@code physics} (its hardware map and plants), starts the core, then INITs and STARTs {@code opMode}. */
        void start(SimPhysics physics, String opMode) throws Exception;

        /** Sends one protocol command as the app does ({@code testStart}, {@code testHeartbeat}, ...); returns the reply data. */
        Object send(String type, Map<String, Object> msg) throws Exception;

        /** Advances the simulation by {@code seconds} in lockstep (the OpMode's loops and the physics). */
        void advance(double seconds) throws Exception;

        /** Every message the core sent of {@code type} ("testSamples", "testResult"), oldest first. */
        List<Map<String, Object>> sent(String type);

        void stop() throws Exception;
    }

    private Host host;

    @Before
    public void needsHost() throws Exception {
        com.kinetic.desktop.AndroidShims.assume(getClass());
        String cls = System.getProperty("kinetic.desktop.e2eHost");
        if (cls == null) throw new AssertionError("FS2's host is needed: set kinetic.desktop.e2eHost (see the class comment)");
        host = (Host) Class.forName(cls).newInstance();
    }

    @Test
    public void mechanismTuningFindsTheLiftsGainsWithin15Percent() throws Exception {
        PhysicsBench b = new PhysicsBench();
        ElevatorPlant lift = (ElevatorPlant) b.physics.mechanism("Lift");
        host.start(b.physics, "Kinetic Mechanism Tuning");
        try {
            Map<String, Object> target = new LinkedHashMap<String, Object>();
            target.put("kind", "mechanism");
            target.put("group", "Lift");
            Map<String, Object> leader = new LinkedHashMap<String, Object>();
            leader.put("name", "liftLeft");
            leader.put("direction", "FORWARD");
            leader.put("encoder", true);
            Map<String, Object> follower = new LinkedHashMap<String, Object>();
            follower.put("name", "liftRight");
            follower.put("direction", "FORWARD");
            follower.put("follower", true);
            Map<String, Object> params = new LinkedHashMap<String, Object>();
            params.put("motors", Arrays.<Object>asList(leader, follower));
            Map<String, Object> start = new LinkedHashMap<String, Object>();
            start.put("test", "RAMP");
            start.put("target", target);
            start.put("params", params);
            host.send("testStart", start);
            Map<String, Object> beat = new LinkedHashMap<String, Object>();
            beat.put("held", true);
            for (int i = 0; i < 1500 && host.sent("testResult").isEmpty(); i++) { // at most 30 s
                host.send("testHeartbeat", beat);
                host.advance(0.02);
            }
            assertTrue("the RAMP test ended", !host.sent("testResult").isEmpty());

            // fit V = kG + kS·sign(v) + kV·v from the moving samples (columns: MechanismTests.COLUMNS)
            List<double[]> rows = new ArrayList<double[]>();
            for (Map<String, Object> s : host.sent("testSamples")) {
                Object r = s.get("rows");
                assertNotNull("testSamples has rows", r);
                for (Object row : (List<?>) r) {
                    List<?> x = (List<?>) row;
                    double volts = ((Number) x.get(3)).doubleValue(), vel = ((Number) x.get(5)).doubleValue();
                    if (Math.abs(vel) > 200) rows.add(new double[]{volts, vel});
                }
            }
            assertTrue("enough moving samples: " + rows.size(), rows.size() > 50);
            double[][] ata = new double[3][3];
            double[] atb = new double[3];
            for (double[] r : rows) {
                double[] x = {1, Math.signum(r[1]), r[1]};
                for (int i = 0; i < 3; i++) {
                    atb[i] += x[i] * r[0];
                    for (int j = 0; j < 3; j++) ata[i][j] += x[i] * x[j];
                }
            }
            double[] k = LiftMath.solve3(ata, atb);
            MotorModel motor = b.physics.motor("liftLeft").model();
            double kV = motor.gearing / motor.kvRadPerSecPerVolt / lift.countsPerUnit(0);
            assertEquals("kG", lift.gravityHoldVolts(0.3), k[0], 0.15 * lift.gravityHoldVolts(0.3));
            assertEquals("kV", kV, k[2], 0.15 * kV);
        } finally {
            host.stop();
        }
    }

    /** The 3×3 solve (Cramer's rule) the plant-level test uses too. */
    static final class LiftMath {
        static double[] solve3(double[][] a, double[] b) {
            double det = det(a);
            double[] out = new double[3];
            for (int c = 0; c < 3; c++) {
                double[][] m = new double[3][3];
                for (int i = 0; i < 3; i++) for (int j = 0; j < 3; j++) m[i][j] = j == c ? b[i] : a[i][j];
                out[c] = det(m) / det;
            }
            return out;
        }

        static double det(double[][] m) {
            return m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0])
                    + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
        }
    }
}
