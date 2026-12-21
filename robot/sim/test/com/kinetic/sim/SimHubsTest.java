// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.core.DeviceInfo;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;
import com.kinetic.core.TopicStore;
import com.kinetic.sim.DemoConstants.Hardware;

import org.junit.Test;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Date;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * The simulator's robot health (DIAGNOSTICS-SPEC §5, plan item 6b T4): hub identity and hubName in the devices message,
 * the hub model, the {@code Sim/Fault/*} faults, the {@code HW/<hub>/*} readings, --hubs and --faults, and the synthetic
 * match log. Synthetic data only. The run-sim-tests scripts run LegacyTopicsTest first, so the HW topics published here
 * never reach its pinned list.
 */
public class SimHubsTest {
    private static final String CH = KineticSim.SimHubs.CONTROL_HUB, EH = KineticSim.SimHubs.EXPANSION_HUB;

    /** A sim with motors and servos registered (what run() does), --hubs {@code n}. */
    private static KineticSim sim(int n) {
        KineticSim s = new KineticSim();
        s.simHubs = new KineticSim.SimHubs(s, n);
        for (String m : new String[]{Hardware.FRONT_LEFT_MOTOR, Hardware.FRONT_RIGHT_MOTOR, Hardware.BACK_LEFT_MOTOR,
                Hardware.BACK_RIGHT_MOTOR, Hardware.FLYWHEEL, Hardware.INTAKE_MOTOR}) {
            s.motors.put(m, new double[3]);
        }
        for (String c : new String[]{Hardware.FEEDER, Hardware.LEFT_INTAKE_SERVO, Hardware.RIGHT_INTAKE_SERVO}) {
            s.crServos.put(c, new double[3]);
        }
        return s;
    }

    private static DeviceInfo find(List<DeviceInfo> l, String name) {
        for (DeviceInfo d : l) if (d.name.equals(name)) return d;
        return null;
    }

    private static List<String> names(List<DeviceInfo> l) {
        List<String> out = new ArrayList<String>();
        for (DeviceInfo d : l) out.add(d.name);
        return out;
    }

    private static Topic topic(String name) {
        return KineticCore.get().topics().get(name);
    }

    @Test
    public void defaultDevicesKeepTheirOrderAndGainHubIdentity() {
        List<DeviceInfo> l = sim(2).devices();
        assertEquals(Arrays.asList("frontLeft", "backLeft", "frontRight", "backRight", "flywheel", "intake", "feedServo",
                "intakeLeft", "intakeRight", "pinpoint", "limelight", "imu", "touchSensor", "distanceSensor", CH, EH,
                "Control Hub voltage"), names(l));
        Map<String, Object> ch = find(l, CH).hub;
        assertEquals(173, ch.get("address"));
        assertEquals(true, ch.get("parent"));
        assertEquals("1.8.2", ch.get("firmware"));
        assertNull("the Control Hub's own module is built in, like a real Control Hub", ch.get("serial"));
        assertEquals(Boolean.TRUE, ch.get("embedded"));
        Map<String, Object> eh = find(l, EH).hub;
        assertEquals(2, eh.get("address"));
        assertEquals(false, eh.get("parent"));
        assertEquals("1.8.2", eh.get("firmware"));
        assertEquals("RS485; module 2", find(l, EH).connection);
        assertEquals(CH, find(l, "frontLeft").hubName);
        assertEquals(EH, find(l, "flywheel").hubName);
        assertEquals(EH, find(l, Hardware.INTAKE_MOTOR).hubName);
        assertEquals(CH, find(l, Hardware.FEEDER).hubName);
        assertEquals("an I2C device names its hub", CH, find(l, "imu").hubName);
        assertEquals(Integer.valueOf(0), find(l, "imu").bus);
        assertEquals(Integer.valueOf(1), find(l, "pinpoint").bus);
        assertNull(find(l, "limelight").hubName);
        assertEquals("a Limelight is a network device on USB", "usb-network", find(l, "limelight").link);
        assertNull("a child names its parent, not a serial", eh.get("serial"));
        assertEquals(CH, eh.get("via"));
        assertNull(find(l, "Control Hub voltage").hub);
        // the JSON carries both new fields
        StringBuilder sb = new StringBuilder();
        find(l, EH).writeJson(sb);
        assertTrue(sb.toString(), sb.toString().contains("\"hub\":{\"address\":2,\"parent\":false,\"firmware\":\"1.8.2\""));
    }

    @Test
    public void hubCountChangesTheHubListOnly() {
        List<DeviceInfo> one = sim(1).devices();
        assertNotNull(find(one, CH));
        assertNull(find(one, EH));
        assertNull("its hub is not configured", find(one, "flywheel").hubName);
        assertEquals(CH, find(one, "frontLeft").hubName);
        KineticSim.SimHubs h1 = sim(1).simHubs;
        assertEquals(CH, h1.faultHub);
        assertEquals(CH, h1.unresponsiveHub);

        List<DeviceInfo> four = sim(4).devices();
        String longName = KineticSim.SimHubs.HUB_NAMES[3];
        assertTrue(longName.length() > 30);
        assertEquals(Arrays.asList(CH, EH, "Expansion Hub 3", longName), sim(4).simHubs.hubNames());
        assertEquals(4, find(four, longName).hub.get("address"));
        assertEquals("RS485; module 4", find(four, longName).connection);
        assertEquals(EH, sim(4).simHubs.faultHub);
        assertEquals(longName, sim(4).simHubs.unresponsiveHub);
        assertEquals(EH, sim(2).simHubs.unresponsiveHub);
        assertEquals(sim(2).devices().size() + 2, four.size());
    }

    @Test
    public void hubsAndFaultsArguments() {
        assertEquals(Integer.valueOf(1), KineticSim.SimHubs.parseHubCount("1"));
        assertEquals(Integer.valueOf(4), KineticSim.SimHubs.parseHubCount(" 4 "));
        assertNull(KineticSim.SimHubs.parseHubCount("0"));
        assertNull(KineticSim.SimHubs.parseHubCount("5"));
        assertNull(KineticSim.SimHubs.parseHubCount("two"));
        assertEquals(Arrays.asList(KineticSim.SimHubs.FAULTS), KineticSim.SimHubs.parseFaults("all"));
        assertEquals(Arrays.asList("brownout", "overCurrent"),
                KineticSim.SimHubs.parseFaults("brownout, overCurrent,brownout"));
        for (String bad : new String[]{"bogus", "", " , ", "brownout,Brownout"}) {
            try {
                KineticSim.SimHubs.parseFaults(bad);
                fail("accepted --faults " + bad);
            } catch (IllegalArgumentException e) {
                assertTrue(e.getMessage(), e.getMessage().contains("hubUnresponsive"));
            }
        }
        KineticSim.SimHubs h = sim(2).simHubs;
        assertTrue(h.startOn.isEmpty());
        assertFalse(h.repeatBrownout);
        assertTrue(h.brownoutDescription(), h.brownoutDescription().contains("off and on again"));
        h.startWith(KineticSim.SimHubs.parseFaults("all"));
        assertEquals(5, h.startOn.size());
        assertTrue(h.repeatBrownout);
        assertTrue(h.brownoutDescription(), h.brownoutDescription().contains("again every 6 s"));
    }

    @Test
    public void inputIsTheBatteryMinusTheWireDropOfTheHubCurrent() {
        KineticSim s = sim(2);
        KineticSim.SimHubs h = s.simHubs;
        assertTrue(Double.isNaN(h.inputVolts(CH)));
        s.motors.get("frontLeft")[0] = 1;
        s.motors.get("backRight")[0] = -0.5;
        s.motors.get("flywheel")[0] = 0.8;
        h.tick(1, 12.5);
        double chAmps = 4.2 + 0.05 + 2.1 + 0.05 + 0.05 + 0.05; // frontLeft, backRight, two idle drive motors
        double ehAmps = 0.8 * 4.2 + 0.05 + 0.05; // flywheel and the idle intake
        assertEquals(chAmps, h.readings[0][KineticSim.SimHubs.CUR_A], 1e-3);
        assertEquals(ehAmps, h.readings[1][KineticSim.SimHubs.CUR_A], 1e-3);
        assertEquals(12.5 - 0.02 * chAmps, h.inputVolts(CH), 0.02);
        assertEquals(12.5 - 0.02 * ehAmps, h.inputVolts(EH), 0.02);
        assertEquals(5.0, h.readings[0][KineticSim.SimHubs.AUX], 0.05);
        assertEquals(KineticSim.SimHubs.CONTROL_HUB_I2C_A, h.readings[0][KineticSim.SimHubs.I2C], 0);
        assertEquals(0, h.readings[1][KineticSim.SimHubs.I2C], 0);
        // temperature rises slowly toward ambient plus 2.5 C per amp
        double t0 = h.readings[0][KineticSim.SimHubs.TEMP];
        for (int i = 0; i < 3000; i++) h.tick(1 + i * KineticSim.DT, 12.5);
        double t1 = h.readings[0][KineticSim.SimHubs.TEMP];
        assertTrue(t0 + " -> " + t1, t1 > t0 + 5);
        assertTrue(t1 < KineticSim.SimHubs.AMBIENT_C + 2.5 * chAmps + 0.1);
    }

    @Test
    public void brownoutDipsTheExpansionHubOncePerSwitchOn() {
        KineticSim.SimHubs h = sim(2).simHubs;
        h.brownout = true;
        h.tick(10, 12.6);
        assertTrue(h.inBrownout(10));
        assertEquals(8.5, h.inputVolts(EH), 0.02);
        assertTrue("the Control Hub is not hit", h.inputVolts(CH) > 12);
        h.tick(11.45, 12.6);
        assertEquals(8.5, h.inputVolts(EH), 0.02);
        h.tick(11.55, 12.6);
        assertTrue(h.inputVolts(EH) > 12);
        h.tick(16.5, 12.6);
        assertTrue("no repeat without --faults", h.inputVolts(EH) > 12);
        h.brownout = false;
        h.tick(17, 12.6);
        h.brownout = true;
        h.tick(18, 12.6);
        assertEquals("switching it on again dips again", 8.5, h.inputVolts(EH), 0.02);
        h.brownout = false;
        h.tick(18.1, 12.6);
        assertTrue("switching it off ends the dip", h.inputVolts(EH) > 12);
    }

    @Test
    public void faultsBrownoutRepeats() {
        KineticSim.SimHubs h = sim(2).simHubs;
        h.startWith(Arrays.asList("brownout"));
        h.brownout = true;
        h.tick(0, 12.6);
        assertEquals(8.5, h.inputVolts(EH), 0.02);
        h.tick(3, 12.6);
        assertTrue(h.inputVolts(EH) > 12);
        h.tick(6.1, 12.6);
        assertEquals(8.5, h.inputVolts(EH), 0.02);
        h.tick(8, 12.6);
        assertTrue(h.inputVolts(EH) > 12);
    }

    @Test
    public void overCurrentMakesTheIntakeRead12AmpsWithItsAlertFlag() {
        KineticSim s = sim(2);
        KineticSim.SimHubs h = s.simHubs;
        assertFalse(h.overCurrentOn(Hardware.INTAKE_MOTOR));
        assertEquals(0.05, h.motorAmps(Hardware.INTAKE_MOTOR), 1e-9);
        h.overCurrent = true;
        assertTrue(h.overCurrentOn(Hardware.INTAKE_MOTOR));
        assertFalse(h.overCurrentOn(Hardware.FLYWHEEL));
        assertEquals(12, h.motorAmps(Hardware.INTAKE_MOTOR), 0);
        assertTrue(Double.isNaN(h.motorAmps("noSuchMotor")));
        h.tick(1, 12.6);
        assertEquals(12.05, h.readings[1][KineticSim.SimHubs.CUR_A], 1e-3);
        // the per-device monitor reads 12 A too
        s.sampleHardware(KineticCore.get(), true);
        Object v = topic("HW/" + Hardware.INTAKE_MOTOR + "/current").value();
        assertEquals(12, (Double) v, 0.1);
    }

    @Test
    public void oldFirmwareChangesTheFaultHubOnly() {
        KineticSim s = sim(2);
        s.simHubs.oldFirmware = true;
        List<DeviceInfo> l = s.devices();
        assertEquals("1.8.0", find(l, EH).hub.get("firmware"));
        assertEquals("1.8.2", find(l, CH).hub.get("firmware"));
    }

    @Test
    public void hubWarningIsTheOnlyWarning() {
        KineticSim.SimHubs h = sim(2).simHubs;
        assertNotNull("never unknown", h.warnings());
        assertTrue(h.warnings().isEmpty());
        h.warning = true;
        assertEquals(1, h.warnings().size());
        assertTrue(h.warnings().get(0).contains(EH));
        assertTrue(h.warnings().get(0).startsWith("Simulated"));
    }

    @Test
    public void hubReadingsCarryUnitsAndGroupsAndFollowTheSlowPassRule() {
        KineticSim s = sim(4);
        KineticSim.SimHubs h = s.simHubs;
        KineticCore core = KineticCore.get();
        h.sampleHubs(core, true); // before the first step: nothing to publish
        String h3 = "HW/Expansion Hub 3/";
        h.tick(1, 12.6);
        h.sampleHubs(core, true);
        for (String hub : h.hubNames()) {
            String p = "HW/" + hub + "/";
            for (String prop : new String[]{"inputV", "minInputV", "currentA", "auxV", "gpioA", "i2cA", "tempC"}) {
                Topic t = topic(p + prop);
                assertNotNull(p + prop, t);
                assertEquals(Topic.DOUBLE, t.type());
                assertEquals(hub, t.meta().get("group"));
            }
            assertEquals("V", topic(p + "inputV").meta().get("units"));
            assertEquals("A", topic(p + "currentA").meta().get("units"));
            assertEquals("°C", topic(p + "tempC").meta().get("units"));
            assertEquals(false, topic(p + "notResponding").value());
            assertEquals(Topic.STRING, topic(p + "bulkMode").type());
        }
        // bulk reads are AUTO on every hub; with --faults the hubs after the Control Hub report OFF (the app's hint)
        assertEquals("AUTO", topic("HW/" + CH + "/bulkMode").value());
        assertEquals("AUTO", topic(h3 + "bulkMode").value());
        assertFalse(h.bulkOff());
        h.startWith(Collections.singletonList(KineticSim.SimHubs.HUB_WARNING));
        h.sampleHubs(core, true);
        assertTrue(h.bulkOff());
        assertEquals("AUTO", topic("HW/" + CH + "/bulkMode").value());
        assertEquals("OFF", topic(h3 + "bulkMode").value());
        h.startWith(Collections.<String>emptyList());

        // a brownout lowers minInputV until the next INIT
        h.brownout = true;
        h.tick(2, 12.6);
        h.sampleHubs(core, false);
        assertEquals(8.5, (Double) topic("HW/" + EH + "/minInputV").value(), 0.02);
        h.brownout = false;
        h.tick(5, 12.6);
        h.sampleHubs(core, false);
        assertTrue((Double) topic("HW/" + EH + "/inputV").value() > 12);
        assertEquals(8.5, (Double) topic("HW/" + EH + "/minInputV").value(), 0.02);
        h.resetMinimums();
        h.sampleHubs(core, false);
        assertTrue((Double) topic("HW/" + EH + "/minInputV").value() > 12);

        // the unresponsive hub (the last one) reports the flag at once and its readings stop
        String last = "HW/" + KineticSim.SimHubs.HUB_NAMES[3] + "/";
        Object before = topic(last + "inputV").value();
        h.unresponsive = true;
        h.tick(6, 11.0);
        h.sampleHubs(core, false);
        assertEquals(true, topic(last + "notResponding").value());
        assertEquals("stale", before, topic(last + "inputV").value());
        assertTrue(Double.isNaN(h.inputVolts(KineticSim.SimHubs.HUB_NAMES[3])));
        assertTrue(h.notResponding(KineticSim.SimHubs.HUB_NAMES[3]));
        assertFalse(h.notResponding(EH));
        assertEquals(11.0, (Double) topic(h3 + "inputV").value(), 0.05);
        h.unresponsive = false;
        h.sampleHubs(core, false);
        assertEquals("the flag clears on the next pass", false, topic(last + "notResponding").value());
    }

    @Test
    public void faultTogglesAreReadFromTheirTopics() {
        KineticSim.SimHubs h = sim(2).simHubs;
        h.readToggles();
        TopicStore store = KineticCore.get().topics();
        for (String f : KineticSim.SimHubs.FAULTS) {
            Topic t = store.get("Sim/Fault/" + f);
            assertNotNull(f, t);
            assertEquals(Topic.BOOLEAN, t.type());
            assertTrue(t.writable());
            assertNotNull("described", t.meta().get("description"));
        }
        Topic t = store.get("Sim/Fault/overCurrent");
        store.setValue(t, Boolean.TRUE, KineticCore.now());
        try {
            h.readToggles();
            assertTrue(h.overCurrent);
            assertFalse(h.brownout);
        } finally {
            store.setValue(t, Boolean.FALSE, KineticCore.now());
            h.readToggles();
        }
        assertFalse(h.overCurrent);
        assertEquals(0, KineticSim.loopDelayMs(), 0);
        Topic delay = store.get(KineticSim.SimHubs.LOOP_DELAY);
        assertEquals("ms", delay.meta().get("units"));
        assertEquals(100.0, ((Number) delay.meta().get("max")).doubleValue(), 0);
    }

    @Test
    public void storageGainsOneSyntheticMatchLog() throws IOException {
        File storage = Files.createTempDirectory("kinetic-sim-matchlogs").toFile();
        try {
            File dir = KineticSim.installMatchLog(storage, new Date(0));
            assertEquals(new File(new File(storage, "FIRST"), "matchlogs"), dir);
            File[] files = dir.listFiles();
            assertNotNull(files);
            assertEquals(1, files.length);
            assertEquals(KineticSim.MATCH_LOG_NAME, files[0].getName());
            String text = new String(Files.readAllBytes(files[0].toPath()), "UTF-8");
            assertTrue(text, text.contains(" I/opmode: " + KineticSim.TELEOP + ": INIT\n"));
            assertTrue(text, text.contains(" I/opmode: " + KineticSim.TELEOP + ": RUNNING\n"));
            assertTrue(text, text.contains(" I/opmode: " + KineticSim.TELEOP + ": STOPPED\n"));
            assertTrue(text, text.contains("made up by the Kinetic simulator"));
            // a second run keeps what is there
            FileOutputStream o = new FileOutputStream(files[0]);
            o.write("kept\n".getBytes("UTF-8"));
            o.close();
            KineticSim.installMatchLog(storage, new Date());
            assertEquals("kept\n", new String(Files.readAllBytes(files[0].toPath()), "UTF-8"));
            assertEquals(1, dir.listFiles().length);
        } finally {
            deleteTree(storage);
        }
    }

    @Test
    public void diagNoiseHasItsOwnSeed() {
        KineticSim a = new KineticSim(), b = new KineticSim();
        a.applySeed(9);
        b.applySeed(9);
        assertEquals(a.diagRnd.nextLong(), b.diagRnd.nextLong());
        assertTrue(KineticSim.diagSeed(KineticSim.SIM_SEED) != KineticSim.SIM_SEED);
        assertTrue(KineticSim.diagSeed(KineticSim.SIM_SEED) != KineticSim.visionSeed(KineticSim.SIM_SEED));
    }

    private static void deleteTree(File f) {
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) deleteTree(k);
        if (!f.delete()) f.deleteOnExit();
    }
}
