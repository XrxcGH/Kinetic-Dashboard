// SPDX-License-Identifier: Apache-2.0
package com.kinetic.adapt;

import java.lang.reflect.Method;
import java.util.Collections;
import java.util.Map;
import java.util.WeakHashMap;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Sends the robot heading to one Limelight 3A from its own daemon thread. The SDK's {@code updateRobotOrientation} is
 * an HTTP request that waits up to 15 seconds for the camera's answer (SDK 12.0.0), too long for a robot loop. The loop
 * only stores the newest heading here; the thread ends by itself {@link #IDLE_NS} after the last one.
 */
final class LimelightHeading implements Runnable {
    /** With no new heading for this long, the OpMode has ended (or stopped sending): the thread ends. */
    static final long IDLE_NS = 500000000L;
    /** A heading this old makes the MegaTag 2 pose of a turning robot wrong: one warning in the log. */
    static final long OLD_NS = 500000000L;
    static final String THREAD_NAME = "kinetic-limelight-heading";
    private static final String KEY = "Kinetic.limelightHeading";

    private static final class Access {
        final Method send, connected;

        Access(Class<?> c) {
            send = Reflect.doubleArgMethod(c, "updateRobotOrientation", 1);
            connected = Reflect.method(c, "isConnected", 0);
            if (send == null) {
                Reflect.note(KEY + ": " + c.getName(),
                        KEY + ": " + c.getName() + " has no updateRobotOrientation(); no heading is sent");
            }
        }
    }

    private static final ConcurrentHashMap<Class<?>, Access> ACCESS = new ConcurrentHashMap<Class<?>, Access>();
    /** The Limelights whose thread runs now. */
    private static final ConcurrentHashMap<Object, LimelightHeading> SENDERS = new ConcurrentHashMap<Object, LimelightHeading>();

    /** How well the headings reach one Limelight. It outlives the thread, which ends with every OpMode. */
    private static final class Health {
        private long offeredNs, takenNs, quietNs;
        private boolean offered, warned;

        /** A new heading from the loop. True once in each time without an answer: then a warning is due. */
        synchronized boolean offer(long now) {
            if (!offered || now - offeredNs > IDLE_NS) { // the first heading, or the first one of the next OpMode
                offered = true;
                takenNs = quietNs = now;
                warned = false;
            }
            offeredNs = now;
            if (warned || now - quietNs <= OLD_NS) return false;
            return warned = true;
        }

        /**
         * The camera accepted a heading that was sent at {@code sentNs}. The next warning can come only after two
         * answers in a row within {@link #OLD_NS}, so a camera that needs longer for each one is not reported each time.
         */
        synchronized void taken(long sentNs, long answeredNs) {
            if (sentNs - takenNs > 0) takenNs = sentNs;
            if (answeredNs - quietNs <= OLD_NS) warned = false;
            quietNs = answeredNs;
        }

        /** Not connected: the status says so, and a camera that is starting is no reason for a warning. */
        synchronized void notConnected(long now) {
            quietNs = now;
        }

        /** The log's own rule, so a camera that needs a while for each answer but accepts them all is not named. */
        synchronized boolean notTaken() {
            return warned;
        }

        synchronized double ageMs(long now) {
            return now - offeredNs > IDLE_NS ? Double.NaN : Math.max(0, now - takenNs) / 1000000L;
        }
    }

    private static final Map<Object, Health> HEALTH = Collections.synchronizedMap(new WeakHashMap<Object, Health>());

    /**
     * How long ago the Limelight last accepted a heading (or since the first one was offered), in milliseconds; NaN
     * while no heading is offered.
     */
    static double ageMs(Object limelight3A) {
        Health h = HEALTH.get(limelight3A);
        return h == null ? Double.NaN : h.ageMs(System.nanoTime());
    }

    /** Whether the Limelight accepts no heading now: true from the log's warning until it answers in time again. */
    static boolean notTaken(Object limelight3A) {
        Health h = HEALTH.get(limelight3A);
        return h != null && h.notTaken();
    }

    private final Object camera;
    private final Access access;
    private final Health health;
    /** Guarded by this; the lock is never held during a request. */
    private double yawDeg;
    private long offeredNs;
    private boolean pending, ended;

    private LimelightHeading(Object camera, Access access, Health health) {
        this.camera = camera;
        this.access = access;
        this.health = health;
    }

    /** See {@link KineticAdapters#limelightHeading(Object, double)}. */
    static void offer(Object limelight3A, double yawDeg) {
        try {
            if (limelight3A == null) {
                Reflect.note(KEY + ":null", KEY + ": the Limelight is null; no heading is sent");
                return;
            }
            if (Double.isNaN(yawDeg) || Double.isInfinite(yawDeg)) return;
            LimelightHeading s = SENDERS.get(limelight3A);
            if (s == null || !s.put(yawDeg)) start(limelight3A, yawDeg);
        } catch (Throwable t) {
            Reflect.fail(KEY, t);
        }
    }

    private static synchronized void start(Object camera, double yawDeg) {
        Class<?> c = camera.getClass();
        Access a = ACCESS.get(c);
        if (a == null) {
            a = new Access(c);
            ACCESS.put(c, a);
        }
        if (a.send == null) return;
        LimelightHeading s = SENDERS.get(camera);
        if (s != null && s.put(yawDeg)) return; // another thread was first
        Health h = HEALTH.get(camera);
        if (h == null) {
            h = new Health();
            HEALTH.put(camera, h);
        }
        s = new LimelightHeading(camera, a, h);
        s.put(yawDeg);
        Thread t = new Thread(s, THREAD_NAME);
        t.setDaemon(true);
        SENDERS.put(camera, s);
        t.start();
    }

    /** Stores the newest heading and wakes the thread; false when the thread has ended. */
    private boolean put(double yaw) {
        boolean warn;
        synchronized (this) {
            if (ended) return false;
            yawDeg = yaw;
            offeredNs = System.nanoTime();
            pending = true;
            notifyAll();
            warn = health.offer(offeredNs);
        }
        if (warn) {
            Reflect.warn("The Limelight has accepted no robot heading for 0.5 s, so its MegaTag 2 pose can be wrong. Check"
                    + " the camera's cable and power. After a request that hangs, new headings can take up to 15 s to reach the camera again.");
        }
        return true;
    }

    @Override
    public void run() {
        Object[] args = new Object[1];
        try {
            while (true) {
                synchronized (this) {
                    while (true) {
                        long left = IDLE_NS - (System.nanoTime() - offeredNs);
                        if (left <= 0) {
                            ended = true; // a heading this old is not sent either
                            return;
                        }
                        if (pending) break;
                        wait(left / 1000000L + 1);
                    }
                    pending = false;
                    args[0] = yawDeg;
                }
                long now = System.nanoTime();
                if (access.connected != null && !Reflect.invokeBool(camera, access.connected, KEY, false)) {
                    health.notConnected(now);
                } else if (Boolean.TRUE.equals(Reflect.invoke(camera, access.send, args, KEY))) {
                    health.taken(now, System.nanoTime()); // false: the camera did not answer, or not with "OK"
                }
            }
        } catch (InterruptedException e) {
            // nobody interrupts it; if somebody does, the next heading starts a new thread
        } finally {
            synchronized (this) {
                ended = true;
            }
            SENDERS.remove(camera, this);
        }
    }
}
