package android.text;

import java.util.Locale;

/** Desktop stand-in for Android's {@code TextUtils}: the string helpers FTC libraries use. */
public class TextUtils {
    private TextUtils() { }

    public static boolean isEmpty(CharSequence str) { return str == null || str.length() == 0; }

    public static boolean equals(CharSequence a, CharSequence b) {
        if (a == b) return true;
        if (a == null || b == null || a.length() != b.length()) return false;
        if (a instanceof String && b instanceof String) return a.equals(b);
        for (int i = 0; i < a.length(); i++) if (a.charAt(i) != b.charAt(i)) return false;
        return true;
    }

    public static CharSequence concat(CharSequence... text) {
        StringBuilder b = new StringBuilder();
        for (CharSequence t : text) b.append(t);
        return b.toString();
    }

    public static String join(CharSequence delimiter, Iterable<?> tokens) {
        StringBuilder b = new StringBuilder();
        for (Object t : tokens) { if (b.length() > 0) b.append(delimiter); b.append(t); }
        return b.toString();
    }

    public static String join(CharSequence delimiter, Object[] tokens) {
        StringBuilder b = new StringBuilder();
        for (Object t : tokens) { if (b.length() > 0) b.append(delimiter); b.append(t); }
        return b.toString();
    }

    public static int getTrimmedLength(CharSequence s) {
        int start = 0, end = s.length();
        while (start < end && s.charAt(start) <= ' ') start++;
        while (end > start && s.charAt(end - 1) <= ' ') end--;
        return end - start;
    }

    public static boolean isDigitsOnly(CharSequence str) {
        for (int i = 0; i < str.length(); i++) if (!Character.isDigit(str.charAt(i))) return false;
        return true;
    }

    public static String substring(CharSequence source, int start, int end) {
        return source.subSequence(start, end).toString();
    }

    public static int indexOf(CharSequence s, char ch, int start, int end) {
        for (int i = start; i < end; i++) if (s.charAt(i) == ch) return i;
        return -1;
    }

    public static String htmlEncode(String s) {
        StringBuilder b = new StringBuilder();
        for (char c : s.toCharArray()) {
            switch (c) {
                case '<': b.append("&lt;"); break;
                case '>': b.append("&gt;"); break;
                case '&': b.append("&amp;"); break;
                case '\'': b.append("&#39;"); break;
                case '"': b.append("&quot;"); break;
                default: b.append(c);
            }
        }
        return b.toString();
    }

    /** Left to right on the desktop (0, Android's View.LAYOUT_DIRECTION_LTR). */
    public static int getLayoutDirectionFromLocale(Locale locale) { return 0; }
}
