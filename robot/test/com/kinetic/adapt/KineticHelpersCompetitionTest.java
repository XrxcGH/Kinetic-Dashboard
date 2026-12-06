package com.kinetic.adapt;

import com.kinetic.FieldDraw;
import com.kinetic.Kinetic;
import com.kinetic.adapt.fakes.dash.TelemetryPacket;
import com.kinetic.core.KineticCore;
import org.junit.After;
import org.junit.Assume;
import org.junit.Before;
import org.junit.Test;

import java.lang.management.ManagementFactory;
import java.lang.management.ThreadMXBean;

import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * Competition mode and the Road Runner and Pedro helpers and FieldDraw parity (INTEROP-SPEC §4.4, item 10 C12):
 * {@code roadRunnerPacket} (both overloads), the Pedro target pose, and the new FieldDraw operations publish nothing
 * and allocate nothing per call.
 */
public class KineticHelpersCompetitionTest {
    @Before
    public void setUp() {
        KineticAdapters.resetForTests();
    }

    @After
    public void tearDown() {
        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, false);
    }

    private static TelemetryPacket rrPacket() {
        TelemetryPacket p = new TelemetryPacket(false);
        p.put("x", 1);
        p.put("y", 2);
        p.put("heading (deg)", 90);
        p.put("xError", 3);
        p.put("yError", 4);
        p.put("headingError (deg)", 5);
        return p;
    }

    private static com.sun.management.ThreadMXBean allocationBean() {
        ThreadMXBean b = ManagementFactory.getThreadMXBean();
        Assume.assumeTrue("per-thread allocation counter unavailable", b instanceof com.sun.management.ThreadMXBean);
        com.sun.management.ThreadMXBean bean = (com.sun.management.ThreadMXBean) b;
        Assume.assumeTrue("per-thread allocation counter unavailable", bean.isThreadAllocatedMemorySupported());
        if (!bean.isThreadAllocatedMemoryEnabled()) bean.setThreadAllocatedMemoryEnabled(true);
        return bean;
    }

    /** Bytes {@code calls} runs of {@code r} allocate on this thread (the best of three, after a warm-up). */
    private static long allocated(com.sun.management.ThreadMXBean bean, Runnable r, int calls) {
        long id = Thread.currentThread().getId();
        for (int i = 0; i < 20000; i++) r.run();
        long b0 = bean.getThreadAllocatedBytes(id);
        long overhead = bean.getThreadAllocatedBytes(id) - b0;
        long used = Long.MAX_VALUE;
        for (int run = 0; run < 3 && used >= 1024; run++) {
            long before = bean.getThreadAllocatedBytes(id);
            for (int i = 0; i < calls; i++) r.run();
            used = Math.min(used, bean.getThreadAllocatedBytes(id) - before - overhead);
        }
        return used;
    }

    @Test
    public void competitionModePublishesNothing() {
        TelemetryPacket p = rrPacket();
        com.kinetic.adapt.fakes.pedrotarget.Follower3 f = new com.kinetic.adapt.fakes.pedrotarget.Follower3();
        f.path = new Object();
        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, true);
        KineticAdapters.roadRunnerPacket(p);
        KineticAdapters.roadRunnerPacket(p, "HcRr");
        KineticAdapters.pedro(f, "HcPedro", null);
        Kinetic.field("HcDraw", "ftc").width(2).circle(0, 0, 1, "red", "blue").rect(0, 0, 1, 1, "red", null)
                .line(new double[]{0, 0, 1, 1}, "red", 2, true).text(0, 0, "t", "red", 12).send();
        assertNull(KineticCore.get().topics().get("Field/Dash/Pose"));
        assertNull(KineticCore.get().topics().get("Field/HcRr/Pose"));
        assertNull(KineticCore.get().topics().get("HcRr/Error"));
        assertNull(KineticCore.get().topics().get("Field/HcRr/Target"));
        assertNull(KineticCore.get().topics().get("Field/HcPedroTarget"));
        assertNull(KineticCore.get().topics().get("Field/HcDraw"));
    }

    @Test
    public void competitionModeAllocatesNothingPerCall() {
        com.sun.management.ThreadMXBean bean = allocationBean();
        final TelemetryPacket p = rrPacket();
        final com.kinetic.adapt.fakes.pedrotarget.Follower3 f = new com.kinetic.adapt.fakes.pedrotarget.Follower3();
        f.path = new Object();
        final double[] pts = {0, 0, 1, 1};
        final FieldDraw d = Kinetic.field("HcAlloc", "ftc");
        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, true);
        long used = allocated(bean, new Runnable() {
            @Override
            public void run() {
                KineticAdapters.roadRunnerPacket(p);
                KineticAdapters.roadRunnerPacket(p, "HcAlloc");
                KineticAdapters.pedro(f, "HcAllocPedro", null);
                d.width(2).circle(0, 0, 1, "red", "blue").rect(0, 0, 1, 1, "red", "blue").line(pts, "red", 2, true)
                        .text(0, 0, "t", "red", 12);
                d.send();
            }
        }, 100000);
        assertTrue("100 000 calls in competition mode allocated " + used + " bytes", used < 1024);
    }
}
