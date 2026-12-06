package com.kinetic.adapt.fakes.dash;

/**
 * Fake of FTC Dashboard's {@code CanvasOp.Type}. The constant names differ from the JSON names on purpose, so the
 * adapter must read the {@code SerializedName} values: {@code POLY_LINE} has no annotation (matched by its name with
 * the underscore removed, case ignored), and {@code BLINK} is a type the adapter does not know.
 */
public enum OpType {
    @SerializedName("grid") GRID_OP,
    @SerializedName("translate") MOVE,
    @SerializedName("rotation") TURN,
    @SerializedName("scale") ZOOM,
    @SerializedName("alpha") SET_ALPHA,
    @SerializedName("circle") ROUND,
    @SerializedName("polygon") SHAPE,
    POLY_LINE,
    @SerializedName("spline") CURVE,
    @SerializedName("stroke") PEN_COLOR,
    @SerializedName("fill") FILL_COLOR,
    @SerializedName("strokeWidth") STROKE_WIDTH,
    @SerializedName("text") LABEL,
    @SerializedName("image") PICTURE,
    @SerializedName("blink") BLINK
}
