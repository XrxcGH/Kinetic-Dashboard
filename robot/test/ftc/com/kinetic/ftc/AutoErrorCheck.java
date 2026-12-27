package com.kinetic.ftc;

import com.kinetic.auto.KineticAuto;
import com.kinetic.auto.KineticDrivetrain;
import com.kinetic.core.AutoFiles;
import com.kinetic.core.KineticCore;
import com.qualcomm.robotcore.hardware.Gamepad;

import org.firstinspires.ftc.robotcore.external.Telemetry;

import java.io.File;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.nio.file.Files;
import java.util.Map;
import java.util.TreeMap;

/**
 * Run by compile-ftc.ps1 against the real SDK: a team's onUpdate() that throws once does not end the auto, and one that
 * throws in every loop stops the auto and the drivetrain, and the Driver Station says why. It also says when the picked
 * auto was removed between two runs, and then nothing runs.
 */
public final class AutoErrorCheck {
    private static final Map<String, String> SCREEN = new TreeMap<String, String>();
    private static double speed;

    static final class Auto extends KineticAutoOpMode {
        final AutoFiles files;
        boolean broken;
        int updates;

        Auto(AutoFiles files) {
            this.files = files;
        }

        @Override
        protected KineticDrivetrain createDrivetrain() {
            KineticAuto.setFiles(files);
            return new KineticDrivetrain() {
                @Override
                public double[] pose() {
                    return new double[]{20, 30, 0};
                }

                @Override
                public void setPose(double x, double y, double headingRad) {
                }

                @Override
                public void driveFieldRelative(double vx, double vy, double omega) {
                    speed = Math.hypot(vx, vy);
                }
            };
        }

        @Override
        protected void onUpdate() {
            updates++;
            if (broken) throw new IllegalStateException("the lift's sensor");
        }
    }

    public static void main(String[] args) throws Exception {
        File dir = Files.createTempDirectory("kinetic-auto-error").toFile();
        KineticCore.get().setCompetitionFlagFile(new File(dir, "kinetic.competition"));
        AutoFiles files = new AutoFiles(dir, null);
        files.write(AutoFiles.PROJECT_FILE, "{\"version\":1,\"frame\":\"pedro\",\"keepOut\":[]}".getBytes("UTF-8"));
        files.write("paths/P.kpath", ("{\"version\":1,\"name\":\"P\",\"waypoints\":["
                + "{\"anchor\":{\"x\":20,\"y\":30},\"prevControl\":null,\"nextControl\":{\"x\":40,\"y\":30}},"
                + "{\"anchor\":{\"x\":120,\"y\":30},\"prevControl\":{\"x\":100,\"y\":30},\"nextControl\":null}],"
                + "\"idealStartingState\":{\"velocityIn\":0,\"rotationDeg\":0},"
                + "\"goalEndState\":{\"velocityIn\":0,\"rotationDeg\":0}}").getBytes("UTF-8"));
        files.write("autos/A.kauto", ("{\"version\":1,\"name\":\"A\",\"resetPose\":true,\"command\":"
                + "{\"type\":\"sequential\",\"children\":[{\"type\":\"path\",\"path\":\"P\"}]}}").getBytes("UTF-8"));

        Auto op = new Auto(files);
        op.gamepad1 = new Gamepad();
        op.telemetry = (Telemetry) Proxy.newProxyInstance(AutoErrorCheck.class.getClassLoader(),
                new Class<?>[] {Telemetry.class}, (p, m, a) -> {
                    if (m.getName().equals("addData") && a.length == 2) SCREEN.put(String.valueOf(a[0]), String.valueOf(a[1]));
                    return m.getReturnType() == boolean.class ? false : null;
                });
        op.init();
        op.init_loop();
        op.start();
        loops(op, 10);
        check(KineticAuto.isRunning() && speed > 0, "the auto drives " + SCREEN);

        op.broken = true;
        loops(op, 1);
        op.broken = false;
        check(SCREEN.containsKey("Kinetic auto error"), "one exception is reported");
        loops(op, 40);
        check(KineticAuto.isRunning() && speed > 0, "one exception does not end the auto");
        check(!SCREEN.containsKey("Auto stopped"), "and nothing says so");

        for (int i = 0; i < 20; i++) { // it recovers every time
            op.broken = true;
            loops(op, 1);
            op.broken = false;
            loops(op, 1);
        }
        check(KineticAuto.isRunning() && speed > 0, "exceptions with good loops between them do not end the auto");

        op.broken = true;
        loops(op, 60);
        check(!KineticAuto.isRunning() && speed == 0, "an exception in every loop stops the auto and the drivetrain");
        check("error".equals(KineticAuto.status()), "the status is error, not " + KineticAuto.status());
        String why = String.valueOf(SCREEN.get("Auto stopped"));
        check(why.contains("onUpdate") && why.contains("the lift's sensor"), "the Driver Station says why: " + why);
        int n = op.updates;
        op.broken = false;
        loops(op, 5);
        check(op.updates == n + 5, "onUpdate still runs, so the mechanisms can recover");
        check(!KineticAuto.isRunning() && speed == 0, "the auto stays stopped");
        op.stop();

        files.write("autos/B.kauto", ("{\"version\":1,\"name\":\"B\",\"resetPose\":true,\"command\":"
                + "{\"type\":\"sequential\",\"children\":[{\"type\":\"path\",\"path\":\"P\"}]}}").getBytes("UTF-8"));
        init(op);
        check("A".equals(SCREEN.get("Auto")), "the first auto by name without a pick " + SCREEN);
        pick("B");
        op.init_loop();
        check("B".equals(SCREEN.get("Auto")), "the picked auto " + SCREEN);
        op.stop();
        files.delete("autos/B.kauto");
        init(op);
        check("(none: pick one)".equals(SCREEN.get("Auto")) && "error".equals(SCREEN.get("Status"))
                && String.valueOf(SCREEN.get("Warning")).contains("The picked auto “B” is not on the robot"),
                "the Driver Station says that the picked auto is gone " + SCREEN);
        op.start();
        loops(op, 5);
        check(!KineticAuto.isRunning() && speed == 0, "and START runs nothing");
        op.stop();
        System.out.println("AutoErrorCheck: passed");
        System.exit(0);
    }

    private static void init(Auto op) {
        SCREEN.clear();
        op.init();
        op.init_loop();
    }

    /** The app's pick on the chooser. */
    private static void pick(String auto) throws Exception {
        Map<String, Object> m = new TreeMap<String, Object>();
        m.put("name", "Auto/Routine");
        m.put("value", auto);
        Field f = KineticCore.class.getDeclaredField("commands");
        f.setAccessible(true);
        Object commands = f.get(KineticCore.get());
        Method set = commands.getClass().getDeclaredMethod("handleSet", Map.class);
        set.setAccessible(true);
        set.invoke(commands, m);
    }

    private static void loops(Auto op, int n) throws InterruptedException {
        for (int i = 0; i < n; i++) {
            op.loop();
            Thread.sleep(10);
        }
    }

    private static void check(boolean ok, String what) {
        if (ok) return;
        System.out.println("AutoErrorCheck: FAILED: " + what);
        System.exit(1);
    }
}
