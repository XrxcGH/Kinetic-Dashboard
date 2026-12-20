package org.json;

/** Desktop stand-in for the {@code org.json} exception Android provides. */
public class JSONException extends Exception {
    public JSONException(String s) { super(s); }

    public JSONException(String message, Throwable cause) { super(message, cause); }

    public JSONException(Throwable cause) { super(cause); }
}
