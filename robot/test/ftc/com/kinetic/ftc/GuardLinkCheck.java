package com.kinetic.ftc;

import com.kinetic.KineticTestGuard;
import com.qualcomm.robotcore.eventloop.EventLoopManager;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.hardware.Gamepad;
import com.qualcomm.robotcore.robocol.RobocolDatagram;
import com.qualcomm.robotcore.util.ElapsedTime;

import org.firstinspires.ftc.robotcore.internal.ui.GamepadUser;

import java.net.InetAddress;

/**
 * Run by compile-ftc.ps1 against the real SDK: a test whose motors something else drives, and that only asks
 * mustStop(gamepad1, gamepad2, ...), goes on while A is held and the Driver Station sends only heartbeats (it may stop
 * sending a gamepad whose sticks rest), and stops soon after the heartbeats end.
 */
public final class GuardLinkCheck {
    private static final int HEARTBEAT_MS = 100;

    public static final class FollowTest extends LinearOpMode {
        final KineticTestGuard guard;
        volatile boolean started, stopped;
        volatile int asked;
        volatile long stoppedNs;

        FollowTest(KineticTestGuard.Tier tier) {
            guard = KineticTestGuard.drive(tier);
        }

        @Override
        public void runOpMode() throws InterruptedException {
            waitForStart();
            while (opModeIsActive() && !guard.confirmed(gamepad1, gamepad2)) {
                asked++;
                Thread.sleep(5);
            }
            guard.arm();
            started = true;
            while (opModeIsActive() && !guard.mustStop(gamepad1, gamepad2, guard.maxPower(), 40)) Thread.sleep(10);
            stoppedNs = System.nanoTime();
            stopped = true;
        }
    }

    public static void main(String[] args) throws Exception {
        final GamepadLoopCheck.Rig rig = new GamepadLoopCheck.Rig();
        rig.limit(60);
        final ElapsedTime heard = new ElapsedTime(0); // as the SDK starts it: no heartbeat yet
        GamepadReleaseCheck.set(EventLoopManager.class, rig.events, "lastHeartbeatReceived", heard);
        final boolean[] station = new boolean[1];
        final long[] last = new long[1];
        rig.thread(HEARTBEAT_MS, new GamepadLoopCheck.Rig.Step() {
            @Override
            public void run() {
                synchronized (station) {
                    if (!station[0]) return;
                    heard.reset(); // what EventLoopManager.heartbeatEvent does
                    last[0] = System.nanoTime();
                }
            }
        });
        double worst = 0, best = 99;
        for (KineticTestGuard.Tier tier : new KineticTestGuard.Tier[] {KineticTestGuard.Tier.HOLD, KineticTestGuard.Tier.STAND}) {
            for (int i = 0; i < 3; i++) {
                set(station, true);
                FollowTest op = new FollowTest(tier);
                rig.run(op, "Follow test");
                pad(rig, false);
                Thread.sleep(150); // a heartbeat arrives
                int seen = op.asked; // the guard has to see A released first, however slowly the OpMode's thread starts
                while (op.asked < seen + 10) Thread.sleep(5);
                pad(rig, true); // the last gamepad packet: A goes down
                Thread.sleep(i == 0 ? 2500 : 600);
                check(op.started && !op.stopped, tier + ": a held A and heartbeats alone keep it going: " + op.guard.reason());
                set(station, false);
                Thread.sleep(900);
                check(op.stopped, tier + ": it stops when the link is lost");
                check(KineticTestGuard.STOP_LINK.equals(op.guard.reason()), tier + ": the reason, not " + op.guard.reason());
                double s = (op.stoppedNs - last[0]) / 1e9;
                worst = Math.max(worst, s);
                best = Math.min(best, s);
                rig.stop();
            }
        }
        // the link is lost now: a run without confirmed() stops at once, and one that never had a Driver Station goes on
        KineticTestGuard late = KineticTestGuard.drive(KineticTestGuard.Tier.STAND);
        check(late.arm() && late.mustStop(null, null, 0.3, 40) && KineticTestGuard.STOP_LINK.equals(late.reason()),
                "a run armed after the link was lost stops, not " + late.reason());
        GamepadReleaseCheck.set(EventLoopManager.class, rig.events, "lastHeartbeatReceived", new ElapsedTime(0));
        KineticTestGuard alone = KineticTestGuard.drive(KineticTestGuard.Tier.STAND);
        check(alone.arm() && !alone.mustStop(null, null, 0.3, 40), "a run without a Driver Station goes on: " + alone.reason());
        check(best >= 0.5 && worst < 0.7, "it stops 0.5 to 0.7 s after the last heartbeat");
        rig.on = false;
        System.out.printf(java.util.Locale.US, "GuardLinkCheck: passed (stopped %.2f to %.2f s after the last heartbeat)%n",
                best, worst);
        System.exit(0);
    }

    private static void set(boolean[] station, boolean on) {
        synchronized (station) {
            station[0] = on;
        }
    }

    private static void pad(GamepadLoopCheck.Rig rig, boolean a) throws Exception {
        Gamepad g = new Gamepad();
        g.setUser(GamepadUser.ONE);
        g.setGamepadId(1);
        g.a = a;
        g.refreshTimestamp();
        rig.events.gamepadEvent(new RobocolDatagram(g, InetAddress.getLoopbackAddress()));
    }

    private static void check(boolean ok, String what) {
        if (ok) return;
        System.out.println("GuardLinkCheck: FAILED: " + what);
        System.exit(1);
    }

    private GuardLinkCheck() {
    }
}
