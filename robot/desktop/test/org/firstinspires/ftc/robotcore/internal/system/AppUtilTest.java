package org.firstinspires.ftc.robotcore.internal.system;

import com.kinetic.desktop.DesktopEnv;

import org.junit.Test;

import org.threeten.bp.YearMonth;

import java.io.File;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/** AppUtil on the desktop: the app, its activity, and FIRST's folders under the simulator's storage root. */
public class AppUtilTest {
    @Test public void applicationAndActivityExist() {
        AppUtil u = AppUtil.getInstance();
        assertNotNull(u.getApplication());
        assertNotNull(AppUtil.getDefContext());
        assertNotNull(u.getRootActivity());
        assertEquals(DesktopEnv.PACKAGE_NAME, AppUtil.getDefContext().getPackageName());
    }

    @Test public void firstFoldersLiveUnderTheStorageRoot() throws Exception {
        AppUtil.getInstance();
        String root = DesktopEnv.root().getCanonicalPath();
        for (File f : new File[] { AppUtil.FIRST_FOLDER, AppUtil.CONFIG_FILES_DIR, AppUtil.MATCH_LOG_FOLDER,
                AppUtil.ROBOT_SETTINGS, AppUtil.ROBOT_DATA_DIR }) {
            assertTrue(f + " not under " + root, f.getCanonicalPath().startsWith(root));
            assertTrue(f + " missing", f.isDirectory());
        }
    }

    @Test public void relativePathsWalkUpAsInFirstsClass() {
        AppUtil u = AppUtil.getInstance();
        File root = new File(AppUtil.FIRST_FOLDER, "missing-folder").getAbsoluteFile();
        assertEquals(new File("a", "b.xml"), u.getRelativePath(root, new File(new File(root, "a"), "b.xml")));
        assertEquals(new File(""), u.getRelativePath(root, root));
    }

    @Test public void timeHelpersMatchFirstsClass() {
        AppUtil u = AppUtil.getInstance();
        assertEquals(YearMonth.of(2026, 9), u.getYearMonthFromIso8601("2026-09-07T09:45:36.180-0700"));
        assertEquals(YearMonth.of(1, 1), u.getYearMonthFromIso8601("not a time"));
        assertTrue(u.isSaneWallClockTime(System.currentTimeMillis()));
        assertFalse(u.isSaneWallClockTime(0L));
    }
}
