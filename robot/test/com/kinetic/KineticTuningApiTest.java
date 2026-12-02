package com.kinetic;

import com.kinetic.core.CoreTestAccess;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.util.Arrays;
import java.util.List;

import static com.kinetic.KineticTestSupport.core;
import static com.kinetic.KineticTestSupport.meta;
import static com.kinetic.KineticTestSupport.topic;
import static com.kinetic.KineticTestSupport.value;
import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/** number with a range, enum chooser, pidf, getter/setter tunables, and the live-tuning lock. */
public class KineticTuningApiTest {
    enum Auto { NEAR, FAR, PARK }

    @Before
    public void setUp() {
        KineticTestSupport.reset();
    }

    @After
    public void tearDown() {
        Kinetic.liveTuning(true);
    }

    private static String setError(String name, Object v) {
        try {
            CoreTestAccess.set(core(), name, v);
            return null;
        } catch (RuntimeException e) {
            return e.getMessage();
        }
    }

    @Test
    public void rangedNumber() {
        assertEquals(0.1, Kinetic.number("Shooter/kP", 0.1, 0, 2, 0.001), 0);
        Topic t = topic("Shooter/kP");
        assertEquals("number", t.kind());
        assertTrue(t.writable());
        assertEquals(0.0, meta("Shooter/kP", "min"));
        assertEquals(2.0, meta("Shooter/kP", "max"));
        assertEquals(0.001, meta("Shooter/kP", "step"));
        assertEquals("Shooter/kP must be between 0 and 2, not 3", setError("Shooter/kP", 3));
        assertEquals("Shooter/kP must be between 0 and 2, not -0.5", setError("Shooter/kP", -0.5));
        assertNull(setError("Shooter/kP", 1.5));
        assertEquals(1.5, Kinetic.number("Shooter/kP", 0.1, 0, 2, 0.001), 0);
        // the returned value is clamped (a default outside the range)
        assertEquals(10.0, Kinetic.number("Lift/height", 50, 0, 10, 1), 0);
        // an open end with NaN
        assertEquals(-5.0, Kinetic.number("Open/max", -5, Double.NaN, 10, 0), 0);
        assertEquals("Open/max must be at most 10, not 11", setError("Open/max", 11));
        // invalid arguments: logged once, plain number
        assertEquals(4.0, Kinetic.number("Bad/range", 4, 5, 1, 0), 0);
        assertNull(meta("Bad/range", "min"));
        // a plain number without a range accepts anything
        Kinetic.number("Free", 1);
        assertNull(setError("Free", 1e9));
    }

    @Test
    public void infiniteTopicBoundKeepsBetweenText() {
        // handleSet keys on the presence of meta.min / meta.max, not finiteness: an infinite bound still reads "between"
        assertEquals(-5.0, Kinetic.topic("Inf/lo").min(Double.NEGATIVE_INFINITY).max(10).number(-5), 0);
        assertEquals("Inf/lo must be between -Infinity and 10, not 11", setError("Inf/lo", 11));
        assertEquals(5.0, Kinetic.topic("Inf/hi").min(0).max(Double.POSITIVE_INFINITY).number(5), 0);
        assertEquals("Inf/hi must be between 0 and Infinity, not -1", setError("Inf/hi", -1));
    }

    @Test
    public void enumChooser() {
        assertSame(Auto.NEAR, Kinetic.chooser("Auto/Route", Auto.NEAR));
        Topic t = topic("Auto/Route");
        assertEquals("chooser", t.kind());
        assertArrayEquals(new String[]{"NEAR", "FAR", "PARK"}, (String[]) t.meta().get("options"));
        assertEquals("NEAR", t.meta().get("default"));
        assertNull(setError("Auto/Route", "PARK"));
        assertSame(Auto.PARK, Kinetic.chooser("Auto/Route", Auto.NEAR));
        assertTrue(setError("Auto/Route", "MOON").contains("not an option"));
        assertNull(Kinetic.chooser("Auto/None", (Auto) null));
        // the same option array is reused: no re-announce per call
        CoreTestAccess.drainAnnouncedNames(KineticTestSupport.store());
        for (int i = 0; i < 5; i++) Kinetic.chooser("Auto/Route", Auto.NEAR);
        assertTrue(CoreTestAccess.drainAnnouncedNames(KineticTestSupport.store()).isEmpty());
    }

    @Test
    public void pidfGains() {
        KineticPidf pid = Kinetic.pidf("Arm", 0.01, 0, 0.0005, 0.1);
        assertSame(pid, Kinetic.pidf("Arm", 9, 9, 9, 9)); // cached; later defaults ignored
        String[] gains = {"kP", "kI", "kD", "kF"};
        for (String g : gains) {
            Topic t = topic("Arm/" + g);
            assertEquals("number", t.kind());
            assertTrue(t.writable());
            assertEquals("gain", t.meta().get("role"));
            assertEquals("Arm", t.meta().get("group"));
            assertEquals(g, t.meta().get("gain"));
            assertEquals(0.0, t.meta().get("min")); // every default is >= 0
        }
        assertEquals(0.01, pid.p(), 0);
        assertEquals(0.1, pid.f(), 0);
        assertFalse(pid.changed());
        assertNull(setError("Arm/kP", 0.02));
        assertTrue(pid.changed());
        assertFalse("true once per edit", pid.changed());
        assertEquals(0.02, pid.p(), 0);
        assertTrue(setError("Arm/kD", -1).contains("at least 0"));
        pid.range(0, 1).step(0.001).description("Arm position loop");
        assertEquals(1.0, meta("Arm/kI", "max"));
        assertEquals(0.001, meta("Arm/kI", "step"));
        assertEquals("Arm position loop", meta("Arm/kF", "description"));
        // negative defaults: no automatic range
        Kinetic.pidf("Feed", -0.1, 0, 0, 0);
        assertNull(meta("Feed/kP", "min"));
    }

    static final class Gains {
        double kP = 0.3;
        int sets;
        Thread setThread;
    }

    @Test
    public void getterSetterTunable() {
        final Gains g = new Gains();
        KineticDoubleGetter get = new KineticDoubleGetter() {
            @Override
            public double get() {
                return g.kP;
            }
        };
        KineticDoubleSetter set = new KineticDoubleSetter() {
            @Override
            public void set(double value) {
                g.kP = value;
                g.sets++;
                g.setThread = Thread.currentThread();
            }
        };
        assertEquals(0.3, Kinetic.tunable("Drive/kP", get, set), 0);
        assertEquals("number", topic("Drive/kP").kind());
        assertEquals(0.3, (Double) value("Drive/kP"), 0);
        // the robot changes its own value: published, setter not called
        g.kP = 0.4;
        assertEquals(0.4, Kinetic.tunable("Drive/kP", get, set), 0);
        assertEquals(0.4, (Double) value("Drive/kP"), 0);
        assertEquals(0, g.sets);
        // the app sets: the setter runs once, on this thread, at the next call
        assertNull(setError("Drive/kP", 0.7));
        assertEquals(0.4, g.kP, 0); // nothing ran on the "network" side
        assertEquals(0.7, Kinetic.tunable("Drive/kP", get, set), 0);
        assertEquals(1, g.sets);
        assertSame(Thread.currentThread(), g.setThread);
        assertEquals(0.7, g.kP, 0);
        assertEquals(0.7, Kinetic.tunable("Drive/kP", get, set), 0);
        assertEquals(1, g.sets);
        // with a range
        assertEquals(0.7, Kinetic.tunable("Drive/kP", get, set, 0, 1, 0.01), 0);
        assertTrue(setError("Drive/kP", 2).contains("between 0 and 1"));
        // a throwing getter is caught
        assertTrue(Double.isNaN(Kinetic.tunable("Drive/bad", new KineticDoubleGetter() {
            @Override
            public double get() {
                throw new IllegalStateException("boom");
            }
        }, set)));
    }

    @Test
    public void liveTuningLock() {
        Kinetic.number("Lock/x", 1);
        Kinetic.liveTuning(false);
        assertFalse(Kinetic.isLiveTuning());
        assertEquals(Boolean.FALSE, value(KineticCore.LIVE_TUNING_TOPIC));
        assertFalse(topic(KineticCore.LIVE_TUNING_TOPIC).writable());
        assertEquals("Live tuning is locked by the robot code", setError("Lock/x", 2));
        assertEquals(1.0, Kinetic.number("Lock/x", 1), 0);
        assertEquals(Boolean.FALSE, core().helloPayload().get("features") instanceof java.util.Map
                ? ((java.util.Map<?, ?>) core().helloPayload().get("features")).get("liveTuning") : null);
        Kinetic.liveTuning(true);
        assertEquals(Boolean.TRUE, value(KineticCore.LIVE_TUNING_TOPIC));
        assertNull(setError("Lock/x", 2));
        assertEquals(2.0, Kinetic.number("Lock/x", 1), 0);
    }

    @Test
    public void helloFeatures() {
        java.util.Map<?, ?> f = (java.util.Map<?, ?>) core().helloPayload().get("features");
        assertEquals(true, f.get("competitionMode"));
        assertEquals(true, f.get("roles"));
        assertEquals(true, f.get("liveTuning"));
        List<String> keys = Arrays.asList("opmodeControl", "gamepad", "hwMonitor", "source", "tunables");
        for (String k : keys) assertTrue(k, f.containsKey(k));
        try {
            Kinetic.tunable(null, null, null);
        } catch (Throwable t) {
            fail("never throws: " + t);
        }
    }
}
