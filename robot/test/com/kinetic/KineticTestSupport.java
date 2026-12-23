package com.kinetic;

import com.kinetic.core.CoreTestAccess;
import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;
import com.kinetic.core.TopicStore;

import java.util.Map;

import static org.junit.Assert.assertNotNull;

/** Shared helpers for the facade tests (they use the process-wide KineticCore, like robot code). */
final class KineticTestSupport {
    private KineticTestSupport() {
    }

    static KineticCore core() {
        return KineticCore.get();
    }

    static TopicStore store() {
        return KineticCore.get().topics();
    }

    /** A clean store, competition mode off, and the singleton server stopped (as it is when no test started it). */
    static void reset() {
        KineticCore c = KineticCore.get();
        if (c.off()) c.setCompetitionVote(KineticCore.VOTE_CODE | KineticCore.VOTE_FILE | KineticCore.VOTE_APP, false);
        if (c.isRunning()) c.stop();
        CoreTestAccess.clear(c.topics());
        MatchState.resetMatchForTests();
    }

    static Topic topic(String name) {
        Topic t = store().get(name);
        assertNotNull("topic " + name, t);
        return t;
    }

    static Object value(String name) {
        return topic(name).value();
    }

    static Object meta(String name, String key) {
        Map<String, Object> m = topic(name).meta();
        return m == null ? null : m.get(key);
    }

    /** The value as the app receives it (JSON text). */
    static String wire(String name) {
        return Json.write(value(name));
    }
}
