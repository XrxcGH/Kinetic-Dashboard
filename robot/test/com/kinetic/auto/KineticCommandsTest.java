package com.kinetic.auto;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotSame;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

/** Scheduler semantics of KineticCommands (WPILib rules), named commands, and interruption (AUTO-DESIGN.md 3.3). */
public class KineticCommandsTest {
    /** A fake clock the tests move by hand. */
    static final class FakeClock implements KineticClock {
        double t;

        @Override
        public double nowS() {
            return t;
        }
    }

    /** Records every call; finishes after {@code runs} executes (−1 = never). */
    static final class Probe implements KineticCommand {
        final String name;
        final List<String> log;
        final int runs;
        int executes;

        Probe(String name, List<String> log, int runs) {
            this.name = name;
            this.log = log;
            this.runs = runs;
        }

        @Override
        public void initialize() {
            executes = 0;
            log.add(name + ".init");
        }

        @Override
        public void execute() {
            executes++;
            log.add(name + ".exec");
        }

        @Override
        public boolean isFinished() {
            return runs >= 0 && executes >= runs;
        }

        @Override
        public void end(boolean interrupted) {
            log.add(name + (interrupted ? ".interrupted" : ".end"));
        }
    }

    final List<String> log = new ArrayList<String>();
    final List<String> warnings = new ArrayList<String>();
    final FakeClock clock = new FakeClock();

    @Before
    public void setUp() {
        KineticNamedCommands.clear();
        KineticCommands.setClock(clock);
        KineticCommands.warningSink = new KineticCommands.WarningSink() {
            @Override
            public void warn(String message) {
                warnings.add(message);
            }
        };
    }

    @After
    public void tearDown() {
        KineticCommands.setClock(null);
        KineticCommands.warningSink = null;
        KineticNamedCommands.clear();
    }

    /** initialize, then execute + isFinished per loop, then end(false); returns the loops it took. */
    static int runToEnd(KineticCommand c, int maxLoops) {
        c.initialize();
        for (int i = 1; i <= maxLoops; i++) {
            c.execute();
            if (c.isFinished()) {
                c.end(false);
                return i;
            }
        }
        return -1;
    }

    private Probe probe(String name, int runs) {
        return new Probe(name, log, runs);
    }

    private String[] logArray() {
        return log.toArray(new String[0]);
    }

    @Test
    public void sequentialRunsInOrderAndStartsTheNextChildInTheSameLoop() {
        KineticCommand seq = KineticCommands.sequential(probe("a", 2), probe("b", 1), probe("c", 1));
        assertEquals(2, runToEnd(seq, 10));
        assertArrayEquals(new String[]{"a.init", "a.exec", "a.exec", "a.end", "b.init", "b.exec", "b.end", "c.init",
                "c.exec", "c.end"}, logArray());
    }

    @Test
    public void instantChainFinishesInOneLoop() {
        final int[] n = {0};
        Runnable inc = new Runnable() {
            @Override
            public void run() {
                n[0]++;
            }
        };
        KineticCommand seq = KineticCommands.sequential(KineticCommands.instant(inc), KineticCommands.none(),
                KineticCommands.instant(inc));
        assertEquals(1, runToEnd(seq, 5));
        assertEquals(2, n[0]);
    }

    @Test
    public void emptyGroupsEndAtOnce() {
        assertEquals(1, runToEnd(KineticCommands.sequential(), 3));
        assertEquals(1, runToEnd(KineticCommands.parallel(), 3));
        assertEquals(1, runToEnd(KineticCommands.race(), 3));
    }

    @Test
    public void parallelEndsWhenAllEnd() {
        KineticCommand par = KineticCommands.parallel(probe("a", 1), probe("b", 3));
        assertEquals(3, runToEnd(par, 10));
        assertArrayEquals(new String[]{"a.init", "b.init", "a.exec", "a.end", "b.exec", "b.exec", "b.exec", "b.end"},
                logArray());
    }

    @Test
    public void raceEndsWithTheFirstAndInterruptsTheOthers() {
        KineticCommand race = KineticCommands.race(probe("slow", 5), probe("fast", 2), probe("never", -1));
        assertEquals(2, runToEnd(race, 10));
        assertTrue(log.contains("fast.end"));
        assertTrue(log.contains("slow.interrupted"));
        assertTrue(log.contains("never.interrupted"));
        assertFalse(log.contains("slow.end"));
        assertEquals(2, count("slow.exec"));
    }

    @Test
    public void deadlineEndsWithTheFirstChild() {
        KineticCommand d = KineticCommands.deadline(probe("drive", 3), probe("short", 1), probe("spin", -1));
        assertEquals(3, runToEnd(d, 10));
        assertTrue(log.contains("short.end"));
        assertTrue(log.contains("spin.interrupted"));
        assertTrue(log.contains("drive.end"));
        assertEquals(3, count("spin.exec"));
        assertEquals(1, count("short.exec"));
    }

    @Test
    public void deadlineDoesNotWaitForLongerChildren() {
        KineticCommand d = KineticCommands.deadline(probe("drive", 1), probe("long", 10));
        assertEquals(1, runToEnd(d, 10));
        assertTrue(log.contains("long.interrupted"));
    }

    @Test
    public void interruptingASequenceEndsOnlyTheRunningChild() {
        KineticCommand seq = KineticCommands.sequential(probe("a", 1), probe("b", 5), probe("c", 1));
        seq.initialize();
        seq.execute();
        seq.execute();
        assertFalse(seq.isFinished());
        seq.end(true);
        assertTrue(log.contains("b.interrupted"));
        assertFalse(log.contains("c.init"));
        assertEquals(1, count("a.end"));
    }

    @Test
    public void interruptingAParallelInterruptsRunningChildren() {
        KineticCommand par = KineticCommands.parallel(probe("a", 1), probe("b", 5));
        par.initialize();
        par.execute();
        par.end(true);
        assertTrue(log.contains("a.end"));
        assertTrue(log.contains("b.interrupted"));
        assertFalse(log.contains("a.interrupted"));
    }

    @Test
    public void nestedGroups() {
        KineticCommand c = KineticCommands.sequential(
                KineticCommands.parallel(probe("p1", 1), KineticCommands.race(probe("r1", 2), probe("r2", 4))),
                probe("last", 1));
        assertEquals(2, runToEnd(c, 10));
        assertTrue(log.contains("r2.interrupted"));
        assertTrue(log.indexOf("last.init") > log.indexOf("r2.interrupted"));
    }

    @Test
    public void waitSecondsUsesTheClock() {
        KineticCommand w = KineticCommands.waitSeconds(0.5);
        clock.t = 10;
        w.initialize();
        w.execute();
        assertFalse(w.isFinished());
        clock.t = 10.49;
        assertFalse(w.isFinished());
        clock.t = 10.5;
        assertTrue(w.isFinished());
        KineticCommand zero = KineticCommands.waitSeconds(0);
        zero.initialize();
        assertTrue(zero.isFinished());
    }

    @Test
    public void waitUntilRunUntilAndStartEnd() {
        final boolean[] flag = {false};
        final int[] runs = {0};
        KineticCondition cond = new KineticCondition() {
            @Override
            public boolean get() {
                return flag[0];
            }
        };
        KineticCommand wu = KineticCommands.waitUntil(cond);
        wu.initialize();
        wu.execute();
        assertFalse(wu.isFinished());
        flag[0] = true;
        assertTrue(wu.isFinished());

        flag[0] = false;
        KineticCommand ru = KineticCommands.runUntil(new Runnable() {
            @Override
            public void run() {
                runs[0]++;
                if (runs[0] == 3) flag[0] = true;
            }
        }, cond);
        assertEquals(3, runToEnd(ru, 10));

        final List<String> se = new ArrayList<String>();
        KineticCommand s = KineticCommands.startEnd(new Runnable() {
            @Override
            public void run() {
                se.add("start");
            }
        }, new Runnable() {
            @Override
            public void run() {
                se.add("end");
            }
        });
        KineticCommand raced = KineticCommands.race(s, KineticCommands.waitSeconds(1));
        clock.t = 0;
        raced.initialize();
        raced.execute();
        assertFalse(raced.isFinished());
        clock.t = 1;
        raced.execute();
        assertTrue(raced.isFinished());
        raced.end(false);
        assertEquals("[start, end]", se.toString());

        KineticCommand forever = KineticCommands.run(new Runnable() {
            @Override
            public void run() {
            }
        });
        assertEquals(-1, runToEnd(forever, 5));
    }

    @Test
    public void namedCommandsResolveWhenTheyStart() {
        final int[] n = {0};
        KineticCommand byName = KineticCommands.named("score");
        // registered after the command was built
        KineticNamedCommands.register("score", new Runnable() {
            @Override
            public void run() {
                n[0]++;
            }
        });
        assertEquals(1, runToEnd(byName, 3));
        assertEquals(1, runToEnd(byName, 3));
        assertEquals(2, n[0]);
        assertTrue(warnings.isEmpty());
    }

    @Test
    public void unknownNamedCommandIsANoOpWithAWarning() {
        KineticCommand seq = KineticCommands.sequential(KineticCommands.named("doesNotExist"), probe("after", 1));
        assertEquals(1, runToEnd(seq, 3));
        assertTrue(log.contains("after.end"));
        assertEquals(1, warnings.size());
        assertTrue(warnings.get(0).contains("doesNotExist"));
    }

    @Test
    public void factoriesMakeFreshCommandsAndSharedInstancesAreShared() {
        KineticNamedCommands.register("fresh", new KineticCommandFactory() {
            @Override
            public KineticCommand create() {
                return KineticCommands.waitSeconds(1);
            }
        });
        KineticCommand shared = KineticCommands.none();
        KineticNamedCommands.register("shared", shared);
        assertNotSame(KineticNamedCommands.create("fresh"), KineticNamedCommands.create("fresh"));
        assertSame(shared, KineticNamedCommands.create("shared"));
        assertNull(KineticNamedCommands.create("missing"));
        assertTrue(KineticNamedCommands.has("fresh"));
        assertFalse(KineticNamedCommands.has("missing"));
    }

    @Test
    public void namesAreSortedCaseInsensitively() {
        Runnable r = new Runnable() {
            @Override
            public void run() {
            }
        };
        KineticNamedCommands.register("spinUp", r);
        KineticNamedCommands.register("Intake", r);
        KineticNamedCommands.register("score", r);
        assertArrayEquals(new String[]{"Intake", "score", "spinUp"}, KineticNamedCommands.names());
        int v = KineticNamedCommands.version();
        KineticNamedCommands.register("park", r);
        assertTrue(KineticNamedCommands.version() != v);
        KineticNamedCommands.clear();
        assertEquals(0, KineticNamedCommands.names().length);
    }

    @Test
    public void aThrowingChildCountsAsFinishedAndTheAutoContinues() {
        KineticCommand bad = new KineticCommand() {
            @Override
            public void initialize() {
            }

            @Override
            public void execute() {
                throw new IllegalStateException("motor unplugged");
            }

            @Override
            public boolean isFinished() {
                return false;
            }

            @Override
            public void end(boolean interrupted) {
            }
        };
        KineticCommand seq = KineticCommands.sequential(bad, probe("next", 1));
        assertEquals(1, runToEnd(seq, 5));
        assertTrue(log.contains("next.end"));
        assertEquals(1, warnings.size());
        assertTrue(warnings.get(0), warnings.get(0).contains("motor unplugged"));
    }

    @Test
    public void aThrowingFactoryIsReported() {
        KineticNamedCommands.register("broken", new KineticCommandFactory() {
            @Override
            public KineticCommand create() {
                throw new RuntimeException("no hardware");
            }
        });
        assertEquals(1, runToEnd(KineticCommands.named("broken"), 3));
        assertTrue(warnings.toString(), warnings.size() >= 1 && warnings.get(0).contains("no hardware"));
    }

    private int count(String entry) {
        int n = 0;
        for (String s : log) if (s.equals(entry)) n++;
        return n;
    }
}
