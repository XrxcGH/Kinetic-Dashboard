package org.firstinspires.ftc.robotcore.internal.system;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.Application;
import android.content.Context;
import android.hardware.usb.UsbDevice;
import android.os.Handler;
import android.os.ResultReceiver;
import android.util.Log;
import android.widget.EditText;

import com.kinetic.desktop.AppRestart;
import com.kinetic.desktop.DesktopEnv;
import com.qualcomm.robotcore.util.RobotLog;

import org.firstinspires.ftc.robotcore.external.Predicate;
import org.firstinspires.ftc.robotcore.external.function.Consumer;
import org.firstinspires.ftc.robotcore.external.function.Continuation;
import org.firstinspires.ftc.robotcore.internal.network.RobotCoreCommandList;
import org.firstinspires.ftc.robotcore.internal.ui.ProgressParameters;
import org.firstinspires.ftc.robotcore.internal.ui.UILocation;
import org.firstinspires.ftc.robotcore.internal.webserver.websockets.WebSocketManager;
import org.threeten.bp.Month;
import org.threeten.bp.Year;
import org.threeten.bp.YearMonth;
import org.threeten.bp.format.DateTimeFormatter;
import org.threeten.bp.format.DateTimeParseException;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.GregorianCalendar;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executor;
import java.util.concurrent.ExecutorService;

/**
 * Desktop replacement for FIRST's {@code AppUtil} (the real one needs Android's activity lifecycle). Same public and
 * protected members. Folders live under the storage root in {@link DesktopEnv} (the robot's {@code /sdcard}); the one
 * {@link Application} and {@link Activity} are desktop stand-ins; UI requests (toasts, dialogs, progress) are logged,
 * and "UI thread" work runs on the calling thread. Nothing here exits the process.
 */
public class AppUtil {
    public static final File ROOT_FOLDER = DesktopEnv.root();
    public static final File FIRST_FOLDER = new File(ROOT_FOLDER, "FIRST");
    public static final File LOG_FOLDER = ROOT_FOLDER;
    public static final File MATCH_LOG_FOLDER = new File(FIRST_FOLDER, "matchlogs");
    public static final int MAX_MATCH_LOGS_TO_KEEP = 9;
    public static final File CONFIG_FILES_DIR = FIRST_FOLDER;
    public static final File BLOCK_OPMODES_DIR = new File(FIRST_FOLDER, "blocks");
    public static final String BLOCKS_BLK_EXT = ".blk";
    public static final String BLOCKS_JS_EXT = ".js";
    public static final File BLOCKS_SOUNDS_DIR = new File(BLOCK_OPMODES_DIR, "sounds");
    public static final File ROBOT_SETTINGS = new File(FIRST_FOLDER, "settings");
    public static final File ROBOT_DATA_DIR = new File(FIRST_FOLDER, "data");
    public static final File UPDATES_DIR = new File(FIRST_FOLDER, "updates");
    public static final File RC_APP_UPDATE_DIR = new File(UPDATES_DIR, "Robot Controller Application");
    public static final File LYNX_FIRMWARE_UPDATE_DIR = new File(UPDATES_DIR, "Expansion Hub Firmware");
    public static final File OTA_UPDATE_DIR = new File(ROOT_FOLDER, "OTA-Updates");
    public static final File SOUNDS_DIR = new File(FIRST_FOLDER, "sounds");
    public static final File SOUNDS_CACHE = new File(SOUNDS_DIR, "cache");
    public static final File WEBCAM_CALIBRATIONS_DIR = new File(FIRST_FOLDER, "webcamcalibrations");
    public static final String PROGRESS_NAMESPACE = "progress";
    public static final String SHOW_PROGRESS_MSG = "showProgress";
    public static final String DISMISS_PROGRESS_MSG = "dismissProgress";
    public static final String TAG = "AppUtil";

    /** Same shape as the SDK's holder (not final, as there). */
    static class InstanceHolder {
        public static AppUtil theInstance = new AppUtil();
    }

    public interface UsbFileSystemRootListener {
        void onUsbFileSystemRootChanged(String usbFileSystemRoot);
    }

    public enum DialogFlavor { ALERT, CONFIRM, PROMPT }

    /** A dialog request. The desktop shows no dialogs: each one is logged and comes back cancelled. */
    public static class DialogParams extends MemberwiseCloneable<DialogParams> {
        public UILocation uiLocation;
        public String title;
        public String message;
        public DialogFlavor flavor = DialogFlavor.ALERT;
        public Activity activity;
        public String defaultValue;
        public String uuidString;

        public DialogParams(UILocation uiLocation, String title, String message) {
            this.uiLocation = uiLocation;
            this.title = title;
            this.message = message;
        }

        public DialogParams copy() { return super.memberwiseClone(); }
    }

    public static class DialogContext {
        public enum Outcome { UNKNOWN, CANCELLED, CONFIRMED }

        public final CountDownLatch dismissed = new CountDownLatch(1);
        protected final String uuidString;
        protected AlertDialog dialog;
        protected boolean isArmed = true;
        protected Outcome outcome = Outcome.UNKNOWN;
        protected CharSequence textResult;
        protected EditText input;

        public DialogContext(String uuidString) { this.uuidString = uuidString; }

        public Outcome getOutcome() { return outcome; }

        public CharSequence getText() { return textResult; }

        public void dismissDialog() {
            if (outcome == Outcome.UNKNOWN) outcome = Outcome.CANCELLED;
            dismissed.countDown();
        }
    }

    private volatile Application application;
    private volatile Activity activity;
    private volatile String usbFileSystemRoot;
    private final List<UsbFileSystemRootListener> usbListeners = new CopyOnWriteArrayList<>();
    private volatile WebSocketManager webSocketManager;
    private DateTimeFormatter iso8601;

    public static AppUtil getInstance() { return InstanceHolder.theInstance; }

    public static Application getDefContext() { return getInstance().getApplication(); }

    /** The host may supply its own application; otherwise the desktop makes one on first use. */
    public static void onApplicationStart(Application application) { getInstance().initialize(application); }

    protected AppUtil() { }

    /**
     * Adopts the application and makes the storage folders a Robot Controller always has (FIRST, settings, match logs,
     * and the others), since FIRST's code lists them without checking that they exist.
     */
    protected void initialize(Application application) {
        synchronized (this) {
            this.application = application;
            this.activity = new Activity(application);
        }
        for (File d : new File[] { FIRST_FOLDER, CONFIG_FILES_DIR, MATCH_LOG_FOLDER, ROBOT_SETTINGS, ROBOT_DATA_DIR,
                BLOCK_OPMODES_DIR, SOUNDS_DIR, WEBCAM_CALIBRATIONS_DIR }) {
            ensureDirectoryExists(d, false);
        }
    }

    // ------------------------------------------------------------------------------------------------ files

    /** FIRST's walk: names from {@code file} up to {@code root}, or up to the top when {@code root} is not above it. */
    public File getRelativePath(File root, File file) {
        File result = new File("");
        while (!root.equals(file)) {
            File parent = file.getParentFile();
            result = new File(new File(file.getName()), result.getPath());
            if (parent == null) break;
            file = parent;
        }
        return result;
    }

    public void ensureDirectoryExists(File directory) { ensureDirectoryExists(directory, true); }

    public void ensureDirectoryExists(File directory, boolean logFailure) {
        if (!directory.isDirectory() && !directory.mkdirs() && !directory.isDirectory() && logFailure) {
            Log.e(TAG, "failed to create directory " + directory);
        }
    }

    public void deleteChildren(File file) {
        File[] children = file.listFiles();
        if (children != null) for (File c : children) delete(c);
    }

    public void delete(File file) {
        deleteChildren(file);
        if (!file.delete() && file.exists()) Log.e(TAG, "failed to delete " + file);
    }

    public List<File> filesUnder(File directory) { return filesUnder(directory, (Predicate<File>) null); }

    public List<File> filesUnder(File directory, Predicate<File> predicate) {
        List<File> out = new ArrayList<>();
        if (directory.isDirectory()) {
            File[] children = directory.listFiles();
            if (children != null) for (File c : children) out.addAll(filesUnder(c, predicate));
        } else if (directory.exists() && (predicate == null || predicate.test(directory))) {
            out.add(directory.getAbsoluteFile());
        }
        return out;
    }

    public List<File> filesUnder(File directory, String extension) { return filesUnder(directory, f -> f.getName().endsWith(extension)); }

    public List<File> filesIn(File directory) { return filesIn(directory, (Predicate<File>) null); }

    public List<File> filesIn(File directory, Predicate<File> predicate) {
        List<File> out = new ArrayList<>();
        File[] children = directory.listFiles();
        if (children != null) for (File c : children) if (predicate == null || predicate.test(c)) out.add(c.getAbsoluteFile());
        return out;
    }

    public List<File> filesIn(File directory, String extension) { return filesIn(directory, f -> f.getName().endsWith(extension)); }

    /** A relative name resolves under {@link #ROBOT_SETTINGS}, as on a robot. */
    public File getSettingsFile(String filename) {
        File file = new File(filename);
        if (file.isAbsolute()) return file;
        ensureDirectoryExists(ROBOT_SETTINGS);
        return new File(ROBOT_SETTINGS, filename);
    }

    public void copyFile(File fromFile, File toFile) throws IOException {
        try (InputStream in = new FileInputStream(fromFile)) { copyStream(in, toFile); }
    }

    public void copyStream(InputStream inputStream, File toFile) throws IOException {
        File parent = toFile.getAbsoluteFile().getParentFile();
        if (parent != null) ensureDirectoryExists(parent);
        try (OutputStream out = new FileOutputStream(toFile)) { copyStream(inputStream, out); }
    }

    public void copyStream(File fromFile, OutputStream outputStream) throws IOException {
        try (InputStream in = new FileInputStream(fromFile)) { copyStream(in, outputStream); }
    }

    public void copyStream(InputStream inputStream, OutputStream outputStream) throws IOException {
        byte[] buffer = new byte[8192];
        for (int n; (n = inputStream.read(buffer)) > 0; ) outputStream.write(buffer, 0, n);
    }

    public File createTempFile(String prefix, String suffix, File directory) throws IOException {
        if (directory != null) ensureDirectoryExists(directory);
        return File.createTempFile(prefix, suffix, directory);
    }

    public File createTempDirectory(String prefix, String suffix, File directory) throws IOException {
        File f = createTempFile(prefix, suffix, directory);
        if (!f.delete() || !f.mkdir()) throw new IOException("cannot create temporary directory " + f);
        return f;
    }

    public static String computeMd5(File file) throws NoSuchAlgorithmException, IOException {
        MessageDigest md = MessageDigest.getInstance("MD5");
        try (InputStream in = new FileInputStream(file)) {
            byte[] buffer = new byte[8192];
            for (int n; (n = in.read(buffer)) > 0; ) md.update(buffer, 0, n);
        }
        StringBuilder b = new StringBuilder();
        for (byte x : md.digest()) b.append(String.format(Locale.ROOT, "%02x", x));
        return b.toString();
    }

    // ------------------------------------------------------------------------------------------------ USB (none here)

    public String getUsbFileSystemRoot() { return usbFileSystemRoot; }

    public String getNonNullUsbFileSystemRoot() { return usbFileSystemRoot == null ? "" : usbFileSystemRoot; }

    public void setUsbFileSystemRoot(UsbDevice usbDevice) {
        setUsbFileSystemRoot(usbDevice == null ? null : usbFileSystemRootFromDeviceName(usbDevice.getDeviceName()));
    }

    /** "/dev/bus/usb/001/002" names the root "/dev/bus/usb", as on a robot. */
    protected static String usbFileSystemRootFromDeviceName(String usbDeviceName) {
        if (usbDeviceName == null) return null;
        int last = usbDeviceName.lastIndexOf('/');
        int prev = last <= 0 ? -1 : usbDeviceName.lastIndexOf('/', last - 1);
        return prev <= 0 ? null : usbDeviceName.substring(0, prev);
    }

    protected void setUsbFileSystemRoot(String usbFileSystemRoot) {
        if (usbFileSystemRoot == null || usbFileSystemRoot.equals(this.usbFileSystemRoot)) return;
        this.usbFileSystemRoot = usbFileSystemRoot;
        notifyUsbListeners(usbFileSystemRoot);
    }

    protected void notifyUsbListeners(String usbFileSystemRoot) {
        for (UsbFileSystemRootListener l : usbListeners) l.onUsbFileSystemRootChanged(usbFileSystemRoot);
    }

    public void addUsbfsListener(UsbFileSystemRootListener listener) { usbListeners.add(listener); }

    public void removeUsbfsListener(UsbFileSystemRootListener listener) { usbListeners.remove(listener); }

    /** No USB devices exist on the desktop: every request is refused. */
    public void asyncRequestUsbPermission(String tag, Context context, UsbDevice usbDevice, Deadline deadline, Handler handler, Consumer<Boolean> booleanConsumer) {
        booleanConsumer.accept(false);
    }

    public void asyncRequestUsbPermission(String tag, Context context, UsbDevice usbDevice, Deadline deadline, ExecutorService executorService, Consumer<Boolean> booleanConsumer) {
        booleanConsumer.accept(false);
    }

    public void asyncRequestUsbPermission(String tag, Context context, UsbDevice usbDevice, Deadline deadline, Continuation<? extends Consumer<Boolean>> continuation) {
        continuation.dispatch(consumer -> consumer.accept(false));
    }

    // ------------------------------------------------------------------------------------------------ the app

    /**
     * A robot app restarts here (for example after a stuck OpMode); the simulator's host owns its process, so it is told
     * ({@link AppRestart}) and ends the run, or with no host this only logs.
     */
    public void restartApp(int exitCode) {
        if (!AppRestart.request(exitCode)) Log.w(TAG, "restartApp(" + exitCode + ") ignored on the desktop");
    }

    public void exitApplication(int resultCode) { Log.w(TAG, "exitApplication(" + resultCode + ") ignored on the desktop"); }

    public void exitApplication() { exitApplication(0); }

    public Application getApplication() {
        Application a = application;
        if (a == null) {
            synchronized (this) {
                if (application == null) initialize(new Application());
                a = application;
            }
        }
        return a;
    }

    public String getApplicationId() { return DesktopEnv.PACKAGE_NAME; }

    public boolean isRobotController() { return true; }

    public boolean isDriverStation() { return false; }

    public String getAppName() { return "Robot Controller"; }

    public String getRemoteAppName() { return "Driver Station"; }

    public static String getSdkVersionString(int majorSdkVersion, int minorSdkVersion, int pointSdkVersion) {
        return String.format(Locale.US, "%d.%d.%d", majorSdkVersion, minorSdkVersion, pointSdkVersion);
    }

    /** The version of the SDK jars on the class path (FIRST's BuildConfig, read when called). */
    public static String getSdkVersionString() {
        return getSdkVersionString(buildConfigInt("SDK_MAJOR_VERSION"), buildConfigInt("SDK_MINOR_VERSION"), buildConfigInt("SDK_POINT_VERSION"));
    }

    /** Resource colors do not exist on the desktop. */
    public static int getColor(int id) { return 0xFF000000; }

    // ------------------------------------------------------------------------------------------------ UI (logged)

    public void synchronousRunOnUiThread(Runnable action) { action.run(); }

    public void synchronousRunOnUiThread(Activity activity, Runnable action) { action.run(); }

    public void runOnUiThread(Runnable action) { action.run(); }

    public void runOnUiThread(Activity activity, Runnable action) { action.run(); }

    public void showWaitCursor(String message, Runnable backgroundWorker) { showWaitCursor(message, backgroundWorker, null); }

    public void showWaitCursor(String message, Runnable backgroundWorker, Runnable runPostOnUIThread) {
        backgroundWorker.run();
        if (runPostOnUIThread != null) runPostOnUIThread.run();
    }

    public void setWebSocketManager(WebSocketManager webSocketManager) { this.webSocketManager = webSocketManager; }

    public void showProgress(UILocation uiLocation, String message, double fractionComplete) {
        Log.i(TAG, String.format(Locale.US, "progress: %s %.0f%%", message, fractionComplete * 100));
    }

    public void showProgress(UILocation uiLocation, String message, double fractionComplete, int precision) {
        showProgress(uiLocation, message, fractionComplete);
    }

    public void showProgress(UILocation uiLocation, String message, ProgressParameters progressParameters) {
        showProgress(uiLocation, message, progressParameters.fractionComplete());
    }

    public void showProgress(UILocation uiLocation, Activity activity, String message, ProgressParameters progressParameters) {
        showProgress(uiLocation, message, progressParameters);
    }

    public void dismissProgress(UILocation uiLocation) { }

    public DialogContext showAlertDialog(UILocation uiLocation, String title, String message) {
        return showDialog(new DialogParams(uiLocation, title, message));
    }

    public DialogContext showDialog(DialogParams params) { return showDialog(params, (Consumer<DialogContext>) null); }

    /** Logs the dialog and returns it already dismissed (cancelled): nobody is there to answer it. */
    public DialogContext showDialog(DialogParams params, Consumer<DialogContext> runOnDismiss) {
        Log.w(TAG, "dialog (" + params.flavor + "): " + params.title + ": " + params.message);
        DialogContext c = new DialogContext(params.uuidString);
        c.dismissDialog();
        if (runOnDismiss != null) runOnDismiss.accept(c);
        return c;
    }

    public DialogContext showDialog(DialogParams params, Handler handler, Consumer<DialogContext> runOnDismiss) {
        return showDialog(params, runOnDismiss);
    }

    public DialogContext showDialog(DialogParams params, Executor executor, Consumer<DialogContext> runOnDismiss) {
        return showDialog(params, runOnDismiss);
    }

    public DialogContext showDialog(DialogParams params, Continuation<? extends Consumer<DialogContext>> runOnDismiss) {
        DialogContext c = showDialog(params, (Consumer<DialogContext>) null);
        if (runOnDismiss != null) runOnDismiss.dispatch(consumer -> consumer.accept(c));
        return c;
    }

    public void dismissDialog(UILocation uiLocation, RobotCoreCommandList.DismissDialog dismissDialog) { }

    protected void dismissDialog(String uuidString) { }

    public void dismissAllDialogs(UILocation uiLocation) { }

    public void showToast(UILocation uiLocation, String msg) { Log.i(TAG, "toast: " + msg); }

    public void showToast(UILocation uiLocation, String msg, int duration) { showToast(uiLocation, msg); }

    public void showToast(UILocation uiLocation, Context context, String msg) { showToast(uiLocation, msg); }

    public void showToast(UILocation uiLocation, Activity activity, Context context, String msg) { showToast(uiLocation, msg); }

    public void showToast(UILocation uiLocation, Activity activity, Context context, String msg, int duration) { showToast(uiLocation, msg); }

    public Activity getActivity() {
        getApplication();
        return activity;
    }

    public Context getModalContext() { return getActivity(); }

    public Activity getRootActivity() { return getActivity(); }

    public void setBluetoothEnabled(boolean enabled) { }

    // ------------------------------------------------------------------------------------------------ time

    public DateTimeFormatter getIso8601DateTimeFormatter() {
        if (iso8601 == null) iso8601 = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSSZ", Locale.US);
        return iso8601;
    }

    public DateTimeFormatter getLocalIso8601DateTimeFormatter() {
        return DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS", Locale.US);
    }

    /** January of year 1 when the text is not an ISO 8601 time, as in FIRST's class. */
    public YearMonth getYearMonthFromIso8601(String timeString) {
        try {
            return YearMonth.parse(timeString, getIso8601DateTimeFormatter());
        } catch (DateTimeParseException e) {
            RobotLog.vv(TAG, e, "Failed to parse the year and month from string %s", timeString);
            return YearMonth.of(1, 1);
        }
    }

    public YearMonth getLocalSdkBuildMonth() {
        Object t = buildConfigField("SDK_BUILD_TIME");
        return t instanceof String ? getYearMonthFromIso8601((String) t) : null;
    }

    /** The season a month belongs to, named by the year it began in (seasons begin in September). */
    public Year getFtcSeasonYear(YearMonth month) {
        return Year.of(month.getMonthValue() >= Month.SEPTEMBER.getValue() ? month.getYear() : month.getYear() - 1);
    }

    /** The simulator never nags about an old SDK. */
    public boolean appIsObsolete(YearMonth sdkBuildMonth) { return false; }

    public boolean localAppIsObsolete() { return false; }

    public long getWallClockTime() { return System.currentTimeMillis(); }

    /** The desktop's clock belongs to the operating system. */
    public void setWallClockTime(long millis) { }

    public void setWallClockIfCurrentlyInsane(long millis, String timeZone) { }

    public void setTimeZone(String timeZone) { }

    /** Any year after 1975 is sane, the same test the SDK uses to spot a device that lost its clock. */
    public boolean isSaneWallClockTime(long millis) {
        GregorianCalendar calendar = new GregorianCalendar();
        calendar.setTimeInMillis(millis);
        return calendar.get(Calendar.YEAR) > 1975;
    }

    // ------------------------------------------------------------------------------------------------ errors

    public String findCaller(String message, int frameOffset) {
        StackTraceElement[] st = new RuntimeException().getStackTrace();
        StackTraceElement e = st[Math.min(st.length - 1, 1 + frameOffset)];
        String cls = e.getClassName().substring(e.getClassName().lastIndexOf('.') + 1);
        return String.format(Locale.ROOT, "%s caller=[%s:%d] %s", message, e.getFileName(), e.getLineNumber(), cls);
    }

    public RuntimeException unreachable() { return unreachable(TAG); }

    public RuntimeException unreachable(Throwable throwable) { return unreachable(TAG, throwable); }

    public RuntimeException unreachable(String tag) { return failFast(tag, "internal error: this code is unreachable"); }

    public RuntimeException unreachable(String tag, Throwable throwable) {
        return failFast(tag, throwable, "internal error: this code is unreachable");
    }

    /** On a robot this ends the app; on the desktop it logs and hands back the exception for the caller to throw. */
    public RuntimeException failFast(String tag, String format, Object... args) {
        return failFast(tag, null, String.format(format, args));
    }

    public RuntimeException failFast(String tag, String message) { return failFast(tag, null, message); }

    public RuntimeException failFast(String tag, Throwable throwable, String format, Object... args) {
        return failFast(tag, throwable, String.format(format, args));
    }

    public RuntimeException failFast(String tag, Throwable throwable, String message) {
        Log.e(tag, message, throwable);
        return new RuntimeException(message, throwable);
    }

    public static ResultReceiver wrapResultReceiverForIpc(ResultReceiver actualReceiver) { return actualReceiver; }

    // ------------------------------------------------------------------------------------------------ helpers

    private static int buildConfigInt(String name) {
        Object v = buildConfigField(name);
        return v instanceof Integer ? (Integer) v : 0;
    }

    private static Object buildConfigField(String name) {
        try {
            return Class.forName("com.qualcomm.robotcore.BuildConfig", true, AppUtil.class.getClassLoader()).getField(name).get(null);
        } catch (ReflectiveOperationException | LinkageError e) {
            return null;
        }
    }
}
