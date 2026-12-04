// Excerpt of robot/src/com/kinetic/ftc/KineticDeviceTester.java on main eb87cf9 (lines 1-2, 32-104, 190-213, closed so it parses).
package com.kinetic.ftc;


/**
 * Built-in OpMode that lets the Kinetic Devices page drive single motors and servos. Commands are accepted only while
 * this OpMode is in INIT or running; they are applied on this OpMode's thread. Dead-man: a motor or continuous servo
 * stops when no power/velocity command arrived for it in the last second (the dashboard re-sends while a control is
 * held). Everything stops when the OpMode stops.
 *
 * <p>Guard (DIAGNOSTICS-SPEC §3.4): one {@link PowerGuard} per run, read through {@link KineticHooks#hubs()} (none
 * before an event loop attaches: then nothing is read and nothing trips). The first nonzero command of a hold runs
 * {@link PowerGuard#preRun} (no battery refuses; below 12 V is a telemetry warning only). At a motor's first nonzero
 * command its current alert is saved and set to the limit. While any motor or continuous servo has a nonzero command,
 * every 5th loop (about 10 Hz) feeds the commanded motors' current and current-alert flag and their hubs' input
 * voltage, and about once a second the hub warnings. A brownout, an unresponsive hub, a hub reset, or no battery stops
 * everything; an over-current or a stall stops that motor and disables it. While a trip is latched, nonzero power and
 * velocity are refused with the trip message; {@code clearFault} clears it and re-enables the disabled motors. When the
 * OpMode stops, every disabled motor is enabled again and every saved current alert is restored. Publishes
 * {@code Tester/Fault} (the trip message; empty when none and after the OpMode stops), {@code Tester/<motor>/peakA},
 * {@code Tester/<motor>/meanA}, and {@code Tester/MinV} (the statistics of the current or last hold).
 *
 * <p>Checks and servo setup (MECHANISM-TOOLS-SPEC §4.8 (d), (e), (g)):
 * <ul>
 * <li>{@code signCheck} (value = power 0.15 to 0.25): runs one motor forward for {@link #SIGN_MS} and publishes
 * {@code Tester/<motor>/SignCheck}: {@code ok} (the encoder counted up), {@code reversed} (it counted down),
 * {@code no encoder change}, or {@code current with no motion} (no change while the hold's mean current, with the
 * current checks on, reached {@link #STALL_AMPS}). Empty while it runs and when it was interrupted.</li>
 * <li>{@code pairNudge} (name = two motor names joined by {@code \n}, which a configuration name cannot contain; value =
 * power 0.05 to 0.4, either sign): runs both for {@link #PAIR_MS} and stops early when their encoder moves differ by more
 * than the larger of {@link #PAIR_TICKS} and {@link #PAIR_FRACTION} of the larger move. Publishes
 * {@code Tester/Pair/Result} as {@code <status>: <sentence>}, status {@code ok}, {@code diverged}, {@code opposite} (the
 * encoders counted in opposite directions), or {@code no encoder change}. Empty while it runs and when interrupted.</li>
 * <li>{@code servoMin}, {@code servoMax} (0 to 1): a clamp for this run; later {@code position} commands outside it are
 * clamped.</li>
 * <li>{@code pwmLow}, {@code pwmHigh} ({@link #PWM_MIN_US} to {@link #PWM_MAX_US} µs; the SDK default is 600 to 2,400):
 * the servo's PWM range ({@code PwmControl.setPwmRange}); {@code pwmEnable} (1 on, 0 off: the servo goes limp, the safe
 * state). When the OpMode stops, the range is put back and PWM that was off before is turned off again (the tester never
 * turns PWM on as it stops).</li>
 * </ul>
 * A sign check and a pair nudge run only while nothing else moves, use the same guard as a hold, and stop with
 * {@code stop}, a trip, a power or velocity command to one of their motors, a nonzero one to any other device, the
 * dead-man, competition mode, and the OpMode. While a trip is latched, {@code signCheck},
 * {@code pairNudge}, {@code pwmLow}, {@code pwmHigh}, and {@code pwmEnable} 1 are refused with the trip message;
 * {@code servoMin}, {@code servoMax}, and {@code pwmEnable} 0 never are.
 *
 * <p>Competition mode: no device command at all (R704). The core refuses every hwSet; this OpMode drops anything
 * queued and stops what was running.
 */
@TeleOp(name = "Kinetic Device Tester", group = "Kinetic")
public class KineticDeviceTester extends LinearOpMode {
    static final long DEADMAN_MS = 1000;
    static final long LOOP_MS = 20;
    /** Guard readings every 5th loop (about 10 Hz); hub warnings every 50th (about once a second). */
    static final int SAMPLE_EVERY = 5, WARNINGS_EVERY = 50;
    /** Sign check: the power range, the run time, and the mean current that, with no motion, means a jam. */
    static final double SIGN_MIN_POWER = 0.15, SIGN_MAX_POWER = 0.25, STALL_AMPS = 1.0;
    static final long SIGN_MS = 300;
    /** Encoder ticks that count as motion (sign check and pair nudge). */
    static final int MIN_TICKS = 5;
    /** Pair nudge: the power range (either sign), the run time, and the divergence that stops it. */
    static final double PAIR_MIN_POWER = 0.05, PAIR_MAX_POWER = 0.4, PAIR_FRACTION = 0.05;
    static final long PAIR_MS = 300;
    static final int PAIR_TICKS = 20;
    /** The PWM range a servo accepts here, in µs (the SDK default is 600 to 2,400). */
    static final double PWM_MIN_US = 500, PWM_MAX_US = 2500;
    static final String SIGN_OK = "ok", SIGN_REVERSED = "reversed", NO_CHANGE = "no encoder change",
            SIGN_STALLED = "current with no motion";
    static final String PAIR_OK = "ok", PAIR_DIVERGED = "diverged", PAIR_OPPOSITE = "opposite";
    static final String PAIR_TOPIC = "Tester/Pair/Result";
    /** Every hwSet prop this OpMode takes, for the unknown-prop error (KineticCore lists the same in its own). */
    static final String PROPS = "power, position, velocity, stop, currentLimit, clearFault, signCheck, pairNudge,"
            + " servoMin, servoMax, pwmLow, pwmHigh, or pwmEnable";
    /** The props that name a device. */
    static final Set<String> DEVICE_PROPS = new HashSet<String>(Arrays.asList("power", "position", "velocity",
            "signCheck", "pairNudge", "servoMin", "servoMax", "pwmLow", "pwmHigh", "pwmEnable"));

    private final HwSetHandler handler = new HwSetHandler() {
        @Override
        public String handle(String name, String prop, double value) {
            // the props without a device first: no hardware lookup, queued for the OpMode thread like the others
            if ("stop".equals(prop)) {
                queue.add(new Cmd(null, "stop", 0));
                return "Stopping all motors and continuous servos";
            }
            if ("clearFault".equals(prop)) {
                boolean tripped = guard.tripped() != null;
                clearPending = true;
                queue.add(new Cmd(null, "clearFault", 0));
                return tripped ? "Clearing the fault" : "No fault to clear";
            }
            if ("currentLimit".equals(prop)) {
                PowerGuard.checkCurrentLimit(value);
                queue.add(new Cmd(null, "currentLimit", value));
                return value == 0 ? "Current checks off for this session" : "Current limit " + amps(value) + " A";
            }
            if (!DEVICE_PROPS.contains(prop)) {
                throw new IllegalArgumentException("Unknown property '" + prop + "' (use " + PROPS + ")");
            }
            if (Double.isNaN(value) || Double.isInfinite(value)) throw new IllegalArgumentException("Value must be finite");
            return null;
        }
    };
}
