package com.qualcomm.robotcore.util;

import android.content.Context;

import com.kinetic.desktop.SimLog;
import com.qualcomm.robotcore.exception.RobotCoreException;

import java.io.File;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.WeakHashMap;

/**
 * Kinetic desktop SDK stand-in for FTC SDK 12.0's {@code RobotLog} (the real one needs an Android Context and logcat).
 * Every SDK member is here; lines go to {@link SimLog}, and the global error and warning messages (shown on the Driver
 * Station) behave as on a robot. Match logging and logcat capture are inert.
 */
public class RobotLog {
    public static final String OPMODE_START_TAG = "******************** START - OPMODE %s ********************";
    public static final String OPMODE_STOP_TAG = "******************** STOP - OPMODE %s ********************";
    public static final String TAG = "RobotCore";

    private static final Object globalErrorLock = new Object();
    private static String globalErrorMessage = "";
    private static final Object globalWarningLock = new Object();
    private static String globalWarningMessage = "";
    private static WeakHashMap<GlobalWarningSource, Integer> globalWarningSources = new WeakHashMap<GlobalWarningSource, Integer>();
    private static double msTimeOffset = 0.0;
    private static boolean globalErrorMsgSticky = false;
    private static boolean globalWarningMsgSticky = false;
    private static String matchLogFilename = null;

    private RobotLog() {
    }

    // ------------------------------------------------------------------------------------------------ time sync

    /** Driver Station time sync (NTP-style); the simulator's Driver Station shares this clock, so the offset is 0. */
    public static void processTimeSynch(long t0, long t1, long t2, long t3) {
        if (t0 == 0 || t1 == 0 || t2 == 0 || t3 == 0) return;
        setMsTimeOffset(((t1 - t0) + (t2 - t3)) / 2.0);
    }

    public static void setMsTimeOffset(double offset) {
        msTimeOffset = offset;
    }

    public static long getRemoteTime() {
        return getRemoteTime(System.currentTimeMillis());
    }

    public static long getRemoteTime(long localTime) {
        return (long) (localTime + msTimeOffset + 0.5);
    }

    public static long getLocalTime(long remoteTime) {
        return (long) (remoteTime - msTimeOffset + 0.5);
    }

    // ------------------------------------------------------------------------------------------------ levels

    private static String format(String format, Object... args) {
        if (args == null || args.length == 0) return format;
        try {
            return String.format(Locale.US, format, args);
        } catch (RuntimeException e) {
            return format;
        }
    }

    public static void a(String format, Object... args) { internalLog(7, TAG, format(format, args)); }
    public static void a(String message) { internalLog(7, TAG, message); }
    public static void aa(String tag, String format, Object... args) { internalLog(7, tag, format(format, args)); }
    public static void aa(String tag, String message) { internalLog(7, tag, message); }
    public static void aa(String tag, Throwable throwable, String format, Object... args) { internalLog(7, tag, throwable, format(format, args)); }
    public static void aa(String tag, Throwable throwable, String message) { internalLog(7, tag, throwable, message); }

    public static void v(String format, Object... args) { internalLog(2, TAG, format(format, args)); }
    public static void v(String message) { internalLog(2, TAG, message); }
    public static void vv(String tag, String format, Object... args) { internalLog(2, tag, format(format, args)); }
    public static void vv(String tag, String message) { internalLog(2, tag, message); }
    public static void vv(String tag, Throwable throwable, String format, Object... args) { internalLog(2, tag, throwable, format(format, args)); }
    public static void vv(String tag, Throwable throwable, String message) { internalLog(2, tag, throwable, message); }

    public static void d(String format, Object... args) { internalLog(3, TAG, format(format, args)); }
    public static void d(String message) { internalLog(3, TAG, message); }
    public static void dd(String tag, String format, Object... args) { internalLog(3, tag, format(format, args)); }
    public static void dd(String tag, String message) { internalLog(3, tag, message); }
    public static void dd(String tag, Throwable throwable, String format, Object... args) { internalLog(3, tag, throwable, format(format, args)); }
    public static void dd(String tag, Throwable throwable, String message) { internalLog(3, tag, throwable, message); }

    public static void i(String format, Object... args) { internalLog(4, TAG, format(format, args)); }
    public static void i(String message) { internalLog(4, TAG, message); }
    public static void ii(String tag, String format, Object... args) { internalLog(4, tag, format(format, args)); }
    public static void ii(String tag, String message) { internalLog(4, tag, message); }
    public static void ii(String tag, Throwable throwable, String format, Object... args) { internalLog(4, tag, throwable, format(format, args)); }
    public static void ii(String tag, Throwable throwable, String message) { internalLog(4, tag, throwable, message); }

    public static void w(String format, Object... args) { internalLog(5, TAG, format(format, args)); }
    public static void w(String message) { internalLog(5, TAG, message); }
    public static void ww(String tag, String format, Object... args) { internalLog(5, tag, format(format, args)); }
    public static void ww(String tag, String message) { internalLog(5, tag, message); }
    public static void ww(String tag, Throwable throwable, String format, Object... args) { internalLog(5, tag, throwable, format(format, args)); }
    public static void ww(String tag, Throwable throwable, String message) { internalLog(5, tag, throwable, message); }

    public static void e(String format, Object... args) { internalLog(6, TAG, format(format, args)); }
    public static void e(String message) { internalLog(6, TAG, message); }
    public static void ee(String tag, String format, Object... args) { internalLog(6, tag, format(format, args)); }
    public static void ee(String tag, String message) { internalLog(6, tag, message); }
    public static void ee(String tag, Throwable throwable, String format, Object... args) { internalLog(6, tag, throwable, format(format, args)); }
    public static void ee(String tag, Throwable throwable, String message) { internalLog(6, tag, throwable, message); }

    public static void internalLog(int priority, String tag, String message) {
        SimLog.log(SimLog.levelOf(priority), tag, message, null);
    }

    public static void internalLog(int priority, String tag, Throwable throwable, String message) {
        SimLog.log(SimLog.levelOf(priority), tag, message, throwable);
    }

    // ------------------------------------------------------------------------------------------------ exceptions

    public static void logExceptionHeader(Exception e, String format, Object... args) {
        logExceptionHeader(TAG, e, format, args);
    }

    public static void logExceptionHeader(String tag, Exception e, String format, Object... args) {
        String message = format(format, args);
        StackTraceElement top = e.getStackTrace().length > 0 ? e.getStackTrace()[0] : null;
        String where = top == null ? "" : String.format(Locale.US, " (%s:%d)", top.getFileName(), top.getLineNumber());
        ee(tag, "exception %s(%s)%s: %s", e.getClass().getSimpleName(), e.getMessage(), where, message);
    }

    public static void logStacktrace(Throwable e) {
        logStackTrace(e);
    }

    public static void logStackTrace(Throwable e) {
        logStackTrace(TAG, e);
    }

    public static void logStackTrace(Thread thread, String format, Object... args) {
        ee(TAG, "thread id=%d name=\"%s\" %s", thread.getId(), thread.getName(), format(format, args));
        logStackTrace(thread, thread.getStackTrace());
    }

    public static void logStackTrace(Thread thread, StackTraceElement[] stackTrace) {
        for (StackTraceElement frame : stackTrace) ee(TAG, "    at %s", frame.toString());
    }

    public static void logStackTrace(String tag, Throwable e) {
        internalLog(6, tag, e, e.toString());
    }

    public static void logAndThrow(String errMsg) throws RobotCoreException {
        w(errMsg);
        throw new RobotCoreException(errMsg);
    }

    // ------------------------------------------------------------------------------------------------ global error

    public static boolean setGlobalErrorMsg(String message) {
        synchronized (globalErrorLock) {
            if (globalErrorMessage.isEmpty()) {
                globalErrorMessage = message == null ? "" : message;
                if (!globalErrorMessage.isEmpty()) e(globalErrorMessage);
                return true;
            }
            return false;
        }
    }

    public static void setGlobalErrorMsg(String format, Object... args) {
        setGlobalErrorMsg(format(format, args));
    }

    public static void setGlobalErrorMsg(RobotCoreException e, String message) {
        setGlobalErrorMsg(message + ": " + e.getMessage());
    }

    public static void setGlobalErrorMsgAndThrow(RobotCoreException e, String message) throws RobotCoreException {
        setGlobalErrorMsg(e, message);
        throw e;
    }

    public static void setGlobalErrorMsg(RuntimeException e, String message) {
        setGlobalErrorMsg(String.format(Locale.US, "%s: %s: %s", message, e.getClass().getSimpleName(), e.getMessage()));
    }

    public static void setGlobalErrorMsgAndThrow(RuntimeException e, String message) throws RobotCoreException {
        setGlobalErrorMsg(e, message);
        throw RobotCoreException.createChained(e, message);
    }

    public static String getGlobalErrorMsg() {
        synchronized (globalErrorLock) {
            return globalErrorMessage;
        }
    }

    public static void setGlobalErrorMsgSticky(boolean sticky) {
        globalErrorMsgSticky = sticky;
    }

    public static boolean hasGlobalErrorMsg() {
        return !getGlobalErrorMsg().isEmpty();
    }

    public static void clearGlobalErrorMsg() {
        synchronized (globalErrorLock) {
            if (!globalErrorMsgSticky) globalErrorMessage = "";
        }
    }

    // ------------------------------------------------------------------------------------------------ global warning

    public static void addGlobalWarningMessage(String message) {
        if (message == null || message.isEmpty()) return;
        synchronized (globalWarningLock) {
            if (globalWarningMessage.contains(message)) return;
            globalWarningMessage = globalWarningMessage.isEmpty() ? message : globalWarningMessage + "; " + message;
        }
        ww(TAG, "global warning: %s", message);
    }

    public static void addGlobalWarningMessage(String format, Object... args) {
        addGlobalWarningMessage(format(format, args));
    }

    public static void registerGlobalWarningSource(GlobalWarningSource source) {
        synchronized (globalWarningLock) {
            globalWarningSources.put(source, 1);
        }
    }

    public static void unregisterGlobalWarningSource(GlobalWarningSource source) {
        synchronized (globalWarningLock) {
            globalWarningSources.remove(source);
        }
    }

    /** The combined warning (this log's own plus every registered source's), as the Driver Station shows it. */
    public static GlobalWarningMessage getGlobalWarningMessage() {
        List<String> warnings = new ArrayList<String>();
        boolean sound = false;
        synchronized (globalWarningLock) {
            warnings.add(globalWarningMessage);
            for (GlobalWarningSource source : new ArrayList<GlobalWarningSource>(globalWarningSources.keySet())) {
                String w = source.getGlobalWarning();
                warnings.add(w);
                if (w != null && !w.isEmpty() && source.shouldTriggerWarningSound()) sound = true;
            }
        }
        return new GlobalWarningMessage(combineGlobalWarnings(warnings), sound);
    }

    public static void setGlobalWarningMsgSticky(boolean sticky) {
        globalWarningMsgSticky = sticky;
    }

    public static String combineGlobalWarnings(List<String> warnings) {
        StringBuilder builder = new StringBuilder();
        for (String warning : warnings) {
            if (warning == null || warning.isEmpty()) continue;
            if (builder.length() > 0) builder.append("\n\n");
            builder.append(warning);
        }
        return builder.toString();
    }

    public static boolean hasGlobalWarningMsg() {
        return !getGlobalWarningMessage().message.isEmpty();
    }

    public static void clearGlobalWarningMsg() {
        synchronized (globalWarningLock) {
            if (!globalWarningMsgSticky) globalWarningMessage = "";
            for (GlobalWarningSource source : new ArrayList<GlobalWarningSource>(globalWarningSources.keySet())) {
                source.clearGlobalWarning();
            }
        }
    }

    // ------------------------------------------------------------------------------------------------ files

    public static void onApplicationStart() {
    }

    protected static synchronized void writeLogcatToDisk(Context context, int fileSizeKb) {
        // no logcat on a laptop: lines already went to the simulator's log sink
    }

    public static void startMatchLogging(Context context, String matchType, int matchNumber) throws RobotCoreException {
        matchLogFilename = getMatchLogFilename(context, matchType, matchNumber);
    }

    public static synchronized void stopMatchLogging() {
        matchLogFilename = null;
    }

    /** The log file name a robot would use, under the simulator's data folder. */
    public static String getLogFilename() {
        return new File(logFolder(), "robotControllerLog.txt").getAbsolutePath();
    }

    public static String getLogFilename(Context context) {
        return getLogFilename();
    }

    protected static void pruneMatchLogsIfNecessary() {
    }

    public static String getMatchLogFilename(Context context, String matchType, int matchNumber) {
        return new File(logFolder(), String.format(Locale.US, "Match-%s-%d.txt", matchType, matchNumber)).getAbsolutePath();
    }

    public static List<File> getExtantLogFiles(Context context) {
        return Collections.singletonList(new File(getLogFilename()));
    }

    public static synchronized void cancelWriteLogcatToDisk() {
    }

    public static void logAppInfo() {
        ii(TAG, "Kinetic simulator (desktop SDK)");
    }

    public static void logDeviceInfo() {
        ii(TAG, "Device: %s %s, Java %s", System.getProperty("os.name"), System.getProperty("os.arch"),
                System.getProperty("java.version"));
    }

    public static void logBytes(String tag, String caption, byte[] data, int cb) {
        logBytes(tag, caption, data, 0, cb);
    }

    public static void logBytes(String tag, String caption, byte[] data, int ibStart, int cb) {
        StringBuilder hex = new StringBuilder();
        for (int i = ibStart; i < ibStart + cb && i < data.length; i++) hex.append(String.format(Locale.US, "%02x ", data[i]));
        vv(tag, "%s: %s", caption, hex.toString().trim());
    }

    private static File logFolder() {
        String folder = System.getProperty("kinetic.desktop.logDir");
        return new File(folder != null ? folder : System.getProperty("java.io.tmpdir"));
    }

    /** The robot's logcat capture thread. Inert on a laptop: lines already go to {@link SimLog}. */
    protected static class LoggingThread extends Thread {
        LoggingThread(String name) {
            super(name);
        }

        public void run(String command) {
        }

        public void kill() {
        }
    }

    /** The combined global warning and whether it deserves the Driver Station's warning sound. */
    public static class GlobalWarningMessage {
        public final String message;
        public final boolean deservesWarningSound;

        public GlobalWarningMessage(String message, boolean deservesWarningSound) {
            this.message = message;
            this.deservesWarningSound = deservesWarningSound;
        }
    }
}
