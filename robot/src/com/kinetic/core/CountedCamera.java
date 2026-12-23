// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.io.IOException;
import java.io.OutputStream;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * Wraps a camera's handler and counts what it serves: connected viewers, bytes, and frames (one per multipart
 * boundary, or one per response for a single image). Each connection keeps its own 1 s window; a camera reports the
 * highest frame rate of its viewers (each viewer gets the same stream), the sum of their data rates, and the viewer
 * count. Thread safe; nothing is allocated per frame or per write (only per connection).
 */
final class CountedCamera implements HttpHandler {
    /** Length of one counting window. */
    static final long WINDOW_MS = 1000;
    final HttpHandler inner;
    final CopyOnWriteArrayList<CountingStream> viewers = new CopyOnWriteArrayList<CountingStream>();

    CountedCamera(HttpHandler inner) {
        this.inner = inner;
    }

    static long nowMs() {
        return System.nanoTime() / 1000000L;
    }

    @Override
    public void handle(HttpUtil.Request req, OutputStream out) throws IOException {
        CountingStream cs = new CountingStream(out, nowMs());
        viewers.add(cs);
        try {
            inner.handle(req, cs);
        } finally {
            viewers.remove(cs);
        }
    }

    /** {fps, kbps, viewers} over each viewer's last full window (0 with no viewers). */
    Map<String, Object> live(long now) {
        double fps = 0, kbps = 0;
        int n = 0;
        for (CountingStream cs : viewers) {
            n++;
            synchronized (cs) {
                cs.roll(now);
                if (cs.fps > fps) fps = cs.fps;
                kbps += cs.kbps;
            }
        }
        return Json.obj("fps", Math.round(fps * 10) / 10.0, "kbps", Math.round(kbps * 10) / 10.0, "viewers", n);
    }
}
