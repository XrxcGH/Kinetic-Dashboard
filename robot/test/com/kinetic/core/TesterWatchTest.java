package com.kinetic.core;

import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * The Robot Check's sensor watch (DIAGNOSTICS-SPEC §4.11, item 11 S19): the limit of 4, the 10 Hz gate, the 2 s expiry,
 * value 0, OpMode stop, the topic names, and "Not reported by this SDK", with a fake clock and fake readers. Synthetic
 * names only.
 */
public class TesterWatchTest {
    /** A fake sensor: what its readers return. */
    static final class FakeSensor {
        double yaw = 12.5, rate = -3, distance = 250, red = 0.25, green = 0.5, blue = 0.75, alpha = 1;
        boolean pressed;
        int reads;
    }

    private final List<String> lines = new ArrayList<String>();
    private final Map<String, Object> last = new LinkedHashMap<String, Object>();
    private final Map<String, String> units = new LinkedHashMap<String, String>();
    private final List<String> notes = new ArrayList<String>();
    private final TesterWatch.Sink sink = new TesterWatch.Sink() {
        @Override
        public void number(String topic, double value, String u) {
            lines.add(topic);
            last.put(topic, value);
            units.put(topic, u);
        }

        @Override
        public void state(String topic, boolean value) {
            lines.add(topic);
            last.put(topic, value);
        }

        @Override
        public void note(String name, String text) {
            notes.add(name + ": " + text);
        }
    };
    private TesterWatch w;

    @Before
    public void setUp() {
        w = new TesterWatch()
                .reader(TesterWatch.KIND_IMU, new TesterWatch.Reader() {
                    @Override
                    public int read(Object device, double[] out) {
                        FakeSensor s = (FakeSensor) device;
                        s.reads++;
                        out[TesterWatch.YAW] = s.yaw;
                        out[TesterWatch.ANGULAR_VELOCITY] = s.rate;
                        return 0;
                    }
                })
                .reader(TesterWatch.KIND_DISTANCE, new TesterWatch.Reader() {
                    @Override
                    public int read(Object device, double[] out) {
                        FakeSensor s = (FakeSensor) device;
                        s.reads++;
                        out[TesterWatch.DISTANCE] = s.distance;
                        return 0;
                    }
                })
                .reader(TesterWatch.KIND_SWITCH, new TesterWatch.Reader() {
                    @Override
                    public int read(Object device, double[] out) {
                        FakeSensor s = (FakeSensor) device;
                        s.reads++;
                        out[TesterWatch.STATE] = s.pressed ? 1 : 0;
                        return 0;
                    }
                });
    }

    private int count(String topic) {
        int n = 0;
        for (String l : lines) if (l.equals(topic)) n++;
        return n;
    }

    @Test
    public void constantsMatchTheProtocol() {
        assertEquals(4, TesterWatch.MAX);
        assertEquals(2000, TesterWatch.TTL_MS);
        assertEquals(100, TesterWatch.PERIOD_MS);
        assertEquals("Tester/Sensor/", TesterWatch.PREFIX);
        assertEquals("Not reported by this SDK", TesterWatch.NOT_REPORTED);
    }

    @Test
    public void topicNamesAreTheProtocolFields() {
        assertEquals("Tester/Sensor/imu/yaw", TesterWatch.topic("imu", TesterWatch.YAW));
        assertEquals("Tester/Sensor/imu/angularVelocity", TesterWatch.topic("imu", TesterWatch.ANGULAR_VELOCITY));
        assertEquals("Tester/Sensor/sideDistance/distance", TesterWatch.topic("sideDistance", TesterWatch.DISTANCE));
        assertEquals("Tester/Sensor/frontBump/state", TesterWatch.topic("frontBump", TesterWatch.STATE));
        String[] color = {"red", "green", "blue", "alpha"};
        int[] fields = {TesterWatch.RED, TesterWatch.GREEN, TesterWatch.BLUE, TesterWatch.ALPHA};
        for (int i = 0; i < 4; i++) {
            assertEquals("Tester/Sensor/floorColor/" + color[i], TesterWatch.topic("floorColor", fields[i]));
        }
        assertEquals("deg", TesterWatch.units(TesterWatch.YAW));
        assertEquals("deg/s", TesterWatch.units(TesterWatch.ANGULAR_VELOCITY));
        assertEquals("mm", TesterWatch.units(TesterWatch.DISTANCE));
        assertEquals("", TesterWatch.units(TesterWatch.STATE));
        assertEquals("", TesterWatch.units(TesterWatch.RED));
    }

    @Test
    public void aWatchedSensorPublishesItsFieldsWithUnits() {
        FakeSensor imu = new FakeSensor(), bump = new FakeSensor();
        bump.pressed = true;
        assertEquals("Watching imu (yaw, angularVelocity)", w.watch("imu", TesterWatch.KIND_IMU, imu, 0));
        assertEquals("Watching frontBump (state)", w.watch("frontBump", TesterWatch.KIND_SWITCH, bump, 0));
        w.step(0, sink);
        assertEquals(12.5, (Double) last.get("Tester/Sensor/imu/yaw"), 0);
        assertEquals(-3, (Double) last.get("Tester/Sensor/imu/angularVelocity"), 0);
        assertEquals("deg", units.get("Tester/Sensor/imu/yaw"));
        assertEquals("deg/s", units.get("Tester/Sensor/imu/angularVelocity"));
        assertEquals(Boolean.TRUE, last.get("Tester/Sensor/frontBump/state"));
        assertTrue(notes.isEmpty());
        bump.pressed = false;
        w.step(100, sink);
        assertEquals(Boolean.FALSE, last.get("Tester/Sensor/frontBump/state"));
    }

    @Test
    public void readsAtMostTenTimesASecond() {
        FakeSensor d = new FakeSensor();
        w.watch("sideDistance", TesterWatch.KIND_DISTANCE, d, 0);
        // a 20 ms OpMode loop for one second, resending every 500 ms
        for (long t = 0; t < 1000; t += 20) {
            if (t % 500 == 0) assertTrue(w.refresh("sideDistance", t));
            w.step(t, sink);
        }
        assertEquals(10, d.reads);
        assertEquals(10, count("Tester/Sensor/sideDistance/distance"));
        // a fast loop (1 ms) still reads only every 100 ms
        d.reads = 0;
        for (long t = 1000; t < 1300; t++) w.step(t, sink);
        assertEquals(3, d.reads);
    }

    @Test
    public void aWatchEndsTwoSecondsAfterTheLastResend() {
        FakeSensor imu = new FakeSensor();
        w.watch("imu", TesterWatch.KIND_IMU, imu, 0);
        assertTrue(w.refresh("imu", 500));
        w.step(2499, sink);
        assertTrue(w.watching("imu", 2499));
        int reads = imu.reads;
        w.step(2500, sink);
        assertFalse(w.watching("imu", 2500));
        assertEquals(0, w.count(2500));
        assertEquals("no read after the expiry", reads, imu.reads);
        assertFalse("an expired watch is not refreshed", w.refresh("imu", 2600));
        // the app starts it again
        assertEquals("Watching imu (yaw, angularVelocity)", w.watch("imu", TesterWatch.KIND_IMU, imu, 2600));
    }

    @Test
    public void valueZeroEndsTheWatch() {
        FakeSensor d = new FakeSensor();
        w.watch("sideDistance", TesterWatch.KIND_DISTANCE, d, 0);
        w.step(0, sink);
        assertEquals("Stopped watching sideDistance", w.unwatch("sideDistance"));
        w.step(100, sink);
        assertEquals(1, d.reads);
        assertEquals("sideDistance was not being watched", w.unwatch("sideDistance"));
    }

    @Test
    public void opModeStopClearsEveryWatch() {
        FakeSensor a = new FakeSensor(), b = new FakeSensor();
        w.watch("imu", TesterWatch.KIND_IMU, a, 0);
        w.watch("frontBump", TesterWatch.KIND_SWITCH, b, 0);
        assertEquals(2, w.count(0));
        w.clear();
        assertEquals(0, w.count(0));
        w.step(0, sink);
        assertEquals(0, a.reads + b.reads);
        assertTrue(lines.isEmpty());
    }

    @Test
    public void aFifthSensorIsRefusedWithTheLimit() {
        String[] names = {"imu", "frontBump", "sideDistance", "backBump"};
        int[] kinds = {TesterWatch.KIND_IMU, TesterWatch.KIND_SWITCH, TesterWatch.KIND_DISTANCE,
                TesterWatch.KIND_SWITCH};
        FakeSensor[] found = new FakeSensor[4];
        for (int i = 0; i < 4; i++) {
            found[i] = new FakeSensor();
            w.watch(names[i], kinds[i], found[i], 0);
        }
        try {
            w.watch("rearDistance", TesterWatch.KIND_DISTANCE, new FakeSensor(), 100);
            fail("a fifth sensor is refused");
        } catch (IllegalStateException e) {
            assertEquals("At most 4 sensors can be watched at once; stop watching one first (now watching imu,"
                    + " frontBump, sideDistance, and backBump)", e.getMessage());
        }
        // a resend of a watched one is fine, and a freed slot takes the fifth
        assertEquals("Watching imu", w.watch("imu", TesterWatch.KIND_IMU, found[0], 100));
        w.unwatch("frontBump");
        assertEquals("Watching rearDistance (distance)", w.watch("rearDistance", TesterWatch.KIND_DISTANCE,
                new FakeSensor(), 100));
        assertEquals(4, w.count(100));
    }

    @Test
    public void anExpiredWatchFreesItsSlotForANewOne() {
        for (int i = 0; i < 4; i++) w.watch("sensor" + i, TesterWatch.KIND_SWITCH, new FakeSensor(), 0);
        // no step ran since: the expiry is checked when the fifth arrives
        assertEquals("Watching sensor4 (state)", w.watch("sensor4", TesterWatch.KIND_SWITCH, new FakeSensor(), 2000));
        assertEquals(1, w.count(2000));
    }

    @Test
    public void aDeviceThatIsNoSensorIsRefused() {
        try {
            w.watch("leftDrive", 0, new Object(), 0);
            fail();
        } catch (IllegalArgumentException e) {
            assertEquals("'leftDrive' is not a sensor the Robot Check reads (an IMU, a distance sensor, a touch sensor,"
                    + " a digital channel, or a color sensor)", e.getMessage());
        }
        assertEquals("No sensor named 'nothing' in the active configuration", TesterWatch.noSensor("nothing"));
        assertEquals("watch needs 1 (start or keep watching) or 0 (stop), not 2", TesterWatch.badValue(2));
        assertEquals("watch needs 1 (start or keep watching) or 0 (stop), not 0.5", TesterWatch.badValue(0.5));
    }

    @Test
    public void aFieldTheSdkDoesNotReportIsNeverPublishedAndNotedOnce() {
        w.reader(TesterWatch.KIND_IMU, new TesterWatch.Reader() {
            @Override
            public int read(Object device, double[] out) {
                out[TesterWatch.YAW] = 45;
                return 1 << TesterWatch.ANGULAR_VELOCITY;
            }
        });
        w.watch("imu", TesterWatch.KIND_IMU, new FakeSensor(), 0);
        for (long t = 0; t < 1000; t += 100) w.step(t, sink);
        assertEquals(10, count("Tester/Sensor/imu/yaw"));
        assertEquals(0, count("Tester/Sensor/imu/angularVelocity"));
        assertEquals(1, notes.size());
        assertEquals("imu: angularVelocity: Not reported by this SDK", notes.get(0));
    }

    @Test
    public void aKindWithoutAReaderReportsNothing() {
        // a color sensor that also measures distance; no color reader here
        w.watch("floorColor", TesterWatch.KIND_COLOR | TesterWatch.KIND_DISTANCE, new FakeSensor(), 0);
        w.step(0, sink);
        w.step(100, sink);
        assertEquals(2, count("Tester/Sensor/floorColor/distance"));
        assertEquals(0, count("Tester/Sensor/floorColor/red"));
        assertEquals(1, notes.size());
        assertEquals("floorColor: red, green, blue, and alpha: Not reported by this SDK", notes.get(0));
    }

    @Test
    public void aFailedReadIsNotedOnceAndNeverThrows() {
        w.reader(TesterWatch.KIND_SWITCH, new TesterWatch.Reader() {
            @Override
            public int read(Object device, double[] out) {
                throw new IllegalStateException("I2C timeout");
            }
        });
        w.watch("frontBump", TesterWatch.KIND_SWITCH, new FakeSensor(), 0);
        w.step(0, sink);
        w.step(100, sink);
        assertEquals(1, notes.size());
        assertEquals("frontBump: could not be read: I2C timeout", notes.get(0));
        assertTrue(lines.isEmpty());
    }

    @Test
    public void theResolverRunsOnceBeforeTheFirstRead() {
        final FakeSensor real = new FakeSensor();
        final int[] calls = {0};
        w.resolver(new TesterWatch.Resolver() {
            @Override
            public Object resolve(String name, Object found) {
                calls[0]++;
                assertEquals("found by the handler", "placeholder", found);
                return real;
            }
        });
        w.watch("sideDistance", TesterWatch.KIND_DISTANCE, "placeholder", 0);
        assertEquals("resolved on the reading thread only", 0, calls[0]);
        w.step(0, sink);
        w.step(100, sink);
        assertEquals(1, calls[0]);
        assertEquals(2, real.reads);
    }

    @Test
    public void aDeviceGoneFromTheConfigurationIsNoted() {
        w.resolver(new TesterWatch.Resolver() {
            @Override
            public Object resolve(String name, Object found) {
                return null;
            }
        });
        w.watch("sideDistance", TesterWatch.KIND_DISTANCE, new FakeSensor(), 0);
        w.step(0, sink);
        assertEquals("sideDistance: could not be read: it is no longer in the active configuration", notes.get(0));
        assertTrue(lines.isEmpty());
    }

    @Test
    public void aLoopWithNothingDueReadsNothing() {
        FakeSensor d = new FakeSensor();
        w.watch("sideDistance", TesterWatch.KIND_DISTANCE, d, 0);
        w.step(0, sink);
        for (long t = 1; t < 100; t++) w.step(t, sink);
        assertEquals(1, d.reads);
        assertEquals(1, lines.size());
        assertFalse(w.watching("other", 50));
    }

    @Test
    public void theWatchedListUsesTheOxfordComma() {
        assertEquals("", w.watchedList());
        w.watch("a", TesterWatch.KIND_SWITCH, new FakeSensor(), 0);
        assertEquals("a", w.watchedList());
        w.watch("b", TesterWatch.KIND_SWITCH, new FakeSensor(), 0);
        assertEquals("a and b", w.watchedList());
        w.watch("c", TesterWatch.KIND_SWITCH, new FakeSensor(), 0);
        assertEquals("a, b, and c", w.watchedList());
    }
}
