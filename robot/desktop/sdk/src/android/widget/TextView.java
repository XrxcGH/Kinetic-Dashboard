package android.widget;

import android.content.Context;
import android.graphics.Typeface;
import android.view.View;

/** Desktop stand-in for Android's {@code TextView}: keeps its text and style for code that reads them back. */
public class TextView extends View {
    private CharSequence text = "";
    private int textColor = 0xFF000000;
    private float textSize = 14f;
    private Typeface typeface = Typeface.DEFAULT;

    public TextView(Context context) { super(context); }

    public CharSequence getText() { return text; }

    public final void setText(CharSequence text) { this.text = text == null ? "" : text; }

    public final void setText(int resid) { setText(getContext() == null ? "" : getContext().getText(resid)); }

    public int getCurrentTextColor() { return textColor; }

    public void setTextColor(int color) { this.textColor = color; }

    public float getTextSize() { return textSize; }

    public void setTextSize(float size) { this.textSize = size; }

    public Typeface getTypeface() { return typeface; }

    public void setTypeface(Typeface tf) { this.typeface = tf; }

    public void setGravity(int gravity) { }
}
