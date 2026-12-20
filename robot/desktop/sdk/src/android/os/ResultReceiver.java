package android.os;

/** Desktop stand-in for Android's {@code ResultReceiver}: {@link #send} delivers on the handler, or at once. */
public class ResultReceiver {
    private final Handler handler;

    public ResultReceiver(Handler handler) { this.handler = handler; }

    public void send(int resultCode, Bundle resultData) {
        if (handler != null) handler.post(() -> onReceiveResult(resultCode, resultData));
        else onReceiveResult(resultCode, resultData);
    }

    protected void onReceiveResult(int resultCode, Bundle resultData) { }
}
