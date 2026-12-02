package com.kinetic;

import com.kinetic.core.Topic;

import org.junit.Before;
import org.junit.Test;

import java.util.Arrays;
import java.util.Collections;

import static com.kinetic.KineticTestSupport.meta;
import static com.kinetic.KineticTestSupport.topic;
import static com.kinetic.KineticTestSupport.value;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertSame;

public class KineticGroupTest {
    enum Side { LEFT, RIGHT }

    @Before
    public void setUp() {
        KineticTestSupport.reset();
    }

    @Test
    public void prefixesAreNormalizedAndCached() {
        KineticGroup a = Kinetic.group("Shooter");
        assertSame(a, Kinetic.group("Shooter/"));
        assertSame(a, Kinetic.group("Shooter//"));
        assertEquals("Shooter/", a.prefix());
        assertEquals("Shooter/Velocity", a.name("Velocity"));
        assertSame(a.name("Velocity"), a.name("Velocity"));
        assertEquals("", Kinetic.group(null).prefix());
        assertEquals("x", Kinetic.group("").name("x"));
        KineticGroup feeder = a.group("Feeder");
        assertEquals("Shooter/Feeder/", feeder.prefix());
        assertSame(feeder, Kinetic.group("Shooter/Feeder"));
        assertSame(feeder, a.group("Feeder"));
        assertSame(Kinetic.topic("Shooter/Velocity"), a.topic("Velocity"));
    }

    @Test
    public void valuesUseLeafNames() {
        KineticGroup g = Kinetic.group("Arm");
        g.put("angle", 12.5);
        g.put("count", 3);
        g.put("ok", true);
        g.put("mode", "auto");
        g.put("side", Side.LEFT);
        g.put("arr", new double[]{1, 2});
        g.put("ids", new int[]{4});
        g.put("list", Arrays.asList("a", "b"));
        g.put("map", Collections.singletonMap("k", 1));
        g.put("obj", (Object) 7L);
        g.put("vel", 100, "deg/s");
        g.putJson("json", "{}");
        assertEquals(12.5, (Double) value("Arm/angle"), 0);
        assertEquals(3.0, (Double) value("Arm/count"), 0);
        assertEquals(Boolean.TRUE, value("Arm/ok"));
        assertEquals("auto", value("Arm/mode"));
        assertEquals("LEFT", value("Arm/side"));
        assertEquals(Topic.DOUBLE_ARR, topic("Arm/ids").type());
        assertEquals(Topic.STRING_ARR, topic("Arm/list").type());
        assertEquals(Topic.JSON, topic("Arm/map").type());
        assertEquals(7.0, (Double) value("Arm/obj"), 0);
        assertEquals("deg/s", meta("Arm/vel", "units"));
        // a group adds no meta of its own
        assertEquals(null, topic("Arm/angle").meta());
    }

    @Test
    public void inputsUseLeafNames() {
        KineticGroup g = Kinetic.group("Tune");
        assertEquals(0.5, g.number("kP", 0.5), 0);
        assertEquals(1.0, g.number("kI", 3, 0, 1, 0.1), 0);
        assertEquals(1.0, meta("Tune/kI", "max"));
        assertFalse(g.toggle("on", false));
        assertEquals("hi", g.text("label", "hi"));
        assertEquals("B", g.chooser("pick", new String[]{"A", "B"}, "B"));
        assertEquals(Side.RIGHT, g.chooser("side", Side.RIGHT));
        assertFalse(g.button("go"));
        assertEquals("button", topic("Tune/go").kind());
        assertEquals("chooser", topic("Tune/side").kind());
    }
}
