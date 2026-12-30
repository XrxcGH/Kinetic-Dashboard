package com.kinetic.adapt.fakes.sdk;

/** Fake of SDK 12 {@code com.qualcomm.hardware.limelightvision.Limelight3A}; counts side-effect and HTTP calls. */
public class Limelight3A {
    public LLResult result = new LLResult();
    public volatile boolean connected = true, running = true;
    public int statusCalls, starts, switches, stops;

    public LLResult getLatestResult() {
        return result;
    }

    public boolean isConnected() {
        return connected;
    }

    public boolean isRunning() {
        return running;
    }

    public Object getStatus() {
        statusCalls++;
        return null;
    }

    public void start() {
        starts++;
    }

    public void stop() {
        stops++;
    }

    /** While set, updateRobotOrientation waits for it, as the real one waits for a camera that hangs. */
    public volatile java.util.concurrent.CountDownLatch hang;
    /** While true, the camera answers with an error, and updateRobotOrientation returns false. */
    public volatile boolean refuse;
    /** How long the camera takes for each answer. */
    public volatile long answerMs;
    /** Requests begun, and the headings of the ones that were answered. */
    public final java.util.concurrent.atomic.AtomicInteger orientationCalls = new java.util.concurrent.atomic.AtomicInteger();
    public final java.util.List<Double> headings = new java.util.concurrent.CopyOnWriteArrayList<Double>();

    public boolean updateRobotOrientation(double yaw) {
        orientationCalls.incrementAndGet();
        java.util.concurrent.CountDownLatch h = hang;
        try {
            if (h != null) h.await(15, java.util.concurrent.TimeUnit.SECONDS);
            if (answerMs > 0) Thread.sleep(answerMs);
        } catch (InterruptedException e) {
            return false;
        }
        if (refuse) return false;
        headings.add(yaw);
        return true;
    }

    public boolean pipelineSwitch(int i) {
        switches++;
        return true;
    }
}
