package org.firstinspires.ftc.robotcore.internal.opmode;

import com.kinetic.desktop.testcode.TestIterativeOpMode;
import com.kinetic.desktop.testcode.TestLinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.OpModeManagerImpl;
import com.qualcomm.robotcore.util.RobotLog;

import org.junit.Test;

import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotSame;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

/** FIRST's OpMode registry: registration order and duplicates, locking, and Sinister's swap by reflection. */
public class RegisteredOpModesTest {
    private static List<String> names(RegisteredOpModes r) {
        List<String> out = new ArrayList<>();
        for (OpModeMeta m : r.getOpModes()) out.add(m.name);
        return out;
    }

    @Test public void registersClassesAndInstances() {
        RegisteredOpModes r = new RegisteredOpModes();
        r.register(RegisteredOpModes.DEFAULT_OP_MODE_METADATA, OpModeManagerImpl.DefaultOpMode.class);
        r.register("Linear", TestLinearOpMode.class);
        TestIterativeOpMode instance = new TestIterativeOpMode();
        r.register("Instance", instance);
        r.opmodesAreRegistered = true;
        assertTrue(names(r).containsAll(java.util.Arrays.asList(OpModeManagerImpl.DEFAULT_OP_MODE_NAME, "Linear", "Instance")));
        assertTrue(r.isOpmodeRegistered(r.getOpModeMetadata("Linear")));
        assertSame(instance, r.getOpMode("Instance"));
        assertTrue(r.getOpMode("Linear") instanceof TestLinearOpMode);
        assertNotSame(r.getOpMode("Linear"), r.getOpMode("Linear"));
        assertNull(r.getOpMode("Nope"));
        assertEquals("Linear", r.getOpModeMetadata("Linear").name);
        OpModeMeta linear = r.getOpModeMetadata("Linear");
        r.unregister(linear);
        assertFalse(r.isOpmodeRegistered(linear));
        assertNull(r.getOpModeMetadata("Linear"));
    }

    @Test public void duplicateNameKeepsTheFirstAndWarns() {
        RegisteredOpModes r = new RegisteredOpModes();
        RobotLog.clearGlobalWarningMsg();
        r.register("Same", TestLinearOpMode.class);
        r.register("Same", new TestIterativeOpMode());
        r.opmodesAreRegistered = true;
        assertTrue(r.getOpMode("Same") instanceof TestLinearOpMode);
        assertEquals(1, names(r).stream().filter("Same"::equals).count());
    }

    @Test public void lockingIsReentrant() {
        final RegisteredOpModes r = new RegisteredOpModes();
        r.lockOpModesWhile(() -> {
            assertTrue(r.opModesAreLocked);
            r.lockOpModesWhile(() -> assertTrue(r.opModesAreLocked));
            assertTrue("inner unlock must not release the outer lock", r.opModesAreLocked);
        });
        assertFalse(r.opModesAreLocked);
        assertEquals(Integer.valueOf(3), r.lockOpModesWhile(() -> 3));
    }

    @Test public void sinisterCanSwapTheInstance() throws Exception {
        RegisteredOpModes original = RegisteredOpModes.getInstance();
        Field instance = RegisteredOpModes.class.getDeclaredClasses()[0].getDeclaredField("theInstance");
        instance.setAccessible(true);
        RegisteredOpModes replacement = new RegisteredOpModes() { };
        Field tag = RegisteredOpModes.class.getDeclaredField("TAG");
        Object oldTag = tag.get(null);
        try {
            instance.set(null, replacement);
            tag.set(null, "SinisterRegisteredOpModes");
            assertSame(replacement, RegisteredOpModes.getInstance());
            assertEquals("SinisterRegisteredOpModes", RegisteredOpModes.TAG);
        } finally {
            instance.set(null, original);
            tag.set(null, oldTag);
        }
    }
}
