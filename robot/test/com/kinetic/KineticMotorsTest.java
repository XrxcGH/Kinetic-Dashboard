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
import java.util.Collections;
import java.util.List;

import static com.kinetic.KineticTestSupport.store;
import static com.kinetic.KineticTestSupport.value;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * Kinetic.motor with FTCLib- and SolversLib-shaped wrappers (synthetic fakes in adapt/fakes/ftclib): getRawPower, the
 * inner motorEx and motor fields, getCorrectedVelocity, and the MotorGroup leader. get() is never called.
 */
public class KineticMotorsTest {
    private final List<String> logs = Collections.synchronizedList(new ArrayList<String>());

    @Before
    public void setUp() {
        KineticTestSupport.reset();
        KineticCore.get().setLogSink(new LogSink() {
            @Override
            public void log(String level, String src, String msg) {
                logs.add(level + " " + msg);
            }
        });
    }

    @After
    public void tearDown() {
        KineticCore.get().setLogSink(null);
        KineticTestSupport.reset();
    }

    private static double num(String topic) {
        return ((Number) value(topic)).doubleValue();
    }

    private int count(String text) {
        int n = 0;
        synchronized (logs) {
            for (String l : logs) if (l.contains(text)) n++;
        }
        return n;
    }

    private void assertNoFailures() {
        assertEquals("no failure logged: " + logs, 0, count("failed"));
        assertEquals("no nothing-published warning: " + logs, 0, count("nothing published"));
    }

    @Test
    public void innerMotorField() {
        Motor m = new Motor(new SdkMotor(0.6, 10, 100));
        Kinetic.motor("FtcLibArm", m);
        assertEquals("power from the inner motor", 0.6, num("FtcLibArm/power"), 0);
        assertEquals("position from the wrapper's encoder", 1010, num("FtcLibArm/position"), 0);
        assertEquals("velocity from getCorrectedVelocity", 200, num("FtcLibArm/velocity"), 0);
        // the inner value is read per call
        m.motor = new SdkMotor(-0.2, 30, 5);
        Kinetic.motor("FtcLibArm", m);
        assertEquals(-0.2, num("FtcLibArm/power"), 0);
        assertEquals(1030, num("FtcLibArm/position"), 0);
        assertEquals(0, m.getCalls);
        assertEquals(0, m.setCalls);
        assertNoFailures();
    }

    @Test
    public void innerMotorExFieldIsPreferred() {
        MotorEx m = new MotorEx(new SdkMotor(0.5, 20, 300));
        m.motor = new SdkMotor(0.1, 0, 0);
        Kinetic.motor("FtcLibLift", m, true);
        assertEquals("power from motorEx, not motor", 0.5, num("FtcLibLift/power"), 0);
        assertEquals("public getVelocity", 300, num("FtcLibLift/velocity"), 0);
        assertEquals(1000, num("FtcLibLift/position"), 0);
        assertEquals("current from the inner motor", 1.5, num("FtcLibLift/current"), 0);
        assertEquals(0, m.getCalls);
        assertNoFailures();
    }

    @Test
    public void rawPowerAndCorrectedVelocity() {
        SolversMotor m = new SolversMotor();
        Kinetic.motor("SolversIntake", m);
        assertEquals(-0.4, num("SolversIntake/power"), 0);
        assertEquals("non-public getVelocity skipped", 640, num("SolversIntake/velocity"), 0);
        assertEquals(77, num("SolversIntake/position"), 0);
        assertEquals(0, m.getCalls);
        assertNoFailures();
    }

    @Test
    public void motorGroupPublishesTheLeader() {
        Motor leader = new Motor(new SdkMotor(0.3, 5, 50));
        Motor follower = new Motor(new SdkMotor(0.9, 99, 999));
        MotorGroup g = new MotorGroup(leader, follower);
        Kinetic.motor("FtcLibDrive", g);
        Kinetic.motor("FtcLibDrive", g);
        assertEquals(0.3, num("FtcLibDrive/power"), 0);
        assertEquals(1005, num("FtcLibDrive/position"), 0);
        assertEquals(100, num("FtcLibDrive/velocity"), 0);
        assertEquals("logged once: " + logs, 1, count("followers are not shown"));
        assertEquals(0, g.getCalls + leader.getCalls + follower.getCalls);
        assertNoFailures();
    }

    /** A wrapper with nothing but an inner SDK motor. */
    public static class InnerOnly {
        public SdkMotor motor;
    }

    @Test
    public void motorGroupWithoutLeaderNeverReadsTheGroup() {
        MotorGroup g = new MotorGroup(null);
        Kinetic.motor("EmptyGroup", g);
        Kinetic.motor("EmptyGroup", g);
        assertNull(store().get("EmptyGroup/position"));
        assertEquals("no failure (the group's own getters throw): " + logs, 0, count("failed"));
        assertEquals("warned once: " + logs, 1, count("nothing published"));
        assertEquals(0, count("followers are not shown"));
        assertEquals(0, g.getCalls);
    }

    @Test
    public void nothingPublishedOnlyWhenEveryRouteFails() {
        InnerOnly w = new InnerOnly();
        w.motor = new SdkMotor(0.25, 7, 70);
        Kinetic.motor("InnerOnly", w);
        assertEquals(0.25, num("InnerOnly/power"), 0);
        assertEquals(7, num("InnerOnly/position"), 0);
        assertEquals(70, num("InnerOnly/velocity"), 0);
        assertNoFailures();
        // the inner motor is null: one warning, nothing published, never throws
        InnerOnly empty = new InnerOnly();
        Kinetic.motor("EmptyWrapper", empty);
        Kinetic.motor("EmptyWrapper", empty);
        assertNull(store().get("EmptyWrapper/power"));
        assertEquals(1, count("field is null"));
        assertTrue(logs.toString().contains("nothing published"));
    }
}
