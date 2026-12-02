package com.kinetic.adapt;

import org.junit.After;
import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

/** The class probe seam in {@link Reflect} and {@link KineticCoexist#present}. INTEROP T3 adds detection cases here. */
public class KineticCoexistTest {
    /** Stands in for a vendor class in the probe map. */
    static final class FakeFtcTelemetry {
    }

    /** Set by {@link InitProbe}'s static initializer (read here, so reading it never initializes InitProbe). */
    static volatile boolean initProbeRan;

    /** Its static initializer must never run through a probe. */
    static final class InitProbe {
        static {
            initProbeRan = true;
        }
    }

    @After
    public void resetProbe() {
        Reflect.setClassProbe(null);
    }

    /** A probe that maps names to classes and counts lookups. */
    static final class MapProbe implements Reflect.ClassProbe {
        final Map<String, Class<?>> map = new HashMap<String, Class<?>>();
        final List<String> asked = new ArrayList<String>();

        @Override
        public Class<?> find(String name) {
            asked.add(name);
            return map.get(name);
        }
    }

    @Test
    public void idsMatchTheAppsList() {
        assertArrayEquals(new String[]{"ftcDashboard", "ftcDashboardLimelight", "panels", "panelsLimelight", "nextFtc",
                "nextFtcCore", "ivy", "nextControl", "nextFtcV2OpMode", "ftclib", "solverslib", "pedroAutoTune"},
                KineticCoexist.ids());
        assertEquals("dev.nextftc.telemetry.ftc.FtcTelemetry", KineticCoexist.probeClass(KineticCoexist.NEXT_FTC));
        // not confirmed yet: never detected
        assertNull(KineticCoexist.probeClass(KineticCoexist.PANELS_LIMELIGHT));
        assertNull(KineticCoexist.probeClass(KineticCoexist.PEDRO_AUTO_TUNE));
        assertNull(KineticCoexist.probeClass("unknown"));
    }

    @Test
    public void nextFtcIsPresentOnlyWhenItsClassLoads() {
        // the test classpath has no vendor libraries
        assertFalse(KineticCoexist.present(KineticCoexist.NEXT_FTC));
        MapProbe p = new MapProbe();
        p.map.put("dev.nextftc.telemetry.ftc.FtcTelemetry", FakeFtcTelemetry.class);
        Reflect.setClassProbe(p);
        assertTrue(KineticCoexist.present(KineticCoexist.NEXT_FTC));
        assertFalse(KineticCoexist.present(KineticCoexist.PANELS));
        assertFalse(KineticCoexist.present(KineticCoexist.PANELS_LIMELIGHT));
        assertFalse(KineticCoexist.present("unknown"));
        assertFalse(KineticCoexist.present(null));
        // cached: asking again does not probe again
        KineticCoexist.present(KineticCoexist.NEXT_FTC);
        KineticCoexist.present(KineticCoexist.PANELS);
        assertEquals(Arrays.asList("dev.nextftc.telemetry.ftc.FtcTelemetry", "com.bylazar.panels.Panels"), p.asked);
    }

    @Test
    public void setClassProbeClearsTheCacheAndNullRestoresTheDefault() {
        MapProbe p = new MapProbe();
        p.map.put("dev.nextftc.telemetry.ftc.FtcTelemetry", FakeFtcTelemetry.class);
        Reflect.setClassProbe(p);
        assertSame(FakeFtcTelemetry.class, Reflect.findClass("dev.nextftc.telemetry.ftc.FtcTelemetry"));
        Reflect.setClassProbe(null);
        assertNull(Reflect.findClass("dev.nextftc.telemetry.ftc.FtcTelemetry"));
        assertSame(String.class, Reflect.findClass("java.lang.String"));
        assertTrue(Reflect.classPresent("java.util.ArrayList"));
        assertFalse(Reflect.classPresent(null));
    }

    @Test
    public void aThrowingProbeCountsAsAbsent() {
        Reflect.setClassProbe(new Reflect.ClassProbe() {
            @Override
            public Class<?> find(String name) {
                throw new NoClassDefFoundError(name);
            }
        });
        assertFalse(Reflect.classPresent("java.lang.String"));
        assertFalse(KineticCoexist.present(KineticCoexist.NEXT_FTC));
    }

    @Test
    public void theDefaultProbeNeverInitializesTheClass() {
        String name = InitProbe.class.getName();
        assertTrue(Reflect.classPresent(name));
        assertFalse("a probe ran the static initializer", initProbeRan);
    }
}
