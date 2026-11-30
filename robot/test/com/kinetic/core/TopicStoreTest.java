package com.kinetic.core;

import org.junit.Test;

import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

public class TopicStoreTest {
    @Test
    public void batchesOnlyChangedValuesWithSampleHistory() {
        TopicStore s = new TopicStore();
        for (int i = 0; i < 5; i++) s.put("Fast", Topic.DOUBLE, (double) i);
        s.put("Slow", Topic.DOUBLE, 1.0);
        s.put("Flag", Topic.BOOLEAN, true);
        s.put("Arr", Topic.DOUBLE_ARR, new double[]{1, 2});
        List<Topic> ann = s.drainAnnouncements();
        assertEquals(4, ann.size());
        TopicStore.Batch b = s.drainValues();
        assertEquals(4, b.names.size());
        int fast = b.names.indexOf("Fast");
        assertEquals(4.0, b.values.get(fast));
        Topic.Samples fs = b.samples.get(fast);
        assertEquals(5, fs.n);
        for (int i = 0; i < 5; i++) assertEquals(i, fs.v[i], 0);
        assertTrue(fs.ts[4] >= fs.ts[0]);
        assertEquals(1, b.samples.get(b.names.indexOf("Slow")).n);
        assertNull(b.samples.get(b.names.indexOf("Flag")));
        assertNull(b.samples.get(b.names.indexOf("Arr")));

        // unchanged values are not sent again; equal arrays count as unchanged
        s.put("Slow", Topic.DOUBLE, 1.0);
        s.put("Flag", Topic.BOOLEAN, true);
        s.put("Arr", Topic.DOUBLE_ARR, new double[]{1, 2});
        assertTrue(s.drainValues().isEmpty());
        assertNull(s.drainAnnouncements());

        // a type change is re-announced
        s.put("Slow", Topic.STRING, "now text");
        assertEquals(1, s.drainAnnouncements().size());
        assertEquals("string", s.get("Slow").type());
    }

    @Test
    public void clientCoalescesBatchesAndWritesH() {
        TopicStore s = new TopicStore();
        s.put("A", Topic.DOUBLE, 1.0);
        s.put("A", Topic.DOUBLE, 2.0);
        TopicStore.Batch b1 = s.drainValues();
        s.put("A", Topic.DOUBLE, 3.0);
        s.put("B", Topic.STRING, "x");
        TopicStore.Batch b2 = s.drainValues();
        // merge like a slow client would
        Topic.Samples merged = b1.samples.get(0).copy();
        merged.append(b2.samples.get(b2.names.indexOf("A")));
        assertEquals(3, merged.n);
        assertEquals(3.0, merged.v[2], 0);
    }

    @Test
    public void putKeepsKindMetaAndWritableOfInputs() {
        TopicStore s = new TopicStore();
        Topic t = s.define("Auto/Route", Topic.STRING, "chooser", true,
                Json.obj("options", new String[]{"A", "B"}, "default", "A"), "A");
        s.drainAnnouncements();
        s.put("Auto/Route", Topic.STRING, "B"); // robot-side change (e.g. a D-pad menu)
        assertEquals("chooser", t.kind());
        assertTrue(t.writable());
        assertNotNull(t.meta().get("options"));
        assertEquals("B", t.value());
        assertNull(s.drainAnnouncements());
        TopicStore.Batch b = s.drainValues();
        assertEquals("B", b.values.get(b.names.indexOf("Auto/Route")));
    }

    @Test
    public void buttonIsConsumedOnce() {
        TopicStore s = new TopicStore();
        Topic t = s.define("Go", Topic.BOOLEAN, "button", true, null, false);
        assertFalse(s.consumeButton(t));
        s.setValue(t, true, 1);
        assertTrue(s.consumeButton(t));
        assertFalse(s.consumeButton(t));
        assertEquals(Boolean.FALSE, t.value());
    }

    @Test
    public void joinListUsesOxfordComma() {
        assertEquals("a", KineticCore.joinList(java.util.Arrays.asList("a")));
        assertEquals("a and b", KineticCore.joinList(java.util.Arrays.asList("a", "b")));
        assertEquals("a, b, and c", KineticCore.joinList(java.util.Arrays.asList("a", "b", "c")));
    }
}
