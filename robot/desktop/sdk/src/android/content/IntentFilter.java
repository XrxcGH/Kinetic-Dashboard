package android.content;

import java.util.ArrayList;
import java.util.List;

/** Desktop stand-in for Android's {@code IntentFilter}: a list of actions. */
public class IntentFilter {
    private final List<String> actions = new ArrayList<>();

    public IntentFilter() { }

    public IntentFilter(String action) { addAction(action); }

    public final void addAction(String action) { if (action != null) actions.add(action); }

    public final boolean hasAction(String action) { return actions.contains(action); }

    public final int countActions() { return actions.size(); }

    public final String getAction(int index) { return actions.get(index); }
}
