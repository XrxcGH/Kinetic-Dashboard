package com.kinetic.sample;

import java.util.Locale;
import java.util.Map;

// Copy lint extractor fixture (item 6 S1). Not compiled: it is test data.
// A comment is not text: The colour of the centre line! Saved!

/**
 * A sample OpMode for the {@code copy-lint} extractor. It shows the colour of the
 * centre line on the {@link com.kinetic.Kinetic Driver Station}.
 *
 * <p>Second paragraph: {@code cancelled} stays code.
 *
 * @author nobody, never text
 */
@TeleOp(name = "Kinetic Colour Tester", group = "Kinetic")
@SuppressWarnings("unused cancelled warning")
public class Sample {
    /** Public constant: the line telemetry shows while idle. */
    public static final String IDLE = "Waiting for the colour sensor";
    /** Package-private: its Javadoc is not public API, but its string is text. */
    static final String TOPIC = "Arm/Colour", NO_CHANGE = "no encoder change";
    /** Not text: a format-only string, a MIME type, and JSON. */
    static final String FMT = "%.2f, %d", MIME = "text/html; charset=utf-8", JSON = "{\"t\": \"hello world\"}";
    private static final Map<String, String> NAMES = null;
    private boolean cancelled;

    /** The run states. */
    public enum State {
        /** Waiting for START. */
        IDLE("Waiting for START"),
        /** Stopped by the driver. */
        CANCELLED("cancelled");

        State(String text) {
        }
    }

    /**
     * Returns the message for a power.
     *
     * @param power the motor power, -1 to 1
     * @return the line to show on the Driver Station
     * @throws IllegalArgumentException when the power is not finite
     * @see #IDLE
     */
    public String message(double power, String name) {
        if (cancelled) return "cancelled";
        if (Double.isNaN(power)) throw new IllegalArgumentException("Power must be finite (got " + power + ")");
        String topic = "Drive/" + name + "/Power";
        String text = String.format(Locale.US, "%.2f", power);
        return "Motor " + name + " at power " + text + " for the colour check";
    }

    /** Private: not public API. */
    private String page() {
        StringBuilder sb = new StringBuilder();
        sb.append("<p>Robot is <b>ready</b>.</p>");
        sb.append("<style>body{margin:2em} code{padding:2px 4px}</style>");
        return sb.toString();
    }
}
