package android.util;

import java.nio.charset.StandardCharsets;

/**
 * Desktop stand-in for Android's {@code Base64}, with Android's flags: {@link #DEFAULT} wraps lines at 76 characters
 * and ends with a newline; {@link #NO_WRAP}, {@link #NO_PADDING}, {@link #CRLF}, and {@link #URL_SAFE} work as on
 * Android. Decoding ignores whitespace and missing padding.
 */
public class Base64 {
    public static final int DEFAULT = 0;
    public static final int NO_PADDING = 1;
    public static final int NO_WRAP = 2;
    public static final int CRLF = 4;
    public static final int URL_SAFE = 8;
    public static final int NO_CLOSE = 16;

    private static final int LINE = 76;

    private Base64() { }

    public static String encodeToString(byte[] input, int flags) { return encodeToString(input, 0, input.length, flags); }

    public static String encodeToString(byte[] input, int offset, int len, int flags) {
        return new String(encode(input, offset, len, flags), StandardCharsets.US_ASCII);
    }

    public static byte[] encode(byte[] input, int flags) { return encode(input, 0, input.length, flags); }

    public static byte[] encode(byte[] input, int offset, int len, int flags) {
        byte[] part = new byte[len];
        System.arraycopy(input, offset, part, 0, len);
        java.util.Base64.Encoder enc = (flags & URL_SAFE) != 0 ? java.util.Base64.getUrlEncoder() : java.util.Base64.getEncoder();
        if ((flags & NO_PADDING) != 0) enc = enc.withoutPadding();
        String s = enc.encodeToString(part);
        if ((flags & NO_WRAP) != 0 || s.isEmpty()) return s.getBytes(StandardCharsets.US_ASCII);
        String nl = (flags & CRLF) != 0 ? "\r\n" : "\n";
        StringBuilder b = new StringBuilder(s.length() + s.length() / LINE * nl.length() + nl.length());
        for (int i = 0; i < s.length(); i += LINE) b.append(s, i, Math.min(s.length(), i + LINE)).append(nl);
        return b.toString().getBytes(StandardCharsets.US_ASCII);
    }

    public static byte[] decode(String str, int flags) { return decode(str.getBytes(StandardCharsets.US_ASCII), flags); }

    public static byte[] decode(byte[] input, int flags) { return decode(input, 0, input.length, flags); }

    public static byte[] decode(byte[] input, int offset, int len, int flags) {
        StringBuilder b = new StringBuilder(len);
        for (int i = offset; i < offset + len; i++) {
            char c = (char) (input[i] & 0xFF);
            if (c == '=') break;
            if (!Character.isWhitespace(c)) b.append(c);
        }
        while (b.length() % 4 != 0) b.append('=');
        try {
            return ((flags & URL_SAFE) != 0 ? java.util.Base64.getUrlDecoder() : java.util.Base64.getDecoder()).decode(b.toString());
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException("bad base-64", e);
        }
    }
}
