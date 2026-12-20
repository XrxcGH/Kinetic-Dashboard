package android.view;

import android.content.Context;

/** Desktop stand-in for Android's {@code View}: keeps id, visibility, and layout parameters; nothing is drawn. */
public class View {
    public static final int NO_ID = -1;
    public static final int VISIBLE = 0;
    public static final int INVISIBLE = 4;
    public static final int GONE = 8;

    public interface OnClickListener {
        void onClick(View v);
    }

    private final Context context;
    private int id = NO_ID;
    private int visibility = VISIBLE;
    private boolean enabled = true;
    private ViewGroup.LayoutParams layoutParams;
    private ViewGroup parent;
    private Object tag;
    private OnClickListener onClick;

    public View(Context context) { this.context = context; }

    public Context getContext() { return context; }

    public int getId() { return id; }

    public void setId(int id) { this.id = id; }

    public int getVisibility() { return visibility; }

    public void setVisibility(int visibility) { this.visibility = visibility; }

    public boolean isEnabled() { return enabled; }

    public void setEnabled(boolean enabled) { this.enabled = enabled; }

    public ViewGroup.LayoutParams getLayoutParams() { return layoutParams; }

    public void setLayoutParams(ViewGroup.LayoutParams params) { this.layoutParams = params; }

    public final ViewGroup getParent() { return parent; }

    void setParent(ViewGroup parent) { this.parent = parent; }

    public Object getTag() { return tag; }

    public void setTag(Object tag) { this.tag = tag; }

    public void setOnClickListener(OnClickListener l) { this.onClick = l; }

    /** Runs the click listener, as a tap would. */
    public boolean performClick() {
        if (onClick == null) return false;
        onClick.onClick(this);
        return true;
    }

    public void setBackgroundColor(int color) { }

    public void setPadding(int left, int top, int right, int bottom) { }

    public void invalidate() { }

    public void requestLayout() { }

    /** UI work runs on the calling thread on the desktop. */
    public boolean post(Runnable action) {
        action.run();
        return true;
    }

    public <T extends View> T findViewById(int id) {
        @SuppressWarnings("unchecked") T t = this.id == id ? (T) this : null;
        return t;
    }
}
