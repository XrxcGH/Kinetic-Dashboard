package com.kinetic.core;

/** Tunables test fixture: one field of every supported type, plus fields that must be skipped or read-only. */
public class TunFixtureA {
    public enum Mode {
        A, B, C
    }

    public static double D = 1.5;
    public static float F = 0.25f;
    public static int I = 3;
    public static long L = 4L;
    public static short S = 5;
    public static byte B = 6;
    public static boolean BOOL = true;
    public static char C = 'x';
    public static String STR = "hi";
    public static Mode MODE = Mode.A;
    public static double[] DA = {1, 2};
    public static float[] FA = {1f};
    public static int[] IA = {1};
    public static long[] LA = {1L};
    public static boolean[] BA = {true};
    public static String[] SA = {"a"};
    public static final double[][] TABLE = {{30, 1150}, {39, 1200}};
    public static int[][] IT = {{1, 2}};
    public static final int CONST = 7;
    public static final String NAME = "motor";
    public static final Mode FINAL_MODE = Mode.B;
    @SuppressWarnings("unused")
    private static double hidden = 1;
    public double instance = 2;
    public static Object unsupported = null;

    public static final class Inner {
        public static double X = 1;

        public static final class Deeper {
            public static int Y = 2;
        }
    }
}
