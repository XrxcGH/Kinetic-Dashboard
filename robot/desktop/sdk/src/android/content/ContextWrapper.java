package android.content;

/** Desktop stand-in for Android's {@code ContextWrapper}. The desktop has one context, so nothing is delegated. */
public class ContextWrapper extends Context {
    private Context base;

    public ContextWrapper(Context base) { this.base = base; }

    public Context getBaseContext() { return base; }

    protected void attachBaseContext(Context base) { this.base = base; }
}
