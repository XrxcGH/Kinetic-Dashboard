package android.app;

import android.view.ContextThemeWrapper;
import android.view.View;
import android.widget.LinearLayout;

/**
 * Desktop stand-in for Android's {@code Activity}: the Robot Controller's main screen. It has one root
 * {@link LinearLayout}, which {@link #findViewById} returns for any id, so code that adds a status view (FTC Dashboard
 * does) works without a real layout. UI work runs on the calling thread.
 */
public class Activity extends ContextThemeWrapper {
    private final LinearLayout root = new LinearLayout(this);
    private Application application;
    private boolean finishing;

    public Activity() { }

    /** Desktop: the host ties the activity to the process's application. */
    public Activity(Application application) { this.application = application; }

    public final Application getApplication() { return application; }

    @Override public android.content.Context getApplicationContext() { return application != null ? application : this; }

    /** Returns the activity's root layout for any id: the desktop has no layout resources to look ids up in. */
    @SuppressWarnings("unchecked")
    public <T extends View> T findViewById(int id) { return (T) root; }

    public void setContentView(int layoutResID) { }

    public void setContentView(View view) { }

    public void runOnUiThread(Runnable action) { action.run(); }

    public void setTitle(CharSequence title) { }

    public void finish() { finishing = true; }

    public boolean isFinishing() { return finishing; }

    public boolean isDestroyed() { return false; }
}
