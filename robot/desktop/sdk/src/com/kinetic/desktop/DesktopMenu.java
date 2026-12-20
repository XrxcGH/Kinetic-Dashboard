package com.kinetic.desktop;

import android.view.Menu;
import android.view.MenuItem;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

/**
 * The Robot Controller's options menu on the desktop. The host passes it to {@code @OnCreateMenu} hooks (FTC Dashboard
 * adds its Enable and Disable items); {@link #click} runs an item's listener, as a tap would.
 */
public final class DesktopMenu implements Menu {
    private final List<Item> items = new ArrayList<>();

    @Override public MenuItem add(CharSequence title) { return add(NONE, NONE, NONE, title); }

    @Override public MenuItem add(int titleRes) { return add(NONE, NONE, NONE, titleRes); }

    @Override public MenuItem add(int groupId, int itemId, int order, int titleRes) {
        return add(groupId, itemId, order, new android.content.res.Resources().getString(titleRes));
    }

    @Override public synchronized MenuItem add(int groupId, int itemId, int order, CharSequence title) {
        Item i = new Item(groupId, itemId, order, title);
        items.add(i);
        items.sort(Comparator.comparingInt(Item::getOrder));
        return i;
    }

    @Override public synchronized MenuItem findItem(int id) {
        for (Item i : items) if (i.id == id) return i;
        return null;
    }

    @Override public synchronized MenuItem getItem(int index) { return items.get(index); }

    @Override public synchronized int size() { return items.size(); }

    @Override public synchronized boolean hasVisibleItems() {
        for (Item i : items) if (i.visible) return true;
        return false;
    }

    @Override public synchronized void removeItem(int id) { items.removeIf(i -> i.id == id); }

    @Override public synchronized void removeGroup(int groupId) { items.removeIf(i -> i.group == groupId); }

    @Override public synchronized void clear() { items.clear(); }

    @Override public synchronized void setGroupVisible(int group, boolean visible) {
        for (Item i : items) if (i.group == group) i.visible = visible;
    }

    @Override public synchronized void setGroupEnabled(int group, boolean enabled) {
        for (Item i : items) if (i.group == group) i.enabled = enabled;
    }

    /** The visible, enabled item titles, in menu order. */
    public synchronized List<String> visibleTitles() {
        List<String> l = new ArrayList<>();
        for (Item i : items) if (i.visible && i.enabled) l.add(String.valueOf(i.title));
        return l;
    }

    /** Taps the first visible item with this title; false when there is none or it has no listener. */
    public boolean click(String title) {
        Item hit = null;
        synchronized (this) {
            for (Item i : items) if (i.visible && i.enabled && String.valueOf(i.title).equals(title)) { hit = i; break; }
        }
        return hit != null && hit.listener != null && hit.listener.onMenuItemClick(hit);
    }

    static final class Item implements MenuItem {
        final int group;
        final int id;
        final int order;
        volatile CharSequence title;
        volatile boolean visible = true;
        volatile boolean enabled = true;
        volatile boolean checkable;
        volatile boolean checked;
        volatile OnMenuItemClickListener listener;

        Item(int group, int id, int order, CharSequence title) { this.group = group; this.id = id; this.order = order; this.title = title; }

        @Override public int getItemId() { return id; }

        @Override public int getGroupId() { return group; }

        @Override public int getOrder() { return order; }

        @Override public CharSequence getTitle() { return title; }

        @Override public MenuItem setTitle(CharSequence t) { title = t; return this; }

        @Override public MenuItem setTitle(int t) { title = new android.content.res.Resources().getString(t); return this; }

        @Override public boolean isVisible() { return visible; }

        @Override public MenuItem setVisible(boolean v) { visible = v; return this; }

        @Override public boolean isEnabled() { return enabled; }

        @Override public MenuItem setEnabled(boolean e) { enabled = e; return this; }

        @Override public boolean isCheckable() { return checkable; }

        @Override public MenuItem setCheckable(boolean c) { checkable = c; return this; }

        @Override public boolean isChecked() { return checked; }

        @Override public MenuItem setChecked(boolean c) { checked = c; return this; }

        @Override public MenuItem setOnMenuItemClickListener(OnMenuItemClickListener l) { listener = l; return this; }
    }
}
