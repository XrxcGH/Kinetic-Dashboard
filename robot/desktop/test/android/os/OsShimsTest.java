package android.os;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/** android.os stand-ins: system properties, process ids, the debugger check, and the inert file observer. */
public class OsShimsTest {
    @Test public void systemPropertiesFollowAndroidRules() {
        assertEquals("fallback", SystemProperties.get("kinetic.test.none", "fallback"));
        assertEquals("", SystemProperties.get("kinetic.test.none"));
        SystemProperties.set("kinetic.test.int", "42");
        assertEquals(42, SystemProperties.getInt("kinetic.test.int", 0));
        assertEquals(7L, SystemProperties.getLong("kinetic.test.none", 7L));
        SystemProperties.set("kinetic.test.bool", "on");
        assertTrue(SystemProperties.getBoolean("kinetic.test.bool", false));
        SystemProperties.set("kinetic.test.bool", "0");
        assertFalse(SystemProperties.getBoolean("kinetic.test.bool", true));
    }

    @Test public void processAndDebug() {
        assertTrue(Process.myPid() > 0);
        assertTrue(Process.myTid() > 0);
        assertFalse(Debug.waitingForDebugger());
    }

    @Test public void fileObserverWatchesButReportsNothing() {
        final int[] events = { 0 };
        FileObserver o = new FileObserver("/tmp", FileObserver.CREATE) {
            @Override public void onEvent(int event, String path) { events[0]++; }
        };
        o.startWatching();
        assertTrue(o.isWatching());
        o.stopWatching();
        assertFalse(o.isWatching());
        assertEquals(0, events[0]);
    }
}
