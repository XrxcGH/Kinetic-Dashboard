// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.interop;

import com.kinetic.KineticRoles;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;
import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNotSame;
import static org.junit.Assert.assertTrue;

/**
 * The scheduler demo part publishes {@code Commands/Running} and {@code Commands/Event} through the real
 * {@code KineticFtcLib.commandScheduler}: starts, finishes, and an interrupt show as events, the running list follows
 * the cycle, and after the scheduler is reset the new instance is noticed and its commands show too.
 */
public class DemoSchedulerTest {
    private static Topic topic(String name) {
        Topic t = KineticCore.get().topics().get(name);
        assertNotNull(name, t);
        return t;
    }

    private static List<String> running() {
        return Arrays.asList((String[]) topic("Commands/Running").value());
    }

    @Test
    public void commandsRunAndEventsPublishAcrossAReset() {
        DemoScheduler.start();
        List<String> events = new ArrayList<String>();
        Set<String> runningSeen = new LinkedHashSet<String>();
        String last = null;
        DemoScheduler.CommandScheduler first = null, later = null;
        double step = 0.02;
        for (int i = 0; i * step < DemoScheduler.CYCLE_S * DemoScheduler.RUNS_PER_RESET + 4; i++) {
            double t = i * step;
            DemoScheduler.loop(t);
            if (first == null) first = DemoScheduler.CommandScheduler.getInstance();
            later = DemoScheduler.CommandScheduler.getInstance();
            Topic e = KineticCore.get().topics().get("Commands/Event");
            String ev = e == null ? null : (String) e.value();
            if (ev != null && !ev.equals(last)) events.add(ev);
            last = ev;
            runningSeen.add(String.join(",", running()));
            if (i == 50) assertEquals("at 1 s", Arrays.asList("Drive", "Intake"), running());
            if (i == 275) assertEquals("at 5.5 s", Arrays.asList("Drive", "Score"), running());
            if (i == 350) assertEquals("at 7 s", Arrays.asList("Drive"), running());
        }
        assertEquals(KineticRoles.COMMANDS_RUNNING, topic("Commands/Running").meta().get(KineticRoles.META_ROLE));
        assertEquals(KineticRoles.COMMAND_EVENT, topic("Commands/Event").meta().get(KineticRoles.META_ROLE));
        for (String want : new String[]{"start Intake", "finish Intake", "start SpinUp", "finish SpinUp", "start Score",
                "interrupt Score", "start Park", "finish Park"}) {
            assertTrue(want + " in " + events, events.contains(want));
        }
        assertNotSame("the scheduler was reset and a new one made", first, later);
        // after the reset, the new instance's commands still show
        int reset = events.lastIndexOf("interrupt Drive");
        assertTrue("the reset interrupts Drive: " + events, reset >= 0);
        assertTrue("events continue on the new scheduler: " + events,
                events.subList(reset, events.size()).contains("finish Intake"));
        assertTrue("events continue on the new scheduler: " + events,
                events.subList(reset, events.size()).contains("start SpinUp"));
        assertEquals("commands started before the hooks show at their next execute", Arrays.asList("Drive", "SpinUp"),
                running());
        assertTrue(runningSeen.toString(), runningSeen.contains("Drive,SpinUp"));
    }
}
