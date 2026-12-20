package android.webkit;

/** Desktop stand-in for Android's {@code ConsoleMessage}: one line of a web view's JavaScript console. */
public class ConsoleMessage {
    public enum MessageLevel { TIP, LOG, WARNING, ERROR, DEBUG }

    private final MessageLevel level;
    private final String message;
    private final String sourceId;
    private final int lineNumber;

    public ConsoleMessage(String message, String sourceId, int lineNumber, MessageLevel msgLevel) {
        this.message = message;
        this.sourceId = sourceId;
        this.lineNumber = lineNumber;
        this.level = msgLevel;
    }

    public MessageLevel messageLevel() { return level; }

    public String message() { return message; }

    public String sourceId() { return sourceId; }

    public int lineNumber() { return lineNumber; }
}
