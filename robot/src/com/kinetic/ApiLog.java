// SPDX-License-Identifier: Apache-2.0
package com.kinetic;

import java.util.concurrent.ConcurrentHashMap;

/** The API's log lines about failed or misused calls, limited so a call in a loop cannot flood the log. */
final class ApiLog {
    private static final ConcurrentHashMap<String, long[]> FAILS = new ConcurrentHashMap<String, long[]>();

    private ApiLog() {
    }

    /**
     * Logs a failure of a per-loop call without flooding the log: the first failure per call and topic is logged, then
     * at most one "(repeated N times)" line every 10 s. Never throws.
     */
    static void failOnce(String what, String name, Throwable t) {
        try {
            String key = what + "(" + name + ")";
            long now = System.currentTimeMillis();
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
                if (now - st[1] >= 10000) {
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

    /** Logs a message once per key (warnings about how an API is used). */
    static void logOnce(String key, String level, String msg) {
        try {
            if (FAILS.putIfAbsent("once:" + key, new long[]{0, 0}) == null) Kinetic.core().logInternal(level, msg);
        } catch (Throwable ignored) {
        }
    }
}
