package com.kinetic.core;

import java.util.Map;

/**
 * Registered by a tuning OpMode ("Kinetic Drive Tuning", "Kinetic Mechanism Tuning") while it is in INIT or running, or
 * by the simulator. {@link KineticCore} refuses every {@code test*} command when no handler for the command's target
 * kind is registered, and never accepts one in competition mode. Internal: not a team API.
 *
 * <p>Commands (the app's {@code shared/protocol.ts}; {@code docs/protocol.md}, "Tuning tests"): {@code testStart},
 * {@code testStop}, {@code testHeartbeat}, {@code testApply}, {@code testRead}, {@code testRebuild}, {@code testAck},
 * {@code testResend}, and {@code testClearFault}. The handler answers with {@code testProgress}, {@code testResult},
 * and {@code testSamples} messages through the {@link Sink} it was attached to; samples never go through the topic
 * broadcaster.
 *
 * <p>Rules for implementers: Java 8, no lambdas; {@link #stopNow(String)} never throws and zeroes every output before it
 * returns; {@link #handle} throws with a readable message to refuse a command (it becomes the {@code result} error).
 */
public interface TestHandler {
    /** Target kinds ({@code TestTarget.kind}). */
    String KIND_DRIVE = "drive";
    String KIND_MECHANISM = "mechanism";

    /** Robot-to-app messages of the running test. */
    interface Sink {
        /**
         * Send one message (already JSON) to every connected client. Progress messages may be dropped under back
         * pressure ({@code droppable} true); results and samples may not.
         */
        void send(String json, boolean droppable);
    }

    /** {@link #KIND_DRIVE} or {@link #KIND_MECHANISM}: listed in {@code hello.features.tuning} while registered. */
    String targetKind();

    /** The OpMode that registered this handler (KineticCore drops the handler when that OpMode stops), or null. */
    String opModeName();

    /** Called once on registration with the outgoing channel, and with null when the handler is unregistered. */
    void attach(Sink sink);

    /**
     * One {@code test*} command, already parsed. {@code type} is the message's {@code t}. Returns the reply data for
     * the {@code result} message (a Map from {@link Json#obj}, or null). Throws to refuse.
     */
    Object handle(String type, Map<String, Object> msg) throws Exception;

    /** Stop the running test now (client lost, competition mode, OpMode stop). Never throws; outputs are zero on return. */
    void stopNow(String reason);
}
