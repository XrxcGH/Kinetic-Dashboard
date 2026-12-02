package com.kinetic.adapt.fakes.dash;

import java.util.ArrayList;
import java.util.List;

/** Fake of FTC Dashboard {@code Canvas}: private ops list. */
public class Canvas {
    private final List<Object> ops = new ArrayList<Object>();

    public Canvas strokeLine(double x1, double y1, double x2, double y2) {
        ops.add(new double[]{x1, y1, x2, y2});
        return this;
    }
}
