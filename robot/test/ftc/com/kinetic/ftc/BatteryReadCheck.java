package com.kinetic.ftc;

import com.kinetic.Kinetic;
import com.kinetic.auto.KineticMecanum;
import com.kinetic.core.KineticCore;
import com.qualcomm.robotcore.eventloop.opmode.OpModeManagerImpl;
import com.qualcomm.robotcore.hardware.HardwareMap;
import com.qualcomm.robotcore.hardware.VoltageSensor;

import java.io.File;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.WebSocket;
import java.nio.file.Files;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Run by compile-ftc.ps1 against the real SDK: the once-a-second battery reading is a command on the hub's bus, which
 * the OpMode's own reads wait for, so it goes out only while something uses it.
 */
public final class BatteryReadCheck {
    private static final AtomicInteger READS = new AtomicInteger();

    public static void main(String[] args) throws Exception {
        File dir = Files.createTempDirectory("kinetic-battery").toFile();
        KineticCore core = KineticCore.get();
        core.setCompetitionFlagFile(new File(dir, "kinetic.competition"));
        HardwareMap hm = new HardwareMap(null, null);
        hm.voltageSensor.put("Control Hub", hub());
        OpModeManagerImpl manager = GamepadReleaseCheck.make(OpModeManagerImpl.class);
        GamepadReleaseCheck.set(OpModeManagerImpl.class, manager, "hardwareMap", hm);
        FtcPlatform platform = GamepadReleaseCheck.make(FtcPlatform.class);
        GamepadReleaseCheck.set(FtcPlatform.class, platform, "manager", manager);
        GamepadReleaseCheck.set(KineticHooks.class, null, "platform", platform);
        core.start(0, dir);
        Method start = KineticHooks.class.getDeclaredMethod("startBatteryThread");
        start.setAccessible(true);
        start.invoke(null);

        check(reads() == 0, "no laptop: no read");

        WebSocket ws = HttpClient.newHttpClient().newWebSocketBuilder()
                .buildAsync(URI.create("ws://localhost:" + core.port() + "/ws"), new WebSocket.Listener() {
                }).get(5, TimeUnit.SECONDS);
        check(reads() > 0, "a laptop is connected: read");
        check(core.topics().get("Robot/Battery") != null, "and sent");
        Kinetic.battery(12.5);
        check(reads() == 0, "robot code sends its own reading: no read");
        ws.abort();
        Thread.sleep(3500); // the code's reading is old now, and the laptop is gone
        check(reads() == 0, "the laptop left: no read");

        new KineticMecanum(60, 14, 14).feedforwardVolts(0.2, 0.02, 0.6);
        check(reads() > 0, "volts mode divides by the reading, so it drives the same without a laptop");

        core.setCompetitionVote(KineticCore.VOTE_CODE, true);
        Thread.sleep(200);
        check(reads() == 0, "competition mode: no read");
        System.out.println("BatteryReadCheck: passed");
        System.exit(0);
    }

    /** Hub reads in the next 2.2 s. */
    private static int reads() throws InterruptedException {
        int before = READS.get();
        Thread.sleep(2200);
        return READS.get() - before;
    }

    private static void check(boolean ok, String what) {
        if (!ok) throw new AssertionError(what);
    }

    private static VoltageSensor hub() {
        return new VoltageSensor() {
            @Override
            public double getVoltage() {
                READS.incrementAndGet();
                return 12.8;
            }

            @Override
            public Manufacturer getManufacturer() {
                return Manufacturer.Other;
            }

            @Override
            public String getDeviceName() {
                return "Control Hub";
            }

            @Override
            public String getConnectionInfo() {
                return "";
            }

            @Override
            public int getVersion() {
                return 1;
            }

            @Override
            public void resetDeviceConfigurationForOpMode() {
            }

            @Override
            public void close() {
            }
        };
    }

    private BatteryReadCheck() {
    }
}
