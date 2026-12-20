// SPDX-License-Identifier: Apache-2.0
package com.kinetic.auto;

import com.kinetic.core.Json;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * An auto's timeline and the RoutePlan the robot publishes. Java mirror of
 * app/src/autobuilder/math/timeline.ts (buildTimeline, poseAtTime, validateCommandTree, validateMarkers,
 * routePlanFor); the choices that file lists are made the same way here:
 * <ul>
 * <li>Sequential children start at t0 + acc (acc = sum of the earlier children); parallel = max; race = min; deadline =
 * the first child; empty groups 0.</li>
 * <li>race and deadline cut their other children at the group end: items that start after it are dropped, the rest end
 * there and are marked interrupted.</li>
 * <li>A path whose trajectory is missing gets 0 s and the error "Path “X” does not exist or cannot be driven".</li>
 * <li>Start pose: the auto's startingPose (flipped for the alliance), else the earliest drive's start pose. Poses are in
 * the PROJECT frame.</li>
 * <li>Route plan: marker steps use pose [x, y, 0]; named and wait steps carry the rotation; rotations in radians.</li>
 * <li>A pathfind leaf is previewed from the pose before it (the last drive that ended by then, else the auto's
 * startingPose) to its linked waypoint, flipped for the alliance, with KineticPathfinder (AUTO no-go areas). Its route
 * step is a nominal drive (the robot plans its own path when the step starts); with no preview it gets 0 s and, when
 * the waypoint exists, the goal as its pose.</li>
 * </ul>
 * Never throws for valid model objects.
 */
public final class KineticAutoPlan {
    /** One leaf of the timeline (path, named, or wait). */
    public static final class Item {
        /** Index path from the root: {} = root, {2, 0} = first child of the root's third child. */
        public final int[] node;
        /** path, named, wait, or pathfind. */
        public final String type;
        public final String label;
        /** Path name for type path, else null. */
        public final String path;
        public final double t0;
        public final double t1;
        /** Cut short by a race or deadline group. */
        public final boolean interrupted;

        Item(int[] node, String type, String label, String path, double t0, double t1, boolean interrupted) {
            this.node = node;
            this.type = type;
            this.label = label;
            this.path = path;
            this.t0 = t0;
            this.t1 = t1;
            this.interrupted = interrupted;
        }
    }

    /** Mutable item while scheduling. */
    private static final class Work {
        final int[] node;
        final String type;
        final String label;
        final String path;
        final double t0;
        double t1;
        boolean interrupted;

        Work(int[] node, String type, String label, String path, double t0, double t1) {
            this.node = node;
            this.type = type;
            this.label = label;
            this.path = path;
            this.t0 = t0;
            this.t1 = t1;
        }
    }

    /** A drive of the timeline. */
    static final class Drive {
        final String path;
        final int[] node;
        final double t0;
        double t1;
        final KineticTrajectory traj;
        final KineticPath pathObj;

        Drive(String path, int[] node, double t0, double t1, KineticTrajectory traj, KineticPath pathObj) {
            this.path = path;
            this.node = node;
            this.t0 = t0;
            this.t1 = t1;
            this.traj = traj;
            this.pathObj = pathObj;
        }
    }

    /** One route step before frame conversion. */
    private static final class Step {
        String kind;
        String label;
        /** {x, y, rotationDeg} in {@link #frame}; null = none. */
        double[] pose;
        /** Marker convention: the published rotation is 0. */
        boolean zeroRotation;
        /** Flat polyline in {@link #frame}. */
        double[] path;
        String frame;
        /** Decided at run time (a pathfind leg): drawn dashed. */
        boolean nominal;
        double seconds = Double.NaN;
        double t0 = Double.NaN;
        double t1 = Double.NaN;
        String note;
    }

    private final KineticAutoFile auto;
    private final KineticProject project;
    private final String alliance;
    private final List<Item> items = new ArrayList<Item>();
    private final List<Drive> drives = new ArrayList<Drive>();
    private final List<String> errors = new ArrayList<String>();
    private final List<String> warnings = new ArrayList<String>();
    private final List<Step> steps = new ArrayList<Step>();
    private final Map<String, Integer> stepByNode = new HashMap<String, Integer>();
    private final Map<String, Integer> markerSteps = new HashMap<String, Integer>();
    /** Goal of each pathfind leaf (project frame, flipped for the alliance), by node key. */
    private final Map<String, double[]> pathfindGoals = new HashMap<String, double[]>();
    private double totalS;
    private double[] startPose;
    /** The auto's startingPose flipped for the alliance, or null. */
    private double[] explicitStart;

    /** The plan for the project's default alliance, without the paths (no marker steps; see the 5-argument form). */
    public KineticAutoPlan(KineticAutoFile auto, Map<String, KineticTrajectory> trajectories, KineticProject p) {
        this(auto, null, trajectories, p, p == null ? "red" : p.defaultAlliance, null);
    }

    /**
     * @param paths        the paths the trajectories were generated from, already flipped for {@code alliance}
     *                     (markers and start rotations come from them; null = none)
     * @param trajectories trajectory per path name (missing = the path does not exist or cannot be driven)
     * @param alliance     the alliance the trajectories were built for (flips the auto's startingPose)
     */
    public KineticAutoPlan(KineticAutoFile auto, Map<String, KineticPath> paths,
            Map<String, KineticTrajectory> trajectories, KineticProject p, String alliance) {
        this(auto, paths, trajectories, p, alliance, KineticNamedCommands.names());
    }

    /** Same, with the set of known named commands for the "Unknown command" warnings (null = no such warnings). */
    public KineticAutoPlan(KineticAutoFile auto, Map<String, KineticPath> paths,
            Map<String, KineticTrajectory> trajectories, KineticProject p, String alliance, String[] knownNamed) {
        this.auto = auto;
        this.project = p == null ? KineticProject.defaults() : p;
        this.alliance = alliance == null ? this.project.defaultAlliance : alliance;
        Map<String, KineticTrajectory> trajs = trajectories == null
                ? Collections.<String, KineticTrajectory>emptyMap() : trajectories;
        Map<String, KineticPath> ps = paths == null ? Collections.<String, KineticPath>emptyMap() : paths;
        Set<String> named = null;
        if (knownNamed != null) {
            named = new HashSet<String>();
            Collections.addAll(named, knownNamed);
        }
        Set<String> known = new HashSet<String>(paths != null ? ps.keySet() : trajs.keySet());
        validateCommandTree(auto.command, new int[0], known, named, true);
        for (Map.Entry<String, KineticPath> e : ps.entrySet()) validateMarkers(e.getValue(), named);
        if (auto.startingPose != null) {
            explicitStart = project.flipsFor(this.alliance)
                    ? KineticFrames.flipPose(project.allianceFlip, project.frame, project.fieldSizeIn, auto.startingPose)
                    : auto.startingPose.clone();
        }
        List<Work> work = new ArrayList<Work>();
        totalS = sched(auto.command, new int[0], 0, work, trajs, ps);
        for (Work w : work) items.add(new Item(w.node, w.type, w.label, w.path, w.t0, w.t1, w.interrupted));
        Collections.sort(items, new Comparator<Item>() {
            @Override
            public int compare(Item a, Item b) {
                int c = Double.compare(a.t0, b.t0);
                return c != 0 ? c : cmpNode(a.node, b.node);
            }
        });
        if (explicitStart != null) {
            startPose = explicitStart.clone();
        } else if (!drives.isEmpty()) {
            Drive first = drives.get(0);
            for (Drive d : drives) if (d.t0 < first.t0) first = d;
            startPose = toProject(trajStartPose(first), first.traj.frame());
        }
        buildSteps();
    }

    // ------------------------------------------------------------------------------------------------ accessors

    /** Leaves in time order (ties: tree order). */
    public List<Item> items() {
        return Collections.unmodifiableList(items);
    }

    public double totalS() {
        return totalS;
    }

    /** {x, y, rotationDeg} in the project frame, or null when nothing is known. */
    public double[] startPose() {
        return startPose == null ? null : startPose.clone();
    }

    public List<String> errors() {
        return Collections.unmodifiableList(errors);
    }

    public List<String> warnings() {
        return Collections.unmodifiableList(warnings);
    }

    public String alliance() {
        return alliance;
    }

    /** Number of route steps. */
    public int stepCount() {
        return steps.size();
    }

    /** Route step index of a leaf (drive, named, or wait); -1 when it has none. */
    public int stepOf(int[] node) {
        Integer i = stepByNode.get(key(node));
        return i == null ? -1 : i;
    }

    /** Route step index of event marker {@code markerIndex} of the path node {@code node}; -1 when none. */
    public int markerStepOf(int[] node, int markerIndex) {
        Integer i = markerSteps.get(key(node) + "#" + markerIndex);
        return i == null ? -1 : i;
    }

    /** Route step index of the final "end" step; -1 when none. */
    public int endStep() {
        return !steps.isEmpty() && "end".equals(steps.get(steps.size() - 1).kind) ? steps.size() - 1 : -1;
    }

    static String key(int[] node) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < node.length; i++) {
            if (i > 0) sb.append('.');
            sb.append(node[i]);
        }
        return sb.toString();
    }

    // ------------------------------------------------------------------------------------------------ validation

    /** True when the tree drives: a path or a pathfind leaf. */
    static boolean containsPath(KineticCommandNode n) {
        if (KineticCommandNode.PATH.equals(n.type) || KineticCommandNode.PATHFIND.equals(n.type)) return true;
        for (KineticCommandNode c : n.children) if (containsPath(c)) return true;
        return false;
    }

    private void validateCommandTree(KineticCommandNode n, int[] p, Set<String> knownPaths, Set<String> knownNamed,
            boolean checkPaths) {
        if (KineticCommandNode.PATH.equals(n.type)) {
            if (checkPaths) {
                if (n.path == null || n.path.isEmpty()) errors.add("Choose a path for this step");
                else if (!knownPaths.contains(n.path)) errors.add("Path “" + n.path + "” does not exist");
            }
        } else if (KineticCommandNode.PATHFIND.equals(n.type)) {
            if (checkPaths) {
                if (n.waypoint == null || n.waypoint.isEmpty()) errors.add("Choose a waypoint for this step");
                else if (!project.linkedWaypoints.containsKey(n.waypoint)) {
                    errors.add("Waypoint “" + n.waypoint + "” does not exist");
                }
            }
        } else if (KineticCommandNode.WAIT.equals(n.type)) {
            if (Double.isNaN(n.seconds) || Double.isInfinite(n.seconds) || n.seconds < 0) {
                errors.add("Wait time must be zero or more seconds");
            }
        } else if (KineticCommandNode.NAMED.equals(n.type)) {
            if (n.name == null || n.name.trim().isEmpty()) errors.add("Choose a command name");
            else if (knownNamed != null && !knownNamed.contains(n.name)) {
                warnings.add("Unknown command “" + n.name + "”");
            }
        } else {
            if (checkPaths && !KineticCommandNode.SEQUENTIAL.equals(n.type)) {
                int withPaths = 0;
                for (KineticCommandNode c : n.children) if (containsPath(c)) withPaths++;
                if (withPaths >= 2) errors.add("Two paths cannot run at the same time");
            }
        }
        for (int i = 0; i < n.children.size(); i++) {
            validateCommandTree(n.children.get(i), append(p, i), knownPaths, knownNamed, checkPaths);
        }
    }

    private void validateMarkers(KineticPath path, Set<String> knownNamed) {
        if (path == null) return;
        for (KineticPath.EventMarker m : path.eventMarkers) {
            if (m.command == null) continue;
            if (containsPath(m.command)) errors.add("Marker “" + m.name + "” cannot drive a path");
            validateCommandTree(m.command, new int[0], Collections.<String>emptySet(), knownNamed, false);
        }
    }

    // ------------------------------------------------------------------------------------------------ timeline

    static int[] append(int[] p, int i) {
        int[] q = new int[p.length + 1];
        System.arraycopy(p, 0, q, 0, p.length);
        q[p.length] = i;
        return q;
    }

    static int cmpNode(int[] a, int[] b) {
        int n = Math.min(a.length, b.length);
        for (int i = 0; i < n; i++) if (a[i] != b[i]) return a[i] - b[i];
        return a.length - b.length;
    }

    /** JavaScript-like number text: 2 -> "2", 0.5 -> "0.5". */
    static String jsNum(double d) {
        if (d == Math.rint(d) && Math.abs(d) < 1e15) return Long.toString((long) d);
        return Double.toString(d);
    }

    private double sched(KineticCommandNode n, int[] p, double t0, List<Work> work, Map<String, KineticTrajectory> trajs,
            Map<String, KineticPath> paths) {
        String t = n.type;
        if (KineticCommandNode.PATH.equals(t)) {
            KineticTrajectory traj = n.path == null || n.path.isEmpty() ? null : trajs.get(n.path);
            double dur = traj != null ? traj.totalTimeS() : 0;
            if (traj == null) errors.add("Path “" + n.path + "” does not exist or cannot be driven");
            work.add(new Work(p, "path", n.path, n.path, t0, t0 + dur));
            if (traj != null) drives.add(new Drive(n.path, p, t0, t0 + dur, traj, paths.get(n.path)));
            return dur;
        }
        if (KineticCommandNode.PATHFIND.equals(t)) {
            String wp = n.waypoint == null ? "" : n.waypoint;
            String label = pathfindLabel(wp);
            double dur = 0;
            double[] goal = linkedGoal(project, wp, n.rotationDeg, alliance);
            if (goal != null) {
                pathfindGoals.put(key(p), goal);
                double[] from = poseBefore(t0);
                if (from == null) {
                    warnings.add(label + " has no preview: set a starting pose or drive a path before it");
                } else {
                    KineticPathfinder.Result r = KineticPathfinder.find(label, from[0], from[1], from[2], goal[0],
                            goal[1], goal[2], project, alliance, true);
                    if (r.error != null) {
                        if (!KineticPathfinder.ERR_TOO_CLOSE.equals(r.error)) warnings.add(label + ": " + r.error);
                    } else {
                        if (r.warning != null) warnings.add(label + ": " + r.warning);
                        String[] err = new String[1];
                        KineticTrajectory traj = KineticTrajectoryGenerator.tryGenerate(r.path, project, err);
                        if (traj == null) {
                            warnings.add(label + " cannot be driven: " + err[0]);
                        } else {
                            dur = traj.totalTimeS();
                            drives.add(new Drive(label, p, t0, t0 + dur, traj, null));
                        }
                    }
                }
            }
            work.add(new Work(p, "pathfind", label, null, t0, t0 + dur));
            return dur;
        }
        if (KineticCommandNode.NAMED.equals(t)) {
            double dur = namedSeconds(project, n.name);
            work.add(new Work(p, "named", n.name, null, t0, t0 + dur));
            return dur;
        }
        if (KineticCommandNode.WAIT.equals(t)) {
            double dur = !Double.isNaN(n.seconds) && !Double.isInfinite(n.seconds) && n.seconds > 0 ? n.seconds : 0;
            work.add(new Work(p, "wait", "Wait " + jsNum(dur) + " s", null, t0, t0 + dur));
            return dur;
        }
        if (KineticCommandNode.SEQUENTIAL.equals(t)) {
            double acc = 0;
            for (int i = 0; i < n.children.size(); i++) {
                acc = acc + sched(n.children.get(i), append(p, i), t0 + acc, work, trajs, paths);
            }
            return acc;
        }
        if (KineticCommandNode.PARALLEL.equals(t)) {
            double dur = 0;
            for (int i = 0; i < n.children.size(); i++) {
                dur = Math.max(dur, sched(n.children.get(i), append(p, i), t0, work, trajs, paths));
            }
            return dur;
        }
        // race, deadline
        if (n.children.isEmpty()) return 0;
        int itemStart = work.size();
        int driveStart = drives.size();
        double[] durs = new double[n.children.size()];
        Set<Integer> firstItems = new HashSet<Integer>();
        Set<Integer> firstDrives = new HashSet<Integer>();
        for (int i = 0; i < n.children.size(); i++) {
            int a = work.size();
            int b = drives.size();
            durs[i] = sched(n.children.get(i), append(p, i), t0, work, trajs, paths);
            if (i == 0) {
                for (int k = a; k < work.size(); k++) firstItems.add(k);
                for (int k = b; k < drives.size(); k++) firstDrives.add(k);
            }
        }
        boolean race = KineticCommandNode.RACE.equals(t);
        double dur = durs[0];
        if (race) {
            for (double d : durs) dur = Math.min(dur, d);
        }
        double end = t0 + dur;
        Set<Integer> keepItems = race ? Collections.<Integer>emptySet() : firstItems;
        Set<Integer> keepDrives = race ? Collections.<Integer>emptySet() : firstDrives;
        for (int i = work.size() - 1; i >= itemStart; i--) {
            if (keepItems.contains(i)) continue;
            Work it = work.get(i);
            if (it.t0 > end) {
                work.remove(i);
            } else if (it.t1 > end) {
                it.t1 = end;
                it.interrupted = true;
            }
        }
        for (int i = drives.size() - 1; i >= driveStart; i--) {
            if (keepDrives.contains(i)) continue;
            Drive d = drives.get(i);
            if (d.t0 > end) drives.remove(i);
            else if (d.t1 > end) d.t1 = end;
        }
        return dur;
    }

    /** Label of a pathfind leaf: "Pathfind to Launch spot". */
    static String pathfindLabel(String waypoint) {
        return "Pathfind to " + (waypoint == null ? "" : waypoint);
    }

    /**
     * Goal of a pathfind leaf: the linked waypoint and rotation (project frame, the project's drawn alliance) flipped
     * for {@code alliance} like the paths, as {x, y, rotationDeg}; null when the waypoint does not exist.
     */
    static double[] linkedGoal(KineticProject p, String waypoint, double rotationDeg, String alliance) {
        double[] pt = p == null || waypoint == null ? null : p.linkedWaypoints.get(waypoint);
        if (pt == null || pt.length < 2) return null;
        double[] g = new double[]{pt[0], pt[1], rotationDeg};
        return p.flipsFor(alliance) ? KineticFrames.flipPose(p.allianceFlip, p.frame, p.fieldSizeIn, g) : g;
    }

    /**
     * Pose (project frame, {x, y, rotationDeg}) when a leaf starting at t0 starts: where the last drive that ended by
     * then ends, else the explicit start; null when neither is known.
     */
    private double[] poseBefore(double t0) {
        Drive held = null;
        for (Drive d : drives) {
            if (d.t1 <= t0 + 1e-9 && (held == null || d.t1 >= held.t1)) held = d;
        }
        if (held != null) {
            double[] q = drivePose(held, held.t1);
            return new double[]{q[0], q[1], q[2]};
        }
        return explicitStart == null ? null : explicitStart.clone();
    }

    /** Preview duration of a named command: the project's previewSeconds hint, else 0. */
    public static double namedSeconds(KineticProject p, String name) {
        KineticProject.NamedCommandInfo info = p == null || name == null ? null : p.namedCommands.get(name);
        double s = info == null ? Double.NaN : info.previewSeconds;
        return !Double.isNaN(s) && !Double.isInfinite(s) && s > 0 ? s : 0;
    }

    /** Trajectory start pose (path frame): holonomic -> start rotation; otherwise state 0's rotation. */
    private static double[] trajStartPose(Drive d) {
        KineticTrajectory.State s0 = d.traj.initialState();
        double rot = d.traj.holonomic() && d.pathObj != null ? d.pathObj.startRotationDeg : s0.rotationDeg;
        return new double[]{s0.x, s0.y, rot};
    }

    private double[] toProject(double[] pose, String frame) {
        if (frame == null || KineticFrames.sameFrame(frame, project.frame)) return new double[]{pose[0], pose[1], pose[2]};
        double[] q = KineticFrames.convertPoint(frame, project.frame, project.fieldSizeIn, pose[0], pose[1]);
        return new double[]{q[0], q[1], KineticFrames.convertRotation(frame, project.frame, pose[2])};
    }

    /** {x, y, rotationDeg, velIn} in the project frame at a drive's time. */
    private double[] drivePose(Drive d, double timeS) {
        KineticTrajectory.State s = d.traj.sample(Math.min(timeS, d.t1) - d.t0);
        double[] q = toProject(new double[]{s.x, s.y, s.rotationDeg}, d.traj.frame());
        return new double[]{q[0], q[1], q[2], s.velIn};
    }

    /**
     * Pose at a time of the timeline in the project frame: {x, y, rotationDeg, velIn}; holds between drives (velIn 0);
     * null when nothing is known.
     */
    public double[] poseAtTime(double timeS) {
        Drive active = null;
        Drive held = null;
        for (Drive d : drives) {
            if (d.t0 <= timeS && timeS <= d.t1) {
                if (active == null || d.t0 >= active.t0) active = d;
            } else if (d.t1 < timeS) {
                if (held == null || d.t1 >= held.t1) held = d;
            }
        }
        if (active != null) return drivePose(active, timeS);
        if (held != null) {
            double[] q = drivePose(held, held.t1);
            q[3] = 0;
            return q;
        }
        return startPose == null ? null : new double[]{startPose[0], startPose[1], startPose[2], 0};
    }

    /** Route step kind of a named command (lower case contains intake / score, shoot, launch / park; else marker). */
    public static String namedKind(String name) {
        String n = name == null ? "" : name.toLowerCase(java.util.Locale.ROOT);
        if (n.contains("intake")) return "intake";
        if (n.contains("score") || n.contains("shoot") || n.contains("launch")) return "score";
        if (n.contains("park")) return "park";
        return "marker";
    }

    private Drive driveAt(int[] node) {
        for (Drive d : drives) if (cmpNode(d.node, node) == 0) return d;
        return null;
    }

    private void buildSteps() {
        String pf = project.frame;
        if (startPose != null) {
            Step s = new Step();
            s.kind = "start";
            s.pose = startPose.clone();
            s.frame = pf;
            s.t0 = 0;
            steps.add(s);
        }
        List<Item> ordered = new ArrayList<Item>(items);
        Collections.sort(ordered, new Comparator<Item>() {
            @Override
            public int compare(Item a, Item b) {
                return cmpNode(a.node, b.node);
            }
        });
        for (Item it : ordered) {
            if ("path".equals(it.type)) {
                Drive d = driveAt(it.node);
                if (d == null) continue;
                String tf = d.traj.frame() == null ? pf : d.traj.frame();
                Step s = new Step();
                s.kind = "drive";
                s.label = it.label;
                s.path = d.traj.polyline(2);
                s.frame = tf;
                s.t0 = it.t0;
                s.t1 = it.t1;
                if (it.interrupted) s.note = "Interrupted";
                stepByNode.put(key(it.node), steps.size());
                steps.add(s);
                if (d.pathObj == null) continue;
                List<KineticPath.EventMarker> ms = d.pathObj.eventMarkers;
                for (int i = 0; i < ms.size(); i++) {
                    KineticPath.EventMarker m = ms.get(i);
                    double mt = d.t0 + d.traj.timeAtT(m.t);
                    if (mt > d.t1 + 1e-9) continue;
                    KineticTrajectory.State st = d.traj.sample(mt - d.t0);
                    Step ms1 = new Step();
                    ms1.kind = "marker";
                    ms1.label = m.name;
                    ms1.pose = new double[]{st.x, st.y, 0};
                    ms1.zeroRotation = true;
                    ms1.frame = tf;
                    ms1.t0 = mt;
                    markerSteps.put(key(it.node) + "#" + i, steps.size());
                    steps.add(ms1);
                }
            } else if ("pathfind".equals(it.type)) {
                Drive d = driveAt(it.node);
                Step s = new Step();
                s.kind = "drive";
                s.label = it.label;
                s.nominal = true;
                s.t0 = it.t0;
                s.t1 = it.t1;
                if (d != null) {
                    s.path = d.traj.polyline(2);
                    s.frame = d.traj.frame() == null ? pf : d.traj.frame();
                } else {
                    double[] g = pathfindGoals.get(key(it.node));
                    if (g != null) {
                        s.pose = g.clone();
                        s.frame = pf;
                    }
                }
                if (it.interrupted) s.note = "Interrupted";
                stepByNode.put(key(it.node), steps.size());
                steps.add(s);
            } else if ("named".equals(it.type)) {
                double[] p = poseAtTime(it.t0);
                Step s = new Step();
                s.kind = namedKind(it.label);
                s.label = it.label;
                s.t0 = it.t0;
                s.t1 = it.t1;
                if (p != null) {
                    s.pose = new double[]{p[0], p[1], p[2]};
                    s.zeroRotation = "marker".equals(s.kind);
                    s.frame = pf;
                }
                stepByNode.put(key(it.node), steps.size());
                steps.add(s);
            } else {
                double[] p = poseAtTime(it.t0);
                Step s = new Step();
                s.kind = "wait";
                s.label = it.label;
                s.seconds = it.t1 - it.t0;
                s.t0 = it.t0;
                s.t1 = it.t1;
                if (p != null) {
                    s.pose = new double[]{p[0], p[1], p[2]};
                    s.frame = pf;
                }
                stepByNode.put(key(it.node), steps.size());
                steps.add(s);
            }
        }
        double[] end = poseAtTime(totalS);
        if (end != null) {
            Step s = new Step();
            s.kind = "end";
            s.pose = new double[]{end[0], end[1], end[2]};
            s.frame = pf;
            s.t0 = totalS;
            steps.add(s);
        }
    }

    // ------------------------------------------------------------------------------------------------ output

    /**
     * The RoutePlan map (app/shared/protocol.ts RoutePlan): name, id, frame, alliance, robot, totalSec, steps; points
     * converted to {@code publishFrame} ("pedro" or "ftc"), rotations in radians.
     */
    public Map<String, Object> routePlan(String publishFrame) {
        String pf = "ftc".equals(publishFrame) ? "ftc" : "pedro";
        double S = project.fieldSizeIn;
        List<Object> out = new ArrayList<Object>();
        for (Step s : steps) {
            Map<String, Object> m = Json.obj("kind", s.kind);
            if (s.label != null) m.put("label", s.label);
            if (s.path != null) {
                double[] q = new double[s.path.length];
                for (int i = 0; i + 1 < s.path.length; i += 2) {
                    double[] c = KineticFrames.convertPoint(s.frame, pf, S, s.path[i], s.path[i + 1]);
                    q[i] = c[0];
                    q[i + 1] = c[1];
                }
                m.put("path", q);
            }
            if (s.pose != null) {
                double[] c = KineticFrames.convertPoint(s.frame, pf, S, s.pose[0], s.pose[1]);
                double r = s.zeroRotation ? 0 : KineticFrames.convertRotation(s.frame, pf, s.pose[2]) * KineticAutoMath.DEG;
                m.put("pose", new double[]{c[0], c[1], r});
            }
            if (!Double.isNaN(s.seconds)) m.put("seconds", s.seconds);
            if (!Double.isNaN(s.t0)) m.put("t0", s.t0);
            if (!Double.isNaN(s.t1)) m.put("t1", s.t1);
            if (s.nominal) m.put("nominal", true);
            if (s.note != null) m.put("note", s.note);
            out.add(m);
        }
        KineticRobotConfig r = project.robot;
        return Json.obj("name", auto.name, "id", auto.name, "frame", pf, "alliance", alliance,
                "robot", Json.obj("w", r.widthIn + 2 * r.bumperIn, "l", r.lengthIn + 2 * r.bumperIn),
                "totalSec", totalS, "steps", out);
    }

    /** {@link #routePlan(String)} as JSON text. The alliance argument must match the plan's (it labels the route). */
    public String routePlanJson(String alliance, String publishFrame) {
        Map<String, Object> m = routePlan(publishFrame);
        if (alliance != null) m.put("alliance", alliance);
        return Json.write(m);
    }

    /** Fixture format: { totalS, items: [{ node, type, label, t0, t1 }], route }. */
    public Map<String, Object> toJson(String publishFrame) {
        List<Object> its = new ArrayList<Object>();
        for (Item it : items) {
            its.add(Json.obj("node", it.node.clone(), "type", it.type, "label", it.label, "t0", it.t0, "t1", it.t1));
        }
        return Json.obj("totalS", totalS, "items", its, "route", routePlan(publishFrame));
    }
}
