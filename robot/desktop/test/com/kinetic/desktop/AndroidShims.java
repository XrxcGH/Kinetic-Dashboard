package com.kinetic.desktop;

import org.junit.Assume;

/**
 * FIRST's kept classes reach Android at run time in a few places (motor types through ConfigurationTypeManager, the
 * IMU's mounting math through android.opengl.Matrix, telemetry through OpModeManagerImpl's Context fields). The
 * desktop SDK's android/** stand-ins supply them. A test that needs them is skipped if they did not load, and
 * build.ps1 and build.sh then fail, naming how many were skipped.
 */
public final class AndroidShims {
    private AndroidShims() {
    }

    public static boolean present() {
        try {
            Class.forName("android.content.Context", false, AndroidShims.class.getClassLoader());
            Class.forName("android.opengl.Matrix", false, AndroidShims.class.getClassLoader());
            return true;
        } catch (ClassNotFoundException e) {
            return false;
        }
    }

    /** Skips the calling test when the Android stand-ins are missing. */
    public static void assume(Class<?> test) {
        if (!present()) {
            System.out.println("SKIPPED (needs the desktop SDK's Android stand-ins): " + test.getSimpleName());
        }
        Assume.assumeTrue(present());
    }
}
