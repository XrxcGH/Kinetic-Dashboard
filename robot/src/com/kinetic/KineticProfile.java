// SPDX-License-Identifier: Apache-2.0
package com.kinetic;

/**
 * A trapezoid motion profile (a triangle on short moves): a moving reference that speeds up at most at the maximum
 * acceleration, cruises at the maximum velocity, and slows down to stop exactly at the goal. Pure math: it publishes
 * nothing and works the same in competition mode.
 *
 * <pre>
 *   KineticProfile profile = new KineticProfile(30, 60);   // in/s and in/s^2, for example
 *   profile.reset(liftInches, 0);                          // once, from the measured state (init, after STOP)
 *   // every loop:
 *   profile.goal(targetInches);
 *   profile.step(dtSeconds);
 *   double reference = profile.position(), velocityRef = profile.velocity();
 * </pre>
 *
 * <p>{@link #step(double)} always advances from the profile's OWN previous reference, never from the measured state, so a
 * mechanism that lags behind does not drag the reference back. Seed it from the measured state with
 * {@link #reset(double, double)} once, when the mechanism starts moving. A new goal during a move continues from the
 * current reference and velocity; a goal that the mechanism cannot stop for in time is passed, then approached from the
 * other side.
 *
 * <p>Units are the caller's (inches, degrees, ticks): velocity in units per second, acceleration in units per second
 * squared. The time step is clamped to 0..0.1 s. A maximum velocity of 0 or less (or NaN) means no velocity limit; a
 * maximum acceleration of 0 or less (or NaN) makes the reference jump to the goal.
 *
 * <p>One instance per mechanism, used from one thread. No allocation; never throws.
 */
public final class KineticProfile {
    /** Longest time step taken by {@link #step(double)} (s). */
    static final double MAX_DT = 0.1;
    private static final int SEGMENTS = 4;

    private double maxVelocity, maxAcceleration;
    private double position, velocity, acceleration;
    private double goal;
    private boolean goalSet;
    private boolean finished = true;

    // the plan from the current state (fixed arrays: no allocation); recomputed when the state, goal, or limits change
    private final double[] segTime = new double[SEGMENTS];
    private final double[] segVel = new double[SEGMENTS];
    private final double[] segAcc = new double[SEGMENTS];
    private int segCount;
    private double planDir, planTotal;
    private boolean planDirty = true;

    /** A profile with these limits (units per second, and per second squared), at rest at 0 with goal 0. */
    public KineticProfile(double maxVelocity, double maxAcceleration) {
        constraints(maxVelocity, maxAcceleration);
    }

    /** New limits; they apply from the next {@link #step(double)} on, starting from the current reference. */
    public KineticProfile constraints(double maxVelocity, double maxAcceleration) {
        this.maxVelocity = maxVelocity;
        this.maxAcceleration = maxAcceleration;
        planDirty = true;
        return this;
    }

    /**
     * Seeds the reference from the measured state (position and velocity). Call once when the mechanism starts moving
     * (init, after a stop), not every loop. Until {@link #goal(double)} is first called, the goal is this position (the
     * profile holds where it was seeded); after that the goal is kept. NaN counts as 0.
     */
    public KineticProfile reset(double position, double velocity) {
        this.position = finite(position) ? position : 0;
        this.velocity = finite(velocity) ? velocity : 0;
        this.acceleration = 0;
        if (!goalSet) goal = this.position;
        refreshFinished();
        planDirty = true;
        return this;
    }

    /** Where the profile should end, at rest. Cheap to call every loop with the same value. NaN is ignored. */
    public KineticProfile goal(double position) {
        if (!finite(position)) return this;
        goalSet = true;
        if (Kinetic.sameBits(position, goal)) return this;
        goal = position;
        refreshFinished();
        planDirty = true;
        return this;
    }

    /** Advances the reference by dt seconds (clamped to 0..0.1 s) from its own previous position and velocity. */
    public void step(double dtSeconds) {
        double dt = dtSeconds > 0 ? Math.min(dtSeconds, MAX_DT) : 0; // NaN and negatives are 0
        if (dt <= 0) return;
        if (finished) {
            acceleration = 0;
            return;
        }
        plan();
        if (planTotal <= dt) {
            position = goal;
            velocity = 0;
            acceleration = 0;
            finished = true;
            planDirty = true;
            return;
        }
        // walk the segments to time dt
        double x = 0, v = segVel[0], a = 0, t = dt;
        for (int i = 0; i < segCount; i++) {
            double d = segTime[i];
            v = segVel[i];
            a = segAcc[i];
            if (t <= d) {
                x += v * t + 0.5 * a * t * t;
                v += a * t;
                t = 0;
                break;
            }
            x += v * d + 0.5 * a * d * d;
            t -= d;
        }
        if (t > 0) { // rounding left a sliver past the last segment: the move is over
            position = goal;
            velocity = 0;
            acceleration = 0;
            finished = true;
            planDirty = true;
            return;
        }
        position += planDir * x;
        velocity = planDir * v;
        acceleration = planDir * a;
        planDirty = true; // the next step plans again from this state (same result up to rounding)
    }

    /** The reference position. */
    public double position() {
        return position;
    }

    /** The reference velocity (units per second). */
    public double velocity() {
        return velocity;
    }

    /** The reference acceleration of the last step (units per second squared). */
    public double acceleration() {
        return acceleration;
    }

    /** The goal given to {@link #goal(double)}. */
    double goalPosition() {
        return goal;
    }

    /** True once the reference reached the goal at rest. */
    public boolean finished() {
        return finished;
    }

    /** Seconds until the reference reaches the goal (0 when finished). */
    public double timeLeft() {
        if (finished) return 0;
        plan();
        return planTotal;
    }

    // ------------------------------------------------------------------------------------------------ planning

    private void refreshFinished() {
        finished = position == goal && velocity == 0;
        if (finished) acceleration = 0;
    }

    private static boolean finite(double v) {
        return !Double.isNaN(v) && !Double.isInfinite(v);
    }

    /**
     * Plans the time-optimal move from the current state to the goal at rest, as up to four constant-acceleration
     * segments in a frame where the goal lies ahead (planDir is +1 or -1).
     */
    private void plan() {
        if (!planDirty) return;
        planDirty = false;
        segCount = 0;
        planTotal = 0;
        double diff = goal - position;
        double dir = diff > 0 ? 1 : diff < 0 ? -1 : (velocity < 0 ? -1 : 1); // at the goal: the way it is moving
        planDir = dir;
        double d = dir * diff;     // distance to the goal, >= 0
        double u = dir * velocity; // velocity toward the goal
        double am = maxAcceleration;
        if (!(am > 0) || Double.isInfinite(am)) {
            // no usable acceleration limit: the reference jumps to the goal
            add(0, 0, 0);
            return;
        }
        double vm = maxVelocity > 0 && !Double.isInfinite(maxVelocity) ? maxVelocity : Double.POSITIVE_INFINITY;
        double stop = u > 0 ? u * u / (2 * am) : 0;
        if (u > 0 && stop > d) {
            // cannot stop before the goal: slow to rest past it, then come back
            add(u / am, u, -am);
            double back = stop - d;
            double vp = Math.min(vm, Math.sqrt(am * back));
            add(vp / am, 0, -am);
            double cruise = back - vp * vp / am;
            if (cruise > 0 && vp > 0) add(cruise / vp, -vp, 0);
            add(vp / am, -vp, am);
            return;
        }
        double vp;
        if (u > vm) {
            vp = vm; // limits were lowered mid-move: slow to the new cruise speed first
        } else {
            vp = Math.min(vm, Math.sqrt(am * (d + u * u / (2 * am))));
        }
        double a1 = vp >= u ? am : -am;
        double t1 = Math.abs(vp - u) / am;
        double dist1 = (vp * vp - u * u) / (2 * a1);
        double cruise = d - dist1 - vp * vp / (2 * am);
        if (t1 > 0) add(t1, u, a1);
        if (cruise > 0 && vp > 0) add(cruise / vp, vp, 0);
        add(vp / am, vp, -am);
    }

    private void add(double time, double v0, double a) {
        if (segCount >= SEGMENTS) return;
        double t = time > 0 && !Double.isInfinite(time) ? time : 0;
        segTime[segCount] = t;
        segVel[segCount] = v0;
        segAcc[segCount] = a;
        segCount++;
        planTotal += t;
    }

    @Override
    public String toString() {
        return "KineticProfile(" + position + " -> " + goal + ")";
    }
}
