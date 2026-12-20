package android.app;

import android.content.Context;

/** Desktop stand-in for Android's {@code AlertDialog}: built but never shown (the desktop has no screen). */
public class AlertDialog {
    private final Context context;
    private CharSequence title;
    private CharSequence message;

    protected AlertDialog(Context context) { this.context = context; }

    public Context getContext() { return context; }

    public void setTitle(CharSequence title) { this.title = title; }

    public void setMessage(CharSequence message) { this.message = message; }

    public void show() { android.util.Log.w("AlertDialog", title + ": " + message); }

    public void dismiss() { }

    public void cancel() { }

    public boolean isShowing() { return false; }

    public static class Builder {
        private final Context context;
        private CharSequence title;
        private CharSequence message;

        public Builder(Context context) { this.context = context; }

        public Context getContext() { return context; }

        public Builder setTitle(CharSequence title) { this.title = title; return this; }

        public Builder setMessage(CharSequence message) { this.message = message; return this; }

        public Builder setCancelable(boolean cancelable) { return this; }

        public AlertDialog create() {
            AlertDialog d = new AlertDialog(context);
            d.setTitle(title);
            d.setMessage(message);
            return d;
        }

        public AlertDialog show() {
            AlertDialog d = create();
            d.show();
            return d;
        }
    }
}
