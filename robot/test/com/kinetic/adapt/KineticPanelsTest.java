package com.kinetic.adapt;

import com.kinetic.adapt.fakes.panels.GenericField;
import com.kinetic.adapt.fakes.panels.GlobalConfigurables;
import com.kinetic.core.KineticCore;
import com.kinetic.core.LogSink;
import com.kinetic.core.Tunables;
import com.kinetic.core.fakes.dash.Config;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.io.FileOutputStream;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * {@code KineticPanels.configurables()}: the fields Panels lists register one by one as
 * {@code <SimpleClass>.<field>} with source {@code panels} (a private field included; a field Panels leaves out, such
 * as an ignored one or one in a nested class that is not configurable, is absent), types Kinetic cannot tune yet are
 * reported once each, a field also reached by FTC Dashboard's {@code @Config} registers once, and Panels'
 * {@code refreshClass} is called after a Kinetic write. Every fake is synthetic (member names only).
 */
public class KineticPanelsTest {
    /** A Panels-style configurable class (Panels' annotation is not needed: the list decides). */
    public static class PanelsArm {
        public static double kP = 0.1;
        private static int ticks = 10;
        public static String mode = "auto";
        public static double ignored = 5; // Panels leaves it out (an ignored field)
        public static Double boxed = 1.0;
        public static List<Double> list = new ArrayList<Double>();
        public static Map<String, Double> map = Collections.emptyMap();
        public static Gains gains = new Gains();

        /** A nested class that is not configurable: Panels does not list its fields. */
        public static class Inner {
            public static double hidden = 3;
        }
    }

    /** A plain object field: walked as a nested group. */
    public static class Gains {
        public double kV = 0.02;
    }

    /** Another configurable class, for the refresh of the right class. */
    public static class PanelsLift {
        public static double kG = 0.2;
    }

    /** Also an FTC Dashboard {@code @Config} class (the synthetic annotation): it must register once. */
    @Config
    public static class SharedConstants {
        public static double kS = 0.05;
    }

    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private final List<String> logs = Collections.synchronizedList(new ArrayList<String>());
    private KineticCore core;
    private final GlobalConfigurables panels = GlobalConfigurables.INSTANCE;

    @Before
    public void setUp() {
        Reflect.resetLogForTests();
        Reflect.setClassProbe(null);
        panels.reset();
        core = new KineticCore();
        LogSink sink = new LogSink() {
            @Override
            public void log(String level, String src, String msg) {
                logs.add(msg);
            }
        };
        core.setLogSink(sink);
        KineticCore.get().setLogSink(sink);
    }

    @After
    public void tearDown() {
        KineticCore.get().setLogSink(null);
        Reflect.setClassProbe(null);
        panels.reset();
        PanelsArm.kP = 0.1;
        PanelsArm.ticks = 10;
        PanelsArm.mode = "auto";
        PanelsArm.gains = new Gains();
        PanelsLift.kG = 0.2;
        SharedConstants.kS = 0.05;
    }

    // ------------------------------------------------------------------------------------------------ helpers

    private void list(Class<?> c, String... fieldNames) throws Exception {
        for (String n : fieldNames) panels.getJvmFields().add(new GenericField(c.getDeclaredField(n)));
    }

    private int logsContaining(String text) {
        int n = 0;
        synchronized (logs) {
            for (String l : logs) if (l.contains(text)) n++;
        }
        return n;
    }

    // ------------------------------------------------------------------------------------------------ registration

    @Test
    public void listedFieldsRegisterOneByOneWithSimpleClassIdsAndThePanelsSource() throws Exception {
        list(PanelsArm.class, "kP", "ticks", "mode");
        int added = KineticPanels.configurables(core, panels);
        Tunables t = core.tunables();
        assertEquals(3, added);
        assertEquals(3, t.size());
        Tunables.Entry kP = t.entry("PanelsArm.kP");
        assertNotNull(kP);
        assertEquals("PanelsArm", kP.group);
        assertEquals(Tunables.SOURCE_PANELS, kP.source);
        assertNotNull("a private field registers too", t.entry("PanelsArm.ticks"));
        assertEquals(10, ((Number) t.get("PanelsArm.ticks")).intValue());
        assertEquals("auto", t.get("PanelsArm.mode"));
        assertNull("a field Panels leaves out is absent", t.entry("PanelsArm.ignored"));
        assertNull("a nested class Panels does not list is absent", t.entry("PanelsArm.Inner.hidden"));
        assertNull(t.entry("Inner.hidden"));
        assertEquals(1, logsContaining("Panels: added 3 tunables from 3 configurable fields"));
    }

    @Test
    public void aPrivateFieldCanBeSetFromTheApp() throws Exception {
        list(PanelsArm.class, "ticks");
        KineticPanels.configurables(core, panels);
        core.tunables().set("PanelsArm.ticks", 42);
        assertEquals(42, PanelsArm.ticks);
    }

    @Test
    public void typesKineticCannotTuneYetAreReportedOnceEach() throws Exception {
        list(PanelsArm.class, "kP", "boxed", "list", "map");
        assertEquals(1, KineticPanels.configurables(core, panels));
        assertEquals(0, KineticPanels.configurables(core, panels));
        Tunables t = core.tunables();
        assertNull(t.entry("PanelsArm.boxed"));
        assertNull(t.entry("PanelsArm.list"));
        assertNull(t.entry("PanelsArm.map"));
        assertEquals(1, logsContaining("PanelsArm.boxed has a type Kinetic cannot tune yet"));
        assertEquals(1, logsContaining("PanelsArm.list has a type Kinetic cannot tune yet"));
        assertEquals(1, logsContaining("PanelsArm.map has a type Kinetic cannot tune yet"));
    }

    @Test
    public void aPlainObjectFieldBecomesANestedGroup() throws Exception {
        list(PanelsArm.class, "gains");
        KineticPanels.configurables(core, panels);
        Tunables.Entry e = core.tunables().entry("PanelsArm.gains.kV");
        assertNotNull(e);
        assertEquals(Tunables.SOURCE_PANELS, e.source);
        core.tunables().set("PanelsArm.gains.kV", 0.5);
        assertEquals(0.5, PanelsArm.gains.kV, 0);
        assertEquals("the class that declares the object field is refreshed", PanelsArm.class,
                panels.refreshed().get(panels.refreshed().size() - 1));
    }

    @Test
    public void callingAgainAddsOnlyNewFields() throws Exception {
        list(PanelsArm.class, "kP");
        assertEquals(1, KineticPanels.configurables(core, panels));
        list(PanelsLift.class, "kG");
        assertEquals(1, KineticPanels.configurables(core, panels));
        assertEquals(2, core.tunables().size());
        assertEquals(1, logsContaining("PanelsArm.kP is already the tunable PanelsArm.kP"));
    }

    // ------------------------------------------------------------------------------------------------ dedupe

    /** Runs the FTC Dashboard {@code @Config} registration (package-private in core) with the synthetic annotation. */
    private static void registerConfig(Tunables t, Class<?>... classes) throws Exception {
        Field f = Tunables.class.getDeclaredField("scan");
        f.setAccessible(true);
        Object scan = f.get(t);
        Method m = scan.getClass().getDeclaredMethod("registerConfigClasses", Iterable.class, String.class);
        m.setAccessible(true);
        m.invoke(scan, Arrays.<Class<?>>asList(classes), Config.class.getName());
    }

    @Test
    public void aFieldReachedByConfigAndPanelsRegistersOnce() throws Exception {
        Tunables t = core.tunables();
        registerConfig(t, SharedConstants.class);
        assertEquals(1, t.size());
        list(SharedConstants.class, "kS");
        assertEquals(0, KineticPanels.configurables(core, panels));
        assertEquals(1, t.size());
        assertEquals(Tunables.SOURCE_FTC_DASHBOARD, t.entry("SharedConstants.kS").source);
        assertEquals(1, logsContaining("is already the tunable SharedConstants.kS"));
    }

    @Test
    public void aFieldReachedByPanelsThenConfigRegistersOnce() throws Exception {
        Tunables t = core.tunables();
        list(SharedConstants.class, "kS");
        assertEquals(1, KineticPanels.configurables(core, panels));
        registerConfig(t, SharedConstants.class);
        assertEquals(1, t.size());
        assertEquals(Tunables.SOURCE_PANELS, t.entry("SharedConstants.kS").source);
    }

    // ------------------------------------------------------------------------------------------------ refreshClass

    @Test
    public void refreshClassIsCalledAfterAKineticWriteAndARevert() throws Exception {
        list(PanelsArm.class, "kP");
        list(PanelsLift.class, "kG");
        KineticPanels.configurables(core, panels);
        panels.refreshed().clear();
        core.tunables().set("PanelsLift.kG", 0.3);
        assertEquals(0.3, PanelsLift.kG, 0);
        assertEquals(Collections.<Class<?>>singletonList(PanelsLift.class), panels.refreshed());
        panels.refreshed().clear();
        core.tunables().revert(Collections.singletonList("PanelsLift.kG"));
        assertEquals(0.2, PanelsLift.kG, 0);
        assertEquals(Collections.<Class<?>>singletonList(PanelsLift.class), panels.refreshed());
    }

    @Test
    public void aWriteToAFieldPanelsDoesNotListRefreshesNothing() throws Exception {
        list(PanelsArm.class, "kP");
        KineticPanels.configurables(core, panels);
        core.tunables().registerField("Lift", null, PanelsLift.class.getDeclaredField("kG"), null,
                Tunables.SOURCE_KINETIC);
        panels.refreshed().clear();
        core.tunables().set("Lift.kG", 0.4);
        assertTrue(panels.refreshed().isEmpty());
    }

    @Test
    public void aSavedValueAppliedAtRegistrationRefreshesTheClass() throws Exception {
        File dir = tmp.newFolder();
        FileOutputStream out = new FileOutputStream(new File(dir, Tunables.FILE_NAME));
        out.write("{\"PanelsLift.kG\": 0.25}".getBytes("UTF-8"));
        out.close();
        core.tunables().setStorageDir(dir);
        list(PanelsLift.class, "kG");
        KineticPanels.configurables(core, panels);
        assertEquals(0.25, PanelsLift.kG, 0);
        assertTrue(panels.refreshed().contains(PanelsLift.class));
    }

    @Test
    public void theHookIsAddedOnceForRepeatedCalls() throws Exception {
        list(PanelsLift.class, "kG");
        KineticPanels.configurables(core, panels);
        KineticPanels.configurables(core, panels);
        KineticPanels.configurables(core, panels);
        panels.refreshed().clear();
        core.tunables().set("PanelsLift.kG", 0.35);
        assertEquals(1, panels.refreshed().size());
    }

    // ------------------------------------------------------------------------------------------------ the public entry

    /** Maps Panels' class name to the synthetic fake. */
    private static void probeFake() {
        Reflect.setClassProbe(new Reflect.ClassProbe() {
            @Override
            public Class<?> find(String name) {
                return KineticPanels.GLOBAL_CONFIGURABLES.equals(name) ? GlobalConfigurables.class : null;
            }
        });
    }

    @Test
    public void thePublicEntryReadsTheInstanceThroughTheClassName() throws Exception {
        probeFake();
        Field f = PanelsLift.class.getDeclaredField("kG");
        panels.getJvmFields().add(new GenericField(f));
        Tunables t = KineticCore.get().tunables();
        KineticPanels.configurables();
        Tunables.Entry e = t.entry("PanelsLift.kG");
        assertNotNull(e);
        assertEquals(Tunables.SOURCE_PANELS, e.source);
    }

    @Test
    public void withoutPanelsTheEntryLogsOnceAndAddsNothing() {
        Tunables t = KineticCore.get().tunables();
        int before = t.size();
        KineticPanels.configurables();
        KineticPanels.configurables();
        assertEquals(before, t.size());
        assertEquals(1, logsContaining("Panels' configurables are not in this app"));
    }

    @Test
    public void unreadableShapesLogOnceAndNeverThrow() {
        assertEquals(0, KineticPanels.configurables(core, new Object()));
        assertEquals(0, KineticPanels.configurables(core, new Object()));
        assertEquals(1, logsContaining("have no getJvmFields()"));
        assertEquals(0, KineticPanels.configurables(core, null));
        assertEquals(0, KineticPanels.configurables(null, panels));
    }

    /** A configurables object whose list holds an entry without a field, and whose refresh method is missing. */
    public static final class OddConfigurables {
        public List<Object> getJvmFields() {
            List<Object> l = new ArrayList<Object>();
            l.add("not a field");
            try {
                l.add(new GenericField(PanelsLift.class.getDeclaredField("kG")));
            } catch (NoSuchFieldException e) {
                throw new IllegalStateException(e);
            }
            return l;
        }
    }

    @Test
    public void anEntryWithoutAFieldIsSkippedAndAMissingRefreshIsLoggedOnce() throws Exception {
        assertEquals(1, KineticPanels.configurables(core, new OddConfigurables()));
        assertEquals(1, logsContaining("has no field Kinetic can read"));
        core.tunables().set("PanelsLift.kG", 0.3);
        core.tunables().set("PanelsLift.kG", 0.31);
        assertEquals(1, logsContaining("have no refreshClass(Class)"));
    }
}
