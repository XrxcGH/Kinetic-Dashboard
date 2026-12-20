package dev.frozenmilk.sinister.util;

import com.qualcomm.robotcore.util.RobotLog;

/**
 * Desktop replacement for Sinister's (Sloth's) EasyOpenCV preload. On a robot it loads EasyOpenCV's native library
 * before team code runs; the desktop has no such library (the simulator's vision portal is inert), and the failed
 * load would stop Sinister's boot, so no NextFTC or Pedro OpMode would register. This one skips the load and keeps
 * the original's public shape (a Kotlin object with {@code INSTANCE}). Checked by the desktop drift test. It logs
 * through FIRST's RobotLog, not Sinister's Logger, so the desktop SDK compiles without the library on the class path.
 */
public final class PreLoadEOCV {
    public static final PreLoadEOCV INSTANCE = new PreLoadEOCV();

    static {
        RobotLog.vv(PreLoadEOCV.class.getSimpleName(), "EasyOpenCV preload skipped on the desktop");
    }

    private PreLoadEOCV() { }
}
