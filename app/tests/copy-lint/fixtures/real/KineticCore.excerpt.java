// Excerpt of robot/src/com/kinetic/core/KineticCore.java on main eb87cf9 (lines 1, 30-58, 1551-1570, closed so it parses).
package com.kinetic.core;
/**
 * The Kinetic robot server: one TCP port for HTTP (GET /api/...) and WebSocket (/ws), the topic store, tunables, telemetry
 * snapshots, OpMode state, gamepad injection, the gamepad monitor, and the hardware monitor. Pure Java; platform
 * specifics come in through the small interfaces in this package (FTC glue in com.kinetic.ftc, simulator in
 * com.kinetic.sim).
 *
 * Threads (all daemon): one accept thread, one reader thread per connection, one writer thread per WebSocket client, one
 * broadcaster (50 Hz) that emits every server-to-client message in order, one gamepad injector (50 Hz), and one hardware
 * monitor. The gamepad thread also samples the Driver Station gamepads for the gamepad monitor. Robot threads only
 * touch concurrent queues and short per-topic locks.
 */
public final class KineticCore {
    public static final int PROTOCOL_VERSION = 1;
    public static final int DEFAULT_PORT = 5810;
    /** The port Kinetic tries when its port is in use, or first when it yields 5810 to NextFTC (ServerConfig). */
    public static final int FALLBACK_PORT = 5812;
    /** Why the server is on its port (hello serverPort.reason): the configured port, the fallback because the port was
     * in use, or the fallback because NextFTC's telemetry server is in the robot code and the policy is "yield". */
    public static final String REASON_CONFIGURED = "configured", REASON_FALLBACK_BUSY = "fallback-busy",
            REASON_FALLBACK_NEXTFTC = "fallback-nextftc";
    public static final String VERSION = "1.5.1";
    public static final String DEVICE_TESTER_OPMODE = "Kinetic Device Tester";
    /** The built-in drive tuning OpMode (protocol.ts {@code DRIVE_TUNING_OPMODE}); it registers the drive TestHandler. */
    public static final String DRIVE_TUNING_OPMODE = "Kinetic Drive Tuning";
    /**
     * The built-in mechanism tuning OpMode (protocol.ts {@code MECHANISM_TUNING_OPMODE}); it registers the mechanism
     * TestHandler. A compile-time constant, so the OpMode's {@code @TeleOp} name and the simulator both use it.
     */
    public static final String MECHANISM_TUNING_OPMODE = "Kinetic Mechanism Tuning";
    private String rootPage() {
        StringBuilder sb = new StringBuilder();
        sb.append("<!doctype html><html><head><meta charset=\"utf-8\"><title>Kinetic</title>");
        sb.append("<style>body{font-family:sans-serif;margin:2em;max-width:40em}code{background:#eee;padding:2px 4px}"
                + "</style></head><body>");
        sb.append("<h1>Kinetic is running</h1>");
        sb.append("<p>Robot: <b>").append(HttpUtil.htmlEscape(robotName)).append("</b>. Server kinetic-robot/")
                .append(VERSION).append(", protocol ").append(PROTOCOL_VERSION).append(".</p>");
        sb.append("<p>Open the Kinetic desktop app and connect to this robot (port ").append(port)
                .append("). WebSocket endpoint: <code>/ws</code>.</p><ul>");
        String[] links = {"/api/info", "/api/build", "/api/topics", "/api/tunables", "/api/logs/robot",
                "/api/logs/robot/full", "/api/logs/list", "/api/layout", "/api/autos", "/api/source.zip"};
        for (String l : links) sb.append("<li><a href=\"").append(l).append("\">").append(l).append("</a></li>");
        for (Map<String, Object> c : cameras) {
            String u = String.valueOf(c.get("url"));
            sb.append("<li><a href=\"").append(HttpUtil.htmlEscape(u)).append("\">Camera: ")
                    .append(HttpUtil.htmlEscape(String.valueOf(c.get("name")))).append("</a></li>");
        }
        sb.append("</ul></body></html>");
        return sb.toString();
}
