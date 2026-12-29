package com.kinetic.ftc;

import com.kinetic.core.GamepadState;
import com.kinetic.core.KineticCore;
import com.qualcomm.robotcore.eventloop.EventLoopManager;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.OpMode;
import com.qualcomm.robotcore.eventloop.opmode.OpModeManagerImpl;
import com.qualcomm.robotcore.eventloop.opmode.OpModeRunner;
import com.qualcomm.robotcore.hardware.Gamepad;
import com.qualcomm.robotcore.hardware.HardwareMap;
import com.qualcomm.robotcore.robocol.RobocolDatagram;
import com.qualcomm.robotcore.util.WeakReferenceSet;

import org.firstinspires.ftc.robotcore.external.Telemetry;
import org.firstinspires.ftc.robotcore.internal.ui.GamepadUser;

import java.io.File;
import java.lang.reflect.Proxy;
import java.net.InetAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.WebSocket;
import java.nio.file.Files;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Run by compile-ftc.ps1 against the real SDK: how many loops of an OpMode see the laptop gamepad. The SDK copies the
 * Driver Station's gamepads into gamepad1 and gamepad2 before each loop() of an iterative OpMode, and at each gamepad
 * packet in a LinearOpMode. The packets, that copy, and the OpMode threads are the SDK's own code here. Time is
 * {@link LoopClock}'s, so a slow computer changes nothing.
 *
 * <p>Arguments: milliseconds per case (default 300), and "report" to print the shares without failing on them.
 */
public final class GamepadLoopCheck {
    private static final float LAPTOP = -0.5f, DRIVER = 0.75f;
    /** The Driver Station sends about this often; the event loop runs about this often. */
    private static final int PACKET_MS = 40, EVENT_LOOP_MS = 5;
    /** The laptop gets the robot back after the Driver Station's gamepad rested this long (LaptopPad). */
    private static final int GIVE_BACK_MS = 300;

    enum Station {NONE, AT_REST, DRIFTING, MOVING, BUTTON, OTHER_SLOT_MOVING, UNPLUGGED, HOVERING}

    /** What the OpMode's loops saw. Written by the OpMode thread only. */
    static final class Seen {
        volatile int loopMs;
        volatile Thread thread;
        volatile boolean ended;
        volatile boolean counting;
        volatile int loops, laptop, driver, mixed, presses, laptopLate;
        volatile float stick, otherStick;

        void loop(Gamepad g1, Gamepad g2) throws InterruptedException {
            float y = g1.left_stick_y;
            stick = y;
            otherStick = g2.left_stick_y;
            boolean pressed = g1.aWasPressed();
            if (counting) {
                loops++;
                if (y == LAPTOP) laptop++;
                if (y == DRIVER) driver++;
                if (pressed) presses++;
            }
            rest();
            if (counting && g1.left_stick_y == LAPTOP) laptopLate++;
            if (counting && g1.left_stick_y != y) mixed++;
        }

        /** The rest of a loop. The SDK adds 1 ms; so the loops do not stay in step with the packets. */
        void rest() throws InterruptedException {
            thread = Thread.currentThread();
            if (ended) Thread.sleep(1);
            else LoopClock.sleep(loopMs + 1);
        }

        void count(int ms) throws Exception {
            loops = laptop = driver = mixed = presses = laptopLate = 0;
            counting = true;
            LoopClock.pass(ms);
            counting = false;
        }
    }

    public static final class Iterative extends OpMode {
        final Seen seen = new Seen();
        boolean menu;
        volatile boolean picked, other;
        private Gamepad first, second;

        @Override
        public void init() {
            first = gamepad1;
            second = gamepad2;
            long end = LoopClock.ms() + 2000;
            try {
                while (menu && !picked && !seen.ended && LoopClock.ms() < end) {
                    seen.rest();
                    picked = gamepad1.a;
                }
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        }

        @Override
        public void init_loop() {
            try {
                seen.rest();
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        }

        @Override
        public void loop() {
            if (gamepad1 != first || gamepad2 != second) other = true;
            try {
                seen.loop(gamepad1, gamepad2);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        }
    }

    public static final class Linear extends LinearOpMode {
        final Seen seen = new Seen();

        @Override
        public void runOpMode() throws InterruptedException {
            waitForStart();
            while (opModeIsActive()) seen.loop(gamepad1, gamepad2);
        }
    }

    private static Seen seenOf(OpMode op) {
        return op instanceof Iterative ? ((Iterative) op).seen : op instanceof Linear ? ((Linear) op).seen : null;
    }

    /**
     * The robot app's event loop, a Driver Station that sends packets, and a laptop: each on its own thread, or as steps
     * of {@link LoopClock}.
     */
    static final class Rig {
        final EventLoopManager events = GamepadReleaseCheck.make(EventLoopManager.class);
        final OpModeManagerImpl manager = GamepadReleaseCheck.make(OpModeManagerImpl.class);
        final FtcPlatform platform;
        volatile Station station = Station.NONE;
        volatile GamepadState laptop;
        volatile boolean on = true;
        volatile Throwable failed;
        private final boolean stepped;
        OpMode op;

        Rig() throws Exception {
            this(false);
        }

        Rig(boolean stepped) throws Exception {
            this.stepped = stepped;
            if (stepped) LoopClock.step();
            GamepadReleaseCheck.set(EventLoopManager.class, events, "opModeGamepads",
                    new Gamepad[] {new Gamepad(), new Gamepad()});
            GamepadReleaseCheck.set(EventLoopManager.class, events, "latestGamepad1Data", new Gamepad());
            GamepadReleaseCheck.set(EventLoopManager.class, events, "latestGamepad2Data", new Gamepad());
            set("eventLoopManager", events);
            set("nextOpModeState", new AtomicReference<Object>());
            set("listeners", new WeakReferenceSet<Object>());
            set("hardwareMap", new HardwareMap(null, null));
            platform = new FtcPlatform(manager, KineticCore.get());
            manager.registerListener(platform);
            thread(EVENT_LOOP_MS, new Step() {
                @Override
                public void run() {
                    cycle();
                }
            });
            thread(PACKET_MS, new Step() {
                @Override
                public void run() throws Exception {
                    packets();
                }
            });
            thread(20, new Step() {
                @Override
                public void run() {
                    GamepadState s = laptop;
                    if (s != null) platform.apply(1, s);
                }
            });
        }

        void set(String field, Object v) throws Exception {
            GamepadReleaseCheck.set(OpModeManagerImpl.class, manager, field, v);
        }

        /** One pass of the robot app's event loop (FtcEventLoop.loop). */
        synchronized void cycle() {
            manager.runActiveOpMode(events.getOpModeGamepads(), events.getLatestGamepad1Data(),
                    events.getLatestGamepad2Data());
        }

        private boolean above;

        void packets() throws Exception {
            Station s = station;
            if (s == Station.HOVERING) {
                above = !above;
                packet(GamepadUser.ONE, 1, above ? 0.051f : 0.049f, false);
                return;
            }
            if (s == Station.NONE || s == Station.UNPLUGGED) return;
            if (s != Station.OTHER_SLOT_MOVING) {
                packet(GamepadUser.ONE, 1, s == Station.MOVING ? DRIVER : s == Station.DRIFTING ? 0.02f : 0f, s == Station.BUTTON);
            }
            if (s == Station.OTHER_SLOT_MOVING) packet(GamepadUser.TWO, 2, DRIVER, false);
        }

        void packet(GamepadUser user, int id, float stick, boolean button) throws Exception {
            Gamepad g = new Gamepad();
            g.setUser(user);
            g.setGamepadId(id);
            g.left_stick_y = stick;
            g.b = button;
            g.refreshTimestamp();
            events.gamepadEvent(new RobocolDatagram(g, InetAddress.getLoopbackAddress()));
        }

        /** The driver lets go of both gamepads, and the Driver Station falls silent. */
        void rest() throws Exception {
            station = Station.NONE;
            LoopClock.pass(2 * PACKET_MS);
            packet(GamepadUser.ONE, 1, 0f, false);
            packet(GamepadUser.TWO, 2, 0f, false);
            LoopClock.pass(GIVE_BACK_MS + 4 * EVENT_LOOP_MS);
        }

        /** The packet the SDK calls synthetic: the Driver Station sends it when a gamepad is unplugged. */
        void unplug() throws Exception {
            station = Station.UNPLUGGED;
            LoopClock.pass(2 * PACKET_MS);
            packet(GamepadUser.ONE, Gamepad.ID_SYNTHETIC, 0f, false);
        }

        /** A new OpMode, as the SDK swaps it in: the same gamepads, reset, then INIT. */
        synchronized void init(OpMode next, String name) throws Exception {
            op = next;
            next.telemetry = (Telemetry) Proxy.newProxyInstance(Rig.class.getClassLoader(),
                    new Class<?>[] {Telemetry.class}, (p, m, a) -> m.getReturnType() == boolean.class ? false : null);
            set("activeOpMode", next);
            set("activeOpModeName", name);
            set("gamepadResetNeeded", true);
            cycle();
            OpModeRunner.init(manager);
        }

        void run(OpMode next, String name) throws Exception {
            init(next, name);
            start(next);
        }

        void start(OpMode next) throws Exception {
            OpModeRunner.start(next);
            if (stepped) awaitLoop(next);
        }

        /** Until the OpMode's thread waits for the clock. */
        void awaitLoop(OpMode next) throws InterruptedException {
            final Seen seen = seenOf(next);
            LoopClock.await("the OpMode's first loop", new LoopClock.Condition() {
                @Override
                public boolean met() {
                    return seen.thread != null && LoopClock.asleep(seen.thread);
                }
            });
        }

        void stop() {
            Seen seen = seenOf(op);
            if (seen != null) {
                seen.ended = true; // from here on in real time: the SDK waits for the OpMode's thread
                LoopClock.wake(seen.thread);
            }
            OpModeRunner.stop(op);
            if (failed != null) throw new AssertionError("a thread of the check failed", failed);
        }

        /** Ends a check that hangs: an OpMode thread that dies would leave the SDK waiting for it. */
        void limit(final int seconds) {
            realThread(seconds * 1000, new Step() {
                private boolean over;

                @Override
                public void run() {
                    if (over) {
                        System.out.println("GamepadLoopCheck: FAILED: not done after " + seconds + " s");
                        System.exit(1);
                    }
                    over = true;
                }
            });
        }

        interface Step {
            void run() throws Exception;
        }

        void thread(int ms, Step step) {
            if (stepped) LoopClock.every(ms, step);
            else realThread(ms, step);
        }

        private void realThread(final int ms, final Step step) {
            Thread t = new Thread(new Runnable() {
                @Override
                public void run() {
                    try {
                        while (on) {
                            step.run();
                            Thread.sleep(ms);
                        }
                    } catch (Throwable e) {
                        failed = e;
                    }
                }
            });
            t.setDaemon(true);
            t.start();
        }
    }

    private static int problems;

    public static void main(String[] args) throws Exception {
        int ms = args.length > 0 ? Integer.parseInt(args[0]) : 300;
        boolean report = args.length > 1;
        Thread.setDefaultUncaughtExceptionHandler((t, e) -> { // the socket's threads would keep a failed check alive
            e.printStackTrace();
            System.exit(1);
        });
        Rig rig = new Rig(true);
        rig.limit(300);
        for (int kind = 0; kind < 2; kind++) {
            for (Station station : Station.values()) {
                for (int loopMs : report ? new int[] {5, 10, 20, 50} : new int[] {5, 20}) {
                    shares(rig, kind == 0, station, loopMs, ms, report);
                }
            }
        }
        for (int kind = 0; kind < 2; kind++) {
            release(rig, kind == 0);
            edges(rig, kind == 0);
            handBack(rig, kind == 0);
            stall(rig, kind == 0);
        }
        gaps(rig);
        fields(rig);
        competition(rig);
        rig.on = false;
        if (problems > 0 && !report) throw new AssertionError(problems + " problems with the laptop gamepad (see above)");
        System.out.println("GamepadLoopCheck: " + (problems > 0 ? problems + " problems" : "passed"));
        System.exit(0);
    }

    private static Seen make(Rig rig, boolean iterative, int loopMs) throws Exception {
        OpMode op = iterative ? new Iterative() : new Linear();
        Seen seen = iterative ? ((Iterative) op).seen : ((Linear) op).seen;
        seen.loopMs = loopMs;
        rig.run(op, iterative ? "Iterative" : "Linear");
        return seen;
    }

    private static void shares(Rig rig, boolean iterative, Station station, int loopMs, int ms, boolean report)
            throws Exception {
        rig.station = station == Station.UNPLUGGED ? Station.MOVING : station;
        Seen seen = make(rig, iterative, loopMs);
        rig.laptop = stick(false);
        LoopClock.pass(100);
        if (station == Station.UNPLUGGED) rig.unplug();
        LoopClock.pass(station == Station.UNPLUGGED ? GIVE_BACK_MS + 150 : 150);
        seen.count(ms);
        rig.laptop = null;
        rig.platform.apply(1, null);
        float other = seen.otherStick;
        rig.rest();
        rig.stop();
        int n = Math.max(1, seen.loops);
        String what = (iterative ? "iterative" : "linear") + ", Driver Station gamepad " + station + ", " + loopMs + " ms";
        if (report) {
            System.out.printf("%-58s laptop %3d%%, at the loop's end %3d%%, driver %3d%%, changed in the loop %3d%% (%d loops)%n",
                    what, 100 * seen.laptop / n, 100 * seen.laptopLate / n, 100 * seen.driver / n, 100 * seen.mixed / n, n);
        }
        if (station == Station.MOVING) {
            check(seen.driver >= 0.9 * n && seen.laptop == 0, what + ": the driver's stick wins");
        } else if (station == Station.BUTTON) {
            check(seen.laptop == 0, what + ": a button of the driver wins");
        } else if (station == Station.HOVERING) {
            check(seen.laptop == 0, what + ": a stick around the threshold does not switch back and forth");
        } else {
            check(seen.laptop >= 0.9 * n, what + ": the laptop's stick reaches the loops, not " + seen.laptop + " of " + n);
        }
        if (station == Station.OTHER_SLOT_MOVING) check(other == DRIVER, what + ": the other gamepad is untouched");
        if (iterative) check(seen.mixed <= 0.1 * n, what + ": values stay the same within a loop");
    }

    /** Turned off, silent, or in the next OpMode: the last stick position is gone, and the driver has the robot. */
    private static void release(Rig rig, boolean iterative) throws Exception {
        String kind = iterative ? "iterative" : "linear";
        rig.station = Station.NONE;
        Seen seen = make(rig, iterative, 5);
        rig.laptop = stick(false);
        LoopClock.pass(200);
        rig.laptop = null;
        LoopClock.pass(30);
        rig.platform.apply(1, null);
        LoopClock.pass(100);
        check(seen.stick == 0f, kind + ": off means zero at once");

        rig.laptop = stick(false);
        rig.station = Station.MOVING;
        LoopClock.pass(200);
        rig.laptop = null;
        LoopClock.pass(30);
        rig.platform.apply(1, null);
        LoopClock.pass(100);
        check(seen.stick == DRIVER, kind + ": off gives the driver's stick back at once");
        rig.packet(GamepadUser.ONE, 1, 0f, false);
        rig.station = Station.AT_REST;

        rig.laptop = stick(false);
        LoopClock.pass(200);
        rig.laptop = null;
        LoopClock.pass(500);
        check(seen.stick == 0f, kind + ": a laptop thread that went silent lets go by itself");

        rig.laptop = stick(false);
        LoopClock.pass(200);
        rig.laptop = null;
        LoopClock.pass(30);
        rig.stop();
        OpMode next = iterative ? new Iterative() : new Linear();
        seen = iterative ? ((Iterative) next).seen : ((Linear) next).seen;
        seen.loopMs = 5;
        rig.init(next, "Next");
        rig.platform.apply(1, null);
        rig.start(next);
        seen.count(200);
        check(seen.loops > 0 && seen.laptop == 0, kind + ": the next OpMode never sees the old stick");
        rig.stop();
    }

    /** One press on the laptop is one press for the SDK's edge detection. */
    private static void edges(Rig rig, boolean iterative) throws Exception {
        rig.station = Station.AT_REST;
        Seen seen = make(rig, iterative, 5);
        rig.laptop = stick(false);
        LoopClock.pass(200);
        seen.counting = true;
        for (int i = 0; i < 3; i++) {
            rig.laptop = stick(true);
            LoopClock.pass(150);
            rig.laptop = stick(false);
            LoopClock.pass(150);
        }
        seen.counting = false;
        rig.laptop = null;
        rig.platform.apply(1, null);
        check(seen.presses == 3, (iterative ? "iterative" : "linear") + ": 3 presses count as 3, not " + seen.presses);
        rig.stop();
    }

    /** The driver takes over and lets go while the laptop holds A and a trigger: no second press, and no old trigger. */
    private static void handBack(Rig rig, boolean iterative) throws Exception {
        String kind = iterative ? "iterative" : "linear";
        rig.station = Station.AT_REST;
        Seen seen = make(rig, iterative, 5);
        GamepadState hold = stick(true);
        hold.right_trigger = 1;
        rig.laptop = hold;
        LoopClock.pass(200);
        check(rig.op.gamepad1.a && rig.op.gamepad1.right_trigger == 1, kind + ": A and the trigger reach the OpMode");
        seen.counting = true;
        for (int i = 0; i < 3; i++) {
            rig.station = Station.MOVING;
            LoopClock.pass(150);
            check(seen.stick == DRIVER, kind + ": the driver's stick wins at once");
            rig.station = Station.AT_REST;
            LoopClock.pass(150);
            check(seen.stick == 0f, kind + ": the laptop waits after the driver let go, not " + seen.stick);
            LoopClock.pass(GIVE_BACK_MS + 50);
            check(seen.stick == LAPTOP, kind + ": the laptop drives again, not " + seen.stick);
            check(!rig.op.gamepad1.a && rig.op.gamepad1.right_trigger == 0, kind + ": what is still held is ignored");
        }
        check(seen.presses == 0, kind + ": a held button is no new press, not " + seen.presses);
        rig.laptop = stick(false);
        LoopClock.pass(100);
        rig.laptop = hold;
        LoopClock.pass(100);
        seen.counting = false;
        check(seen.presses == 1 && rig.op.gamepad1.right_trigger == 1, kind + ": released and pressed again counts");
        rig.laptop = null;
        rig.platform.apply(1, null);
        rig.stop();
    }

    /** Kinetic's gamepad thread stalls: the robot stops meanwhile, and what is held all the time is no second press. */
    private static void stall(Rig rig, boolean iterative) throws Exception {
        String kind = iterative ? "iterative" : "linear";
        rig.station = Station.AT_REST;
        Seen seen = make(rig, iterative, 5);
        GamepadState hold = stick(true);
        rig.laptop = hold;
        seen.counting = true;
        LoopClock.pass(200);
        rig.laptop = null;
        LoopClock.pass(150);
        check(seen.stick == LAPTOP, kind + ": a stall of 150 ms changes nothing");
        LoopClock.pass(150);
        check(seen.stick == 0f, kind + ": a stick held through a longer stall stops, not " + seen.stick);
        rig.laptop = hold;
        LoopClock.pass(100);
        check(seen.stick == LAPTOP, kind + ": the stick drives after the stall, not " + seen.stick);
        check(seen.presses == 1, kind + ": a button held through a stall is one press, not " + seen.presses);
        rig.laptop = stick(false);
        LoopClock.pass(100);
        rig.laptop = hold;
        LoopClock.pass(100);
        check(seen.presses == 2, kind + ": released and pressed again after a stall counts, not " + seen.presses);
        rig.laptop = null;
        LoopClock.pass(300);
        rig.platform.apply(1, stick(false)); // let go before the SDK's next copy
        rig.laptop = hold;
        LoopClock.pass(100);
        seen.counting = false;
        check(seen.presses == 3, kind + ": let go right after a stall and pressed again counts, not " + seen.presses);
        rig.laptop = null;
        rig.platform.apply(1, null);
        rig.stop();
    }

    /** What the laptop sends every 30 ms, or null for silence. */
    private static volatile String frame;

    /** Through Kinetic's server: after a gap, a stick and a button still held do nothing until the laptop is at rest once. */
    private static void gaps(Rig rig) throws Exception {
        KineticCore core = KineticCore.get();
        core.setGamepadSink(rig.platform);
        File dir = Files.createTempDirectory("kinetic-gaps").toFile();
        core.start(0, dir);
        LoopClock.await("Kinetic's gamepad thread", new LoopClock.Condition() {
            @Override
            public boolean met() {
                return LoopClock.sleeping() == 1;
            }
        });
        final Semaphore answers = new Semaphore(0);
        final WebSocket ws = HttpClient.newHttpClient().newWebSocketBuilder()
                .buildAsync(URI.create("ws://localhost:" + core.port() + "/ws"), new WebSocket.Listener() {
                    private final StringBuilder message = new StringBuilder(); // one message can come in parts

                    @Override
                    public CompletionStage<?> onText(WebSocket from, CharSequence text, boolean last) {
                        message.append(text);
                        if (last) {
                            if (message.indexOf("\"re\":7") >= 0) answers.release();
                            message.setLength(0);
                        }
                        from.request(1);
                        return null;
                    }
                }).get();
        rig.thread(30, new Rig.Step() {
            @Override
            public void run() throws Exception {
                String f = frame;
                if (f == null) return;
                ws.sendText(f, true).get();
                if (!answers.tryAcquire(30, TimeUnit.SECONDS)) throw new AssertionError("no answer to a gamepad message");
            }
        });
        String head = "{\"t\":\"gamepad\",\"req\":7,\"slot\":1,\"enabled\":";
        String held = head + "true,\"state\":{\"left_stick_y\":" + LAPTOP + ",\"a\":true}}";
        String rest = head + "true,\"state\":{}}";
        for (int i = 0; i < 2; i++) {
            String kind = i == 0 ? "iterative" : "linear";
            rig.station = Station.AT_REST;
            Seen seen = make(rig, i == 0, 5);
            frame = held;
            LoopClock.pass(300);
            check(seen.stick == LAPTOP, kind + ": the laptop drives, not " + seen.stick);
            seen.counting = true;
            frame = null;
            LoopClock.pass(300);
            frame = held;
            LoopClock.pass(200);
            check(seen.stick == LAPTOP && seen.presses == 0, kind + ": a short gap changes nothing");
            frame = null;
            LoopClock.pass(700);
            frame = held;
            LoopClock.pass(200);
            check(seen.stick == 0f, kind + ": a stick held through a gap does not drive, not " + seen.stick);
            rig.station = Station.MOVING;
            LoopClock.pass(150);
            check(seen.stick == DRIVER, kind + ": the driver has the robot while the laptop waits");
            rig.station = Station.AT_REST;
            LoopClock.pass(GIVE_BACK_MS + 200);
            check(seen.stick == 0f && seen.presses == 0, kind + ": the driver letting go does not end the wait");
            frame = rest;
            LoopClock.pass(150);
            frame = held;
            LoopClock.pass(200);
            check(seen.stick == LAPTOP && seen.presses == 1, kind + ": let go and pressed again drives");
            seen.counting = false;
            frame = head + "false}";
            LoopClock.pass(150);
            frame = null;
            rig.stop();
        }
        ws.abort();
        core.stop();
        LoopClock.pass(100); // Kinetic's gamepad thread ends
        core.setGamepadSink(null);
        File[] files = dir.listFiles();
        if (files != null) for (File f : files) f.delete();
        dir.delete();
    }

    /** Team code that keeps gamepad1 from init(), waits for a button in init(), or rumbles gets what it always got. */
    private static void fields(Rig rig) throws Exception {
        rig.station = Station.NONE;
        Iterative op = new Iterative();
        op.menu = true;
        op.seen.loopMs = 5;
        rig.init(op, "Menu");
        rig.awaitLoop(op);
        rig.laptop = stick(true);
        LoopClock.pass(500);
        check(op.picked, "a menu that waits in init() sees the laptop's button");
        rig.start(op);
        LoopClock.pass(100);
        check(!op.other, "gamepad1 and gamepad2 are the same objects from init() to loop()");
        rig.laptop = null;
        rig.platform.apply(1, null);
        op.gamepad2.rumble(100);
        Gamepad.RumbleEffect effect = rig.events.getOpModeGamepads()[1].rumbleQueue.poll();
        check(effect != null && effect.user == GamepadUser.TWO.id, "rumble goes to the user of its gamepad");
        op.gamepad2.setLedColor(1, 0, 0, Gamepad.LED_DURATION_CONTINUOUS);
        Gamepad.LedEffect light = rig.events.getOpModeGamepads()[1].ledQueue.poll();
        check(light != null && light.user == GamepadUser.TWO.id, "lights go to the user of their gamepad");
        rig.stop();
    }

    /** In competition mode an OpMode gets the SDK's own gamepads back, and its rumble; after it, Kinetic's again. */
    private static void competition(Rig rig) throws Exception {
        rig.station = Station.MOVING;
        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, true);
        Iterative op = new Iterative();
        op.seen.loopMs = 5;
        rig.run(op, "Match");
        LoopClock.pass(200);
        Gamepad[] shared = rig.events.getOpModeGamepads();
        check(op.gamepad1.getClass() == Gamepad.class && op.gamepad2.getClass() == Gamepad.class,
                "competition mode: the SDK's own gamepads");
        check(shared[0] == op.gamepad1 && shared[1] == op.gamepad2, "competition mode: the SDK shares the same objects");
        check(op.seen.stick == DRIVER && op.gamepad1.getGamepadId() == 1, "competition mode: the driver's stick and id");
        op.gamepad2.rumble(100);
        Gamepad.RumbleEffect effect = shared[1].rumbleQueue.poll();
        check(effect != null && effect.user == GamepadUser.TWO.id, "competition mode: rumble");
        rig.rest();
        rig.stop();
        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, false);
        op = new Iterative();
        op.seen.loopMs = 5;
        rig.run(op, "Practice");
        rig.station = Station.AT_REST;
        rig.laptop = stick(false);
        LoopClock.pass(200);
        check(op.seen.stick == LAPTOP, "after competition mode: the laptop drives again");
        check(op.gamepad1.getGamepadId() == 1, "the id is the Driver Station gamepad's while the laptop drives");
        rig.laptop = null;
        rig.platform.apply(1, null);
        rig.stop();
    }

    private static GamepadState stick(boolean a) {
        GamepadState s = new GamepadState();
        s.left_stick_y = LAPTOP;
        s.a = a;
        return s;
    }

    private static void check(boolean ok, String what) {
        if (ok) return;
        problems++;
        System.out.println("GamepadLoopCheck: FAILED: " + what);
    }

    private GamepadLoopCheck() {
    }
}