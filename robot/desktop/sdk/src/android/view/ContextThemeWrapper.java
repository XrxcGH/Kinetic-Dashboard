package android.view;

import android.content.Context;
import android.content.ContextWrapper;

/** Desktop stand-in for Android's {@code ContextThemeWrapper} (Activity's superclass); themes do not exist here. */
public class ContextThemeWrapper extends ContextWrapper {
    public ContextThemeWrapper() { super(null); }

    public ContextThemeWrapper(Context base, int themeResId) { super(base); }

    public void setTheme(int resid) { }
}
