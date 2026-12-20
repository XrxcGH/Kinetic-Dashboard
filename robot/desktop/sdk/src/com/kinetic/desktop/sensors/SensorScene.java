package com.kinetic.desktop.sensors;

import com.kinetic.desktop.drive.FieldWalls;
import com.kinetic.desktop.drive.SimDrivetrain;

import java.util.ArrayList;
import java.util.List;

/**
 * The world the simulated sensors see (FTC-SIM-SPEC §4.4): the robot's true pose, the field perimeter, any static
 * elements added as boxes (the season's own elements come with FS9), and the floor (the gray tile, plus any patches
 * such as tape). Distance sensors cast rays against the walls and boxes; a color sensor facing down reads the floor under
 * it. Inches and radians in the FTC field frame: origin at the field center, heading counterclockwise from +x.
 *
 * <p>Threads: the OpMode's thread reads through the sensors while the physics thread moves the robot; the pose source
 * synchronizes itself ({@link SimDrivetrain#truePose}), and the scene's own lists are copied on write.
 */
public final class SensorScene {
    /** The robot's true pose, {x, y, heading} (in, in, rad). */
    public interface PoseSource {
        double[] pose();
    }

    /** One ray's result: how far it went and what it hit (null surface: nothing within range). */
    public static final class Hit {
        public final double distanceIn;
        public final Surface surface;

        Hit(double distanceIn, Surface surface) {
            this.distanceIn = distanceIn;
            this.surface = surface;
        }

        public boolean hit() {
            return surface != null;
        }
    }

    private static final class Segment {
        final double x1, y1, x2, y2;
        final Surface surface;

        Segment(double x1, double y1, double x2, double y2, Surface surface) {
            this.x1 = x1;
            this.y1 = y1;
            this.x2 = x2;
            this.y2 = y2;
            this.surface = surface;
        }
    }

    private static final class Patch {
        final double minX, minY, maxX, maxY;
        final Surface surface;

        Patch(double minX, double minY, double maxX, double maxY, Surface surface) {
            this.minX = minX;
            this.minY = minY;
            this.maxX = maxX;
            this.maxY = maxY;
            this.surface = surface;
        }
    }

    private volatile PoseSource pose = fixed(0, 0, 0);
    private volatile List<Segment> perimeter;
    private volatile List<Segment> elements = new ArrayList<Segment>();
    private volatile List<Patch> floor = new ArrayList<Patch>();
    private volatile Surface tile = Surface.FIELD_TILE;

    /** The standard FTC field: the perimeter at ±72 in, the gray tile floor, the robot at the center facing +x. */
    public SensorScene() {
        setPerimeter(FieldWalls.DEFAULT_HALF_IN);
    }

    // ------------------------------------------------------------------------------------------------ the robot

    /** A robot standing still at ({@code xIn}, {@code yIn}) facing {@code headingRad}. */
    public static PoseSource fixed(final double xIn, final double yIn, final double headingRad) {
        return new PoseSource() {
            @Override
            public double[] pose() {
                return new double[]{xIn, yIn, headingRad};
            }
        };
    }

    public void setPose(PoseSource source) {
        pose = source == null ? fixed(0, 0, 0) : source;
    }

    /** Puts a robot with no drivetrain at a fixed pose. */
    public void setPose(double xIn, double yIn, double headingRad) {
        setPose(fixed(xIn, yIn, headingRad));
    }

    /** The drivetrain's true pose moves the sensors (null: the robot stands at the center). */
    public void attach(final SimDrivetrain drivetrain) {
        if (drivetrain == null) {
            setPose(null);
            return;
        }
        setPose(new PoseSource() {
            @Override
            public double[] pose() {
                return drivetrain.truePose();
            }
        });
    }

    /** The robot's true pose now, {x, y, heading}. */
    public double[] robotPose() {
        double[] p = pose.pose();
        return p == null || p.length < 3 ? new double[3] : p;
    }

    /** Where a sensor on the robot is in the field, {x, y, facing (rad)}. */
    public double[] place(SensorMount mount) {
        double[] p = robotPose();
        double c = Math.cos(p[2]), s = Math.sin(p[2]);
        return new double[]{p[0] + mount.xIn * c - mount.yIn * s, p[1] + mount.xIn * s + mount.yIn * c,
                p[2] + Math.toRadians(mount.facingDeg)};
    }

    // ------------------------------------------------------------------------------------------------ the field

    /** The perimeter as a square wall {@code halfIn} from the center on each side (0 or less: no perimeter). */
    public void setPerimeter(double halfIn) {
        List<Segment> walls = new ArrayList<Segment>();
        if (halfIn > 0) {
            double h = halfIn;
            walls.add(new Segment(-h, -h, h, -h, Surface.PERIMETER));
            walls.add(new Segment(h, -h, h, h, Surface.PERIMETER));
            walls.add(new Segment(h, h, -h, h, Surface.PERIMETER));
            walls.add(new Segment(-h, h, -h, -h, Surface.PERIMETER));
        }
        perimeter = walls;
    }

    /** A static element: an upright box from ({@code minX}, {@code minY}) to ({@code maxX}, {@code maxY}). */
    public synchronized void addBox(double minX, double minY, double maxX, double maxY, Surface surface) {
        if (!(maxX > minX) || !(maxY > minY)) throw new IllegalArgumentException("A box needs a size above zero.");
        Surface s = surface == null ? Surface.PERIMETER : surface;
        List<Segment> next = new ArrayList<Segment>(elements);
        next.add(new Segment(minX, minY, maxX, minY, s));
        next.add(new Segment(maxX, minY, maxX, maxY, s));
        next.add(new Segment(maxX, maxY, minX, maxY, s));
        next.add(new Segment(minX, maxY, minX, minY, s));
        elements = next;
    }

    /** A patch of the floor, such as tape: a color sensor facing down over it reads {@code surface}. Later patches win. */
    public synchronized void addFloorPatch(double minX, double minY, double maxX, double maxY, Surface surface) {
        if (!(maxX > minX) || !(maxY > minY)) throw new IllegalArgumentException("A floor patch needs a size above zero.");
        if (surface == null) throw new IllegalArgumentException("A floor patch needs a surface.");
        List<Patch> next = new ArrayList<Patch>(floor);
        next.add(new Patch(minX, minY, maxX, maxY, surface));
        floor = next;
    }

    /** Removes the boxes and floor patches (the perimeter stays). */
    public synchronized void clearElements() {
        elements = new ArrayList<Segment>();
        floor = new ArrayList<Patch>();
    }

    public void setFloor(Surface surface) {
        tile = surface == null ? Surface.FIELD_TILE : surface;
    }

    /** The floor at a field point. */
    public Surface floorAt(double xIn, double yIn) {
        List<Patch> f = floor;
        for (int i = f.size() - 1; i >= 0; i--) {
            Patch p = f.get(i);
            if (xIn >= p.minX && xIn <= p.maxX && yIn >= p.minY && yIn <= p.maxY) return p.surface;
        }
        return tile;
    }

    /** The first wall or element a ray from ({@code x}, {@code y}) along {@code angle} meets within {@code maxIn}. */
    public Hit cast(double x, double y, double angle, double maxIn) {
        double dx = Math.cos(angle), dy = Math.sin(angle);
        double best = Double.POSITIVE_INFINITY;
        Surface hit = null;
        List<Segment> all = new ArrayList<Segment>(perimeter);
        all.addAll(elements);
        for (Segment s : all) {
            double t = intersect(x, y, dx, dy, s);
            if (t < best) {
                best = t;
                hit = s.surface;
            }
        }
        if (hit == null || best > maxIn) return new Hit(Double.POSITIVE_INFINITY, null);
        return new Hit(best, hit);
    }

    /** The nearest hit of rays spread evenly across a cone {@code fullAngleRad} wide (one ray when it is 0). */
    public Hit castCone(double x, double y, double angle, double fullAngleRad, int rays, double maxIn) {
        if (!(fullAngleRad > 0) || rays < 2) return cast(x, y, angle, maxIn);
        Hit best = new Hit(Double.POSITIVE_INFINITY, null);
        for (int i = 0; i < rays; i++) {
            double a = angle - fullAngleRad / 2 + fullAngleRad * i / (rays - 1);
            Hit h = cast(x, y, a, maxIn);
            if (h.distanceIn < best.distanceIn) best = h;
        }
        return best;
    }

    /** The ray parameter where it crosses the segment, or infinity (parallel, behind, or past an end). */
    private static double intersect(double x, double y, double dx, double dy, Segment s) {
        double ex = s.x2 - s.x1, ey = s.y2 - s.y1;
        double den = dx * ey - dy * ex;
        if (Math.abs(den) < 1e-12) return Double.POSITIVE_INFINITY;
        double wx = s.x1 - x, wy = s.y1 - y;
        double t = (wx * ey - wy * ex) / den;
        double u = (wx * dy - wy * dx) / den;
        if (t < 0 || u < -1e-9 || u > 1 + 1e-9) return Double.POSITIVE_INFINITY;
        return t;
    }
}
