package android.view;

/** Android's {@code Menu} interface (the Robot Controller's options menu); see {@code DesktopMenu}. */
public interface Menu {
    int NONE = 0;
    int FIRST = 1;

    MenuItem add(CharSequence title);

    MenuItem add(int titleRes);

    MenuItem add(int groupId, int itemId, int order, CharSequence title);

    MenuItem add(int groupId, int itemId, int order, int titleRes);

    MenuItem findItem(int id);

    MenuItem getItem(int index);

    int size();

    boolean hasVisibleItems();

    void removeItem(int id);

    void removeGroup(int groupId);

    void clear();

    void setGroupVisible(int group, boolean visible);

    void setGroupEnabled(int group, boolean enabled);
}
