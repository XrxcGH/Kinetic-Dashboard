package com.kinetic.ftc;

import com.kinetic.core.HwSetHandler;
import com.kinetic.core.KineticCore;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.HardwareMap;

import org.firstinspires.ftc.robotcore.external.Telemetry;

import java.lang.reflect.InvocationHandler;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;

/**
 * Run by compile-ftc.ps1 against the real SDK: the Device Tester's safety timers while the hub's wall clock is set back
 * and forward, as the Driver Station does when it connects. A motor must stop 1 s after the last command, and a sign
 * check and a pair nudge must last 300 ms.
 */
public final class TesterClockCheck {
    /** Time for the OpMode's loop and a busy computer on top of each limit. */
    private static final long SLACK_MS = 700;

    private static volatile double power;
    private static volatile long changedNs;

    public static void main(String[] args) throws Exception {
        final DcMotor left = motor(true), right = motor(false);
        // the SDK's own lookup needs an Android device
        HardwareMap hm = new HardwareMap(null, null) {
            @Override
            public <T> T tryGet(Class<? extends T> type, String name) {
                Object d = "left".equals(name) ? left : "right".equals(name) ? right : null;
                return type.isInstance(d) ? type.cast(d) : null;
            }
        };
        final KineticDeviceTester tester = new KineticDeviceTester();
        tester.hardwareMap = hm;
        tester.telemetry = (Telemetry) Proxy.newProxyInstance(TesterClockCheck.class.getClassLoader(),
                new Class<?>[] {Telemetry.class}, (p, m, a) -> m.getReturnType() == boolean.class ? false : null);
        Thread op = new Thread(new Runnable() {
            @Override
            public void run() {
                tester.runOpMode();
            }
        });
        op.setDaemon(true);
        op.start();
        HwSetHandler h = null;
        for (int i = 0; i < 200 && (h = KineticCore.get().hwSetHandler()) == null; i++) Thread.sleep(10);
        check(h != null, "the Device Tester runs");
        for (long jump : new long[] {0, -31000, 31000}) {
            String clock = jump == 0 ? "clock untouched: " : jump < 0 ? "clock set back 31 s: " : "clock set forward 31 s: ";
            lasts(h, clock + "dead-man", "left", "power", 0.3, jump, KineticDeviceTester.DEADMAN_MS);
            lasts(h, clock + "sign check", "left", "signCheck", 0.2, jump, KineticDeviceTester.SIGN_MS);
            lasts(h, clock + "pair nudge", "left\nright", "pairNudge", 0.2, jump, KineticDeviceTester.PAIR_MS);
        }
        System.out.println("TesterClockCheck: passed");
        System.exit(0);
    }

    /** One command; 100 ms after the motor started, the clock is set; the motor must run for limitMs, not less or more. */
    private static void lasts(HwSetHandler h, String what, String name, String prop, double value, long jump, long limitMs)
            throws Exception {
        WallClock.shiftMs = 0;
        long commanded = System.nanoTime(); // the timer runs from the command, which a busy computer carries out late
        h.handle(name, prop, value);
        long end = System.nanoTime() + 2000000000L;
        while (power == 0 && System.nanoTime() < end) Thread.sleep(1);
        check(power > 0, what + ": the motor starts");
        long started = changedNs;
        Thread.sleep(100);
        WallClock.shiftMs = jump;
        end = started + (limitMs + SLACK_MS) * 1000000L;
        while (power != 0 && System.nanoTime() < end) Thread.sleep(1);
        check(power == 0, what + ": still turning " + (limitMs + SLACK_MS) + " ms after the start");
        long ran = (changedNs - commanded) / 1000000L;
        check(ran >= limitMs - 50, what + ": stopped after " + ran + " ms, not " + limitMs);
        Thread.sleep(100); // the OpMode's loop sees the end
    }

    /** A motor that only keeps its power; its encoder stands still. */
    private static DcMotor motor(final boolean watched) {
        return (DcMotor) Proxy.newProxyInstance(TesterClockCheck.class.getClassLoader(), new Class<?>[] {DcMotorEx.class},
                new InvocationHandler() {
                    @Override
                    public Object invoke(Object self, Method m, Object[] a) {
                        if ("hashCode".equals(m.getName())) return System.identityHashCode(self);
                        if ("equals".equals(m.getName())) return self == a[0];
                        if (watched && "setPower".equals(m.getName()) && (Double) a[0] != power) {
                            changedNs = System.nanoTime();
                            power = (Double) a[0];
                        }
                        Class<?> r = m.getReturnType();
                        return r == boolean.class ? (Object) false : r == int.class ? (Object) 0
                                : r == double.class ? (Object) 0.0 : null;
                    }
                });
    }

    private static void check(boolean ok, String what) {
        if (ok) return;
        System.out.println("TesterClockCheck: FAILED: " + what);
        System.exit(1);
    }

    private TesterClockCheck() {
    }
}
