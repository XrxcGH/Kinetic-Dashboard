package com.kinetic.adapt;

/**
 * Finds the other dashboards and libraries in the robot code by class name (probes only: nothing is imported, no class
 * is initialized, and nothing of theirs is called), so Kinetic can stay out of their way: it moves off port 5810 when
 * NextFTC's telemetry server is present (the "yield" policy in {@code server.json}), and the app lists what runs
 * alongside it. No Android imports.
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

    /**
     * Each id with the class whose presence means the tool is in the robot code. A null class name is not confirmed yet
     * (the Panels LimelightProxy plugin and Pedro's AutoTune web server): that id is never detected.
     */
    private static final String[][] PROBES = {
            {FTC_DASHBOARD, "com.acmerobotics.dashboard.FtcDashboard"},
            {FTC_DASHBOARD_LIMELIGHT, "com.acmerobotics.dashboard.limelight.LimelightProxyManager"},
            {PANELS, "com.bylazar.panels.Panels"},
            {PANELS_LIMELIGHT, null},
            {NEXT_FTC, "dev.nextftc.telemetry.ftc.FtcTelemetry"},
            {NEXT_FTC_CORE, "dev.nextftc.core.commands.Command"},
            {IVY, "com.pedropathing.ivy.Command"},
            {NEXT_CONTROL, "dev.nextftc.control.ControlSystem"},
            {NEXT_FTC_V2_OPMODE, "dev.nextftc.robot.opmode.NextOpMode"},
            {FTCLIB, "com.arcrobotics.ftclib.command.CommandScheduler"},
            {SOLVERSLIB, "com.seattlesolvers.solverslib.command.CommandScheduler"},
            {PEDRO_AUTO_TUNE, null},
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
}
