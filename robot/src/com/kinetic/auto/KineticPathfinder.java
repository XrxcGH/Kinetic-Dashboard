package com.kinetic.auto;

import java.util.ArrayList;
import java.util.List;

import static com.kinetic.auto.KineticAutoMath.EPS_LEN;
import static com.kinetic.auto.KineticAutoMath.FIT_FRACTION;
import static com.kinetic.auto.KineticAutoMath.FIT_FRACTION_TIGHT;
import static com.kinetic.auto.KineticAutoMath.GRID_IN;
import static com.kinetic.auto.KineticAutoMath.NEAREST_FREE_CELLS;
import static com.kinetic.auto.KineticAutoMath.PATHFIND_CLEAR_IN;
import static com.kinetic.auto.KineticAutoMath.SQRT2;

/**
 * Grid A* around the no-go areas with string-pulling and a Bezier fit. All work happens in pedro
 * coordinates; inputs and the resulting path are in the project frame. Mirror of app/src/autobuilder/math/pathfind.ts.
 * <p>
 * Steps: (1) inflation radius, (2) occupancy grid, (3) start and goal cells, (4) A*, (5) string pulling, (6) the exact
 * start and goal replace the first and last points, (7) Bezier fit, and (8) clearance check with one tighter refit.
 * <p>
 * Implementation choices (kept identical in TypeScript): a direction shorter than EPS_LEN normalizes to (1, 0);
 * when the start and goal share a cell the polyline is [cell center, cell center] before step 6; step 6 compares
 * Euclidean distance with 1e-6. Checks before the grid is built, in order: a non-finite coordinate or rotation gives
 * ERR_NAN, then a start and goal closer than MIN_PATH_LEN_IN give ERR_TOO_CLOSE. An unexpected failure gives
 * "Route around failed: " + message.
 */
public final class KineticPathfinder {
    private KineticPathfinder() {
    }

    public static final String DEFAULT_NAME = "Pathfind";
    public static final String ERR_START = "No free space near the start";
    public static final String ERR_GOAL = "No free space near the goal";
    public static final String ERR_NO_ROUTE = "No route around the no-go areas";
    public static final String ERR_TOO_CLOSE = "The start and goal are too close together";
    public static final String ERR_NAN = "The start or the goal is not a number";
    public static final String WARN_TIGHT = "The route is tight; check it on the field";

    /** Outcome: path (project frame) or error; warning is set for a tight fit. */
    public static final class Result {
        public final KineticPath path;
        public final String warning;
        public final String error;

        Result(KineticPath path, String warning, String error) {
            this.path = path;
            this.warning = warning;
            this.error = error;
        }

        public boolean ok() {
            return path != null && error == null;
        }
    }

    /** The inflated occupancy grid in pedro coordinates; cell (i, j) center ((i + 0.5)·cellIn, (j + 0.5)·cellIn). */
    public static final class Grid {
        public final int cols;
        public final int rows;
        public final double cellIn;
        public final double inflateIn;
        /** blocked[j * cols + i]. */
        public final boolean[] blocked;

        Grid(int cols, int rows, double cellIn, double inflateIn, boolean[] blocked) {
            this.cols = cols;
            this.rows = rows;
            this.cellIn = cellIn;
            this.inflateIn = inflateIn;
            this.blocked = blocked;
        }

        public boolean blocked(int i, int j) {
            return i < 0 || j < 0 || i >= cols || j >= rows || blocked[j * cols + i];
        }

        /** True when the pedro point lies in a free cell. */
        public boolean freeAt(double x, double y) {
            return !blocked((int) Math.floor(x / cellIn), (int) Math.floor(y / cellIn));
        }

        public double centerX(int i) {
            return (i + 0.5) * cellIn;
        }

        public double centerY(int j) {
            return (j + 0.5) * cellIn;
        }
    }

    /** Inflation radius: the footprint's farthest corner from the tracking point plus PATHFIND_CLEAR_IN. */
    public static double inflateIn(KineticRobotConfig r) {
        double hl = r.lengthIn / 2 + r.bumperIn;
        double hw = r.widthIn / 2 + r.bumperIn;
        double a = hl + Math.abs(r.trackingOffsetXIn);
        double b = hw + Math.abs(r.trackingOffsetYIn);
        return Math.sqrt(a * a + b * b) + PATHFIND_CLEAR_IN;
    }

    /** Steps 1-2: the inflated occupancy grid. */
    public static Grid buildGrid(KineticProject p, String alliance, boolean autoPeriod) {
        double S = p.fieldSizeIn;
        double rInf = inflateIn(p.robot);
        double wm = p.wallMarginIn;
        int cols = (int) Math.ceil(S / GRID_IN - 1e-9);
        int rows = cols;
        List<KineticKeepOut> active = p.activeKeepOuts(alliance, autoPeriod);
        KineticCollision.Shape[] shapes = new KineticCollision.Shape[active.size()];
        for (int i = 0; i < shapes.length; i++) shapes[i] = new KineticCollision.Shape(active.get(i), p);
        boolean[] blocked = new boolean[cols * rows];
        double lo = rInf + wm;
        double hi = S - rInf - wm;
        for (int j = 0; j < rows; j++) {
            double cy = (j + 0.5) * GRID_IN;
            for (int i = 0; i < cols; i++) {
                double cx = (i + 0.5) * GRID_IN;
                boolean b = cx < lo || cx > hi || cy < lo || cy > hi;
                for (int k = 0; !b && k < shapes.length; k++) {
                    if (shapes[k].pointDist(cx, cy) < rInf + shapes[k].keepOut.marginIn) b = true;
                }
                blocked[j * cols + i] = b;
            }
        }
        return new Grid(cols, rows, GRID_IN, rInf, blocked);
    }

    /** find() with the default name "Pathfind". */
    public static Result find(double sx, double sy, double sRotDeg, double gx, double gy, double gRotDeg,
            KineticProject p, String alliance, boolean autoPeriod) {
        return find(DEFAULT_NAME, sx, sy, sRotDeg, gx, gy, gRotDeg, p, alliance, autoPeriod);
    }

    /**
     * Plans a path from the start pose to the goal pose (project frame) around the keep-outs active for
     * {@code alliance} (autoOnly ones when autoPeriod). Never throws.
     */
    public static Result find(String name, double sx, double sy, double sRotDeg, double gx, double gy, double gRotDeg,
            KineticProject p, String alliance, boolean autoPeriod) {
        try {
            if (p == null) return new Result(null, null, "No project");
            if (!finite(sx) || !finite(sy) || !finite(sRotDeg) || !finite(gx) || !finite(gy) || !finite(gRotDeg)) {
                return new Result(null, null, ERR_NAN);
            }
            double S = p.fieldSizeIn;
            double[] s = KineticFrames.toPedro(p.frame, S, sx, sy);
            double[] e = KineticFrames.toPedro(p.frame, S, gx, gy);
            if (!(KineticAutoMath.len(e[0] - s[0], e[1] - s[1]) >= KineticAutoMath.MIN_PATH_LEN_IN)) {
                return new Result(null, null, ERR_TOO_CLOSE);
            }
            Grid g = buildGrid(p, alliance, autoPeriod);
            int start = nearestFree(g, s[0], s[1]);
            if (start < 0) return new Result(null, null, ERR_START);
            int goal = nearestFree(g, e[0], e[1]);
            if (goal < 0) return new Result(null, null, ERR_GOAL);
            int[] cells = astar(g, start, goal);
            if (cells == null) return new Result(null, null, ERR_NO_ROUTE);
            int nc = cells.length;
            double[] pts = new double[2 * nc];
            for (int k = 0; k < nc; k++) {
                pts[2 * k] = g.centerX(cells[k] % g.cols);
                pts[2 * k + 1] = g.centerY(cells[k] / g.cols);
            }
            double[] sm = smooth(g, pts);
            if (sm.length < 4) sm = new double[]{sm[0], sm[1], sm[0], sm[1]};
            int m = sm.length / 2 - 1;
            double q0x = sm[0];
            double q0y = sm[1];
            double qmx = sm[2 * m];
            double qmy = sm[2 * m + 1];
            double[] q = sm.clone();
            if (KineticAutoMath.len(q[0] - s[0], q[1] - s[1]) > 1e-6) {
                q[0] = s[0];
                q[1] = s[1];
            }
            if (KineticAutoMath.len(q[2 * m] - e[0], q[2 * m + 1] - e[1]) > 1e-6) {
                q[2 * m] = e[0];
                q[2 * m + 1] = e[1];
            }
            double skipStart = KineticAutoMath.len(s[0] - q0x, s[1] - q0y) + GRID_IN;
            double skipEnd = KineticAutoMath.len(e[0] - qmx, e[1] - qmy) + GRID_IN;
            List<KineticPath.Waypoint> fit = fit(q, FIT_FRACTION);
            KineticPath pedroPath = pedroPath(fit);
            KineticPathSampler sampler;
            try {
                sampler = new KineticPathSampler(pedroPath);
            } catch (IllegalArgumentException ex) {
                return new Result(null, null, ERR_TOO_CLOSE);
            }
            String warning = null;
            if (!clear(g, sampler, skipStart, skipEnd)) {
                fit = fit(q, FIT_FRACTION_TIGHT);
                KineticPathSampler tight = new KineticPathSampler(pedroPath(fit));
                if (!clear(g, tight, skipStart, skipEnd)) warning = WARN_TIGHT;
            }
            List<KineticPath.Waypoint> out = new ArrayList<KineticPath.Waypoint>();
            for (KineticPath.Waypoint w : fit) {
                double[] a = KineticFrames.fromPedro(p.frame, S, w.ax, w.ay);
                double[] pv = w.prev == null ? null : KineticFrames.fromPedro(p.frame, S, w.prev[0], w.prev[1]);
                double[] nx = w.next == null ? null : KineticFrames.fromPedro(p.frame, S, w.next[0], w.next[1]);
                out.add(new KineticPath.Waypoint(a[0], a[1], pv, nx, null, false));
            }
            KineticPath path = new KineticPath(name == null ? DEFAULT_NAME : name, null, p.frame, out, null, null, null,
                    null, p.defaultConstraints, true, 0, sRotDeg, 0, gRotDeg, false, null);
            return new Result(path, warning, null);
        } catch (RuntimeException ex) {
            return new Result(null, null, "Route around failed: " + ex.getMessage());
        }
    }

    private static boolean finite(double v) {
        return !Double.isNaN(v) && !Double.isInfinite(v);
    }

    /** Step 3: the cell containing the point, or the nearest free cell within NEAREST_FREE_CELLS; −1 when none. */
    static int nearestFree(Grid g, double x, double y) {
        int ci = clampInt((int) Math.floor(x / GRID_IN), 0, g.cols - 1);
        int cj = clampInt((int) Math.floor(y / GRID_IN), 0, g.rows - 1);
        if (!g.blocked(ci, cj)) return cj * g.cols + ci;
        int best = -1;
        double bestD = Double.POSITIVE_INFINITY;
        for (int j = cj - NEAREST_FREE_CELLS; j <= cj + NEAREST_FREE_CELLS; j++) {
            for (int i = ci - NEAREST_FREE_CELLS; i <= ci + NEAREST_FREE_CELLS; i++) {
                if (g.blocked(i, j)) continue;
                double dx = g.centerX(i) - x;
                double dy = g.centerY(j) - y;
                double d = Math.sqrt(dx * dx + dy * dy);
                if (d < bestD) {
                    bestD = d;
                    best = j * g.cols + i;
                }
            }
        }
        return best;
    }

    private static int clampInt(int v, int lo, int hi) {
        return v < lo ? lo : (v > hi ? hi : v);
    }

    private static final int[] DX = {1, 1, 0, -1, -1, -1, 0, 1};
    private static final int[] DY = {0, 1, 1, 1, 0, -1, -1, -1};

    private static double heuristic(int i, int j, int gi, int gj) {
        int dx = Math.abs(i - gi);
        int dy = Math.abs(j - gj);
        return GRID_IN * (Math.max(dx, dy) + (SQRT2 - 1) * Math.min(dx, dy));
    }

    /** Step 4: cells from start to goal (inclusive), or null. */
    static int[] astar(Grid g, int start, int goal) {
        int nCells = g.cols * g.rows;
        double[] gs = new double[nCells];
        int[] parent = new int[nCells];
        boolean[] closed = new boolean[nCells];
        for (int c = 0; c < nCells; c++) {
            gs[c] = Double.POSITIVE_INFINITY;
            parent[c] = -1;
        }
        int gi = goal % g.cols;
        int gj = goal / g.cols;
        Heap heap = new Heap();
        gs[start] = 0;
        double h0 = heuristic(start % g.cols, start / g.cols, gi, gj);
        heap.push(h0, h0, start);
        boolean found = false;
        double diag = GRID_IN * SQRT2;
        while (heap.size > 0) {
            int cell = heap.pop();
            if (closed[cell]) continue;
            closed[cell] = true;
            if (cell == goal) {
                found = true;
                break;
            }
            int ci = cell % g.cols;
            int cj = cell / g.cols;
            for (int d = 0; d < 8; d++) {
                int ni = ci + DX[d];
                int nj = cj + DY[d];
                if (g.blocked(ni, nj)) continue;
                int nb = nj * g.cols + ni;
                if (closed[nb]) continue;
                boolean diagonal = DX[d] != 0 && DY[d] != 0;
                if (diagonal && (g.blocked(ci + DX[d], cj) || g.blocked(ci, cj + DY[d]))) continue;
                double gNew = gs[cell] + (diagonal ? diag : GRID_IN);
                if (gNew < gs[nb] - 1e-9) {
                    gs[nb] = gNew;
                    parent[nb] = cell;
                    double h = heuristic(ni, nj, gi, gj);
                    heap.push(gNew + h, h, nb);
                }
            }
        }
        if (!found) return null;
        int len = 1;
        for (int c = goal; c != start; c = parent[c]) len++;
        int[] out = new int[len];
        int k = len - 1;
        for (int c = goal; ; c = parent[c]) {
            out[k--] = c;
            if (c == start) break;
        }
        return out;
    }

    /** Binary min-heap ordered by (f, h, seq). */
    private static final class Heap {
        double[] f = new double[256];
        double[] h = new double[256];
        long[] seq = new long[256];
        int[] cell = new int[256];
        int size;
        long counter;

        void push(double fv, double hv, int c) {
            if (size == f.length) {
                int n = size * 2;
                f = java.util.Arrays.copyOf(f, n);
                h = java.util.Arrays.copyOf(h, n);
                seq = java.util.Arrays.copyOf(seq, n);
                cell = java.util.Arrays.copyOf(cell, n);
            }
            int i = size++;
            f[i] = fv;
            h[i] = hv;
            seq[i] = counter++;
            cell[i] = c;
            while (i > 0) {
                int parent = (i - 1) >>> 1;
                if (!less(i, parent)) break;
                swap(i, parent);
                i = parent;
            }
        }

        int pop() {
            int top = cell[0];
            size--;
            if (size > 0) {
                move(size, 0);
                int i = 0;
                while (true) {
                    int l = 2 * i + 1;
                    int r = l + 1;
                    int m = i;
                    if (l < size && less(l, m)) m = l;
                    if (r < size && less(r, m)) m = r;
                    if (m == i) break;
                    swap(i, m);
                    i = m;
                }
            }
            return top;
        }

        boolean less(int a, int b) {
            if (f[a] != f[b]) return f[a] < f[b];
            if (h[a] != h[b]) return h[a] < h[b];
            return seq[a] < seq[b];
        }

        void move(int from, int to) {
            f[to] = f[from];
            h[to] = h[from];
            seq[to] = seq[from];
            cell[to] = cell[from];
        }

        void swap(int a, int b) {
            double tf = f[a];
            f[a] = f[b];
            f[b] = tf;
            double th = h[a];
            h[a] = h[b];
            h[b] = th;
            long ts = seq[a];
            seq[a] = seq[b];
            seq[b] = ts;
            int tc = cell[a];
            cell[a] = cell[b];
            cell[b] = tc;
        }
    }

    /** Line of sight: every point a + (b − a)·m / n (n = max(1, ceil(|b − a| / (GRID_IN / 4)))) is in a free cell. */
    static boolean los(Grid g, double ax, double ay, double bx, double by) {
        double l = KineticAutoMath.len(bx - ax, by - ay);
        int n = Math.max(1, (int) Math.ceil(l / (GRID_IN / 4)));
        for (int m = 0; m <= n; m++) {
            double x = ax + (bx - ax) * m / n;
            double y = ay + (by - ay) * m / n;
            if (!g.freeAt(x, y)) return false;
        }
        return true;
    }

    /** Step 5: string pulling over the cell-center polyline (flat). */
    static double[] smooth(Grid g, double[] p) {
        int last = p.length / 2 - 1;
        List<double[]> out = new ArrayList<double[]>();
        out.add(new double[]{p[0], p[1]});
        int i = 0;
        while (i < last) {
            int next = i + 1;
            for (int j = last; j >= i + 1; j--) {
                if (los(g, p[2 * i], p[2 * i + 1], p[2 * j], p[2 * j + 1])) {
                    next = j;
                    break;
                }
            }
            out.add(new double[]{p[2 * next], p[2 * next + 1]});
            i = next;
        }
        double[] flat = new double[out.size() * 2];
        for (int k = 0; k < out.size(); k++) {
            flat[2 * k] = out.get(k)[0];
            flat[2 * k + 1] = out.get(k)[1];
        }
        return flat;
    }

    /** Step 7: Bezier waypoints through the anchors q (flat, pedro). */
    static List<KineticPath.Waypoint> fit(double[] q, double fraction) {
        int m = q.length / 2 - 1;
        List<KineticPath.Waypoint> out = new ArrayList<KineticPath.Waypoint>();
        for (int k = 0; k <= m; k++) {
            double dx;
            double dy;
            if (k == 0) {
                dx = q[2] - q[0];
                dy = q[3] - q[1];
            } else if (k == m) {
                dx = q[2 * m] - q[2 * m - 2];
                dy = q[2 * m + 1] - q[2 * m - 1];
            } else {
                dx = q[2 * k + 2] - q[2 * k - 2];
                dy = q[2 * k + 3] - q[2 * k - 1];
            }
            double l = KineticAutoMath.len(dx, dy);
            if (l < EPS_LEN) {
                dx = 1;
                dy = 0;
            } else {
                dx = dx / l;
                dy = dy / l;
            }
            double qx = q[2 * k];
            double qy = q[2 * k + 1];
            double[] next = null;
            double[] prev = null;
            if (k < m) {
                double ln = KineticAutoMath.len(q[2 * k + 2] - qx, q[2 * k + 3] - qy);
                next = new double[]{qx + dx * fraction * ln, qy + dy * fraction * ln};
            }
            if (k > 0) {
                double lp = KineticAutoMath.len(qx - q[2 * k - 2], qy - q[2 * k - 1]);
                prev = new double[]{qx - dx * fraction * lp, qy - dy * fraction * lp};
            }
            out.add(new KineticPath.Waypoint(qx, qy, prev, next, null, false));
        }
        return out;
    }

    private static KineticPath pedroPath(List<KineticPath.Waypoint> w) {
        return new KineticPath(DEFAULT_NAME, null, KineticFrames.PEDRO, w, null, null, null, null, null, true, 0, 0, 0,
                0, false, null);
    }

    /** Step 8: samples between skipStart and L − skipEnd lie in free cells. */
    static boolean clear(Grid g, KineticPathSampler s, double skipStart, double skipEnd) {
        double hi = s.lengthIn() - skipEnd;
        for (int k = 0; k < s.count(); k++) {
            double d = s.distAt(k);
            if (d >= skipStart && d <= hi && !g.freeAt(s.x(k), s.y(k))) return false;
        }
        return true;
    }
}
