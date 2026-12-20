package com.kinetic.desktop;

import com.qualcomm.robotcore.robocol.Command;
import com.qualcomm.robotcore.robocol.RobocolParsable;

import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;

/**
 * The simulator host's side of the inert Robot Controller network. FIRST code sends commands to the Driver Station
 * through {@code NetworkConnectionHandler.sendCommand}, and telemetry through {@code sendDataToPeer}; on the desktop
 * those land here, where the host may watch them (OpMode list, INIT and RUN notices, stack traces, and telemetry)
 * instead of a radio sending them.
 */
public final class DesktopNetwork {
    /** How many recent commands {@link #recent()} keeps. */
    public static final int RECENT_LIMIT = 200;

    private static final Object LOCK = new Object();
    private static final List<Command> RECENT = new ArrayList<>();
    private static volatile Consumer<Command> sink;
    private static volatile Consumer<RobocolParsable> dataSink;
    private static long sentCount;

    private DesktopNetwork() { }

    /** Sets the host's listener for commands the SDK sends (null to stop listening). */
    public static void setSink(Consumer<Command> s) { sink = s; }

    /**
     * Sets the host's listener for data the SDK sends (telemetry is a {@code TelemetryMessage}); null to stop. The
     * listener runs on the sending thread and must copy what it keeps: FIRST clears a telemetry message after sending.
     */
    public static void setDataSink(Consumer<RobocolParsable> s) { dataSink = s; }

    /** Passes one data packet the SDK sent (telemetry and the like) to the host's listener. */
    public static void data(RobocolParsable p) {
        Consumer<RobocolParsable> s = dataSink;
        if (s != null && p != null) s.accept(p);
    }

    /** Records one command the SDK sent and passes it to the host's listener. */
    public static void sent(Command c) {
        if (c == null) return;
        synchronized (LOCK) {
            sentCount++;
            RECENT.add(c);
            if (RECENT.size() > RECENT_LIMIT) RECENT.remove(0);
        }
        Consumer<Command> s = sink;
        if (s != null) s.accept(c);
    }

    /** The most recent commands the SDK sent, oldest first. */
    public static List<Command> recent() {
        synchronized (LOCK) { return new ArrayList<>(RECENT); }
    }

    public static long sentCount() {
        synchronized (LOCK) { return sentCount; }
    }

    /** Clears the record (tests and new sessions). */
    public static void reset() {
        synchronized (LOCK) { RECENT.clear(); sentCount = 0; }
        sink = null;
        dataSink = null;
    }
}
