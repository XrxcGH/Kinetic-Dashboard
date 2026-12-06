package org.opencv.core;

/**
 * Test fake of OpenCV's {@code org.opencv.core.Scalar} (the members Kinetic's tunables touch, as OpenCV's released Java
 * API declares them). It sits under the real package path because Kinetic recognizes the class by its name (item 7c
 * C12). Kinetic itself never imports OpenCV. Not compiled by run-tests.ps1: TunablesOpenCvTest compiles it.
 */
public class Scalar {

    public double val[];

    public Scalar(double v0, double v1, double v2, double v3) {
        val = new double[]{v0, v1, v2, v3};
    }

    public Scalar(double v0, double v1, double v2) {
        val = new double[]{v0, v1, v2, 0};
    }

    public Scalar(double v0, double v1) {
        val = new double[]{v0, v1, 0, 0};
    }

    public Scalar(double v0) {
        val = new double[]{v0, 0, 0, 0};
    }

    public Scalar(double[] vals) {
        if (vals != null && vals.length == 4) {
            val = vals.clone();
        } else {
            val = new double[4];
            set(vals);
        }
    }

    public void set(double[] vals) {
        if (vals != null) {
            val[0] = vals.length > 0 ? vals[0] : 0;
            val[1] = vals.length > 1 ? vals[1] : 0;
            val[2] = vals.length > 2 ? vals[2] : 0;
            val[3] = vals.length > 3 ? vals[3] : 0;
        } else {
            val[0] = val[1] = val[2] = val[3] = 0;
        }
    }

    public static Scalar all(double v) {
        return new Scalar(v, v, v, v);
    }

    @Override
    public Scalar clone() {
        return new Scalar(val);
    }

    @Override
    public int hashCode() {
        return java.util.Arrays.hashCode(val);
    }

    @Override
    public boolean equals(Object obj) {
        if (this == obj) return true;
        if (!(obj instanceof Scalar)) return false;
        return java.util.Arrays.equals(val, ((Scalar) obj).val);
    }

    @Override
    public String toString() {
        return "[" + val[0] + ", " + val[1] + ", " + val[2] + ", " + val[3] + "]";
    }
}
