// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;

/** The registered cameras: their routes, and their entries in hello and /api/info. */
final class CameraRoutes {
    private final KineticCore core;
    final CopyOnWriteArrayList<Map<String, Object>> cameras = new CopyOnWriteArrayList<Map<String, Object>>();

    CameraRoutes(KineticCore core) {
        this.core = core;
    }

    /** See {@link KineticCore#camera}. */
    void camera(String name, String upstreamUrl) {
        String path = KineticCore.cameraPath(name);
        HttpHandler existing = unwrapCamera(core.http.routes.get(path));
        if (existing instanceof MjpegProxy) {
            ((MjpegProxy) existing).setUpstream(upstreamUrl);
        } else {
            putCameraRoute(path, new MjpegProxy(name, upstreamUrl));
        }
        addCameraInfo(name, path, null);
    }

    /** See {@link KineticCore#camera}. */
    void camera(String name, HttpHandler handler) {
        String path = KineticCore.cameraPath(name);
        putCameraRoute(path, handler);
        addCameraInfo(name, path, null);
    }

    /** See {@link KineticCore#camera}. */
    void camera(String name, HttpHandler handler, int maxFps, int maxWidthPx, int quality) {
        String path = KineticCore.cameraPath(name);
        putCameraRoute(path, handler);
        Map<String, Object> caps = new LinkedHashMap<String, Object>();
        if (maxFps > 0) caps.put("maxFps", maxFps);
        if (maxWidthPx > 0) caps.put("maxWidthPx", maxWidthPx);
        if (quality > 0) caps.put("quality", quality);
        addCameraInfo(name, path, caps);
    }

    /** Routes a camera through its counting wrapper; a replaced handler that is Closeable is closed. */
    private void putCameraRoute(String path, HttpHandler handler) {
        HttpHandler cur = core.http.routes.get(path);
        if (cur instanceof CountedCamera && ((CountedCamera) cur).inner == handler) return;
        HttpHandler old = unwrapCamera(cur);
        core.http.routes.put(path, handler instanceof CountedCamera ? handler : new CountedCamera(handler));
        if (old != handler) closeCamera(old);
    }

    private static HttpHandler unwrapCamera(HttpHandler h) {
        return h instanceof CountedCamera ? ((CountedCamera) h).inner : h;
    }

    /** Closes a camera handler that holds resources (java.io.Closeable); never throws. */
    private static void closeCamera(HttpHandler h) {
        if (!(h instanceof java.io.Closeable)) return;
        try {
            ((java.io.Closeable) h).close();
        } catch (Throwable ignored) {
        }
    }

    /**
     * Lists a camera, or updates its entry in place (same position). Registering it again unchanged does nothing, so a
     * camera call repeated every loop neither allocates nor copies the list.
     */
    private void addCameraInfo(String name, String path, Map<String, Object> caps) {
        synchronized (core) {
            Map<String, Object> want = caps != null && !caps.isEmpty() ? caps : null;
            for (int i = 0; i < cameras.size(); i++) {
                Map<String, Object> c = cameras.get(i);
                if (!name.equals(c.get("name"))) continue;
                Object had = c.get("stream");
                if (path.equals(c.get("url")) && (want == null ? had == null : want.equals(had))) return;
                cameras.set(i, cameraInfo(name, path, want));
                return;
            }
            cameras.add(cameraInfo(name, path, want));
        }
    }

    private static Map<String, Object> cameraInfo(String name, String path, Map<String, Object> caps) {
        Map<String, Object> info = Json.obj("name", name, "url", path);
        if (caps != null) info.put("stream", caps);
        return info;
    }

    /**
     * The camera entries for hello and /api/info: name, url, the caps ({@code stream}) when the camera reports them, and
     * {@code live} = {fps, kbps, viewers} counted over the last second for every camera this server serves.
     */
    List<Object> cameraEntries() {
        List<Object> out = new ArrayList<Object>();
        long now = CountedCamera.nowMs();
        for (Map<String, Object> c : cameras) {
            Map<String, Object> e = new LinkedHashMap<String, Object>(c);
            HttpHandler h = core.http.routes.get(String.valueOf(c.get("url")));
            if (h instanceof CountedCamera) e.put("live", ((CountedCamera) h).live(now));
            out.add(e);
        }
        return out;
    }

    /** See {@link KineticCore#removeCamera}. */
    boolean removeCamera(String name) {
        if (name == null) return false;
        boolean removed = false;
        for (Map<String, Object> c : cameras) {
            if (name.equals(c.get("name"))) {
                cameras.remove(c);
                removed = true;
            }
        }
        if (removed) closeCamera(unwrapCamera(core.http.routes.remove(KineticCore.cameraPath(name))));
        return removed;
    }

    /** See {@link KineticCore#cameraNames}. */
    List<String> cameraNames() {
        List<String> out = new ArrayList<String>();
        for (Map<String, Object> c : cameras) out.add(String.valueOf(c.get("name")));
        return out;
    }
}
