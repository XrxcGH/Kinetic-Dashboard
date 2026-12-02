package com.kinetic;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

public class KineticUnitsTest {
    @Test
    public void constantsAndHelpers() {
        assertEquals(1 / 0.0254, Kinetic.Units.IN_PER_M, 1e-12);
        assertEquals(Kinetic.Units.IN_PER_M / 100, Kinetic.Units.IN_PER_CM, 1e-15);
        assertEquals(Kinetic.Units.IN_PER_M / 1000, Kinetic.Units.IN_PER_MM, 1e-15);
        assertEquals(12.0, Kinetic.Units.IN_PER_FT, 0);
        assertEquals(39.37007874015748, Kinetic.Units.metersToInches(1), 1e-12);
        assertEquals(1.0, Kinetic.Units.millimetersToInches(25.4), 1e-12);
        assertEquals(0.0254, Kinetic.Units.inchesToMeters(1), 1e-15);
        assertEquals(Math.PI, Kinetic.Units.degreesToRadians(180), 0);
        assertEquals(180.0, Kinetic.Units.radiansToDegrees(Math.PI), 0);
    }

    @Test
    public void wrapRadians() {
        assertEquals(Math.PI, Kinetic.Units.wrapRadians(Math.PI), 1e-12);
        assertEquals(Math.PI, Kinetic.Units.wrapRadians(-Math.PI), 1e-12);
        assertEquals(-Math.PI / 2, Kinetic.Units.wrapRadians(3 * Math.PI / 2), 1e-12);
        assertEquals(0.5, Kinetic.Units.wrapRadians(0.5 + 4 * Math.PI), 1e-12);
        assertTrue(Double.isNaN(Kinetic.Units.wrapRadians(Double.POSITIVE_INFINITY)));
    }

    @Test
    public void builderConversions() {
        KineticTestSupport.reset();
        Kinetic.odometry("UnitsMm").inMillimeters().pose(25.4, 254, 0).send();
        double[] p = (double[]) KineticTestSupport.value("Field/UnitsMm");
        assertEquals(1.0, p[0], 1e-12);
        assertEquals(10.0, p[1], 1e-12);
        Kinetic.odometry("UnitsCm").inCentimeters().pose(2.54, 0, 0).send();
        assertEquals(1.0, ((double[]) KineticTestSupport.value("Field/UnitsCm"))[0], 1e-12);
        Kinetic.odometry("UnitsFt").inFeet().radians().pose(1, 0, 1).send();
        assertEquals(12.0, ((double[]) KineticTestSupport.value("Field/UnitsFt"))[0], 0);
        assertEquals(1.0, ((double[]) KineticTestSupport.value("Field/UnitsFt"))[2], 0);
        Kinetic.vision("UnitsCam").inMillimeters().tag(1, 254, 0, 0).send();
        assertEquals(10.0, (Double) KineticTestSupport.value("UnitsCam/rangeIn"), 1e-12);
        Kinetic.vision("UnitsCam").inInches().tag(1, 7, 0, 0).send();
        assertEquals(7.0, (Double) KineticTestSupport.value("UnitsCam/rangeIn"), 0);
    }
}
