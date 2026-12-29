// SPDX-License-Identifier: Apache-2.0
package com.kinetic.adapt;

import java.lang.reflect.Method;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Sends the robot heading to one Limelight 3A from its own daemon thread. The SDK's {@code updateRobotOrientation} is
 * an HTTP request that waits up to 15 seconds for the camera's answer (SDK 12.0.0), too long for a robot loop. The loop
 * only stores the newest heading here; the thread ends by itself {@link #IDLE_NS} after the last one.
 */
final class LimelightHeading implements Runnable {
    /** With no new heading for this long, the OpMode has ended (or stopped sending): the thread ends. */
    static final long IDLE_NS = 500000000L;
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

    private final Object camera;
    private final Access access;
    /** Guarded by this; the lock is never held during a request. */
    private double yawDeg;
    private long offeredNs;
    private boolean pending, ended;

    private LimelightHeading(Object camera, Access access) {
        this.camera = camera;
        this.access = access;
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
        s = new LimelightHeading(camera, a);
        s.put(yawDeg);
        Thread t = new Thread(s, THREAD_NAME);
        t.setDaemon(true);
        SENDERS.put(camera, s);
        t.start();
    }

    /** Stores the newest heading and wakes the thread; false when the thread has ended. */
    private synchronized boolean put(double yaw) {
        if (ended) return false;
        yawDeg = yaw;
        offeredNs = System.nanoTime();
        pending = true;
        notifyAll();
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
                if (access.connected == null || Reflect.invokeBool(camera, access.connected, KEY, false)) {
                    Reflect.invoke(camera, access.send, args, KEY);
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
