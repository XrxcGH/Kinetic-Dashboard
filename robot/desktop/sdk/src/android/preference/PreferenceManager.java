package android.preference;

import android.content.Context;
import android.content.SharedPreferences;

import com.kinetic.desktop.DesktopPreferences;

/** Desktop stand-in for Android's {@code PreferenceManager}: the app's default preferences. */
public class PreferenceManager {
    public static SharedPreferences getDefaultSharedPreferences(Context context) {
        return DesktopPreferences.named(DesktopPreferences.DEFAULT_NAME);
    }

    public static String getDefaultSharedPreferencesName(Context context) { return DesktopPreferences.DEFAULT_NAME; }
}
