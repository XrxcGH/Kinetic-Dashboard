package com.kinetic.adapt;

import com.kinetic.adapt.fakes.dash.TelemetryPacket;
import com.kinetic.core.KineticCore;
import org.junit.After;
import org.junit.Assume;
import org.junit.Before;
import org.junit.Test;

import java.lang.management.ManagementFactory;
import java.lang.management.ThreadMXBean;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * Competition mode and the FTC Dashboard overlay mirror (INTEROP-SPEC §4.3, item 10 C12): every overload publishes
 * nothing, converts nothing, and allocates nothing per call.
 */
public class KineticOverlayCompetitionTest {
    @Before
    public void setUp() {
        KineticAdapters.resetForTests();
    }

    @After
    public void tearDown() {
        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, false);
    }

    private static TelemetryPacket packet() {
        TelemetryPacket p = new TelemetryPacket();
        p.put("speed", 2.5);
        p.addLine("ready");
        p.fieldOverlay().strokeCircle(1, 2, 3).setStroke("#ff0000").strokePolyline(new double[]{0, 1}, new double[]{1, 0});
        return p;
    }

    @Test
    public void competitionModePublishesAndConvertsNothing() {
        TelemetryPacket p = packet();
        int conv = KineticAdapters.overlayConversions;
        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, true);
        KineticAdapters.ftcDashboardPacket(p);
        KineticAdapters.ftcDashboardPacket(p, "OvComp");
        KineticAdapters.ftcDashboardPacket(p, "OvComp", "pedro");
        assertEquals(conv, KineticAdapters.overlayConversions);
        assertNull(KineticCore.get().topics().get("Field/OvComp/Overlay"));
        assertNull(KineticCore.get().topics().get("OvComp/speed"));
    }

    @Test
    public void competitionModeAllocatesNothingPerCall() {
        ThreadMXBean b = ManagementFactory.getThreadMXBean();
        Assume.assumeTrue("per-thread allocation counter unavailable", b instanceof com.sun.management.ThreadMXBean);
        com.sun.management.ThreadMXBean bean = (com.sun.management.ThreadMXBean) b;
        Assume.assumeTrue("per-thread allocation counter unavailable", bean.isThreadAllocatedMemorySupported());
        if (!bean.isThreadAllocatedMemoryEnabled()) bean.setThreadAllocatedMemoryEnabled(true);

        TelemetryPacket p = packet();
        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, true);
        long id = Thread.currentThread().getId();
        for (int i = 0; i < 20000; i++) KineticAdapters.ftcDashboardPacket(p, "OvCompAlloc", "ftc");
        long b0 = bean.getThreadAllocatedBytes(id);
        long overhead = bean.getThreadAllocatedBytes(id) - b0;
        long used = Long.MAX_VALUE;
        for (int run = 0; run < 3 && used >= 1024; run++) {
            long before = bean.getThreadAllocatedBytes(id);
            for (int i = 0; i < 100000; i++) KineticAdapters.ftcDashboardPacket(p, "OvCompAlloc", "ftc");
            used = Math.min(used, bean.getThreadAllocatedBytes(id) - before - overhead);
        }
        assertTrue("100 000 calls in competition mode allocated " + used + " bytes", used < 1024);
    }
}
