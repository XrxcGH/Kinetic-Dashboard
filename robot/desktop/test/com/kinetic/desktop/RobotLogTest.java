package com.kinetic.desktop;

import com.qualcomm.robotcore.util.RobotLog;

import org.junit.After;
import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/** RobotLog's replacement: levels reach the simulator's log sink, and global errors and warnings behave as the SDK's. */
public class RobotLogTest {
    @After
    public void reset() {
        SimLog.install(SimLog.STDERR);
        RobotLog.setGlobalErrorMsgSticky(false);
        RobotLog.setGlobalWarningMsgSticky(false);
        RobotLog.clearGlobalErrorMsg();
        RobotLog.clearGlobalWarningMsg();
    }

    @Test
    public void levelsAndTagsReachTheSink() {
        final List<String> lines = new ArrayList<String>();
        SimLog.install(new SimLog.Sink() {
            @Override
            public void log(char level, String tag, String message, Throwable error) {
                lines.add(level + "/" + tag + ": " + message + (error == null ? "" : " !" + error.getMessage()));
            }
        });
        RobotLog.d("debug %d", 1);
        RobotLog.ii("Team", "info");
        RobotLog.ww("Team", new RuntimeException("x"), "warn %s", "y");
        RobotLog.ee("Team", "error");
        assertEquals("D/RobotCore: debug 1", lines.get(0));
        assertEquals("I/Team: info", lines.get(1));
        assertEquals("W/Team: warn y !x", lines.get(2));
        assertEquals("E/Team: error", lines.get(3));
    }

    @Test
    public void theFirstGlobalErrorWins() {
        SimLog.install(quiet());
        assertTrue(RobotLog.setGlobalErrorMsg("first"));
        assertFalse(RobotLog.setGlobalErrorMsg("second"));
        assertEquals("first", RobotLog.getGlobalErrorMsg());
        RobotLog.clearGlobalErrorMsg();
        assertFalse(RobotLog.hasGlobalErrorMsg());
    }

    @Test
    public void warningsCombineAndClear() {
        SimLog.install(quiet());
        RobotLog.addGlobalWarningMessage("one");
        RobotLog.addGlobalWarningMessage("two");
        RobotLog.addGlobalWarningMessage("one");
        assertEquals("one; two", RobotLog.getGlobalWarningMessage().message);
        RobotLog.clearGlobalWarningMsg();
        assertFalse(RobotLog.hasGlobalWarningMsg());
    }

    private static SimLog.Sink quiet() {
        return new SimLog.Sink() {
            @Override
            public void log(char level, String tag, String message, Throwable error) {
            }
        };
    }
}
