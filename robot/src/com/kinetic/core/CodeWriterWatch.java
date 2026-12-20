// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

/**
 * Tells whether robot code writes a topic that the core also publishes, so the core can step aside while it does (one
 * writer per topic). The core looks only when it is about to publish (for {@code Robot/LoopMs}: once a second) and
 * compares the topic's write count ({@link Topic#writeCount()}: every value write, an unchanged value included) with the
 * count after its own last write or look. A write it did not make is robot code's: the core then holds off for
 * {@code holdNanos} after the look that saw it, and resumes once robot code has stopped writing for that long. A topic
 * that robot code only declared (no value yet) does not count.
 *
 * <p>Never allocates. Not thread-safe: the core calls it under a lock.
 */
final class CodeWriterWatch {
    private final long holdNanos;
    /** The topic object at the last look or own write (a removed and re-created topic is a new object). */
    private Topic topic;
    /** Its write count then. */
    private long seen;
    private boolean codeSeen;
    private long lastCodeNanos;

    CodeWriterWatch(long holdNanos) {
        this.holdNanos = holdNanos;
    }

    /**
     * Looks at the topic ({@code t}: the store's current topic of that name, or null) at {@code nowNanos}
     * (System.nanoTime) and returns true while robot code holds it: it wrote the topic since the last look, or did within
     * the hold.
     */
    boolean codeHolds(Topic t, long nowNanos) {
        long w = t == null ? 0 : t.writeCount();
        boolean wrote = t != topic ? w > 0 : w != seen;
        topic = t;
        seen = w;
        if (wrote) {
            codeSeen = true;
            lastCodeNanos = nowNanos;
        }
        return codeSeen && nowNanos - lastCodeNanos < holdNanos;
    }

    /** The core wrote the topic itself: writes up to now are its own. */
    void ownWrite(Topic t) {
        topic = t;
        seen = t == null ? 0 : t.writeCount();
    }

    /** Forgets robot code's writes (a new OpMode): writes up to now do not count, and nothing is held. */
    void reset(Topic t) {
        ownWrite(t);
        codeSeen = false;
    }
}
