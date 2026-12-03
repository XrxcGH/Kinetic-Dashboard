package com.kinetic.adapt;

import com.kinetic.adapt.fakes.panels.LimelightProxyConfig;
import com.kinetic.adapt.fakes.panels.LimelightProxyPlugin;
import com.kinetic.adapt.fakes.panels.OddPlugins;
import com.kinetic.adapt.fakes.panels.TeamLimelightOff;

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

/**
 * The class probe seam in {@link Reflect}, {@link KineticCoexist#present} and {@link KineticCoexist#detect}, the Panels
 * Limelight state read by reflection (synthetic fakes in {@code fakes/panels}), the startup hold, and the hello entries.
 */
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
        LimelightProxyPlugin.reset();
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
        // confirmed from Panels' and Pedro's public sources
        assertEquals("com.bylazar.limelightproxy.Plugin", KineticCoexist.probeClass(KineticCoexist.PANELS_LIMELIGHT));
        assertEquals("com.pedropathing.tuning.autotune.WebServer",
                KineticCoexist.probeClass(KineticCoexist.PEDRO_AUTO_TUNE));
        for (String id : KineticCoexist.ids()) assertTrue(id, KineticCoexist.probeClass(id) != null);
        assertNull(KineticCoexist.probeClass("unknown"));
        assertNull(KineticCoexist.probeClass(null));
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
        assertEquals(Arrays.asList("dev.nextftc.telemetry.ftc.FtcTelemetry", "com.bylazar.panels.Panels",
                "com.bylazar.limelightproxy.Plugin"), p.asked);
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

    // ------------------------------------------------------------------------------------------------ detect

    /** A probe that finds only the probe classes of the listed ids (each mapped to a stand-in class). */
    private static MapProbe probeFor(String... ids) {
        MapProbe p = new MapProbe();
        for (String id : ids) p.map.put(KineticCoexist.probeClass(id), FakeFtcTelemetry.class);
        return p;
    }

    @Test
    public void detectFindsNothingWithoutVendorClasses() {
        assertArrayEquals(new String[0], KineticCoexist.detect());
    }

    @Test
    public void detectFindsEachIdFromItsClassName() {
        for (String id : KineticCoexist.ids()) {
            Reflect.setClassProbe(probeFor(id));
            assertArrayEquals(id, new String[]{id}, KineticCoexist.detect());
        }
    }

    @Test
    public void detectKeepsTheAppsOrder() {
        Reflect.setClassProbe(probeFor(KineticCoexist.PEDRO_AUTO_TUNE, KineticCoexist.NEXT_FTC,
                KineticCoexist.PANELS_LIMELIGHT, KineticCoexist.FTC_DASHBOARD, KineticCoexist.PANELS));
        assertArrayEquals(new String[]{"ftcDashboard", "panels", "panelsLimelight", "nextFtc", "pedroAutoTune"},
                KineticCoexist.detect());
        Reflect.setClassProbe(probeFor(KineticCoexist.ids()));
        assertArrayEquals(KineticCoexist.ids(), KineticCoexist.detect());
    }

    // ------------------------------------------------------------------------------------------------ Panels Limelight

    private static void pluginIs(Class<?> c) {
        MapProbe p = new MapProbe();
        p.map.put("com.bylazar.limelightproxy.Plugin", c);
        Reflect.setClassProbe(p);
    }

    @Test
    public void panelsLimelightOffWhenThePluginIsAbsent() {
        assertEquals(KineticCoexist.OFF, KineticCoexist.panelsLimelightState());
        // Panels alone (no LimelightProxy plugin) is off too
        Reflect.setClassProbe(probeFor(KineticCoexist.PANELS));
        assertEquals(KineticCoexist.OFF, KineticCoexist.panelsLimelightState());
    }

    @Test
    public void panelsLimelightOnWithTheDefaultConfig() {
        pluginIs(LimelightProxyPlugin.class);
        assertEquals(KineticCoexist.ON, KineticCoexist.panelsLimelightState());
        assertEquals(KineticCoexist.ON, KineticCoexist.panelsLimelightState()); // cached members, same answer
    }

    @Test
    public void panelsLimelightFollowsTheTeamsConfigSubclass() {
        pluginIs(LimelightProxyPlugin.class);
        assertEquals(KineticCoexist.ON, KineticCoexist.panelsLimelightState());
        // Panels swaps in the team's subclass on its own thread after start-up
        LimelightProxyPlugin.INSTANCE.setConfig(new TeamLimelightOff());
        assertEquals(KineticCoexist.OFF, KineticCoexist.panelsLimelightState());
        LimelightProxyPlugin.INSTANCE.setConfig(new LimelightProxyConfig());
        assertEquals(KineticCoexist.ON, KineticCoexist.panelsLimelightState());
    }

    @Test
    public void panelsLimelightUnknownWhenAMemberIsMissing() {
        pluginIs(OddPlugins.NoInstance.class);
        assertEquals(KineticCoexist.UNKNOWN, KineticCoexist.panelsLimelightState());
        pluginIs(OddPlugins.NoConfigGetter.class);
        assertEquals(KineticCoexist.UNKNOWN, KineticCoexist.panelsLimelightState());
        pluginIs(OddPlugins.BareConfigPlugin.class);
        assertEquals(KineticCoexist.UNKNOWN, KineticCoexist.panelsLimelightState());
        pluginIs(OddPlugins.NullConfigPlugin.class);
        assertEquals(KineticCoexist.UNKNOWN, KineticCoexist.panelsLimelightState());
        pluginIs(OddPlugins.ThrowingPlugin.class);
        assertEquals(KineticCoexist.UNKNOWN, KineticCoexist.panelsLimelightState());
    }

    @Test
    public void limelightSkipTable() {
        int on = KineticCoexist.ON, off = KineticCoexist.OFF, unknown = KineticCoexist.UNKNOWN;
        long hold = KineticCoexist.PANELS_HOLD_MS;
        assertEquals(10_000L, hold);
        // ON: Panels owns the ports, always
        assertTrue(KineticCoexist.limelightSkip(on, true, -1));
        assertTrue(KineticCoexist.limelightSkip(on, true, 0));
        assertTrue(KineticCoexist.limelightSkip(on, true, 60_000));
        // OFF: Kinetic forwards
        assertFalse(KineticCoexist.limelightSkip(off, true, -1));
        assertFalse(KineticCoexist.limelightSkip(off, true, 5_000));
        assertFalse(KineticCoexist.limelightSkip(off, false, -1));
        // UNKNOWN with the plugin present: hold before the attach and for 10 s after it, then forward
        assertTrue(KineticCoexist.limelightSkip(unknown, true, -1));
        assertTrue(KineticCoexist.limelightSkip(unknown, true, 0));
        assertTrue(KineticCoexist.limelightSkip(unknown, true, hold - 1));
        assertFalse(KineticCoexist.limelightSkip(unknown, true, hold));
        assertFalse(KineticCoexist.limelightSkip(unknown, true, 60_000));
        // UNKNOWN without the plugin class: nothing to wait for
        assertFalse(KineticCoexist.limelightSkip(unknown, false, -1));
        assertFalse(KineticCoexist.limelightSkip(unknown, false, 5_000));
    }

    @Test
    public void helloEntriesCarryTheLimelightNote() {
        String[] ids = {"ftcDashboard", "panels", "panelsLimelight", "nextFtc"};
        List<Map<String, Object>> on = KineticCoexist.helloEntries(ids, KineticCoexist.ON);
        assertEquals(4, on.size());
        Map<String, Object> plain = new HashMap<String, Object>();
        plain.put("id", "ftcDashboard");
        assertEquals(plain, on.get(0));
        assertEquals("panels", on.get(1).get("id"));
        assertFalse(on.get(1).containsKey("note"));
        assertEquals("panelsLimelight", on.get(2).get("id"));
        assertEquals("owns 5800 and 5801; Kinetic's forwarders are off", on.get(2).get("note"));
        assertEquals("nextFtc", on.get(3).get("id"));
        assertEquals("off; Kinetic forwards the Limelight",
                KineticCoexist.helloEntries(ids, KineticCoexist.OFF).get(2).get("note"));
        assertEquals("state unknown; both may use 5800 and 5801",
                KineticCoexist.helloEntries(ids, KineticCoexist.UNKNOWN).get(2).get("note"));
        assertTrue(KineticCoexist.helloEntries(null, KineticCoexist.ON).isEmpty());
        assertTrue(KineticCoexist.helloEntries(new String[0], KineticCoexist.ON).isEmpty());
        assertEquals(1, KineticCoexist.helloEntries(new String[]{null, "ivy"}, KineticCoexist.ON).size());
    }
}
