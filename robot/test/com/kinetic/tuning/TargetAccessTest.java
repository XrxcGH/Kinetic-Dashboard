package com.kinetic.tuning;

import com.kinetic.Kinetic;
import com.kinetic.core.Json;
import com.kinetic.tuning.fakes.Controller;
import com.kinetic.tuning.fakes.Direction;
import com.kinetic.tuning.fakes.FakeDrive;
import com.kinetic.tuning.fakes.FakeDriveIO;
import com.kinetic.tuning.fakes.FakeFollower;
import com.kinetic.tuning.fakes.FakeHardwareMap;
import com.kinetic.tuning.fakes.TeamConstants;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.util.Arrays;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

/** TargetAccess and FollowerBridge on synthetic team-shaped classes (DRIVE-TUNING-SPEC §4.3, §8 Library row). */
public class TargetAccessTest {
    static final String C = "com.kinetic.tuning.fakes.TeamConstants";
    static final double E = 1e-12;

    @Before
    public void reset() {
        TeamConstants.kV = 0.01;
        TeamConstants.ticks = 5;
        TeamConstants.direction = Direction.FORWARD;
        TeamConstants.PARAMS = new TeamConstants.Params();
        TeamConstants.Inner.gain = 0.5;
        TeamConstants.translational = Controller.proportional(0.1);
        TeamConstants.config.maxSpeed.set(10.0);
        TeamConstants.config.frontLeftDirection.set(Direction.FORWARD);
        TeamConstants.config.heading.set(Controller.proportional(1));
        TargetAccess.bindRoot(TargetAccess.FOLLOWER_ROOT, null);
    }

    @After
    public void unbind() {
        TargetAccess.bindRoot(TargetAccess.FOLLOWER_ROOT, null);
    }

    @Test
    public void staticFieldApplyAndRead() {
        TargetAccess.Result r = TargetAccess.apply(C + ".kV", "staticField", 0.02, null, null);
        assertTrue(r.error, r.ok);
        assertEquals(0.01, (Double) r.before, E);
        assertEquals(0.02, (Double) r.after, E);
        assertEquals(0.02, (Double) r.readBack, E);
        assertEquals("nextInit", r.applies);
        assertEquals(0.02, TeamConstants.kV, E);
        TargetAccess.Result read = TargetAccess.read(C + ".kV", "staticField");
        assertTrue(read.ok);
        assertEquals(0.02, (Double) read.readBack, E);
    }

    @Test
    public void validationRefusesBeforeSetting() {
        TargetAccess.Result r = TargetAccess.apply(C + ".kV", "staticField", 5.0, new double[]{0}, new double[]{1});
        assertFalse(r.ok);
        assertEquals(C + ".kV must be between 0 and 1, not 5.", r.error);
        assertEquals(0.01, TeamConstants.kV, E);
        r = TargetAccess.apply(C + ".kV", "staticField", Double.NaN, null, null);
        assertFalse(r.ok);
        assertTrue(r.error, r.error.contains("finite"));
        r = TargetAccess.apply(C + ".ticks", "staticField", 2.5, null, null);
        assertFalse(r.ok);
        assertTrue(r.error, r.error.contains("whole number"));
        assertEquals(5, TeamConstants.ticks);
        r = TargetAccess.apply(C + ".ticks", "staticField", 7.0, null, null);
        assertTrue(r.error, r.ok);
        assertEquals(7, TeamConstants.ticks);
        r = TargetAccess.apply(C + ".ticks", "staticField", 3e10, null, null);
        assertFalse(r.ok);
        assertTrue(r.error, r.error.contains("whole number from"));
        assertEquals(7, TeamConstants.ticks);
        r = TargetAccess.apply(C + ".FIXED", "staticField", 3.0, null, null);
        assertFalse(r.ok);
        assertTrue(r.error, r.error.contains("final"));
        r = TargetAccess.apply(C + ".kV", "staticField", "fast", null, null);
        assertFalse(r.ok);
        assertEquals(0.01, TeamConstants.kV, E);
    }

    @Test
    public void nestedInstanceFieldAndNestedClass() {
        TargetAccess.Result r = TargetAccess.apply(C + ".PARAMS.inPerTick", "nestedField", 0.0029, null, null);
        assertTrue(r.error, r.ok);
        assertEquals(1, (Double) r.before, E);
        assertEquals(0.0029, TeamConstants.PARAMS.inPerTick, E);
        assertEquals(0.0029, (Double) TargetAccess.read(C + ".PARAMS.inPerTick", "nestedField").readBack, E);
        r = TargetAccess.apply(C + ".Inner.gain", "staticField", 0.75, null, null);
        assertTrue(r.error, r.ok);
        assertEquals(0.75, TeamConstants.Inner.gain, E);
        r = TargetAccess.apply(C + "$Inner.gain", "staticField", 0.25, null, null);
        assertTrue(r.error, r.ok);
        assertEquals(0.25, TeamConstants.Inner.gain, E);
    }

    @Test
    public void configVarSetsAndRevertsOnAThrowingGet() {
        TargetAccess.Result r = TargetAccess.apply(C + ".config.maxSpeed", "configVar", 42.0, null, null);
        assertTrue(r.error, r.ok);
        assertEquals(10.0, (Double) r.before, E);
        assertEquals(42.0, (Double) r.readBack, E);
        // the library's get() throws for a negative value: the previous value is set back
        r = TargetAccess.apply(C + ".config.maxSpeed", "configVar", -1.0, null, null);
        assertFalse(r.ok);
        assertTrue(r.error, r.error.contains("set back"));
        assertTrue(r.error, r.error.contains("must not be negative"));
        assertEquals(42.0, TeamConstants.config.maxSpeed.get(), E);
        assertEquals(42.0, (Double) TargetAccess.read(C + ".config.maxSpeed", "configVar").readBack, E);
        // a previous value that cannot be read is never claimed as set back
        TeamConstants.config.maxSpeed.set(-5.0);
        r = TargetAccess.apply(C + ".config.maxSpeed", "configVar", -1.0, null, null);
        assertFalse(r.ok);
        assertTrue(r.error, r.error.contains("could not be read, so it was not set back"));
    }

    @Test
    public void enumByName() {
        TargetAccess.Result r = TargetAccess.apply(C + ".direction", "staticField", "REVERSE", null, null);
        assertTrue(r.error, r.ok);
        assertEquals("FORWARD", r.before);
        assertEquals("REVERSE", r.readBack);
        assertSame(Direction.REVERSE, TeamConstants.direction);
        r = TargetAccess.apply(C + ".config.frontLeftDirection", "configVar", "REVERSE", null, null);
        assertTrue(r.error, r.ok);
        assertSame(Direction.REVERSE, TeamConstants.config.frontLeftDirection.get());
        r = TargetAccess.apply(C + ".direction", "staticField", "SIDEWAYS", null, null);
        assertFalse(r.ok);
        assertTrue(r.error, r.error.contains("SIDEWAYS"));
        assertSame(Direction.REVERSE, TeamConstants.direction);
    }

    @Test
    public void setterOnTheBoundFollower() {
        FakeFollower f = new FakeFollower(null);
        TargetAccess.Result r = TargetAccess.apply("follower.setXVelocity", "setter", 61.5, null, null);
        assertFalse("no root bound yet", r.ok);
        TargetAccess.bindRoot(TargetAccess.FOLLOWER_ROOT, f);
        r = TargetAccess.apply("follower.setXVelocity", "setter", 61.5, null, null);
        assertTrue(r.error, r.ok);
        assertEquals("immediate", r.applies);
        assertEquals(50.0, (Double) r.before, E);
        assertEquals(61.5, (Double) r.readBack, E);
        assertEquals(61.5, f.getXVelocity(), E);
        r = TargetAccess.apply("follower.setOffsets", "setter", Arrays.asList((Object) 1.5, -2.0), null, null);
        assertTrue(r.error, r.ok);
        assertEquals(1.5, f.offsetX, E);
        assertEquals(-2.0, f.offsetY, E);
        r = TargetAccess.apply("follower.setEnabled", "setter", false, null, null);
        assertTrue(r.error, r.ok);
        assertFalse(f.enabled);
        assertEquals(61.5, (Double) TargetAccess.read("follower.setXVelocity", "setter").readBack, E);
        r = TargetAccess.apply("follower.setNothing", "setter", 1.0, null, null);
        assertFalse(r.ok);
        assertTrue(r.error, r.error.contains("setNothing"));
    }

    @Test
    public void factoryValueIntoAFieldAndAConfigVar() {
        String ctl = "com.kinetic.tuning.fakes.Controller#proportional";
        TargetAccess.Result r = TargetAccess.apply(C + ".translational=" + ctl, "factory", 0.2, null, null);
        assertTrue(r.error, r.ok);
        assertEquals(0.2, TeamConstants.translational.kP(), E);
        assertEquals("Controller(0.1)", r.before);
        assertEquals("Controller(0.2)", r.readBack);
        r = TargetAccess.apply(C + ".config.heading=" + ctl, "factory", 0.3, null, null);
        assertTrue(r.error, r.ok);
        assertEquals(0.3, TeamConstants.config.heading.get().kP(), E);
        r = TargetAccess.apply(C + ".translational=" + ctl, "factory", -5.0, new double[]{0}, null);
        assertFalse(r.ok);
        assertEquals(0.2, TeamConstants.translational.kP(), E);
        r = TargetAccess.apply(C + ".translational=com.kinetic.tuning.fakes.Nope#make", "factory", 1.0, null, null);
        assertFalse(r.ok);
        assertTrue(r.error, r.error.contains("not found"));
    }

    @Test
    public void topicApplyAndRead() {
        String name = "Drive Tuning Test/Topic kP";
        Kinetic.number(name, 0.5);
        TargetAccess.Result r = TargetAccess.apply(name, "topic", 0.8, null, null);
        assertTrue(r.error, r.ok);
        assertEquals("immediate", r.applies);
        assertEquals(0.8, (Double) r.readBack, E);
        assertEquals(0.8, Kinetic.number(name, 0.5), E);
        assertEquals(0.8, (Double) TargetAccess.read(name, "topic").readBack, E);
    }

    @Test
    public void neverThrows() {
        String[] kinds = {"staticField", "nestedField", "configVar", "setter", "topic", "factory", "bogus", null};
        String[] paths = {null, "", "x", "no.such.Clazz.FIELD", C, C + ".", C + ".PARAMS.missing", C + ".config",
                "follower.", "=#", C + ".kV=#"};
        Object[] values = {null, 1.0, "text", Arrays.asList(1.0, "a"), Double.POSITIVE_INFINITY, new Object()};
        for (String k : kinds) {
            for (String p : paths) {
                for (Object v : values) {
                    TargetAccess.Result r = TargetAccess.apply(p, k, v, new double[0], null);
                    assertNotNull(r);
                    if (!r.ok) assertNotNull(p + " " + k, r.error);
                }
                TargetAccess.Result r = TargetAccess.read(p, k);
                assertNotNull(r);
                if (!r.ok) assertNotNull(r.error);
            }
        }
        assertEquals(0.01, TeamConstants.kV, E);
    }

    // ------------------------------------------------------------------------------------------------ bridge

    @Test
    public void bridgeBuildsFromAFactoryMethodOrAConstructor() {
        FakeHardwareMap hw = new FakeHardwareMap();
        Object f = FollowerBridge.create("com.kinetic.tuning.fakes.FakeFactories#createFollower", hw);
        assertTrue(f instanceof FakeFollower);
        assertSame(hw, ((FakeFollower) f).hardwareMap);
        assertTrue(FollowerBridge.create("com.kinetic.tuning.fakes.FakeFactories#plain", hw) instanceof FakeFollower);
        Object d = FollowerBridge.create("new com.kinetic.tuning.fakes.FakeDrive", hw);
        assertTrue(d instanceof FakeDrive);
        assertSame(hw, ((FakeDrive) d).hardwareMap);
        assertEquals(0, ((FakeDrive) d).start.x, E);
        assertTrue(FollowerBridge.create("new com.kinetic.tuning.fakes.FakeFollower", hw) instanceof FakeFollower);
    }

    @Test
    public void bridgeFailuresAreSentences() {
        String[] err = new String[1];
        assertNull(FollowerBridge.create("com.kinetic.tuning.fakes.FakeFactories#broken", new FakeHardwareMap(), err));
        assertTrue(err[0], err[0].contains("motor leftFront was not found"));
        assertNull(FollowerBridge.create("com.example.Missing#make", null, err));
        assertTrue(err[0], err[0].contains("not found"));
        assertNull(FollowerBridge.create("nonsense", null, err));
        assertTrue(err[0], err[0].contains("pkg.Class#method"));
        assertNull(FollowerBridge.create(null, null, err));
        assertNull(FollowerBridge.create("new com.kinetic.tuning.fakes.Controller", new FakeHardwareMap(), err));
        assertTrue(err[0], err[0].contains("constructor"));
        Object[] out = FollowerBridge.call(new FakeFollower(null), "scale", new Object[]{3.0}, err);
        assertEquals(6.0, (Double) out[0], E);
        assertNull(FollowerBridge.call(null, "scale", null, err));
        assertNull(FollowerBridge.call(new FakeFollower(null), "missing", null, err));
    }

    @Test
    public void stopDirectZeroesTheMotors() {
        FakeDriveIO io = new FakeDriveIO(4);
        io.setPowers(new double[]{0.5, 0.5, 0.5, 0.5});
        FollowerBridge.stopDirect(io);
        assertEquals(0, io.maxAbsPower(), E);
        FollowerBridge.stopDirect(null);
    }

    @Test
    public void driveTestsApplyReadAndRebuild() {
        DriveTests dt = new DriveTests(new FakeDriveIO(4));
        Map<String, Object> target = Json.obj("id", "kV", "path", C + ".kV", "kind", "staticField", "applies", "deploy",
                "valid", Json.obj("min", 0.0, "max", 1.0));
        Map<String, Object> a = dt.apply(target, 0.03);
        assertNull((String) a.get("error"), a.get("error"));
        assertEquals("deploy", a.get("applies"));
        assertEquals(0.03, (Double) a.get("readBack"), E);
        assertSame(target, a.get("target"));
        a = dt.apply(target, 3.0);
        assertTrue(String.valueOf(a.get("error")).contains("between 0 and 1"));
        Map<String, Object> rd = dt.read(target);
        assertEquals(0.03, (Double) rd.get("readBack"), E);

        Map<String, Object> rb = dt.rebuild("com.kinetic.tuning.fakes.FakeFactories#createFollower", new FakeHardwareMap());
        assertEquals(Boolean.TRUE, rb.get("ok"));
        Map<String, Object> setter = Json.obj("id", "xv", "path", "follower.setXVelocity", "kind", "setter",
                "applies", "immediate");
        a = dt.apply(setter, 70.0);
        assertNull(a.get("error"));
        assertEquals(70.0, ((FakeFollower) dt.follower()).getXVelocity(), E);
        rb = dt.rebuild("com.kinetic.tuning.fakes.FakeFactories#broken", new FakeHardwareMap());
        assertEquals(Boolean.FALSE, rb.get("ok"));
        assertTrue(String.valueOf(rb.get("error")).contains("leftFront"));
    }
}
