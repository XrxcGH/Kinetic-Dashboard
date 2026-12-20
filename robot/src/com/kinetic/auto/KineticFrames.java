// SPDX-License-Identifier: Apache-2.0
package com.kinetic.auto;

/**
 * Field frames and alliance flips, identical to app/src/autobuilder/math/frames.ts and the Field
 * widget (app/src/field/routePlan.ts). FRAME_CONVENTION_VERSION 2.
 * <pre>
 *   pedro: origin at the red audience corner, x right, y up, 0..S (the drawing frame)
 *   ftc  : official FTC frame, origin at the field center
 *   toPedro("ftc", S, x, y)   = (y + S/2, S/2 − x)       rotationToPedro("ftc", r)   = wrapDeg(r − 90)
 *   fromPedro("ftc", S, x, y) = (S/2 − y, x − S/2)       rotationFromPedro("ftc", r) = wrapDeg(r + 90)
 * </pre>
 * Flips are defined in pedro: mirrorX (x' = S − x, r' = 180 − r), mirrorY (y' = S − y, r' = −r), rotate180 (both,
 * r' = r + 180), none.
 */
public final class KineticFrames {
    private KineticFrames() {
    }

    public static final int FRAME_CONVENTION_VERSION = 2;
    public static final String PEDRO = "pedro";
    public static final String FTC = "ftc";

    public static boolean isFtc(String frame) {
        return FTC.equals(frame);
    }

    /** Frame point -> pedro point. */
    public static double[] toPedro(String frame, double S, double x, double y) {
        return isFtc(frame) ? new double[]{y + S / 2, S / 2 - x} : new double[]{x, y};
    }

    /** Pedro point -> frame point. */
    public static double[] fromPedro(String frame, double S, double x, double y) {
        return isFtc(frame) ? new double[]{S / 2 - y, x - S / 2} : new double[]{x, y};
    }

    /** toPedro without allocating: writes x into out[off], y into out[off + 1]. */
    public static void toPedroInto(String frame, double S, double x, double y, double[] out, int off) {
        if (isFtc(frame)) {
            out[off] = y + S / 2;
            out[off + 1] = S / 2 - x;
        } else {
            out[off] = x;
            out[off + 1] = y;
        }
    }

    /** fromPedro without allocating. */
    public static void fromPedroInto(String frame, double S, double x, double y, double[] out, int off) {
        if (isFtc(frame)) {
            out[off] = S / 2 - y;
            out[off + 1] = x - S / 2;
        } else {
            out[off] = x;
            out[off + 1] = y;
        }
    }

    public static double rotationToPedro(String frame, double rotationDeg) {
        return isFtc(frame) ? KineticAutoMath.wrapDeg(rotationDeg - 90) : rotationDeg;
    }

    public static double rotationFromPedro(String frame, double rotationDeg) {
        return isFtc(frame) ? KineticAutoMath.wrapDeg(rotationDeg + 90) : rotationDeg;
    }

    public static double[] convertPoint(String from, String to, double S, double x, double y) {
        if (sameFrame(from, to)) return new double[]{x, y};
        double[] p = toPedro(from, S, x, y);
        return fromPedro(to, S, p[0], p[1]);
    }

    public static double convertRotation(String from, String to, double rotationDeg) {
        return sameFrame(from, to) ? rotationDeg : rotationFromPedro(to, rotationToPedro(from, rotationDeg));
    }

    /** Frames compare as "ftc" or not (anything else is pedro). */
    public static boolean sameFrame(String a, String b) {
        return isFtc(a) == isFtc(b);
    }

    // ------------------------------------------------------------------------------------------------ flips

    /** Flips a point given in {@code frame}. */
    public static double[] flipPoint(String flip, String frame, double S, double x, double y) {
        if (flip == null || "none".equals(flip)) return new double[]{x, y};
        double[] p = toPedro(frame, S, x, y);
        double qx = p[0];
        double qy = p[1];
        if ("mirrorX".equals(flip)) {
            qx = S - p[0];
        } else if ("mirrorY".equals(flip)) {
            qy = S - p[1];
        } else if ("rotate180".equals(flip)) {
            qx = S - p[0];
            qy = S - p[1];
        }
        return fromPedro(frame, S, qx, qy);
    }

    /** Flips a pedro rotation (deg). */
    public static double flipPedroRotation(String flip, double rotationDeg) {
        if ("mirrorX".equals(flip)) return KineticAutoMath.wrapDeg(180 - rotationDeg);
        if ("mirrorY".equals(flip)) return KineticAutoMath.wrapDeg(-rotationDeg);
        if ("rotate180".equals(flip)) return KineticAutoMath.wrapDeg(rotationDeg + 180);
        return rotationDeg;
    }

    /** Flips a rotation given in {@code frame} (through pedro). */
    public static double flipRotation(String flip, String frame, double rotationDeg) {
        if (flip == null || "none".equals(flip)) return rotationDeg;
        return rotationFromPedro(frame, flipPedroRotation(flip, rotationToPedro(frame, rotationDeg)));
    }

    /** Flips {x, y, rotationDeg} given in {@code frame}. */
    public static double[] flipPose(String flip, String frame, double S, double[] pose) {
        double[] p = flipPoint(flip, frame, S, pose[0], pose[1]);
        return new double[]{p[0], p[1], flipRotation(flip, frame, pose[2])};
    }

    /** True for mirrorX and mirrorY (point-towards offsets are negated). */
    public static boolean isMirror(String flip) {
        return "mirrorX".equals(flip) || "mirrorY".equals(flip);
    }
}
