package android.app;

import android.content.ContextWrapper;
import android.os.Bundle;

import java.util.concurrent.CopyOnWriteArrayList;

/** Desktop stand-in for Android's {@code Application}: the one process-wide context (AppUtil holds it). */
public class Application extends ContextWrapper {
    public interface ActivityLifecycleCallbacks {
        void onActivityCreated(Activity activity, Bundle savedInstanceState);

        void onActivityStarted(Activity activity);

        void onActivityResumed(Activity activity);

        void onActivityPaused(Activity activity);

        void onActivityStopped(Activity activity);

        void onActivitySaveInstanceState(Activity activity, Bundle outState);

        void onActivityDestroyed(Activity activity);
    }

    private final CopyOnWriteArrayList<ActivityLifecycleCallbacks> lifecycleCallbacks = new CopyOnWriteArrayList<>();

    public Application() { super(null); }

    public void onCreate() { }

    public void onTerminate() { }

    /** Kept for code that registers; the desktop activity never changes state, so no callback is called. */
    public void registerActivityLifecycleCallbacks(ActivityLifecycleCallbacks callback) { lifecycleCallbacks.add(callback); }

    public void unregisterActivityLifecycleCallbacks(ActivityLifecycleCallbacks callback) { lifecycleCallbacks.remove(callback); }
}
