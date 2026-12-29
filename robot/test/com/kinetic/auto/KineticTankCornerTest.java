package com.kinetic.auto;

import com.kinetic.Kinetic;
import com.kinetic.core.AutoFiles;
import com.kinetic.core.KineticCore;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.io.File;
import java.nio.file.Files;
import java.util.ArrayList;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/**
 * The KineticAuto runner drives a tank around a 90 degree corner: it turns on the spot on time, each marker at the corner
 * runs once, and nothing moves after a stop in the middle of the turn. The time is a test clock.
 */
public class KineticTankCornerTest {
    static final double DT = 0.02;
    static final double TURN_S = 2 * Math.sqrt(90.0 / 540);
    /** 40 in from rest to rest: the turn starts then. */
    static final double AT_CORNER_S = 2;

    /** A tank whose sides follow their commanded speed with a time constant of 50 ms. */
    static final class Tank implements KineticDrivetrains.PoseSource, KineticDrivetrains.TankOutput {
        double x, y, h, left, right, cl, cr;

        @Override
        public double[] pose() {
            return new double[]{x, y, h};
        }

        @Override
        public void setPose(double x, double y, double headingRad) {
            this.x = x;
            this.y = y;
            this.h = headingRad;
        }

        @Override
        public void drive(double leftInPerS, double rightInPerS) {
            cl = leftInPerS;
            cr = rightInPerS;
        }

        void step(double dt) {
            left += (cl - left) * dt / 0.05;
            right += (cr - right) * dt / 0.05;
            double f = (left + right) / 2;
            h += (right - left) / 14 * dt;
            x += f * Math.cos(h) * dt;
            y += f * Math.sin(h) * dt;
        }
    }

    File dir;
    AutoFiles files;
    Tank tank;
    KineticTrajectory plan;
    int instant;
    int starts;
    int ends;
    final KineticCommandsTest.FakeClock clock = new KineticCommandsTest.FakeClock();

    @Before
    public void setUp() throws Exception {
        String project = "{\"version\":1,\"frame\":\"pedro\",\"holonomic\":false,\"allianceFlip\":\"none\","
                + "\"robot\":{\"drivetrain\":\"tank\",\"trackWidthIn\":14,\"maxWheelSpeedIn\":80},\"defaultConstraints\":"
                + "{\"maxVelIn\":40,\"maxAccIn\":40,\"maxAngVelDeg\":270,\"maxAngAccDeg\":540,\"unlimited\":false}}";
        String path = "{\"version\":1,\"name\":\"Bent\",\"frame\":\"pedro\",\"waypoints\":["
                + "{\"anchor\":{\"x\":20,\"y\":60},\"prevControl\":null,\"nextControl\":{\"x\":33,\"y\":60}},"
                + "{\"anchor\":{\"x\":60,\"y\":60},\"prevControl\":{\"x\":47,\"y\":60},\"nextControl\":{\"x\":60,\"y\":70}},"
                + "{\"anchor\":{\"x\":60,\"y\":90},\"prevControl\":{\"x\":60,\"y\":80},\"nextControl\":null}],"
                + "\"eventMarkers\":[{\"name\":\"instant\",\"t\":1,\"command\":null},"
                + "{\"name\":\"run\",\"t\":1,\"endT\":1.5,\"command\":{\"type\":\"named\",\"name\":\"run\"}},"
                + "{\"name\":\"run\",\"t\":0.5,\"endT\":1,\"command\":{\"type\":\"named\",\"name\":\"run\"}}]}";
        dir = Files.createTempDirectory("kinetic-tank-corner").toFile();
        files = new AutoFiles(dir, null);
        write(AutoFiles.PROJECT_FILE, project);
        write("paths/Bent.kpath", path);
        write("autos/Bent.kauto", auto("Bent", "{\"type\":\"path\",\"path\":\"Bent\"}"));
        // the wait ends in the middle of the turn and cancels the drive
        write("autos/Cut.kauto", auto("Cut", "{\"type\":\"race\",\"children\":[{\"type\":\"path\",\"path\":\"Bent\"},"
                + "{\"type\":\"wait\",\"seconds\":" + (AT_CORNER_S + TURN_S / 2) + "}]},{\"type\":\"wait\",\"seconds\":1}"));
        plan = KineticTrajectoryGenerator.generate(KineticPath.parse(path, "Bent", new ArrayList<String>()),
                KineticProject.parse(project));
        clean();
        KineticCommands.setClock(clock);
        clock.t = 100;
        KineticAuto.setFiles(files);
        KineticNamedCommands.register("instant", new Runnable() {
            @Override
            public void run() {
                instant++;
            }
        });
        KineticNamedCommands.register("run", new KineticCommandFactory() {
            @Override
            public KineticCommand create() {
                return KineticCommands.startEnd(new Runnable() {
                    @Override
                    public void run() {
                        starts++;
                    }
                }, new Runnable() {
                    @Override
                    public void run() {
                        ends++;
                    }
                });
            }
        });
        tank = new Tank();
        KineticAuto.Options o = new KineticAuto.Options();
        o.alliance = "red";
        KineticAuto.configure(KineticDrivetrains.tank(tank, 14, tank), o);
    }

    @After
    public void tearDown() {
        clean();
        KineticCommands.setClock(null);
        KineticAutoRunnerTest.deleteAll(dir);
    }

    private static void clean() {
        KineticAuto.reset();
        Kinetic.setAlliance(null);
        KineticCore.get().topics().remove(KineticAuto.T_ALLIANCE);
        KineticNamedCommands.clear();
    }

    private void write(String rel, String text) throws Exception {
        files.write(rel, text.getBytes("UTF-8"));
    }

    private static String auto(String name, String steps) {
        return "{\"version\":1,\"name\":\"" + name + "\",\"startingPose\":null,\"resetPose\":true,\"command\":"
                + "{\"type\":\"sequential\",\"children\":[" + steps + "]}}";
    }

    private void start(String name) {
        assertTrue(KineticAuto.load(name));
        KineticAuto.start();
        assertEquals("running", KineticAuto.status());
    }

    private void loop() {
        clock.t += DT;
        tank.step(DT);
        KineticAuto.update();
    }

    private void driveIntoTheTurn() {
        while (KineticAuto.elapsedS() < AT_CORNER_S + TURN_S / 2 - DT) loop();
        assertTrue("turning: " + tank.cl + ", " + tank.cr, tank.cr - tank.cl > 20);
    }

    private void standsStill() {
        assertEquals(0, tank.cl, 0);
        assertEquals(0, tank.cr, 0);
        double at = tank.h;
        for (int i = 0; i < 20; i++) loop();
        assertEquals(0, tank.cl, 0);
        assertEquals(0, tank.cr, 0);
        assertEquals("the sides run out", at, tank.h, 0.25);
    }

    @Test
    public void turnsOnTheSpotOnTimeAndRunsEachMarkerOnce() {
        start("Bent");
        double end = AT_CORNER_S + TURN_S;
        double most = 0;
        double away = 0;
        double headingAtEnd = Double.NaN;
        double left = Double.NaN;
        while (KineticAuto.isRunning() && KineticAuto.elapsedS() < 10) {
            loop();
            double t = KineticAuto.elapsedS();
            KineticTrajectory.State s = plan.sample(t);
            most = Math.max(most, Math.hypot(s.x - tank.x, s.y - tank.y));
            if (t > AT_CORNER_S + 0.2 && t < end) away = Math.max(away, Math.hypot(60 - tank.x, 60 - tank.y));
            if (Double.isNaN(headingAtEnd) && t >= end) headingAtEnd = Math.toDegrees(tank.h);
            if (t < end) assertEquals("the marker waits for the end of the turn", 0, instant);
            if (Double.isNaN(left) && tank.y > 62) left = t;
        }
        assertEquals("finished", KineticAuto.status());
        assertTrue("position error " + most, most < 2.5);
        assertTrue("beside the corner in the turn " + away, away < 1.5);
        assertEquals(90, headingAtEnd, 6);
        assertEquals("leaves the corner", plan.timeAtDistance(42), left, 0.15);
        assertEquals(60, tank.x, 1);
        assertEquals(90, tank.y, 1);
        assertEquals(90, Math.toDegrees(tank.h), 2);
        assertEquals(1, instant);
        assertEquals(2, starts);
        assertEquals(2, ends);
        standsStill();
    }

    @Test
    public void aLoopThatHangsInTheTurnStillRunsEachMarkerOnce() {
        start("Bent");
        driveIntoTheTurn();
        // no update for longer than the rest of the turn; the sides keep their last speed
        for (int i = 0; i < 30; i++) {
            clock.t += DT;
            tank.step(DT);
        }
        while (KineticAuto.isRunning() && KineticAuto.elapsedS() < 10) loop();
        assertEquals(1, instant);
        assertEquals(2, starts);
        assertEquals(2, ends);
        standsStill();
    }

    @Test
    public void stopInTheTurnStopsTheSidesAndTheMarkers() {
        start("Bent");
        driveIntoTheTurn();
        KineticAuto.stop();
        assertFalse(KineticAuto.isRunning());
        standsStill();
        assertEquals("the marker at the corner never came", 0, instant);
        assertEquals(1, starts);
        assertEquals(1, ends);
    }

    @Test
    public void aGroupThatEndsInTheTurnCancelsTheDrive() {
        start("Cut");
        driveIntoTheTurn();
        while (!KineticAuto.currentPath().isEmpty()) loop();
        assertTrue("the wait after it still runs", KineticAuto.isRunning());
        assertTrue(KineticAuto.elapsedS() < AT_CORNER_S + TURN_S);
        standsStill();
        assertEquals(0, instant);
        assertEquals(1, starts);
        assertEquals(1, ends);
    }
}
