package com.kinetic.adapt.fakes.sdk;

/** Fake of SDK 12 {@code com.qualcomm.hardware.limelightvision.Limelight3A}; counts side-effect and HTTP calls. */
public class Limelight3A {
    public LLResult result = new LLResult();
    public boolean connected = true, running = true;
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

    public boolean pipelineSwitch(int i) {
        switches++;
        return true;
    }
}
