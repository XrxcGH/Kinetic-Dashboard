package android.view;

import android.content.Context;

import java.util.ArrayList;
import java.util.List;

/** Desktop stand-in for Android's {@code ViewGroup}: an ordered list of child views. */
public abstract class ViewGroup extends View {
    public static class LayoutParams {
        public static final int MATCH_PARENT = -1;
        public static final int FILL_PARENT = -1;
        public static final int WRAP_CONTENT = -2;

        public int width;
        public int height;

        public LayoutParams(int width, int height) { this.width = width; this.height = height; }

        public LayoutParams(LayoutParams source) { this(source.width, source.height); }
    }

    public static class MarginLayoutParams extends LayoutParams {
        public int leftMargin;
        public int topMargin;
        public int rightMargin;
        public int bottomMargin;

        public MarginLayoutParams(int width, int height) { super(width, height); }

        public MarginLayoutParams(LayoutParams source) { super(source); }

        public void setMargins(int left, int top, int right, int bottom) {
            leftMargin = left;
            topMargin = top;
            rightMargin = right;
            bottomMargin = bottom;
        }
    }

    private final List<View> children = new ArrayList<>();

    public ViewGroup(Context context) { super(context); }

    public int getChildCount() { synchronized (children) { return children.size(); } }

    public View getChildAt(int index) {
        synchronized (children) { return index < 0 || index >= children.size() ? null : children.get(index); }
    }

    public int indexOfChild(View child) { synchronized (children) { return children.indexOf(child); } }

    public void addView(View child) { addView(child, -1); }

    public void addView(View child, int index) {
        if (child.getParent() != null) throw new IllegalStateException("The specified child already has a parent.");
        synchronized (children) {
            if (index < 0 || index > children.size()) children.add(child); else children.add(index, child);
        }
        child.setParent(this);
    }

    public void addView(View child, LayoutParams params) {
        child.setLayoutParams(params);
        addView(child, -1);
    }

    public void removeView(View view) {
        boolean removed;
        synchronized (children) { removed = children.remove(view); }
        if (removed) view.setParent(null);
    }

    public void removeViewAt(int index) {
        View v = getChildAt(index);
        if (v != null) removeView(v);
    }

    public void removeAllViews() {
        List<View> copy;
        synchronized (children) { copy = new ArrayList<>(children); children.clear(); }
        for (View v : copy) v.setParent(null);
    }

    @Override public <T extends View> T findViewById(int id) {
        T self = super.findViewById(id);
        if (self != null) return self;
        List<View> copy;
        synchronized (children) { copy = new ArrayList<>(children); }
        for (View v : copy) {
            T t = v.findViewById(id);
            if (t != null) return t;
        }
        return null;
    }
}
