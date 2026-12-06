package com.kinetic.adapt;

import com.kinetic.adapt.fakes.ftclib.MotorEx;
import com.kinetic.adapt.fakes.ftclib.Odometry;
import com.kinetic.adapt.fakes.ftclib.PIDFController;
import com.kinetic.adapt.fakes.ftclib.ProfiledPIDController;
import com.kinetic.adapt.fakes.ftclib.SdkMotor;
import com.kinetic.core.KineticCore;
import com.kinetic.core.TopicStore;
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
 * Competition mode and {@code KineticFtcLib} (INTEROP-SPEC §4.7, item 10 S10): {@code ftclibMotor},
 * {@code pidController}, and {@code ftclib} publish nothing, write no gain, and allocate nothing per call.
 */
public class KineticFtcLibCompetitionTest {
    @Before
    public void setUp() {
        KineticAdapters.resetForTests();
        KineticFtcLib.resetForTests();
    }

    @After
    public void tearDown() {
        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, false);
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
        MotorEx m = new MotorEx(new SdkMotor(0.5, 10, 20));
        PIDFController c = new PIDFController(0.1, 0, 0, 0);
        ProfiledPIDController p = new ProfiledPIDController(0.1, 0, 0);
        Odometry o = new Odometry();
        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, true);
        KineticFtcLib.ftclibMotor("FcMotor", m);
        KineticFtcLib.pidController("FcPid", c);
        KineticFtcLib.pidController("FcProf", p);
        KineticFtcLib.ftclib(o, "FcPose", "in");
        TopicStore s = KineticCore.get().topics();
        assertNull(s.get("FcMotor/power"));
        assertNull(s.get("FcMotor/kP"));
        assertNull(s.get("FcPid/Setpoint"));
        assertNull(s.get("FcPid/kP"));
        assertNull(s.get("FcProf/Goal"));
        assertNull(s.get("Field/FcPose"));
        assertEquals(0, c.setCalls);
        assertEquals(0, c.coefficientCalls);
        assertEquals(0, o.updateCalls);
    }

    @Test
    public void competitionModeAllocatesNothingPerCall() {
        com.sun.management.ThreadMXBean bean = allocationBean();
        final MotorEx m = new MotorEx(new SdkMotor(0.5, 10, 20));
        final PIDFController c = new PIDFController(0.1, 0, 0, 0);
        final ProfiledPIDController p = new ProfiledPIDController(0.1, 0, 0);
        final Odometry o = new Odometry();
        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, true);
        long used = allocated(bean, new Runnable() {
            @Override
            public void run() {
                KineticFtcLib.ftclibMotor("FcAllocMotor", m);
                KineticFtcLib.pidController("FcAllocPid", c);
                KineticFtcLib.pidController("FcAllocProf", p);
                KineticFtcLib.ftclib(o, "FcAllocPose", "m");
            }
        }, 100000);
        assertTrue("100 000 calls in competition mode allocated " + used + " bytes", used < 1024);
    }
}
