package com.kinetic.desktop.physics;

import com.kinetic.sim.physics.ArmPlant;
import com.kinetic.sim.physics.FlywheelLoad;

import org.junit.Before;
import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/** The Java reader of kinetic-sim.json and what binding does with each part of it. */
public class SimFileTest {
    @Before
    public void needsAndroidShims() {
        com.kinetic.desktop.AndroidShims.assume(getClass());
    }

    @Test
    public void readsTheFixture() {
        SimFile f = SimFile.parse(PhysicsBench.fixture());
        assertEquals(13, f.openCircuitVolts, 1e-12);
        assertEquals(0.03, f.internalOhms, 1e-12);
        assertEquals("rev-hd-hex-up-20", f.motors().get("liftLeft").catalogId);
        assertEquals(2, f.mechanisms().size());
        SimFile.Mechanism lift = f.mechanisms().get(0);
        assertEquals("elevator", lift.plant);
        assertEquals(30, lift.travelIn, 0);
        assertEquals("liftDown", lift.limitSwitches.get(0).device);
        SimFile.Mechanism turret = f.mechanisms().get(1);
        assertEquals("turret", turret.encoder); // null in the file: the first motor
        assertEquals(-90, turret.minDeg, 0);
        assertTrue(f.servos().get("intake").continuous);
        assertTrue(f.drivetrainMotors().isEmpty());
    }

    @Test
    public void refusesWhatItCannotUse() {
        String good = PhysicsBench.fixture();
        refuse(good.replace("\"kinetic-sim\"", "\"other\""), "not a kinetic-sim.json");
        refuse(good.replace("\"version\": 1", "\"version\": 2"), "newer Kinetic");
        refuse(good.replace("\"travelIn\": 30", "\"travelIn\": -1"), "mechanisms.0.travelIn");
        refuse(good.replace("\"motors\": [\"turret\"]", "\"motors\": [\"liftLeft\"]"), "only one of them");
        refuse(good.replace("{ \"catalogId\": \"gobilda-5203-60\", \"custom\": null }", "{ \"catalogId\": null, \"custom\": null }"),
                "Choose the motor model of \"turret\"");
        refuse(good.replace("{ \"catalogId\": \"gobilda-5203-60\", \"custom\": null }", "{ \"catalogId\": null, \"custom\":"
                + " { \"freeRpm\": 300, \"stallTorqueNm\": 2, \"stallCurrentA\": 9, \"freeCurrentA\": 9, \"encoderCountsPerRev\": 28 } }"),
                "motors.turret.custom.freeCurrentA must be less than stallCurrentA");
        refuse("[1]", "not a JSON object");
        refuse("{", "not valid JSON");
    }

    private static void refuse(String json, String why) {
        try {
            SimFile.parse(json);
            fail("accepted: " + why);
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage(), e.getMessage().contains(why));
        }
    }

    @Test
    public void drivetrainMotorsAreCollectedAndLeftToTheDrivetrainStep() {
        String json = PhysicsBench.fixture().replace("\"drivetrain\": null", "\"drivetrain\": {\"type\": \"tank\", \"motors\":"
                + " {\"left\": [\"spare\"], \"right\": [\"extra\"]}, \"wheelDiameterIn\": 4, \"gearRatio\": 1, \"trackWidthIn\":"
                + " 14, \"wheelbaseIn\": 12, \"strafeEfficiency\": 1}");
        SimFile f = SimFile.parse(json);
        assertTrue(f.drivetrainMotors().contains("spare"));
        assertTrue(f.drivetrainMotors().contains("extra"));
        PhysicsBench b = new PhysicsBench(json);
        assertEquals(null, b.physics.motor("spare").mechanism());
    }

    @Test
    public void bindingWarnsInPlainLanguageAndPicksTheClosestCatalogMotor() {
        PhysicsBench b = new PhysicsBench();
        boolean extra = false;
        for (String w : b.physics.warnings()) if (w.contains("\"extra\"") && w.contains("closest")) extra = true;
        assertTrue(b.physics.warnings().toString(), extra);
        // a mechanism driven by a continuous rotation servo says so (the schema allows it; the binding does not drive it yet)
        PhysicsBench cr = new PhysicsBench(PhysicsBench.fixture().replace("\"motors\": [\"turret\"]", "\"motors\": [\"intake\"]"));
        assertTrue(cr.physics.warnings().toString(), cr.physics.warnings().toString().contains("continuous rotation servo \"intake\""));
        // FIRST's 60 rpm goBILDA type matches the catalog's 60 rpm row
        assertEquals("gobilda-5203-60", SimPhysics.closestTo(
                com.kinetic.desktop.hardware.SimHardwareBuilder.motorType(com.qualcomm.hardware.motors.GoBILDA5202Series.class),
                PhysicsBench.catalog()).id);
    }

    @Test
    public void everyPlantKindBinds() {
        String json = PhysicsBench.fixture().replace("\"plant\": \"simple\"", "\"plant\": \"arm\"")
                .replace("\"moiLbIn2\": 20,", "\"movingMassLb\": 2, \"comIn\": 8,");
        PhysicsBench arm = new PhysicsBench(json);
        assertTrue(arm.physics.mechanism("Turret") instanceof ArmPlant);
        // the arm starts level and FORWARD power raises it against gravity
        arm.motor("turret").setPower(1);
        arm.run(0.5, null);
        assertTrue(((ArmPlant) arm.physics.mechanism("Turret")).angleDeg() > 1);

        String fly = PhysicsBench.fixture().replace("\"plant\": \"simple\"", "\"plant\": \"flywheel\"")
                .replace("\"minDeg\": -90,", "").replace("\"maxDeg\": 90,", "").replace("\"startDeg\": 0,", "");
        PhysicsBench f = new PhysicsBench(fly);
        assertTrue(f.physics.mechanism("Turret") instanceof FlywheelLoad.Plant);
        assertFalse(f.physics.warnings().toString().contains("cannot be simulated"));
    }
    @Test
    public void aReversedMechanismMotorIsMountedMirrored() {
        String mirrored = PhysicsBench.fixture().replace("\"turret\": { \"catalogId\": \"gobilda-5203-60\", \"custom\": null }",
                "\"turret\": { \"catalogId\": \"gobilda-5203-60\", \"custom\": null, \"reversed\": true }");
        assertTrue(SimFile.parse(mirrored).motors().get("turret").reversed);
        assertFalse(SimFile.parse(PhysicsBench.fixture()).motors().get("turret").reversed);
        // FORWARD turns a mirrored turret its negative way; code that sets REVERSE (as on the robot) turns it positive
        PhysicsBench b = new PhysicsBench(mirrored);
        com.kinetic.sim.physics.SimpleMotorPlant turret = b.physics.mechanism("Turret");
        b.motor("turret").setPower(0.5);
        b.run(0.2, null);
        assertTrue("FORWARD: " + turret.position(), turret.position() < 0);
        b.motor("turret").setDirection(com.qualcomm.robotcore.hardware.DcMotorSimple.Direction.REVERSE);
        b.motor("turret").setPower(0.5);
        b.run(0.6, null);
        assertTrue("REVERSE: " + turret.position(), turret.position() > 0);

        refuse(PhysicsBench.fixture().replace("\"spare\": { \"catalogId\": \"rev-hd-hex-up-20\", \"custom\": null }",
                "\"spare\": { \"catalogId\": \"rev-hd-hex-up-20\", \"custom\": null, \"reversed\": true }"),
                "motors.spare.reversed is for a mechanism's motors");
        refuse(mirrored.replace("\"reversed\": true", "\"reversed\": \"yes\""), "motors.turret.reversed must be true or false");
    }
}
