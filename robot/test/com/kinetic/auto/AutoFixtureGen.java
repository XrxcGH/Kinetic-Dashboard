package com.kinetic.auto;

import com.kinetic.core.Json;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.Charset;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Writes the cross-language Auto Builder fixtures (AUTO-DESIGN.md 7). Not a test (the JUnit runner only picks *Test).
 * <pre>
 *   java -cp robot/test/out com.kinetic.auto.AutoFixtureGen robot/test/fixtures/auto app/tests/fixtures/auto
 * </pre>
 * Reads the inputs in args[0], writes expected/*.json into args[0] and args[1], and copies the inputs to args[1]
 * (byte-identical). Run it after any change to the Java math and keep both folders.
 */
public final class AutoFixtureGen {
    private AutoFixtureGen() {
    }

    static final Charset UTF8 = Charset.forName("UTF-8");

    /** Path fixtures (file name without .kpath), each gets expected/NAME.traj.json for the default alliance. */
    public static final String[] PATHS = {"straight", "s-curve", "rotation-targets", "constraint-zones",
            "point-towards", "end-velocity", "reversed-tank", "corner", "unlimited", "collide"};
    /** s-curve is also generated flipped for blue with each flip: expected/s-curve.FLIP.traj.json. */
    public static final String[] FLIPS = {"mirrorX", "mirrorY", "rotate180"};
    /** Collision fixtures: expected/NAME.issues.json (both alliances). */
    public static final String[] ISSUES = {"collide", "straight"};
    /** Pathfinding fixtures: NAME.json in, expected/NAME.json out. */
    public static final String[] PATHFIND = {"pathfind-1", "pathfind-2"};
    /**
     * Auto fixtures: NAME.kauto in, expected/NAME.timeline.json (default alliance) and expected/NAME.blue.timeline.json
     * (paths flipped for blue) out, both with the route plan in the pedro frame (KineticAutoPlan, design 2.16).
     */
    public static final String[] AUTOS = {"demo"};

    static String read(File f) throws IOException {
        return new String(Files.readAllBytes(f.toPath()), UTF8);
    }

    /** Every expected file (name relative to expected/) and its JSON value, in a stable order. */
    public static Map<String, Object> generate(File dir) throws IOException {
        Map<String, Object> out = new LinkedHashMap<String, Object>();
        KineticProject project = KineticProject.parse(read(new File(dir, "project.json")));
        Map<String, KineticPath> paths = new LinkedHashMap<String, KineticPath>();
        for (String name : PATHS) {
            paths.put(name, KineticPath.parse(read(new File(dir, name + ".kpath")), name, null));
        }
        for (String name : PATHS) {
            KineticPath p = paths.get(name);
            out.put(name + ".traj.json", trajJson(name, project.defaultAlliance, null, p, project));
        }
        for (String flip : FLIPS) {
            KineticProject fp = project.withAllianceFlip(flip);
            KineticPath p = paths.get("s-curve").flipped(fp);
            out.put("s-curve." + flip + ".traj.json", trajJson("s-curve", "blue", flip, p, fp));
        }
        for (String name : ISSUES) {
            List<Object> list = new ArrayList<Object>();
            for (KineticCollision.Issue i : KineticCollision.checkPath(paths.get(name), project)) list.add(issueJson(i));
            out.put(name + ".issues.json", Json.obj("fixture", name, "issues", list));
        }
        for (String name : PATHFIND) {
            Map<String, Object> in = Json.parseObject(read(new File(dir, name + ".json")));
            out.put(name + ".json", Json.obj("input", in, "result", pathfindJson(in, project)));
        }
        for (String name : AUTOS) {
            KineticAutoFile auto = KineticAutoFile.parse(read(new File(dir, name + ".kauto")), name, null);
            out.put(name + ".timeline.json", timelineJson(auto, paths, project, project.defaultAlliance));
            out.put(name + ".blue.timeline.json", timelineJson(auto, paths, project, "blue"));
        }
        return out;
    }

    static Map<String, Object> trajJson(String fixture, String alliance, String flip, KineticPath p,
            KineticProject project) {
        KineticTrajectory t = KineticTrajectoryGenerator.generate(p, project);
        Map<String, Object> m = Json.obj("fixture", fixture, "alliance", alliance);
        if (flip != null) m.put("flip", flip);
        m.putAll(t.toJson());
        List<Object> markers = new ArrayList<Object>();
        for (KineticPath.EventMarker e : p.eventMarkers) markers.add(Arrays.<Object>asList(e.name, t.timeAtT(e.t)));
        m.put("markers", markers);
        return m;
    }

    static Map<String, Object> timelineJson(KineticAutoFile auto, Map<String, KineticPath> paths,
            KineticProject project, String alliance) {
        Map<String, KineticPath> flipped = new LinkedHashMap<String, KineticPath>();
        Map<String, KineticTrajectory> trajs = new LinkedHashMap<String, KineticTrajectory>();
        for (String n : auto.pathNames()) {
            KineticPath p = paths.get(n);
            if (p == null || flipped.containsKey(n)) continue;
            KineticPath f = p.forAlliance(project, alliance);
            flipped.put(n, f);
            trajs.put(n, KineticTrajectoryGenerator.generate(f, project));
        }
        KineticAutoPlan plan = new KineticAutoPlan(auto, flipped, trajs, project, alliance, null);
        Map<String, Object> m = Json.obj("fixture", auto.name, "alliance", alliance);
        m.putAll(plan.toJson("pedro"));
        return m;
    }

    static Map<String, Object> issueJson(KineticCollision.Issue i) {
        return Json.obj("pathName", i.pathName, "alliance", i.alliance, "obstacleId", i.obstacleId, "t0S", i.t0S,
                "t1S", i.t1S, "durationS", i.durationS, "tStart", i.tStart, "tEnd", i.tEnd, "x", i.x, "y", i.y,
                "message", i.message);
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> pathfindJson(Map<String, Object> in, KineticProject project) {
        Map<String, Object> s = (Map<String, Object>) in.get("start");
        Map<String, Object> g = (Map<String, Object>) in.get("goal");
        KineticPathfinder.Result r = KineticPathfinder.find(d(s, "x"), d(s, "y"), d(s, "rotationDeg"), d(g, "x"),
                d(g, "y"), d(g, "rotationDeg"), project, (String) in.get("alliance"),
                Boolean.TRUE.equals(in.get("autoPeriod")));
        List<Object> wps = new ArrayList<Object>();
        if (r.path != null) {
            for (KineticPath.Waypoint w : r.path.waypoints) wps.add(w.toJson());
        }
        return Json.obj("waypoints", wps, "warning", r.warning, "error", r.error);
    }

    private static double d(Map<String, Object> m, String k) {
        return ((Number) m.get(k)).doubleValue();
    }

    // ------------------------------------------------------------------------------------------------ pretty JSON

    /** Indented JSON (2 spaces); arrays of scalars stay on one line. Ends with a newline. */
    public static String pretty(Object v) {
        StringBuilder sb = new StringBuilder();
        pretty(sb, v, "");
        sb.append('\n');
        return sb.toString();
    }

    @SuppressWarnings("unchecked")
    private static void pretty(StringBuilder sb, Object v, String indent) {
        if (v instanceof Map) {
            Map<String, Object> m = (Map<String, Object>) v;
            if (m.isEmpty()) {
                sb.append("{}");
                return;
            }
            sb.append("{\n");
            int i = 0;
            for (Map.Entry<String, Object> e : m.entrySet()) {
                sb.append(indent).append("  ");
                Json.writeString(sb, e.getKey());
                sb.append(": ");
                pretty(sb, e.getValue(), indent + "  ");
                if (++i < m.size()) sb.append(',');
                sb.append('\n');
            }
            sb.append(indent).append('}');
            return;
        }
        List<Object> list = asList(v);
        if (list != null) {
            boolean scalars = true;
            for (Object o : list) {
                if (o instanceof Map || asList(o) != null) scalars = false;
            }
            if (scalars || list.isEmpty()) {
                sb.append('[');
                for (int i = 0; i < list.size(); i++) {
                    if (i > 0) sb.append(", ");
                    Json.write(sb, list.get(i));
                }
                sb.append(']');
                return;
            }
            sb.append("[\n");
            for (int i = 0; i < list.size(); i++) {
                sb.append(indent).append("  ");
                pretty(sb, list.get(i), indent + "  ");
                if (i < list.size() - 1) sb.append(',');
                sb.append('\n');
            }
            sb.append(indent).append(']');
            return;
        }
        Json.write(sb, v);
    }

    @SuppressWarnings("unchecked")
    private static List<Object> asList(Object v) {
        if (v instanceof double[]) {
            double[] a = (double[]) v;
            List<Object> l = new ArrayList<Object>(a.length);
            for (double d : a) l.add(d);
            return l;
        }
        if (v instanceof Collection) return new ArrayList<Object>((Collection<Object>) v);
        if (v instanceof Object[]) return Arrays.asList((Object[]) v);
        return null;
    }

    // ------------------------------------------------------------------------------------------------ main

    /** Input file names (everything in the fixture folder except expected/). */
    static List<File> inputs(File dir) {
        List<File> out = new ArrayList<File>();
        File[] files = dir.listFiles();
        if (files == null) return out;
        Arrays.sort(files);
        for (File f : files) {
            if (f.isFile()) out.add(f);
        }
        return out;
    }

    static void write(File f, byte[] bytes) throws IOException {
        File parent = f.getParentFile();
        if (parent != null && !parent.isDirectory() && !parent.mkdirs()) throw new IOException("Cannot create " + parent);
        OutputStream os = new FileOutputStream(f);
        try {
            os.write(bytes);
        } finally {
            os.close();
        }
    }

    public static void main(String[] args) throws IOException {
        if (args.length < 1) {
            System.err.println("Usage: AutoFixtureGen <robot fixture dir> [<app fixture dir>]");
            System.exit(2);
        }
        File robotDir = new File(args[0]);
        File appDir = args.length > 1 ? new File(args[1]) : null;
        Map<String, Object> expected = generate(robotDir);
        for (Map.Entry<String, Object> e : expected.entrySet()) {
            byte[] bytes = pretty(e.getValue()).getBytes(UTF8);
            write(new File(new File(robotDir, "expected"), e.getKey()), bytes);
            if (appDir != null) write(new File(new File(appDir, "expected"), e.getKey()), bytes);
        }
        if (appDir != null) {
            for (File f : inputs(robotDir)) write(new File(appDir, f.getName()), Files.readAllBytes(f.toPath()));
        }
        System.out.println("Wrote " + expected.size() + " expected files" + (appDir != null ? " (and the app copy)" : ""));
    }
}
