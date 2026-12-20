package android.widget;

import android.content.Context;
import android.view.ViewGroup;

/** Desktop stand-in for Android's {@code LinearLayout}. */
public class LinearLayout extends ViewGroup {
    public static final int HORIZONTAL = 0;
    public static final int VERTICAL = 1;

    public static class LayoutParams extends ViewGroup.MarginLayoutParams {
        public float weight;
        public int gravity = -1;

        public LayoutParams(int width, int height) { super(width, height); }

        public LayoutParams(int width, int height, float weight) { super(width, height); this.weight = weight; }

        public LayoutParams(ViewGroup.LayoutParams p) { super(p); }
    }

    private int orientation = HORIZONTAL;

    public LinearLayout(Context context) { super(context); }

    public int getOrientation() { return orientation; }

    public void setOrientation(int orientation) { this.orientation = orientation; }
}
