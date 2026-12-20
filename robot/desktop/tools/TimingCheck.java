import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.locks.LockSupport;

/**
 * Real-time timing check for the FTC simulator (FTC-SIM-SPEC FS0 §7): a 1 kHz plant thread plus one OpMode-like thread,
 * run on the wall clock for a set time, the way an interactive simulator run paces them. The plant parks to each 1 ms
 * deadline; a step that falls more than 5 steps behind is dropped and counted as missed (FS0's rule). The OpMode thread
 * reads the plant, does a little work, and paces itself at 500 µs per loop (FS0's stand-in for hub call cost). On
 * Windows one daemon thread sleeps forever, which makes the JVM hold the 1 ms system timer for the process (without it a
 * park lasts about 15.6 ms); elsewhere that thread is harmless.
 *
 * <p>Fails (exit 1) when more than the allowed share of steps is missed. Run by CI on macOS and Windows with JDK 11 or
 * newer: {@code java TimingCheck.java [seconds, default 10] [allowed missed percent, default 1]}. Prints one summary line.
 */
public final class TimingCheck {
    private static final long STEP_NS = 1_000_000L;
    private static final long OPMODE_PACING_NS = 500_000L;

    private static volatile boolean running = true;
    /** The plant's state (a wheel's angle and speed), read by the OpMode thread. */
    private static volatile double position;
    private static volatile double velocity;
    private static volatile double power;

    public static void main(String[] args) throws Exception {
        double seconds = args.length > 0 ? Double.parseDouble(args[0]) : 10;
        double allowedPercent = args.length > 1 ? Double.parseDouble(args[1]) : 1;

        Thread hold = new Thread(new Runnable() {
            @Override public void run() {
                while (true) {
                    try {
                        Thread.sleep(Long.MAX_VALUE);
                    } catch (InterruptedException ignored) {
                        // keep holding
                    }
                }
            }
        }, "timer-hold");
        hold.setDaemon(true);
        hold.start();

        final long[] steps = new long[1];
        final long[] missed = new long[1];
        final List<Long> lates = new ArrayList<Long>(20_000);
        Thread plant = new Thread(new Runnable() {
            @Override public void run() {
                long next = System.nanoTime() + STEP_NS;
                while (running) {
                    long wait = next - System.nanoTime();
                    if (wait > 0) LockSupport.parkNanos(wait);
                    long late = System.nanoTime() - next;
                    if (lates.size() < 2_000_000) lates.add(late);
                    step(STEP_NS / 1e9);
                    steps[0]++;
                    next += STEP_NS;
                    long behindNs = System.nanoTime() - next;
                    if (behindNs > 5 * STEP_NS) { // more than 5 steps behind: drop them, count them as missed
                        long behind = behindNs / STEP_NS;
                        missed[0] += behind;
                        next += behind * STEP_NS;
                    }
                }
            }
        }, "sim-plant");
        plant.setDaemon(true);
        plant.setPriority(Thread.MAX_PRIORITY);

        final long[] loops = new long[1];
        Thread opMode = new Thread(new Runnable() {
            @Override public void run() {
                double target = 0;
                while (running) {
                    target = Math.sin(loops[0] * 0.001);
                    power = Math.max(-1, Math.min(1, 2.0 * (target - position) - 0.1 * velocity));
                    loops[0]++;
                    LockSupport.parkNanos(OPMODE_PACING_NS);
                }
            }
        }, "OpModeThread");
        opMode.setDaemon(true);

        plant.start();
        opMode.start();
        Thread.sleep((long) (seconds * 1000));
        running = false;
        plant.join(2000);
        opMode.join(2000);

        List<Long> l = new ArrayList<Long>(lates);
        Collections.sort(l);
        long due = steps[0] + missed[0];
        double missedPercent = due == 0 ? 100 : 100.0 * missed[0] / due;
        boolean ok = due > 0 && missedPercent <= allowedPercent;
        System.out.println(String.format(Locale.US,
                "timing (%s, %s, %.0f s): 1 kHz plant %d steps, missed %d (%.2f%%, allowed %.2f%%), lateness p50 %.0f us,"
                        + " p99 %.0f us, max %.0f us; OpMode thread %d loops: %s",
                System.getProperty("os.name"), System.getProperty("java.version"), seconds, steps[0], missed[0],
                missedPercent, allowedPercent, pct(l, 0.5), pct(l, 0.99), l.isEmpty() ? 0 : l.get(l.size() - 1) / 1000.0,
                loops[0], ok ? "OK" : "FAIL"));
        System.exit(ok ? 0 : 1);
    }

    /** One plant step: a wheel with a motor (stall torque by power, back-EMF, friction) on the simulated clock. */
    private static void step(double dt) {
        double accel = 40.0 * power - 4.0 * velocity - 0.2 * Math.signum(velocity);
        velocity += accel * dt;
        position += velocity * dt;
    }

    private static double pct(List<Long> sorted, double p) {
        return sorted.isEmpty() ? 0 : sorted.get(Math.min(sorted.size() - 1, (int) (sorted.size() * p))) / 1000.0;
    }
}
