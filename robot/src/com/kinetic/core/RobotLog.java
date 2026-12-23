// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.util.ArrayDeque;
import java.util.Locale;

/** The Kinetic log: each line goes to the app, to the ring that a new client's sync replays, and to the platform's log. */
final class RobotLog {
    private static final int LOG_RING_SIZE = 200;

    private final KineticCore core;
    final ArrayDeque<String> logRing = new ArrayDeque<String>();
    /** Number of the last line put in logRing (guarded by logRing): a client skips a broadcast its sync replayed. */
    long logSeq;
    volatile LogSink logSink;

    RobotLog(KineticCore core) {
        this.core = core;
    }

    void log(String level, String src, String msg) {
        try {
            String lv = normalizeLevel(level);
            String s = src == null || src.isEmpty() ? "robot" : src;
            String m = msg == null ? "" : msg;
            if (core.competition.off) {
                // competition mode: only the robot's own log file (no in-memory ring, nothing queued for the app)
                LogSink offSink = logSink;
                if (offSink != null) offSink.log(lv, s, m);
                return;
            }
            String json = Json.write(Json.obj("t", "log", "ts", KineticCore.round3(KineticCore.now()),
                    "level", lv, "src", s, "msg", m));
            boolean transient_ = "notify".equals(s) || "selectTab".equals(s);
            long seq = 0;
            if (!transient_) {
                synchronized (logRing) {
                    seq = ++logSeq;
                    logRing.addLast(json);
                    while (logRing.size() > LOG_RING_SIZE) logRing.removeFirst();
                }
            }
            if (core.running) core.broadcaster.outbox.add(new Broadcaster.Out(null, json, !transient_, 0, seq));
            LogSink sink = logSink;
            if (sink != null) sink.log(lv, s, m);
        } catch (Throwable ignored) {
            // never throw into robot code
        }
    }

    static String normalizeLevel(String level) {
        if (level == null) return "info";
        String l = level.toLowerCase(Locale.ROOT);
        if (l.startsWith("warn")) return "warn";
        if (l.startsWith("err")) return "error";
        if (l.startsWith("debug") || l.startsWith("verbose")) return "debug";
        return "info";
    }
}
