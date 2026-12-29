package com.kinetic.ftc;

import com.kinetic.core.KineticCore;
import com.qualcomm.robotcore.eventloop.opmode.OpModeManagerImpl;
import com.qualcomm.robotcore.eventloop.opmode.OpModeRunner;

import java.util.concurrent.atomic.AtomicReference;

/** Run by compile-ftc.ps1 against the real SDK: START starts only the OpMode it names, whatever INIT is on its way. */
public final class StartRaceCheck {
    private static final String MINE = "Mine", OTHER = "Other", STOP = OpModeManagerImpl.DEFAULT_OP_MODE_NAME;

    /** The SDK's own manager. {@link #between} happens after Kinetic's check and before the SDK's START. */
    public static class Manager extends OpModeManagerImpl {
        Runnable between;

        private Manager() {
            super(null, null);
        }

        @Override
        public void startActiveOpMode() {
            if (between != null) between.run();
            super.startActiveOpMode();
        }
    }

    private static Manager manager;
    private static FtcPlatform platform;

    private static void robot() throws Exception {
        manager = GamepadReleaseCheck.make(Manager.class);
        GamepadReleaseCheck.set(OpModeManagerImpl.class, manager, "nextOpModeState", new AtomicReference<Object>());
        GamepadReleaseCheck.set(OpModeManagerImpl.class, manager, "activeOpModeName", MINE);
        platform = new FtcPlatform(manager, KineticCore.get());
    }

    public static void main(String[] args) throws Exception {
        robot();
        check(platform.start(MINE) == null && OpModeRunner.startQueued(manager), "START of what is in INIT");

        robot();
        OpModeRunner.queue(manager, OTHER);
        manager.startActiveOpMode();
        check(OpModeRunner.startQueued(manager) && OTHER.equals(OpModeRunner.queued(manager)),
                "the SDK's own START starts the queued OpMode (if not, this whole check is out of date)");

        for (String next : new String[] {OTHER, STOP}) {
            robot();
            OpModeRunner.queue(manager, next);
            refused(next, "queued");
            check(next.equals(OpModeRunner.queued(manager)), next + " queued: it stays queued");

            robot();
            OpModeRunner.queue(manager, next);
            OpModeRunner.take(manager);
            refused(next, "being swapped in");

            robot();
            final String n = next;
            manager.between = () -> OpModeRunner.queue(manager, n);
            refused(next, "queued between the check and START");
            check(next.equals(OpModeRunner.queued(manager)), next + " queued in between: it stays queued");

            robot();
            manager.between = () -> {
                OpModeRunner.queue(manager, n);
                OpModeRunner.take(manager);
            };
            refused(next, "swapped in between the check and START");
        }

        robot();
        check(MINE.equals(platform.nextOpMode()), "nothing is queued: the active OpMode is next");
        OpModeRunner.queue(manager, OTHER);
        check(OTHER.equals(platform.nextOpMode()), "a queued INIT is next");
        OpModeRunner.take(manager);
        check(OTHER.equals(platform.nextOpMode()), "an INIT under way is next");
        GamepadReleaseCheck.set(OpModeManagerImpl.class, manager, "nextOpModeState", null); // as with another SDK
        check(platform.nextOpMode() == null, "a manager that cannot be read: unknown");

        robot();
        OpModeRunner.queue(manager, MINE);
        check(platform.start(MINE) == null && OpModeRunner.startQueued(manager), "INIT then START of the same OpMode");
        OpModeRunner.queue(manager, OTHER);
        check(!OpModeRunner.startQueued(manager), "an INIT after START takes START out of the queue");
        System.out.println("StartRaceCheck: passed");
        System.exit(0);
    }

    private static void refused(String next, String when) {
        String answer = platform.start(MINE);
        check(next.equals(answer), next + " " + when + ": the answer names it, not " + answer);
        check(!OpModeRunner.startQueued(manager), next + " " + when + ": nothing starts");
    }

    private static void check(boolean ok, String what) {
        if (!ok) throw new AssertionError(what);
    }

    private StartRaceCheck() {
    }
}