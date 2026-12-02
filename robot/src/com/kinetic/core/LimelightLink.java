package com.kinetic.core;

/**
 * The Limelight 3A camera proxy (/camera/limelight) and the 5800/5801 port forwarders that make the Limelight web UI
 * reachable from the laptop. They exist only while the robot has a Limelight: a Limelight 3A in the active hardware
 * configuration, or a non-default host set by team code. Everything else (no Limelight configured, or the host set to
 * null) unregisters the camera and closes the ports.
 */
public final class LimelightLink {
    /** Where the Limelight 3A sits on the Control Hub's USB network (the default of Kinetic.limelightHost). */
    public static final String DEFAULT_HOST = "172.29.0.1";
    public static final String CAMERA = "Limelight";
    public static final int STREAM_PORT = 5800;
    public static final int UI_PORT = 5801;

    private final KineticCore core;
    private final int streamListen, streamTarget, uiListen, uiTarget;
    private String host; // in use; null = off
    private PortForwarder stream, ui;

    public LimelightLink(KineticCore core) {
        this(core, STREAM_PORT, STREAM_PORT, UI_PORT, UI_PORT);
    }

    /** Custom ports (tests): listen ports may be 0 for ephemeral ones. */
    public LimelightLink(KineticCore core, int streamListen, int streamTarget, int uiListen, int uiTarget) {
        this.core = core;
        this.streamListen = streamListen;
        this.streamTarget = streamTarget;
        this.uiListen = uiListen;
        this.uiTarget = uiTarget;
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

    /** Applies a new request (see {@link #targetHost}); does nothing when the outcome does not change. */
    public synchronized void update(String requested, Boolean configured) {
        String want = targetHost(requested, configured, host);
        if (want == null ? host == null : want.equals(host)) return;
        if (want == null) {
            boolean disabled = requested == null || requested.trim().isEmpty();
            off(disabled ? "Kinetic.limelightHost is not set" : "no Limelight 3A in the hardware configuration");
            return;
        }
        host = want;
        core.camera(CAMERA, "http://" + want + ":" + streamTarget + "/");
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

    /** Unregisters the camera and closes the forwarded ports. */
    public synchronized void off() {
        off("turned off");
    }

    private void off(String why) {
        if (host == null) return;
        host = null;
        core.removeCamera(CAMERA);
        if (stream != null) stream.stop();
        if (ui != null) ui.stop();
        stream = null;
        ui = null;
        core.logInternal("info", "Limelight camera and port forwarding are off (" + why + ")");
    }

    /** The host in use, or null when off. */
    public synchronized String host() {
        return host;
    }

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
