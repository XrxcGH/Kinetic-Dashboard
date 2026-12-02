package com.kinetic.auto;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;

/**
 * Swept-footprint collision checks against no-go areas and the field walls (AUTO-DESIGN.md 2.14). All geometry runs in
 * pedro coordinates: footprint corners are computed in the trajectory's frame and keep-out vertices in the project frame,
 * then each point is converted with {@link KineticFrames#toPedro}. Mirror of app/src/autobuilder/math/collision.ts.
 * <p>
 * Collision rule: a keep-out is hit when the distance is 0 (overlap or touch) or less than its marginIn (the design's
 * "dist &lt; marginIn" alone would never flag an overlap with margin 0).
 */
public final class KineticCollision {
    private KineticCollision() {
    }

    public static final double DT_S = KineticAutoMath.COLLIDE_DT_S;
    public static final String WALL_ID = "wall";
    public static final String WALL_NAME = "Field wall";

    /** One run of consecutive colliding samples against one obstacle. */
    public static final class Issue {
        public final String pathName;
        /** red or blue. */
        public final String alliance;
        /** Keep-out id, or "wall". */
        public final String obstacleId;
        public final String obstacleName;
        public final String message;
        /** Sample times of the run's first and last sample (s). */
        public final double t0S;
        public final double t1S;
        /** Sample count · DT_S. */
        public final double durationS;
        /** Waypoint t of the first and last sample. */
        public final double tStart;
        public final double tEnd;
        /** The run's middle sample position (project frame). */
        public final double x;
        public final double y;

        Issue(String pathName, String alliance, String obstacleId, String obstacleName, String message, double t0S,
                double t1S, double durationS, double tStart, double tEnd, double x, double y) {
            this.pathName = pathName;
            this.alliance = alliance;
            this.obstacleId = obstacleId;
            this.obstacleName = obstacleName;
            this.message = message;
            this.t0S = t0S;
            this.t1S = t1S;
            this.durationS = durationS;
            this.tStart = tStart;
            this.tEnd = tEnd;
            this.x = x;
            this.y = y;
        }

        @Override
        public String toString() {
            return message;
        }
    }

    // ------------------------------------------------------------------------------------------------ footprint

    /**
     * Bumper footprint corners at a tracking-point pose, flat {x0, y0, ..., x3, y3}, CCW from front-left, in the same
     * frame as (x, y, rotationDeg).
     */
    public static double[] footprint(KineticRobotConfig r, double x, double y, double rotationDeg) {
        double[] out = new double[8];
        footprintInto(r, x, y, rotationDeg, out);
        return out;
    }

    /** footprint() without allocating. */
    public static void footprintInto(KineticRobotConfig r, double x, double y, double rotationDeg, double[] out) {
        double hl = r.lengthIn / 2 + r.bumperIn;
        double hw = r.widthIn / 2 + r.bumperIn;
        double a = rotationDeg * KineticAutoMath.DEG;
        double c = Math.cos(a);
        double s = Math.sin(a);
        double ox = r.trackingOffsetXIn;
        double oy = r.trackingOffsetYIn;
        double cx = x - (ox * c - oy * s);
        double cy = y - (ox * s + oy * c);
        corner(out, 0, cx, cy, hl, hw, c, s);
        corner(out, 1, cx, cy, -hl, hw, c, s);
        corner(out, 2, cx, cy, -hl, -hw, c, s);
        corner(out, 3, cx, cy, hl, -hw, c, s);
    }

    private static void corner(double[] out, int k, double cx, double cy, double fx, double fy, double c, double s) {
        out[2 * k] = cx + fx * c - fy * s;
        out[2 * k + 1] = cy + fx * s + fy * c;
    }

    // ------------------------------------------------------------------------------------------------ geometry

    /** Even-odd ray cast; poly is flat {x0, y0, ...}. */
    public static boolean pointInPolygon(double px, double py, double[] poly) {
        int n = poly.length / 2;
        boolean inside = false;
        for (int i = 0, j = n - 1; i < n; j = i++) {
            double xi = poly[2 * i];
            double yi = poly[2 * i + 1];
            double xj = poly[2 * j];
            double yj = poly[2 * j + 1];
            if ((yi > py) != (yj > py) && px < (xj - xi) * (py - yi) / (yj - yi) + xi) inside = !inside;
        }
        return inside;
    }

    /** Distance from p to segment ab. */
    public static double segDist(double px, double py, double ax, double ay, double bx, double by) {
        double dx = bx - ax;
        double dy = by - ay;
        double l2 = dx * dx + dy * dy;
        double t = l2 < 1e-18 ? 0 : KineticAutoMath.clamp(((px - ax) * dx + (py - ay) * dy) / l2, 0, 1);
        double qx = ax + t * dx - px;
        double qy = ay + t * dy - py;
        return Math.sqrt(qx * qx + qy * qy);
    }

    private static double cross(double px, double py, double qx, double qy, double rx, double ry) {
        return (qx - px) * (ry - py) - (qy - py) * (rx - px);
    }

    /** p lies in the bounding box of segment ab (used with a zero cross product: p is on ab). */
    private static boolean onSeg(double ax, double ay, double bx, double by, double px, double py) {
        return Math.min(ax, bx) <= px && px <= Math.max(ax, bx) && Math.min(ay, by) <= py && py <= Math.max(ay, by);
    }

    /**
     * Distance between segments ab and cd (design 2.14): exactly 0 when they properly cross (strict orientation signs)
     * or touch (a zero orientation value with the endpoint on the other segment; collinear overlap counts), else the
     * minimum of the four endpoint-to-segment distances. Same tests in the same order as TS collision.ts segSegDist.
     */
    public static double segSegDist(double ax, double ay, double bx, double by, double cx, double cy, double dx,
            double dy) {
        double d1 = cross(cx, cy, dx, dy, ax, ay);
        double d2 = cross(cx, cy, dx, dy, bx, by);
        double d3 = cross(ax, ay, bx, by, cx, cy);
        double d4 = cross(ax, ay, bx, by, dx, dy);
        if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
        if (d1 == 0 && onSeg(cx, cy, dx, dy, ax, ay)) return 0;
        if (d2 == 0 && onSeg(cx, cy, dx, dy, bx, by)) return 0;
        if (d3 == 0 && onSeg(ax, ay, bx, by, cx, cy)) return 0;
        if (d4 == 0 && onSeg(ax, ay, bx, by, dx, dy)) return 0;
        double m = segDist(ax, ay, cx, cy, dx, dy);
        m = Math.min(m, segDist(bx, by, cx, cy, dx, dy));
        m = Math.min(m, segDist(cx, cy, ax, ay, bx, by));
        m = Math.min(m, segDist(dx, dy, ax, ay, bx, by));
        return m;
    }

    /** 0 when a vertex of either polygon is inside the other, else the minimum edge-to-edge distance. */
    public static double polyPolyDist(double[] A, double[] B) {
        int na = A.length / 2;
        int nb = B.length / 2;
        for (int i = 0; i < na; i++) {
            if (pointInPolygon(A[2 * i], A[2 * i + 1], B)) return 0;
        }
        for (int i = 0; i < nb; i++) {
            if (pointInPolygon(B[2 * i], B[2 * i + 1], A)) return 0;
        }
        double m = Double.POSITIVE_INFINITY;
        for (int i = 0; i < na; i++) {
            int i2 = (i + 1) % na;
            for (int j = 0; j < nb; j++) {
                int j2 = (j + 1) % nb;
                double d = segSegDist(A[2 * i], A[2 * i + 1], A[2 * i2], A[2 * i2 + 1], B[2 * j], B[2 * j + 1],
                        B[2 * j2], B[2 * j2 + 1]);
                if (d < m) m = d;
            }
        }
        return m;
    }

    /** Minimum distance from p to the polygon's edges. */
    static double edgeDist(double px, double py, double[] P) {
        int n = P.length / 2;
        double m = Double.POSITIVE_INFINITY;
        for (int i = 0; i < n; i++) {
            int i2 = (i + 1) % n;
            double d = segDist(px, py, P[2 * i], P[2 * i + 1], P[2 * i2], P[2 * i2 + 1]);
            if (d < m) m = d;
        }
        return m;
    }

    /** max(0, (c inside P ? 0 : edge distance) − r). */
    public static double circlePolyDist(double cx, double cy, double r, double[] P) {
        double d = pointInPolygon(cx, cy, P) ? 0 : edgeDist(cx, cy, P);
        return Math.max(0, d - r);
    }

    /** An obstacle in pedro coordinates: polygon (flat) or circle (cx, cy, r). */
    static final class Shape {
        final double[] poly;
        final double cx;
        final double cy;
        final double r;
        final KineticKeepOut keepOut;

        Shape(KineticKeepOut k, KineticProject p) {
            keepOut = k;
            double S = p.fieldSizeIn;
            if (k.isCircle()) {
                double[] c = KineticFrames.toPedro(p.frame, S, k.cx, k.cy);
                cx = c[0];
                cy = c[1];
                r = k.r;
                poly = null;
            } else {
                double[] pts = k.polygon();
                for (int i = 0; i + 1 < pts.length; i += 2) KineticFrames.toPedroInto(p.frame, S, pts[i], pts[i + 1], pts, i);
                poly = pts;
                cx = cy = r = Double.NaN;
            }
        }

        /** Distance from a point (0 inside). */
        double pointDist(double px, double py) {
            if (poly == null) {
                double dx = px - cx;
                double dy = py - cy;
                return Math.max(0, Math.sqrt(dx * dx + dy * dy) - r);
            }
            return pointInPolygon(px, py, poly) ? 0 : edgeDist(px, py, poly);
        }

        /** Distance to a polygon (0 when they overlap). */
        double polyDist(double[] P) {
            return poly == null ? circlePolyDist(cx, cy, r, P) : polyPolyDist(P, poly);
        }
    }

    static boolean hits(double d, double marginIn) {
        return d <= 0 || d < marginIn;
    }

    // ------------------------------------------------------------------------------------------------ checks

    /**
     * Every collision of one trajectory (already flipped for {@code alliance} when needed) with the keep-outs active for
     * that alliance and the walls. Sorted by t0S, then obstacle list order. Never throws (returns an empty list on bad
     * input).
     */
    public static List<Issue> check(KineticTrajectory traj, String pathName, KineticProject p, String alliance) {
        List<Issue> issues = new ArrayList<Issue>();
        if (traj == null || p == null) return issues;
        try {
            List<KineticKeepOut> active = p.activeKeepOuts(alliance, true);
            int no = active.size();
            Shape[] shapes = new Shape[no];
            for (int i = 0; i < no; i++) shapes[i] = new Shape(active.get(i), p);
            double S = p.fieldSizeIn;
            double wm = p.wallMarginIn;
            String tf = traj.frame();
            double[] times = traj.sampleTimes(DT_S);
            int ns = times.length;
            boolean[][] hit = new boolean[no + 1][ns];
            double[] xs = new double[ns];
            double[] ys = new double[ns];
            double[] tw = new double[ns];
            double[] st = new double[KineticTrajectory.STATE_SIZE];
            double[] fp = new double[8];
            for (int j = 0; j < ns; j++) {
                traj.sampleInto(times[j], st);
                xs[j] = st[KineticTrajectory.X];
                ys[j] = st[KineticTrajectory.Y];
                tw[j] = st[KineticTrajectory.T];
                footprintInto(p.robot, st[KineticTrajectory.X], st[KineticTrajectory.Y], st[KineticTrajectory.ROTATION], fp);
                for (int i = 0; i < 8; i += 2) KineticFrames.toPedroInto(tf, S, fp[i], fp[i + 1], fp, i);
                for (int o = 0; o < no; o++) hit[o][j] = hits(shapes[o].polyDist(fp), shapes[o].keepOut.marginIn);
                boolean wall = false;
                for (int i = 0; i < 8; i += 2) {
                    double x = fp[i];
                    double y = fp[i + 1];
                    if (x < wm || x > S - wm || y < wm || y > S - wm) wall = true;
                }
                hit[no][j] = wall;
            }
            for (int o = 0; o <= no; o++) {
                boolean isWall = o == no;
                String id = isWall ? WALL_ID : shapes[o].keepOut.id;
                String name = isWall ? WALL_NAME : shapes[o].keepOut.name;
                int j = 0;
                while (j < ns) {
                    if (!hit[o][j]) {
                        j++;
                        continue;
                    }
                    int first = j;
                    while (j + 1 < ns && hit[o][j + 1]) j++;
                    int last = j;
                    j++;
                    int mid = (first + last) / 2;
                    double[] at = KineticFrames.convertPoint(tf, p.frame, S, xs[mid], ys[mid]);
                    double dur = (last - first + 1) * DT_S;
                    issues.add(new Issue(pathName, alliance, id, name,
                            message(pathName, isWall, name, dur, at[0], at[1], alliance, p.defaultAlliance),
                            times[first], times[last], dur, tw[first], tw[last], at[0], at[1]));
                }
            }
            Collections.sort(issues, new Comparator<Issue>() {
                @Override
                public int compare(Issue a, Issue b) {
                    return Double.compare(a.t0S, b.t0S);
                }
            });
        } catch (RuntimeException e) {
            // never throw into robot code
        }
        return issues;
    }

    /**
     * Checks a path for every alliance that matters: the default alliance, plus the other alliance with the flipped
     * path when the project flips. Sorted with the default alliance first. Paths that fail to generate give no issues.
     */
    public static List<Issue> checkPath(KineticPath path, KineticProject p) {
        List<Issue> out = new ArrayList<Issue>();
        if (path == null || p == null) return out;
        String a = p.defaultAlliance;
        KineticTrajectory t = KineticTrajectoryGenerator.tryGenerate(path, p, null);
        if (t != null) out.addAll(check(t, path.name, p, a));
        if (!"none".equals(p.allianceFlip)) {
            String b = "red".equals(a) ? "blue" : "red";
            KineticTrajectory tb = KineticTrajectoryGenerator.tryGenerate(path.flipped(p), p, null);
            if (tb != null) out.addAll(check(tb, path.name, p, b));
        }
        return out;
    }

    /** The issue message of design 2.14 (one decimal for the duration, whole inches for the position). */
    static String message(String pathName, boolean wall, String obstacleName, double durationS, double x, double y,
            String alliance, String defaultAlliance) {
        String d = new BigDecimal(durationS).setScale(1, RoundingMode.HALF_UP).toPlainString();
        String near = " for " + d + " s near (" + Math.round(x) + ", " + Math.round(y) + ")";
        String suffix = alliance != null && !alliance.equals(defaultAlliance) ? " on the " + alliance + " alliance" : "";
        if (wall) return pathName + " leaves the field" + near + suffix;
        return pathName + " enters “" + obstacleName + "”" + near + suffix;
    }
}
