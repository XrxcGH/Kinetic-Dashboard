package android.graphics;

/** Desktop stand-in for Android's {@code Path}; the simulator draws nothing, so a path records nothing. */
public class Path {
    public Path() { }

    public void reset() { }

    public void moveTo(float x, float y) { }

    public void lineTo(float x, float y) { }

    public void close() { }
}
