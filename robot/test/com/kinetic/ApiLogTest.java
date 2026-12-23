package com.kinetic;

import com.kinetic.core.KineticCore;
import com.kinetic.core.LogSink;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

/** The limits of the API's log lines. */
public class ApiLogTest {
    private final List<String> logs = Collections.synchronizedList(new ArrayList<String>());

    @Before
    public void setUp() {
        KineticCore.get().setLogSink(new LogSink() {
            @Override
            public void log(String level, String src, String msg) {
                logs.add(msg);
            }
        });
    }

    @After
    public void tearDown() {
        KineticCore.get().setLogSink(null);
    }

    private int count(String msg) {
        return Collections.frequency(logs, msg);
    }

    @Test
    public void manyFailuresDoNotRepeatAOnceWarning() {
        ApiLog.logOnce("ApiLogTest.once", "warn", "said once");
        for (int i = 0; i < 1200; i++) ApiLog.failOnce("ApiLogTest", "fail" + i, new RuntimeException("x"));
        ApiLog.logOnce("ApiLogTest.once", "warn", "said once");
        assertEquals(1, count("said once"));
    }

    @Test
    public void onceWarningsAreBounded() throws Exception {
        java.lang.reflect.Field f = ApiLog.class.getDeclaredField("ONCE");
        f.setAccessible(true);
        java.util.Map<?, ?> once = (java.util.Map<?, ?>) f.get(null);
        java.util.Map<Object, Object> before = new java.util.HashMap<Object, Object>(once);
        try {
            for (int i = 0; i < 3000; i++) ApiLog.logOnce("ApiLogTest.many" + i, "warn", "many");
            assertTrue("" + once.size(), once.size() <= 1000);
        } finally {
            once.keySet().retainAll(before.keySet()); // room for the warnings other tests look for
        }
    }
}
