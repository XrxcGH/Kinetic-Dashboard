// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

/**
 * The Limelight 3A camera proxy (/camera/limelight), the 5800/5801 port forwarders that make the Limelight web UI
 * reachable from the laptop, and the allow-listed REST proxy at /limelight/api ({@link LimelightApi}, port 5807). They
 * exist only while the robot has a Limelight: a Limelight 3A in the active hardware configuration, or a non-default
 * host set by team code. Everything else (no Limelight configured, the host set to null, or competition mode)
 * unregisters the camera, closes the ports, and turns the REST proxy off. While another
 * tool owns 5800 and 5801 (Panels' Limelight proxy, see {@link #update(String, Boolean, boolean)}), the camera stays
 * and only the forwarders are left closed.
 */
public final class LimelightLink {
    /** Where the Limelight 3A sits on the Control Hub's USB network (the default of Kinetic.limelightHost). */
    public static final String DEFAULT_HOST = "172.29.0.1";
    public static final String CAMERA = "Limelight";
    public static final int STREAM_PORT = 5800;
    public static final int UI_PORT = 5801;
    /** The Limelight's REST port, forwarded at {@link LimelightApi#ROUTE}. */
    public static final int API_PORT = LimelightApi.DEFAULT_PORT;

    private final KineticCore core;
    private final int streamListen, streamTarget, uiListen, uiTarget;
    private String host; // in use; null = off
    private boolean skipForwarders; // another tool owns the forwarded ports: camera only
    private PortForwarder stream, ui;
    private final LimelightApi api;

    /**
     * The link on the Limelight's standard ports (5800, 5801, and REST 5807), off until {@link #update} finds one. Its
     * REST proxy is registered at {@link LimelightApi#ROUTE} now and answers 503 while the link is off.
     *
     * @param core the core that serves the camera and the REST proxy
     */
    public LimelightLink(KineticCore core) {
        this(core, STREAM_PORT, STREAM_PORT, UI_PORT, UI_PORT, API_PORT);
    }

    /**
     * Custom forwarder ports (tests), with the standard REST port; listen ports may be 0 for ephemeral ones.
     *
     * @param core         the core that serves the camera and the REST proxy
     * @param streamListen the local stream port (0 for any)
     * @param streamTarget the Limelight's stream port
     * @param uiListen     the local web UI port (0 for any)
     * @param uiTarget     the Limelight's web UI port
     */
    public LimelightLink(KineticCore core, int streamListen, int streamTarget, int uiListen, int uiTarget) {
        this(core, streamListen, streamTarget, uiListen, uiTarget, API_PORT);
    }

    /**
     * Custom ports (tests and the simulator); listen ports may be 0 for ephemeral ones.
     *
     * @param core         the core that serves the camera and the REST proxy
     * @param streamListen the local stream port (0 for any)
     * @param streamTarget the Limelight's stream port
     * @param uiListen     the local web UI port (0 for any)
     * @param uiTarget     the Limelight's web UI port
     * @param apiTarget    the Limelight's REST port ({@link #API_PORT} on a robot)
     */
    public LimelightLink(KineticCore core, int streamListen, int streamTarget, int uiListen, int uiTarget,
            int apiTarget) {
        this.core = core;
        this.streamListen = streamListen;
        this.streamTarget = streamTarget;
        this.uiListen = uiListen;
        this.uiTarget = uiTarget;
        this.api = new LimelightApi(core, apiTarget);
        api.register();
    }

    /**
     * Which host the link should use, or null for off.
     *
     * @param requested  Kinetic.limelightHost (null or empty turns it off; anything but the default always wins)
     * @param configured whether the active hardware configuration has a Limelight 3A: TRUE, FALSE, or null while the
     *                   hardware map is not loaded yet (then the current state is kept)
     * @param current    the host in use, or null
     */
    public static String targetHost(String requested, Boolean configured, String current) {
        String h = requested == null ? "" : requested.trim();
        if (h.isEmpty()) return null;
        if (!DEFAULT_HOST.equals(h)) return h;
        if (configured == null) return current == null ? null : h;
        return configured ? h : null;
    }

    /**
     * Applies a new request (see {@link #targetHost}) and keeps the current forwarder choice (see
     * {@link #update(String, Boolean, boolean)}); does nothing when the outcome does not change.
     */
    public synchronized void update(String requested, Boolean configured) {
        update(requested, configured, skipForwarders);
    }

    /**
     * Applies a new request (see {@link #targetHost}); does nothing when neither the host nor {@code skipForwarders}
     * changes.
     *
     * @param skipForwarders true while Panels' Limelight proxy owns ports 5800 and 5801: the camera proxy
     *                       ({@code /camera/limelight}) stays registered, but the forwarders are closed or never opened.
     *                       Turning it off with a host set opens them as usual.
     */
    public synchronized void update(String requested, Boolean configured, boolean skipForwarders) {
        String want = targetHost(requested, configured, host);
        boolean sameHost = want == null ? host == null : want.equals(host);
        if (sameHost && skipForwarders == this.skipForwarders) return;
        this.skipForwarders = skipForwarders;
        if (want == null) {
            if (host == null) return; // only the forwarder choice changed while off
            boolean disabled = requested == null || requested.trim().isEmpty();
            off(disabled ? "Kinetic.limelightHost is not set" : "no Limelight 3A in the hardware configuration");
            return;
        }
        host = want;
        core.camera(CAMERA, "http://" + want + ":" + streamTarget + "/");
        api.setHost(want);
        if (skipForwarders) {
            closeForwarders();
            core.logInternal("info", "Limelight at " + want + ": camera at " + KineticCore.cameraPath(CAMERA)
                    + ". Panels' Limelight proxy owns " + STREAM_PORT + " and " + UI_PORT
                    + "; Kinetic's forwarders are off");
            return;
        }
        if (stream == null) stream = new PortForwarder(core, streamListen, want, streamTarget);
        else stream.setTargetHost(want);
        if (ui == null) ui = new PortForwarder(core, uiListen, want, uiTarget);
        else ui.setTargetHost(want);
        boolean streamOk = stream.start();
        boolean uiOk = ui.start();
        String ports = streamOk && uiOk ? "ports " + streamListen + " and " + uiListen
                : streamOk ? "port " + streamListen + " only" : uiOk ? "port " + uiListen + " only" : null;
        core.logInternal("info", "Limelight at " + want + ": camera at " + KineticCore.cameraPath(CAMERA)
                + (ports != null ? ", web UI forwarded on " + ports : ", web UI not forwarded (ports in use)"));
    }

    /** Unregisters the camera, closes the forwarded ports, and turns the REST proxy off. */
    public synchronized void off() {
        off("turned off");
    }

    private void off(String why) {
        if (host == null) return;
        host = null;
        api.setHost(null);
        core.removeCamera(CAMERA);
        closeForwarders();
        core.logInternal("info", "Limelight camera, port forwarding, and REST proxy are off (" + why + ")");
    }

    private void closeForwarders() {
        if (stream != null) stream.stop();
        if (ui != null) ui.stop();
        stream = null;
        ui = null;
    }

    /** True while the forwarders are left to another tool (the last {@code skipForwarders} passed to update; tests). */
    synchronized boolean skipsForwarders() {
        return skipForwarders;
    }

    /**
     * The REST proxy this link owns; its host follows the link's (null while off).
     *
     * @return the proxy registered at {@link LimelightApi#ROUTE}
     */
    public LimelightApi api() {
        return api;
    }

    /** The host in use, or null when off. */
    public synchronized String host() {
        return host;
    }

    /** True while the link has a host: the camera, the forwarders (unless skipped), and the REST proxy are on. */
    public synchronized boolean isOn() {
        return host != null;
    }

    /** The stream forwarder's bound port, or -1 (tests). */
    synchronized int streamPort() {
        return stream == null ? -1 : stream.localPort();
    }

    /** The UI forwarder's bound port, or -1 (tests). */
    synchronized int uiPort() {
        return ui == null ? -1 : ui.localPort();
    }
}
