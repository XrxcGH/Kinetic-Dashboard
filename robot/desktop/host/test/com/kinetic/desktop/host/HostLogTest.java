package com.kinetic.desktop.host;

import com.kinetic.desktop.SimLog;

import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/** The host's robot log: the class scan's known harmless lines are counted, not shown; team code errors are reported. */
public class HostLogTest {
    private final List<String> shown = new ArrayList<String>();
    private final List<String> errors = new ArrayList<String>();
    private final HostLog log = new HostLog(new HostLog.Listener() {
        @Override public void log(char level, String tag, String message, Throwable error) { shown.add(level + "/" + tag + ": " + message); }

        @Override public void opModeError(String message, Throwable error) { errors.add(message + " " + error.getMessage()); }
    }, false);

    @Test public void androidOnlyClassesFromTheScanAreCountedNotShown() {
        log.log(SimLog.WARN, "ClassManager", "com.example.Ui java.lang.NoClassDefFoundError: android/view/View",
                new NoClassDefFoundError("android/view/View"));
        log.log(SimLog.WARN, "ClassManager", "x", new RuntimeException(new NoClassDefFoundError("androidx/core/Foo")));
        log.log(SimLog.WARN, "ClassManager", "dk.sgjesse.r8api.FileOrigin java.lang.NoClassDefFoundError: com/android/tools/r8/origin/Origin", null);
        assertTrue(shown.toString(), shown.isEmpty());
        String summary = log.takeSkippedSummary();
        assertTrue(summary, summary.startsWith("3 classes in the code path need Android"));
        assertNull(log.takeSkippedSummary());
    }

    @Test public void otherScanFailuresStillShow() {
        log.log(SimLog.WARN, "ClassManager", "org.team.Robot java.lang.NoClassDefFoundError: com/missing/Lib",
                new NoClassDefFoundError("com/missing/Lib"));
        log.log(SimLog.WARN, "Other", "android/view/View", new NoClassDefFoundError("android/view/View"));
        assertEquals(2, shown.size());
        assertNull(log.takeSkippedSummary());
    }

    @Test public void userCodeExceptionsAreReported() {
        log.log(SimLog.ERROR, "OpModeManager", HostLog.USER_CODE_EXCEPTION, new IllegalStateException("boom"));
        assertEquals(1, errors.size());
        assertTrue(errors.get(0).endsWith("boom"));
        assertEquals(1, shown.size());
    }

    @Test public void infoLinesShowOnlyWhenVerbose() {
        log.log(SimLog.INFO, "Robot", "hello", null);
        assertFalse(shown.contains("I/Robot: hello"));
        List<String> all = new ArrayList<String>();
        new HostLog(new HostLog.Listener() {
            @Override public void log(char level, String tag, String message, Throwable error) { all.add(message); }

            @Override public void opModeError(String message, Throwable error) { }
        }, true).log(SimLog.INFO, "Robot", "hello", null);
        assertEquals(1, all.size());
    }
}
