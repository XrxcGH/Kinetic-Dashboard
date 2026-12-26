// SPDX-License-Identifier: Apache-2.0
package com.kinetic;

import java.util.concurrent.ConcurrentHashMap;

/** The API's log lines about failed or misused calls, limited so a call in a loop cannot flood the log. */
final class ApiLog {
    private static final ConcurrentHashMap<String, long[]> FAILS = new ConcurrentHashMap<String, long[]>();
    /** The keys of {@link #logOnce}, apart from FAILS, which is emptied when it is full. */
    private static final ConcurrentHashMap<String, Boolean> ONCE = new ConcurrentHashMap<String, Boolean>();
    private static final int MAX_ONCE = 500;
    private static final long REPEAT_NANOS = 10000000000L;

    private ApiLog() {
    }

    /**
     * Logs a failure of a per-loop call without flooding the log: the first failure per call and topic is logged, then
     * at most one "(repeated N times)" line every 10 s. Never throws.
     */
    static void failOnce(String what, String name, Throwable t) {
        try {
            String key = what + "(" + name + ")";
            long now = System.nanoTime();
            long[] st = FAILS.get(key);
            if (st == null) {
                if (FAILS.size() > 500) FAILS.clear();
                FAILS.put(key, new long[]{0, now});
                Kinetic.core().logInternal("error", key + " failed: " + t);
                return;
            }
            long repeated = -1;
            synchronized (st) {
                st[0]++;
                if (now - st[1] >= REPEAT_NANOS) {
                    repeated = st[0];
                    st[0] = 0;
                    st[1] = now;
                }
            }
            if (repeated > 0) {
                Kinetic.core().logInternal("error", key + " failed again (repeated " + repeated + " times): " + t);
            }
        } catch (Throwable ignored) {
            // never throw into robot code
        }
    }

    /**
     * Logs a message once per key (warnings about how an API is used). After {@value #MAX_ONCE} keys (names built in a
     * loop), new ones are not logged, so neither the memory nor the log grows without end.
     */
    static void logOnce(String key, String level, String msg) {
        try {
            if (ONCE.size() >= MAX_ONCE || ONCE.putIfAbsent(key, Boolean.TRUE) != null) return;
            Kinetic.core().logInternal(level, msg);
        } catch (Throwable ignored) {
        }
    }
}
