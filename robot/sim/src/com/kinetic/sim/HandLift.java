// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.sim.physics.ElevatorPlant;
import com.kinetic.sim.physics.SimMotor;

import static com.kinetic.sim.SimMath.fmt0;

/** The mechanisms profile's lift, with a {@link Hand} for simDrag. */
public final class HandLift extends ElevatorPlant {
    final Hand hand = new Hand();

    HandLift(SimMotor... motors) {
        super(MechanismRig.LIFT_MASS_KG, MechanismRig.SPOOL_RADIUS_M, 0, MechanismRig.LIFT_TRAVEL_M, motors);
    }

    @Override
    protected double externalTorque(double position, double velocity) {
        return hand.torque(super.externalTorque(position, velocity), position, velocity);
    }

    /** The one name --fault knows: the lift's upper hard stop moves past the 29 in expansion height. */
    public static final String FAULT_ENVELOPE = "envelope";
    /** The lift's upper hard stop with --fault envelope, in inches above the bottom (normally LIFT_TRAVEL_M). */
    public static final double ENVELOPE_FAULT_TOP_IN = 32;
    /** True after --fault envelope (the options are read before the rig is built). */
    static volatile boolean envelopeFault;

    /**
     * Reads one --fault NAME: {@link #FAULT_ENVELOPE} turns {@link #envelopeFault} on and returns true; any other name
     * prints one line and is ignored (returns false).
     */
    static boolean readFault(String name) {
        String n = name == null ? "" : name.trim();
        if (FAULT_ENVELOPE.equalsIgnoreCase(n)) {
            envelopeFault = true;
            return true;
        }
        System.err.println("Unknown --fault \"" + n + "\" (the simulator knows " + FAULT_ENVELOPE + "), so it is"
                + " ignored.");
        return false;
    }

    /** Moves the upper hard stop to {@link #ENVELOPE_FAULT_TOP_IN} inches above the bottom (the lower one stays). */
    public HandLift breakEnvelope() {
        limits(lowerStop(), ENVELOPE_FAULT_TOP_IN * MechanismRig.IN / MechanismRig.SPOOL_RADIUS_M);
        return this;
    }

    /** The upper hard stop in inches above the bottom. */
    public double upperStopIn() {
        return upperStop() * MechanismRig.SPOOL_RADIUS_M / MechanismRig.IN;
    }

    /**
     * With --fault envelope, breaks the envelope of {@code rig}'s lift and says so in one line; with no rig (a profile
     * other than mechanisms), says the fault needs that profile. Returns true when the stop moved.
     */
    static boolean applyFault(MechanismRig rig) {
        if (!envelopeFault) return false;
        if (rig == null) {
            System.err.println("--fault envelope needs --profile mechanisms (the demo lift is in that profile), so it"
                    + " is ignored.");
            return false;
        }
        synchronized (rig.lock) {
            rig.lift.breakEnvelope();
        }
        System.out.println("Fault envelope: the lift's upper hard stop is " + fmt0(rig.lift.upperStopIn())
                + " in above the bottom (normally " + fmt0(MechanismRig.LIFT_TRAVEL_M / MechanismRig.IN)
                + " in), so the lift can reach past the 29 in expansion height.");
        return true;
    }
}
