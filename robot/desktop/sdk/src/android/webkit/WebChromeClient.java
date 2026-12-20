package android.webkit;

/** Desktop stand-in for Android's {@code WebChromeClient}. The desktop has no web views, so nothing calls it. */
public class WebChromeClient {
    public WebChromeClient() { }

    public boolean onConsoleMessage(ConsoleMessage consoleMessage) { return false; }
}
