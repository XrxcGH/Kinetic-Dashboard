package android.webkit;

import android.content.Context;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Desktop stand-in for Android's {@code WebView}, present so that classes naming it load (FIRST's Blocks runtime runs
 * Blocks OpModes in one). The simulator runs Java OpModes only: it creates no web views and runs no scripts.
 */
public class WebView extends android.view.ViewGroup {
    private final Map<String, Object> interfaces = new LinkedHashMap<>();
    private WebChromeClient chromeClient;
    private final WebSettings settings = new WebSettings() {
        private boolean js;

        @Override public String getUserAgentString() { return "Kinetic desktop simulator"; }

        @Override public void setJavaScriptEnabled(boolean flag) { js = flag; }

        @Override public boolean getJavaScriptEnabled() { return js; }
    };

    public WebView(Context context) { super(context); }

    public WebSettings getSettings() { return settings; }

    public void setWebChromeClient(WebChromeClient client) { chromeClient = client; }

    public WebChromeClient getWebChromeClient() { return chromeClient; }

    public void addJavascriptInterface(Object object, String name) { interfaces.put(name, object); }

    public void removeJavascriptInterface(String name) { interfaces.remove(name); }

    /** Scripts do not run on the desktop. */
    public void loadDataWithBaseURL(String baseUrl, String data, String mimeType, String encoding, String historyUrl) { }

    public void loadUrl(String url) { }

    public void evaluateJavascript(String script, Object resultCallback) { }
}
