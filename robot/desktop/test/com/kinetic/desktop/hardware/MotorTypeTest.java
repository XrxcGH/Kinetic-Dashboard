package com.kinetic.desktop.hardware;

import com.kinetic.desktop.DeviceTags;
import com.qualcomm.hardware.motors.GoBILDA5201Series;
import com.qualcomm.hardware.motors.GoBILDA5202Series;
import com.qualcomm.hardware.motors.Matrix12vMotor;
import com.qualcomm.hardware.motors.NeveRest20Gearmotor;
import com.qualcomm.hardware.motors.NeveRest3_7GearmotorV1;
import com.qualcomm.hardware.motors.NeveRest40Gearmotor;
import com.qualcomm.hardware.motors.NeveRest60Gearmotor;
import com.qualcomm.hardware.motors.RevRobotics20HdHexMotor;
import com.qualcomm.hardware.motors.RevRobotics40HdHexMotor;
import com.qualcomm.hardware.motors.RevRoboticsCoreHexMotor;
import com.qualcomm.hardware.motors.RevRoboticsUltraPlanetaryHdHexMotor;
import com.qualcomm.hardware.motors.StudicaMaverickMotor;
import com.qualcomm.hardware.motors.TetrixMotor;
import com.qualcomm.robotcore.hardware.configuration.ExpansionHubMotorControllerParamsState;
import com.qualcomm.robotcore.hardware.configuration.UnspecifiedMotor;
import com.qualcomm.robotcore.hardware.configuration.annotations.DeviceProperties;
import com.qualcomm.robotcore.hardware.configuration.annotations.MotorType;
import com.qualcomm.robotcore.hardware.configuration.typecontainers.MotorConfigurationType;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/**
 * SimHardwareBuilder.motorType builds each motor type the way FIRST's ConfigurationTypeManager does: the same ticks,
 * gearing, RPM, orientation, distributor, and hub PIDF defaults as the type FIRST registered for the tag (the Core Hex
 * Motor's PIDF comes from the old annotations), and the distributor found up the inheritance.
 */
public class MotorTypeTest {
    private static final Class<?>[] FIRST_MOTORS = {
            GoBILDA5201Series.class, GoBILDA5202Series.class, Matrix12vMotor.class, NeveRest20Gearmotor.class,
            NeveRest3_7GearmotorV1.class, NeveRest40Gearmotor.class, NeveRest60Gearmotor.class,
            RevRobotics20HdHexMotor.class, RevRobotics40HdHexMotor.class, RevRoboticsCoreHexMotor.class,
            RevRoboticsUltraPlanetaryHdHexMotor.class, StudicaMaverickMotor.class, TetrixMotor.class,
            UnspecifiedMotor.class,
    };

    /** A team's motor type that adds its own gearing to a FIRST motor; its distributor is the Core Hex's. */
    @MotorType(ticksPerRev = 288, gearing = 72, maxRPM = 125)
    @DeviceProperties(xmlTag = "KineticTestGearmotor", name = "Test gearmotor")
    public interface TestGearmotor extends RevRoboticsCoreHexMotor {
    }

    @Test public void everyFirstMotorMatchesTheTypeFirstRegistered() {
        for (Class<?> c : FIRST_MOTORS) {
            MotorConfigurationType mine = SimHardwareBuilder.motorType(c);
            Object registered = DeviceTags.forTag(mine.getXmlTag());
            assertNotNull(c.getSimpleName() + ": FIRST has no type for " + mine.getXmlTag(), registered);
            MotorConfigurationType real = (MotorConfigurationType) registered;
            String who = c.getSimpleName();
            assertEquals(who, real.getName(), mine.getName());
            assertEquals(who, real.getTicksPerRev(), mine.getTicksPerRev(), 0);
            assertEquals(who, real.getGearing(), mine.getGearing(), 0);
            assertEquals(who, real.getMaxRPM(), mine.getMaxRPM(), 0);
            assertEquals(who, real.getAchieveableMaxRPMFraction(), mine.getAchieveableMaxRPMFraction(), 0);
            assertEquals(who, real.getOrientation(), mine.getOrientation());
            assertEquals(who, real.getDistributorInfo().getDistributor(), mine.getDistributorInfo().getDistributor());
            assertEquals(who, real.getDistributorInfo().getModel(), mine.getDistributorInfo().getModel());
            assertEquals(who, real.hasExpansionHubVelocityParams(), mine.hasExpansionHubVelocityParams());
            assertEquals(who, real.hasExpansionHubPositionParams(), mine.hasExpansionHubPositionParams());
            samePidf(who + " velocity", real.getHubVelocityParams(), mine.getHubVelocityParams());
            samePidf(who + " position", real.getHubPositionParams(), mine.getHubPositionParams());
        }
    }

    @Test public void theCoreHexMotorGetsItsPidfFromTheOldAnnotations() {
        MotorConfigurationType core = SimHardwareBuilder.motorType(RevRoboticsCoreHexMotor.class);
        assertTrue(core.hasExpansionHubVelocityParams());
        assertTrue(core.hasExpansionHubPositionParams());
    }

    @Test public void theDistributorIsFoundUpTheInheritance() {
        MotorConfigurationType mine = SimHardwareBuilder.motorType(TestGearmotor.class);
        MotorConfigurationType parent = SimHardwareBuilder.motorType(RevRoboticsCoreHexMotor.class);
        assertEquals("KineticTestGearmotor", mine.getXmlTag());
        assertEquals(288, mine.getTicksPerRev(), 0);
        assertEquals(72, mine.getGearing(), 0);
        assertTrue(parent.getDistributorInfo().getDistributor().length() > 0);
        assertEquals(parent.getDistributorInfo().getDistributor(), mine.getDistributorInfo().getDistributor());
        // FIRST asks the motor class itself for the PIDF annotations, and an interface inherits none
        assertEquals(false, mine.hasExpansionHubVelocityParams());
    }

    private static void samePidf(String who, ExpansionHubMotorControllerParamsState a, ExpansionHubMotorControllerParamsState b) {
        assertEquals(who, a.p, b.p, 0);
        assertEquals(who, a.i, b.i, 0);
        assertEquals(who, a.d, b.d, 0);
        assertEquals(who, a.f, b.f, 0);
        assertEquals(who, a.mode, b.mode);
    }
}
