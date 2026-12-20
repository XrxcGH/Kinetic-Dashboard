package android.opengl;

/**
 * Desktop stand-in for Android's {@code android.opengl.Matrix}: 4x4 float matrices in OpenGL's column-major order
 * ({@code m[offset + 4 * column + row]}). FIRST's {@code OpenGLMatrix} (AprilTag poses, camera placement) does its
 * math through these. Results are written through a temporary, so an output may overlap an input.
 */
public class Matrix {
    public Matrix() { }

    /** result = lhs x rhs. */
    public static void multiplyMM(float[] result, int resultOffset, float[] lhs, int lhsOffset, float[] rhs, int rhsOffset) {
        float[] r = new float[16];
        for (int col = 0; col < 4; col++) {
            for (int row = 0; row < 4; row++) {
                float sum = 0;
                for (int k = 0; k < 4; k++) sum += lhs[lhsOffset + 4 * k + row] * rhs[rhsOffset + 4 * col + k];
                r[4 * col + row] = sum;
            }
        }
        System.arraycopy(r, 0, result, resultOffset, 16);
    }

    /** resultVec = lhsMat x rhsVec (4-element vectors). */
    public static void multiplyMV(float[] resultVec, int resultVecOffset, float[] lhsMat, int lhsMatOffset, float[] rhsVec, int rhsVecOffset) {
        float[] r = new float[4];
        for (int row = 0; row < 4; row++) {
            float sum = 0;
            for (int k = 0; k < 4; k++) sum += lhsMat[lhsMatOffset + 4 * k + row] * rhsVec[rhsVecOffset + k];
            r[row] = sum;
        }
        System.arraycopy(r, 0, resultVec, resultVecOffset, 4);
    }

    public static void transposeM(float[] mTrans, int mTransOffset, float[] m, int mOffset) {
        float[] r = new float[16];
        for (int i = 0; i < 4; i++) for (int j = 0; j < 4; j++) r[4 * i + j] = m[mOffset + 4 * j + i];
        System.arraycopy(r, 0, mTrans, mTransOffset, 16);
    }

    /** Inverts m into mInv; returns false (and leaves mInv unchanged) when m is singular. */
    public static boolean invertM(float[] mInv, int mInvOffset, float[] m, int mOffset) {
        double[][] a = new double[4][8];
        for (int row = 0; row < 4; row++) {
            for (int col = 0; col < 4; col++) a[row][col] = m[mOffset + 4 * col + row];
            a[row][4 + row] = 1;
        }
        for (int c = 0; c < 4; c++) {
            int p = c;
            for (int r = c + 1; r < 4; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
            if (a[p][c] == 0) return false;
            double[] t = a[p]; a[p] = a[c]; a[c] = t;
            double d = a[c][c];
            for (int k = 0; k < 8; k++) a[c][k] /= d;
            for (int r = 0; r < 4; r++) {
                if (r == c || a[r][c] == 0) continue;
                double f = a[r][c];
                for (int k = 0; k < 8; k++) a[r][k] -= f * a[c][k];
            }
        }
        for (int row = 0; row < 4; row++) for (int col = 0; col < 4; col++) mInv[mInvOffset + 4 * col + row] = (float) a[row][4 + col];
        return true;
    }

    public static void setIdentityM(float[] sm, int smOffset) {
        for (int i = 0; i < 16; i++) sm[smOffset + i] = 0;
        for (int i = 0; i < 16; i += 5) sm[smOffset + i] = 1.0f;
    }

    /** m = m x scale(x, y, z), in place. */
    public static void scaleM(float[] m, int mOffset, float x, float y, float z) {
        for (int i = 0; i < 4; i++) {
            m[mOffset + i] *= x;
            m[mOffset + 4 + i] *= y;
            m[mOffset + 8 + i] *= z;
        }
    }

    /** sm = m x scale(x, y, z). */
    public static void scaleM(float[] sm, int smOffset, float[] m, int mOffset, float x, float y, float z) {
        float[] r = new float[16];
        for (int i = 0; i < 4; i++) {
            r[i] = m[mOffset + i] * x;
            r[4 + i] = m[mOffset + 4 + i] * y;
            r[8 + i] = m[mOffset + 8 + i] * z;
            r[12 + i] = m[mOffset + 12 + i];
        }
        System.arraycopy(r, 0, sm, smOffset, 16);
    }

    /** m = m x translate(x, y, z), in place. */
    public static void translateM(float[] m, int mOffset, float x, float y, float z) {
        for (int i = 0; i < 4; i++) {
            m[mOffset + 12 + i] += m[mOffset + i] * x + m[mOffset + 4 + i] * y + m[mOffset + 8 + i] * z;
        }
    }

    /** tm = m x translate(x, y, z). */
    public static void translateM(float[] tm, int tmOffset, float[] m, int mOffset, float x, float y, float z) {
        float[] r = new float[16];
        System.arraycopy(m, mOffset, r, 0, 12);
        for (int i = 0; i < 4; i++) r[12 + i] = m[mOffset + i] * x + m[mOffset + 4 + i] * y + m[mOffset + 8 + i] * z + m[mOffset + 12 + i];
        System.arraycopy(r, 0, tm, tmOffset, 16);
    }

    /** rm = a rotation of a degrees about the axis (x, y, z), which need not be unit length. */
    public static void setRotateM(float[] rm, int rmOffset, float a, float x, float y, float z) {
        double rad = Math.toRadians(a);
        float s = (float) Math.sin(rad);
        float c = (float) Math.cos(rad);
        float len = length(x, y, z);
        if (len != 1.0f && len != 0f) {
            x /= len;
            y /= len;
            z /= len;
        }
        float nc = 1.0f - c;
        float[] r = {
            x * x * nc + c, x * y * nc + z * s, z * x * nc - y * s, 0,
            x * y * nc - z * s, y * y * nc + c, y * z * nc + x * s, 0,
            z * x * nc + y * s, y * z * nc - x * s, z * z * nc + c, 0,
            0, 0, 0, 1,
        };
        System.arraycopy(r, 0, rm, rmOffset, 16);
    }

    /** rm = m x rotate(a, x, y, z). */
    public static void rotateM(float[] rm, int rmOffset, float[] m, int mOffset, float a, float x, float y, float z) {
        float[] r = new float[16];
        setRotateM(r, 0, a, x, y, z);
        multiplyMM(rm, rmOffset, m, mOffset, r, 0);
    }

    /** m = m x rotate(a, x, y, z), in place. */
    public static void rotateM(float[] m, int mOffset, float a, float x, float y, float z) {
        rotateM(m, mOffset, m, mOffset, a, x, y, z);
    }

    public static float length(float x, float y, float z) { return (float) Math.sqrt(x * x + y * y + z * z); }
}
