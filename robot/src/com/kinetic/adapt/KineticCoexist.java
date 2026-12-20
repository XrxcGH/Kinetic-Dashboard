// SPDX-License-Identifier: Apache-2.0
package com.kinetic.adapt;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Finds the other dashboards and libraries in the robot code by class name (probes only: nothing is imported, no class
 * is initialized, and nothing of theirs is called), so Kinetic can stay out of their way: it moves off port 5810 when
 * NextFTC's telemetry server is present (the "yield" policy in {@code server.json}), it leaves ports 5800 and 5801 to
 * Panels' Limelight proxy while that plugin is enabled ({@link #panelsLimelightState()}, the one place that reads a
 * value of theirs), and the app lists what runs alongside it. No Android imports.
 *
 * <p>The ids are the wire values of {@code hello.coexist[].id} ({@code COEXIST_IDS} in the app's protocol).
 */
public final class KineticCoexist {
    private KineticCoexist() {
    }

    /** FTC Dashboard (acmerobotics). */
    public static final String FTC_DASHBOARD = "ftcDashboard";
    /** FTC Dashboard 0.6's Limelight proxy (binds 5800, 5801, 5805, and 5807 while the dashboard is on). */
    public static final String FTC_DASHBOARD_LIMELIGHT = "ftcDashboardLimelight";
    /** Panels (FTControl). */
    public static final String PANELS = "panels";
    /** Panels' LimelightProxy plugin (binds 5800 and 5801). */
    public static final String PANELS_LIMELIGHT = "panelsLimelight";
    /** NextFTC v2's FtcTelemetry: its telemetry server uses port 5810. */
    public static final String NEXT_FTC = "nextFtc";
    /** NextFTC's command library. */
    public static final String NEXT_FTC_CORE = "nextFtcCore";
    /** Ivy, Pedro Pathing's command library. */
    public static final String IVY = "ivy";
    /** NextControl (NextFTC's control systems). */
    public static final String NEXT_CONTROL = "nextControl";
    /** NextFTC v2's OpMode base class. */
    public static final String NEXT_FTC_V2_OPMODE = "nextFtcV2OpMode";
    /** FTCLib's command scheduler. */
    public static final String FTCLIB = "ftclib";
    /** SolversLib's command scheduler. */
    public static final String SOLVERSLIB = "solverslib";
    /** Pedro Pathing's AutoTune web server (only while its AutoTune OpMode runs: ports 10158 and 12649). */
    public static final String PEDRO_AUTO_TUNE = "pedroAutoTune";

    /** Panels' LimelightProxy plugin: a Kotlin object (static {@code INSTANCE}) whose config says whether it is on. */
    static final String PANELS_LIMELIGHT_PLUGIN = "com.bylazar.limelightproxy.Plugin";

    /**
     * Each id with the class whose presence means the tool is in the robot code (a null class name would never be
     * detected). Panels loads each plugin as the Kotlin object {@code <plugin package>.Plugin}, so the LimelightProxy
     * plugin is {@code com.bylazar.limelightproxy.Plugin}; Pedro's AutoTune web server (port 10158) is
     * {@code com.pedropathing.tuning.autotune.WebServer}. Both confirmed from the public sources.
     */
    private static final String[][] PROBES = {
            {FTC_DASHBOARD, "com.acmerobotics.dashboard.FtcDashboard"},
            {FTC_DASHBOARD_LIMELIGHT, "com.acmerobotics.dashboard.limelight.LimelightProxyManager"},
            {PANELS, "com.bylazar.panels.Panels"},
            {PANELS_LIMELIGHT, PANELS_LIMELIGHT_PLUGIN},
            {NEXT_FTC, "dev.nextftc.telemetry.ftc.FtcTelemetry"},
            {NEXT_FTC_CORE, "dev.nextftc.core.commands.Command"},
            {IVY, "com.pedropathing.ivy.Command"},
            {NEXT_CONTROL, "dev.nextftc.control.ControlSystem"},
            {NEXT_FTC_V2_OPMODE, "dev.nextftc.robot.opmode.NextOpMode"},
            {FTCLIB, "com.arcrobotics.ftclib.command.CommandScheduler"},
            {SOLVERSLIB, "com.seattlesolvers.solverslib.command.CommandScheduler"},
            {PEDRO_AUTO_TUNE, "com.pedropathing.tuning.autotune.WebServer"},
    };

    /** Every id, in the order of the app's {@code COEXIST_IDS} (a copy). */
    public static String[] ids() {
        String[] out = new String[PROBES.length];
        for (int i = 0; i < PROBES.length; i++) out[i] = PROBES[i][0];
        return out;
    }

    /** The class probed for {@code id}, or null (unknown id, or a class name not confirmed yet). */
    static String probeClass(String id) {
        if (id == null) return null;
        for (String[] p : PROBES) {
            if (p[0].equals(id)) return p[1];
        }
        return null;
    }

    /**
     * True when the tool with this id is in the robot code (its class is loadable). Cached per class, never initializes
     * the class, never throws; false for an unknown id.
     */
    public static boolean present(String id) {
        try {
            String cls = probeClass(id);
            return cls != null && Reflect.classPresent(cls);
        } catch (Throwable t) {
            return false;
        }
    }

    /**
     * The ids of every tool whose class is in the robot code, in the order of {@link #ids()}. Class probes only, so it
     * is safe before any of them started (nothing is initialized). Never throws; empty when nothing is found.
     */
    public static String[] detect() {
        List<String> out = new ArrayList<String>();
        for (String[] p : PROBES) {
            if (present(p[0])) out.add(p[0]);
        }
        return out.toArray(new String[0]);
    }

    // ------------------------------------------------------------------------------------------------ Panels Limelight

    /** Panels' Limelight proxy is not in the code, or its plugin config turns it off: Kinetic forwards 5800 and 5801. */
    public static final int OFF = 0;
    /** Panels' Limelight proxy is enabled: it binds 5800 and 5801, so Kinetic's forwarders stay off. */
    public static final int ON = 1;
    /** The plugin is in the code but its state could not be read. */
    public static final int UNKNOWN = 2;

    /** How long after the first event-loop attach Kinetic waits for Panels before it opens 5800 and 5801 itself. */
    public static final long PANELS_HOLD_MS = 10_000L;

    /** The plugin's {@code INSTANCE} field and {@code getConfig()} method, per plugin class (one class in practice). */
    private static final ConcurrentHashMap<Class<?>, Member> PLUGIN_MEMBERS = new ConcurrentHashMap<Class<?>, Member>();
    /** The config's {@code isEnabled()} getter per config class (a team subclass may replace the plugin's config). */
    private static final ConcurrentHashMap<Class<?>, Member> CONFIG_MEMBERS = new ConcurrentHashMap<Class<?>, Member>();

    /** A cached lookup; {@code field} or {@code method} is null when the member does not exist. */
    private static final class Member {
        final Field field;
        final Method method;

        Member(Field field, Method method) {
            this.field = field;
            this.method = method;
        }
    }

    /**
     * Whether Panels' LimelightProxy plugin will bind (or has bound) ports 5800 and 5801: {@link #OFF} when the plugin
     * class is absent or its config's {@code isEnabled} is false (the config Panels uses: {@code LimelightProxyConfig}
     * or the team's subclass of it), {@link #ON} when it is true, {@link #UNKNOWN} when a member cannot be read.
     *
     * <p>Panels' own enabled flag (its "Enable/Disable Panels" OpMode) is deliberately not read: in Panels' source it
     * starts and stops only Panels' web servers (8001 and 8002), while every enabled plugin, LimelightProxy included,
     * registers and binds its ports either way.
     *
     * <p>Reading the plugin object initializes it (a Kotlin object), so callers wait until the event loop has attached
     * (Panels' own start-up hook has run by then). Members are looked up once per class; the read itself is two
     * reflective calls, cheap enough for once a second. Never throws.
     */
    public static int panelsLimelightState() {
        try {
            Class<?> plugin = Reflect.findClass(PANELS_LIMELIGHT_PLUGIN);
            if (plugin == null) return OFF;
            Member pm = PLUGIN_MEMBERS.get(plugin);
            if (pm == null) {
                pm = new Member(Reflect.field(plugin, "INSTANCE"), Reflect.method(plugin, "getConfig", 0));
                PLUGIN_MEMBERS.put(plugin, pm);
            }
            if (pm.field == null || pm.method == null) return UNKNOWN;
            Object instance = pm.field.get(null);
            if (instance == null) return UNKNOWN;
            Object config = pm.method.invoke(instance);
            if (config == null) return UNKNOWN;
            Class<?> cc = config.getClass();
            Member cm = CONFIG_MEMBERS.get(cc);
            if (cm == null) {
                cm = new Member(null, Reflect.method(cc, "isEnabled", 0));
                CONFIG_MEMBERS.put(cc, cm);
            }
            if (cm.method == null) return UNKNOWN;
            Object enabled = cm.method.invoke(config);
            if (!(enabled instanceof Boolean)) return UNKNOWN;
            return (Boolean) enabled ? ON : OFF;
        } catch (Throwable t) {
            return UNKNOWN;
        }
    }

    /**
     * Whether Kinetic leaves 5800 and 5801 to Panels (pure). {@link #ON}: always. {@link #UNKNOWN} with the plugin class
     * present: while the event loop has not attached yet ({@code msSinceAttach < 0}) and for {@link #PANELS_HOLD_MS}
     * after it did, because Kinetic starts before Panels registers its plugins on its own thread and a lost bind makes
     * Panels' plugin loading fail. Everything else: false (Kinetic forwards the Limelight).
     */
    public static boolean limelightSkip(int state, boolean proxyClassPresent, long msSinceAttach) {
        if (state == ON) return true;
        return state == UNKNOWN && proxyClassPresent && msSinceAttach < PANELS_HOLD_MS;
    }

    /**
     * The {@code hello.coexist} entries for the detected ids: one {@code {id}} map per id, and for
     * {@code panelsLimelight} a {@code note} saying who serves ports 5800 and 5801.
     */
    public static List<Map<String, Object>> helloEntries(String[] ids, int panelsLimelightState) {
        List<Map<String, Object>> out = new ArrayList<Map<String, Object>>();
        if (ids == null) return out;
        for (String id : ids) {
            if (id == null) continue;
            Map<String, Object> e = new LinkedHashMap<String, Object>();
            e.put("id", id);
            if (PANELS_LIMELIGHT.equals(id)) e.put("note", panelsLimelightNote(panelsLimelightState));
            out.add(e);
        }
        return out;
    }

    /** The note on the {@code panelsLimelight} entry for a state. */
    static String panelsLimelightNote(int state) {
        if (state == ON) return "owns 5800 and 5801; Kinetic's forwarders are off";
        if (state == OFF) return "off; Kinetic forwards the Limelight";
        return "state unknown; both may use 5800 and 5801";
    }
}
