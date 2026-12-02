package com.kinetic.auto;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertSame;

public class KineticFramesTest {
    private static final double S = 141.348;

    @Test
    public void wrapDegIsHalfOpen() {
        assertEquals(180, KineticAutoMath.wrapDeg(180), 0);
        assertEquals(180, KineticAutoMath.wrapDeg(-180), 0);
        assertEquals(-170, KineticAutoMath.wrapDeg(190), 1e-12);
        assertEquals(10, KineticAutoMath.wrapDeg(730), 1e-12);
        assertEquals(-20, KineticAutoMath.shortestDeltaDeg(170, 150), 1e-12);
        assertEquals(20, KineticAutoMath.shortestDeltaDeg(170, -170), 1e-12);
    }

    @Test
    public void ftcConventionMatchesTheFieldWidget() {
        // FTC (x, y) = (S/2 − pedroY, pedroX − S/2); heading = pedro + 90
        double[] p = KineticFrames.toPedro("ftc", S, 10, 20);
        assertEquals(20 + S / 2, p[0], 1e-12);
        assertEquals(S / 2 - 10, p[1], 1e-12);
        double[] f = KineticFrames.fromPedro("ftc", S, p[0], p[1]);
        assertEquals(10, f[0], 1e-12);
        assertEquals(20, f[1], 1e-12);
        assertEquals(-90, KineticFrames.rotationToPedro("ftc", 0), 0);
        assertEquals(90, KineticFrames.rotationFromPedro("ftc", 0), 0);
        assertEquals(180, KineticFrames.rotationFromPedro("ftc", 90), 0);
        double[] same = KineticFrames.convertPoint("pedro", "pedro", S, 3, 4);
        assertEquals(3, same[0], 0);
        assertEquals(45, KineticFrames.convertRotation("pedro", "pedro", 45), 0);
        assertEquals(135, KineticFrames.convertRotation("pedro", "ftc", 45), 0);
    }

    @Test
    public void flipsAreDefinedInPedro() {
        double[] m = KineticFrames.flipPoint("mirrorX", "pedro", S, 20, 30);
        assertEquals(S - 20, m[0], 1e-12);
        assertEquals(30, m[1], 0);
        assertEquals(180, KineticFrames.flipPedroRotation("mirrorX", 0), 0);
        assertEquals(135, KineticFrames.flipPedroRotation("mirrorX", 45), 0);
        assertEquals(-45, KineticFrames.flipPedroRotation("mirrorY", 45), 0);
        assertEquals(-135, KineticFrames.flipPedroRotation("rotate180", 45), 0);
        // the same physical flip in the ftc frame
        String[] flips = {"mirrorX", "mirrorY", "rotate180"};
        for (String flip : flips) {
            double[] ftc = KineticFrames.fromPedro("ftc", S, 20, 30);
            double[] flippedFtc = KineticFrames.flipPoint(flip, "ftc", S, ftc[0], ftc[1]);
            double[] back = KineticFrames.toPedro("ftc", S, flippedFtc[0], flippedFtc[1]);
            double[] direct = KineticFrames.flipPoint(flip, "pedro", S, 20, 30);
            assertEquals(flip, direct[0], back[0], 1e-9);
            assertEquals(flip, direct[1], back[1], 1e-9);
            double r = KineticFrames.flipRotation(flip, "ftc", KineticFrames.rotationFromPedro("ftc", 30));
            assertEquals(flip, KineticFrames.flipPedroRotation(flip, 30), KineticFrames.rotationToPedro("ftc", r), 1e-9);
            // twice = identity
            double[] twice = KineticFrames.flipPoint(flip, "ftc", S, flippedFtc[0], flippedFtc[1]);
            assertEquals(ftc[0], twice[0], 1e-9);
            assertEquals(ftc[1], twice[1], 1e-9);
        }
    }

    @Test
    public void flippedPathMirrorsEverything() throws Exception {
        KineticProject p = KineticModelTest.project();
        KineticPath path = KineticModelTest.path("point-towards");
        KineticPath f = path.flipped(p);
        assertEquals(S - path.waypoints.get(1).ax, f.waypoints.get(1).ax, 1e-12);
        assertEquals(S - path.waypoints.get(1).next[0], f.waypoints.get(1).next[0], 1e-12);
        assertEquals(S - 70.674, f.pointTowardsZones.get(0).x, 1e-12);
        assertEquals(KineticAutoMath.wrapDeg(180 - path.endRotationDeg), f.endRotationDeg, 1e-12);
        assertSame(path, path.flipped(p.withAllianceFlip("none")));
        assertSame(path, path.forAlliance(p, "red"));
    }
}
