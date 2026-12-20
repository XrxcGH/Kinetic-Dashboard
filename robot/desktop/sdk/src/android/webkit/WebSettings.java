package android.webkit;

/** Desktop stand-in for Android's {@code WebSettings}. */
public abstract class WebSettings {
    public abstract String getUserAgentString();

    public abstract void setJavaScriptEnabled(boolean flag);

    public abstract boolean getJavaScriptEnabled();
}
