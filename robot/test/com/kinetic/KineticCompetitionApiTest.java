package com.kinetic;

import com.kinetic.adapt.fakes.ftclib.Motor;
import com.kinetic.adapt.fakes.ftclib.MotorEx;
import com.kinetic.adapt.fakes.ftclib.MotorGroup;
import com.kinetic.adapt.fakes.ftclib.SdkMotor;
import com.kinetic.adapt.fakes.ftclib.SolversMotor;
import com.kinetic.core.KineticCore;
import com.kinetic.core.LogSink;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

import static com.kinetic.KineticTestSupport.store;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

/** Competition mode at the facade: every call is a no-op, inputs return their defaults, logs reach only the sink. */
public class KineticCompetitionApiTest {
    enum Side { A, B }

    private final List<String> logs = Collections.synchronizedList(new ArrayList<String>());

    @Before
    public void setUp() {
        KineticTestSupport.reset();
        KineticCore.get().setLogSink(new LogSink() {
            @Override
            public void log(String level, String src, String msg) {
                logs.add(src + ": " + msg);
            }
        });
    }

    @After
    public void tearDown() {
        Kinetic.competitionMode(false);
        KineticCore.get().setLogSink(null);
        KineticTestSupport.reset();
    }

    @Test
    public void everyCallIsANoOp() {
        Kinetic.competitionMode(true);
        assertTrue(Kinetic.isCompetitionMode());
        assertEquals(Collections.singletonList("code"), KineticCore.get().competitionSources());
        Kinetic.put("C/d", 1.0);
        Kinetic.put("C/i", 1);
        Kinetic.put("C/b", true);
        Kinetic.put("C/s", "x");
        Kinetic.put("C/e", Side.A);
        Kinetic.put("C/arr", new double[]{1});
        Kinetic.put("C/list", Arrays.asList(1, 2));
        Kinetic.put("C/obj", (Object) 3);
        Kinetic.put("C/u", 1, "in");
        Kinetic.putJson("C/j", "{}");
        Kinetic.topic("C/h").units("in").put(2.0);
        Kinetic.group("C").put("g", 1.0);
        Kinetic.pose("C", 1, 2, 3);
        Kinetic.path("C/path", new double[]{1, 2});
        Kinetic.routeStep("C", 1);
        Kinetic.field("C/draw").send();
        Kinetic.mechanism("CMech").setpoint(1).measured(2).send();
        Kinetic.vision("CCam").valid(true).send();
        Kinetic.odometry("COdo").pose(1, 2, 3).send();
        Kinetic.drive("CDrive").wheels(1, 1, 1, 1).send();
        Kinetic.motor("CMotor", new KineticBuildersTest.FakeMotorEx());
        Kinetic.status("warn", "x");
        Kinetic.battery(12);
        Kinetic.loop();
        Kinetic.loop();
        assertEquals("no topic created", 0, store().size());
        // inputs return their defaults
        assertEquals(0.5, Kinetic.number("C/n", 0.5), 0);
        assertEquals(0.5, Kinetic.number("C/r", 0.5, 0, 1, 0.1), 0);
        assertTrue(Kinetic.toggle("C/t", true));
        assertEquals("d", Kinetic.text("C/x", "d"));
        assertEquals("B", Kinetic.chooser("C/c", new String[]{"A", "B"}, "B"));
        assertSame(Side.B, Kinetic.chooser("C/ce", Side.B));
        assertFalse(Kinetic.button("C/btn"));
        KineticPidf pid = Kinetic.pidf("CPid", 0.1, 0.2, 0.3, 0.4);
        assertEquals(0.1, pid.p(), 0);
        assertEquals(0.4, pid.f(), 0);
        assertFalse(pid.changed());
        final double[] set = {Double.NaN};
        assertEquals(0.7, Kinetic.tunable("C/tun", new KineticDoubleGetter() {
            @Override
            public double get() {
                return 0.7;
            }
        }, new KineticDoubleSetter() {
            @Override
            public void set(double value) {
                set[0] = value;
            }
        }), 0);
        assertTrue("setter never called", Double.isNaN(set[0]));
        assertEquals(0, store().size());
        assertFalse(Kinetic.isDashboardConnected());
        // logs reach the robot's log file (the sink), never the in-memory ring
        Kinetic.log("info", "robot", "match log line");
        Kinetic.warn("robot", "warned");
        assertTrue(logs.toString().contains("robot: match log line"));
        assertTrue(logs.toString().contains("robot: warned"));
        // turning it off: calls work again (the code vote was the only one)
        Kinetic.competitionMode(false);
        assertFalse(Kinetic.isCompetitionMode());
        Kinetic.put("C/after", 1.0);
        assertEquals(1.0, (Double) KineticTestSupport.value("C/after"), 0);
        assertNull(store().get("C/d"));
    }

    @Test
    public void ftcLibMotorPublishesNothing() {
        Kinetic.competitionMode(true);
        SdkMotor sdk = new SdkMotor(0.5, 10, 100);
        MotorEx ex = new MotorEx(sdk);
        MotorGroup group = new MotorGroup(new Motor(new SdkMotor(0.2, 1, 2)));
        Kinetic.motor("CFtcLib", ex);
        Kinetic.motor("CFtcLib", ex, true);
        Kinetic.motor("CGroup", group);
        Kinetic.motor("CSolvers", new SolversMotor());
        assertEquals("no topic created", 0, store().size());
        assertEquals(0, ex.getCalls + ex.setCalls + group.getCalls + sdk.setPowers);
        assertFalse(logs.toString(), logs.toString().contains("followers are not shown"));
    }
}
