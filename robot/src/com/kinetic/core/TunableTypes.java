// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

/** Which Java field types can be tuned, and the type name each one is published with. */
final class TunableTypes {
    /** {@link #typeOf} for a plain class whose public fields are walked as a nested group. */
    static final String OBJECT = "object";
    /**
     * Packages whose classes are never walked as nested objects (the JDK, Android, Kotlin, the FTC SDK, and its vision
     * libraries). The FTC SDK's {@code org.firstinspires.ftc} packages are left out except the team's own
     * {@code org.firstinspires.ftc.teamcode}.
     */
    private static final String[] PLATFORM_PACKAGES = {"java.", "javax.", "jdk.", "sun.", "com.sun.", "android.",
            "androidx.", "dalvik.", "com.android.", "kotlin.", "kotlinx.", "com.qualcomm.", "org.opencv.",
            "org.openftc."};
    private static final String FTC_SDK_PACKAGE = "org.firstinspires.ftc.";
    private static final String TEAM_CODE_PACKAGE = "org.firstinspires.ftc.teamcode.";
    /** OpenCV's {@code Scalar}, matched by name (Kinetic never depends on OpenCV): edited as its {@code val}. */
    static final String OPENCV_SCALAR = "org.opencv.core.Scalar";
    /** OpenCV's {@code Rect}, matched by name: edited as {@code int[]} x, y, width, and height. */
    static final String OPENCV_RECT = "org.opencv.core.Rect";
    /** How many values a Scalar or a Rect has. */
    static final int OPENCV_LENGTH = 4;

    private TunableTypes() {
    }

    static String typeOf(Class<?> t) {
        if (t == double.class) return "double";
        if (t == float.class) return "float";
        if (t == int.class) return "int";
        if (t == long.class) return "long";
        if (t == short.class) return "short";
        if (t == byte.class) return "byte";
        if (t == boolean.class) return "boolean";
        if (t == char.class) return "char";
        if (t == String.class) return "string";
        if (t.isEnum()) return "enum";
        if (t == double[].class) return "double[]";
        if (t == float[].class) return "float[]";
        if (t == int[].class) return "int[]";
        if (t == long[].class) return "long[]";
        if (t == boolean[].class) return "boolean[]";
        if (t == String[].class) return "string[]";
        if (t == double[][].class) return "double[][]";
        if (t == int[][].class) return "int[][]";
        // OpenCV Scalar and Rect, by class name, before the platform skip of isPlainClass
        String n = t.getName();
        if (OPENCV_SCALAR.equals(n)) return "double[]";
        if (OPENCV_RECT.equals(n)) return "int[]";
        if (isPlainClass(t)) return OBJECT;
        return null;
    }

    /**
     * The fixed array length a field of type {@code t} is edited with: {@value #OPENCV_LENGTH} for an OpenCV Scalar or
     * Rect, else 0 (any length). Allocates nothing.
     */
    static int fixedLength(Class<?> t) {
        if (t == null) return 0;
        String n = t.getName();
        return OPENCV_SCALAR.equals(n) || OPENCV_RECT.equals(n) ? OPENCV_LENGTH : 0;
    }

    /**
     * True for a class whose public fields can be walked as a nested group: not a primitive, array, enum, interface,
     * annotation, boxed number, or String, and not a JDK, Android, Kotlin, FTC SDK, or vision library class (a class in
     * {@code org.firstinspires.ftc.teamcode} counts as plain).
     */
    static boolean isPlainClass(Class<?> t) {
        if (t == null || t.isPrimitive() || t.isArray() || t.isEnum() || t.isInterface() || t.isAnnotation()) return false;
        String n = t.getName();
        for (String p : PLATFORM_PACKAGES) {
            if (n.startsWith(p)) return false;
        }
        return !n.startsWith(FTC_SDK_PACKAGE) || n.startsWith(TEAM_CODE_PACKAGE);
    }

    /** True for the types a numeric range applies to (numbers and arrays or tables of numbers). */
    static boolean isNumericType(String type) {
        return "double".equals(type) || "float".equals(type) || "int".equals(type) || "long".equals(type)
                || "short".equals(type) || "byte".equals(type) || "double[]".equals(type) || "float[]".equals(type)
                || "int[]".equals(type) || "long[]".equals(type) || "double[][]".equals(type) || "int[][]".equals(type);
    }
}
