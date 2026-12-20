package android.view;

/** Android's {@code MenuItem} interface; the desktop implementation is {@code DesktopMenu}'s item. */
public interface MenuItem {
    interface OnMenuItemClickListener {
        boolean onMenuItemClick(MenuItem item);
    }

    int getItemId();

    int getGroupId();

    int getOrder();

    CharSequence getTitle();

    MenuItem setTitle(CharSequence title);

    MenuItem setTitle(int title);

    boolean isVisible();

    MenuItem setVisible(boolean visible);

    boolean isEnabled();

    MenuItem setEnabled(boolean enabled);

    boolean isCheckable();

    MenuItem setCheckable(boolean checkable);

    boolean isChecked();

    MenuItem setChecked(boolean checked);

    MenuItem setOnMenuItemClickListener(OnMenuItemClickListener menuItemClickListener);
}
