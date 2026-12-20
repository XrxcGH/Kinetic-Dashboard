// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.interop;

import com.kinetic.auto.KineticAuto;
import com.kinetic.auto.KineticClock;
import com.kinetic.auto.KineticCommand;
import com.kinetic.auto.KineticCommands;
import com.kinetic.auto.KineticDrivetrain;
import com.kinetic.auto.KineticNamedCommands;
import com.kinetic.core.AutoFiles;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Arrays;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/**
 * The foreign named commands part (item 10 S12): both commands register (again after an OpMode clears them) with an
 * FTCLib source, the direct-mode one runs its own lifecycle and the proxy-mode one runs on the part's scheduler,
 * {@code Interop demo.kauto} is written once and never replaces a file, an auto checked while the commands were cleared
 * is reloaded without their warnings, and KineticAuto runs that auto to the end.
 */
public class DemoCommandsTest {
    private static final String SOURCES = "Kinetic/Auto/CommandSources";
    private File dir;
    private double t;

    @Before
    public void setUp() throws Exception {
        KineticAuto.reset();
        KineticNamedCommands.clear();
        dir = Files.createTempDirectory("kinetic-demo-commands").toFile();
        KineticCommands.setClock(new KineticClock() {
            @Override
            public double nowS() {
                return t;
            }
        });
    }

    @After
    public void tearDown() {
        KineticAuto.reset();
        KineticNamedCommands.clear();
        KineticCommands.setClock(null);
        KineticCore.get().topics().remove(SOURCES);
        deleteAll(dir);
    }

    private static void deleteAll(File f) {
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) deleteAll(k);
        f.delete();
    }

    private static Object topic(String name) {
        Topic x = KineticCore.get().topics().get(name);
        return x == null ? null : x.value();
    }

    private void step() {
        t += 0.02;
        DemoCommands.loop(t);
    }

    @Test
    public void bothCommandsRegisterWithAnFtcLibSourceAndComeBackAfterAClear() {
        DemoCommands.start();
        assertTrue(KineticNamedCommands.has(DemoCommands.DIRECT));
        assertTrue(KineticNamedCommands.has(DemoCommands.SCHEDULED));
        KineticAuto.setFiles(new AutoFiles(dir, null));
        KineticAuto.configure(null, new KineticAuto.Options());
        assertArrayEquals(new String[]{DemoCommands.DIRECT, DemoCommands.SCHEDULED},
                (String[]) topic("Kinetic/Auto/Commands"));
        assertArrayEquals(new String[]{"ftclib", "ftclib"}, (String[]) topic(SOURCES));

        KineticNamedCommands.clear(); // the "Kinetic Auto" OpMode's INIT
        step();
        assertTrue(KineticNamedCommands.has(DemoCommands.DIRECT));
        assertTrue(KineticNamedCommands.has(DemoCommands.SCHEDULED));
    }

    @Test
    public void directModeRunsItsLifecycleAndProxyModeRunsOnTheScheduler() {
        DemoCommands.start();
        KineticCommand direct = KineticNamedCommands.create(DemoCommands.DIRECT);
        KineticCommand again = KineticNamedCommands.create(DemoCommands.DIRECT);
        assertTrue("the supplier makes a fresh command per run", direct != again);
        direct.initialize();
        int loops = 0;
        while (!direct.isFinished() && loops < 500) {
            step();
            direct.execute();
            loops++;
        }
        direct.end(false);
        assertEquals(DemoCommands.RUN_S / 0.02, loops, 2);

        KineticCommand proxy = KineticNamedCommands.create(DemoCommands.SCHEDULED);
        proxy.initialize();
        assertTrue(DemoCommands.Scheduler.INSTANCE.isScheduled(schedulerCommand()));
        loops = 0;
        while (!proxy.isFinished() && loops < 500) {
            step();
            proxy.execute();
            loops++;
        }
        proxy.end(false);
        assertEquals(DemoCommands.RUN_S / 0.02, loops, 2);

        proxy.initialize();
        step();
        proxy.end(true); // interrupted: canceled on the scheduler
        assertFalse(DemoCommands.Scheduler.INSTANCE.isScheduled(schedulerCommand()));
    }

    /** The shared proxy-mode command (registered as one instance). */
    private static DemoCommands.TimedCommand schedulerCommand() {
        try {
            java.lang.reflect.Field f = DemoCommands.class.getDeclaredField("scheduled");
            f.setAccessible(true);
            return (DemoCommands.TimedCommand) f.get(null);
        } catch (Exception e) {
            throw new AssertionError(e);
        }
    }

    @Test
    public void theAutoIsWrittenOnceAndNeverReplacesAFile() throws Exception {
        AutoFiles files = new AutoFiles(dir, null);
        assertTrue(DemoCommands.writeAuto(files));
        String rel = AutoFiles.autoFile(DemoCommands.AUTO_NAME);
        assertEquals("autos/Interop demo.kauto", rel);
        assertEquals(DemoCommands.autoJson(), new String(files.read(rel), StandardCharsets.UTF_8));
        assertFalse(DemoCommands.writeAuto(files));

        String mine = DemoCommands.autoJson().replace("\"Examples\"", "\"Mine\"");
        files.write(rel, mine.getBytes(StandardCharsets.UTF_8));
        assertFalse(DemoCommands.writeAuto(files));
        assertEquals(mine, new String(files.read(rel), StandardCharsets.UTF_8));
        assertFalse(DemoCommands.writeAuto(null));
    }

    private static KineticDrivetrain still() {
        return new KineticDrivetrain() {
            @Override
            public double[] pose() {
                return new double[]{24, 24, 0};
            }

            @Override
            public void setPose(double x, double y, double headingRad) {
            }

            @Override
            public void driveFieldRelative(double vx, double vy, double omega) {
            }
        };
    }

    private static boolean warnsAboutTheDemo() {
        for (String w : KineticAuto.warnings()) {
            if (w.contains(DemoCommands.DIRECT) || w.contains(DemoCommands.SCHEDULED)) return true;
        }
        return false;
    }

    @Test
    public void anAutoCheckedWhileTheCommandsWereClearedIsReloaded() {
        DemoCommands.start();
        AutoFiles files = new AutoFiles(dir, null);
        assertTrue(DemoCommands.writeAuto(files));
        KineticAuto.setFiles(files);
        KineticNamedCommands.clear(); // INIT clears, then the auto is checked before the next sim step
        KineticAuto.configure(still(), new KineticAuto.Options());
        KineticAuto.load(DemoCommands.AUTO_NAME);
        assertTrue(Arrays.toString(KineticAuto.warnings()), warnsAboutTheDemo());
        step();
        assertTrue(KineticNamedCommands.has(DemoCommands.DIRECT));
        assertEquals(DemoCommands.AUTO_NAME, KineticAuto.loadedAuto());
        assertFalse(Arrays.toString(KineticAuto.warnings()), warnsAboutTheDemo());
    }

    @Test
    public void kineticAutoRunsTheDemoAutoToTheEnd() {
        DemoCommands.start();
        AutoFiles files = new AutoFiles(dir, null);
        assertTrue(DemoCommands.writeAuto(files));
        KineticAuto.setFiles(files);
        KineticAuto.configure(still(), new KineticAuto.Options());
        assertTrue(Arrays.toString(KineticAuto.warnings()), KineticAuto.load(DemoCommands.AUTO_NAME));
        KineticAuto.start();
        int loops = 0;
        while (KineticAuto.isRunning() && loops < 1000) {
            step();
            KineticAuto.update();
            loops++;
        }
        assertTrue(Arrays.toString(KineticAuto.warnings()), KineticAuto.isFinished());
        double expected = 2 * DemoCommands.RUN_S / 0.02;
        assertTrue(loops + " loops", loops >= expected - 4 && loops <= expected + 8);
        assertFalse(Arrays.toString(KineticAuto.warnings()), warnsAboutTheDemo());
    }
}
