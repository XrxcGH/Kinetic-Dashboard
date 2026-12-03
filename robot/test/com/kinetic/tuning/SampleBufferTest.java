package com.kinetic.tuning;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import com.kinetic.core.Json;

import java.util.List;
import java.util.Map;

import org.junit.Test;

/** SampleBuffer: per-test columns inside the 96,000-double budget, numbered chunks, ack, resend, and recycling. */
public class SampleBufferTest {
    static String[] names(int n) {
        String[] c = new String[n];
        c[0] = "t";
        for (int i = 1; i < n; i++) c[i] = "c" + i;
        return c;
    }

    static double[] rowOf(int cols, double t) {
        double[] r = new double[cols];
        for (int i = 0; i < cols; i++) r[i] = t + i / 100.0;
        return r;
    }

    @SuppressWarnings("unchecked")
    static List<Object> rows(String json) {
        return (List<Object>) Json.parseObject(json).get("rows");
    }

    @Test
    public void eightAndThirtyTwoColumnRowsFitTheBudget() {
        SampleBuffer b = new SampleBuffer();
        b.begin(names(8));
        assertEquals(12000, b.rowCapacity());
        for (int i = 0; i < 12000; i++) assertTrue(b.add(rowOf(8, i), 8));
        assertEquals(12000, b.pendingRows());
        b.begin(names(32));
        assertEquals(3000, b.rowCapacity());
        assertEquals(SampleBuffer.CAPACITY, b.rowCapacity() * b.columnCount());
        for (int i = 0; i < 100; i++) assertTrue(b.add(rowOf(32, i), 32));
        int seq = b.cut(100);
        assertEquals(0, seq);
        List<Object> rows = rows(b.chunkJson(seq));
        assertEquals(100, rows.size());
        assertEquals(32, ((List<?>) rows.get(0)).size());
        assertEquals(99.31, ((Number) ((List<?>) rows.get(99)).get(31)).doubleValue(), 1e-9);
    }

    @Test
    public void columnsAreDeclaredOnTheFirstChunkOnly() {
        SampleBuffer b = new SampleBuffer();
        b.begin(new String[] {"t", "power", "position"});
        b.add(new double[] {0, 0.5, 10}, 3);
        b.add(new double[] {0.02, 0.5, 12}, 3);
        int s0 = b.cut(1);
        int s1 = b.cut(10);
        assertEquals(0, s0);
        assertEquals(1, s1);
        Map<String, Object> m0 = Json.parseObject(b.chunkJson(0));
        assertEquals("testSamples", m0.get("t"));
        assertEquals(java.util.Arrays.asList("t", "power", "position"), m0.get("columns"));
        Map<String, Object> m1 = Json.parseObject(b.chunkJson(1));
        assertFalse(m1.containsKey("columns"));
        assertEquals(1, rows(b.chunkJson(1)).size());
        assertNull(b.chunkJson(2)); // not cut yet
        assertEquals(-1, b.cut(10)); // nothing pending
    }

    @Test
    public void shortRowsArePaddedAndNonFiniteValuesBecomeNull() {
        SampleBuffer b = new SampleBuffer();
        b.begin(names(4));
        b.add(new double[] {1, Double.NaN, Double.POSITIVE_INFINITY}, 3);
        b.cut(1);
        String json = b.chunkJson(0);
        assertTrue(json, json.contains("[[1,null,null,null]]"));
        double[] back = new double[4];
        assertTrue(b.row(0, back));
        assertTrue(Double.isNaN(back[3]));
    }

    @Test
    public void ackRecyclesAndAResendOfARecycledChunkSaysSamplesLost() {
        SampleBuffer b = new SampleBuffer();
        b.begin(names(8));
        for (int c = 0; c < 4; c++) {
            for (int i = 0; i < 10; i++) b.add(rowOf(8, c * 10 + i), 8);
            assertEquals(c, b.cut(10));
        }
        assertEquals(4, b.keptChunks());
        b.ack(1);
        assertEquals(2, b.keptChunks());
        assertEquals(0, b.lostChunks()); // acknowledged chunks are not lost
        Map<String, Object> again = Json.parseObject(b.chunkJson(1));
        assertEquals(SampleBuffer.LOST, again.get("error"));
        assertEquals(0, ((List<?>) again.get("rows")).size());
        assertEquals(10, rows(b.chunkJson(3)).size());
        b.ack(99); // clamped to the last chunk cut
        assertEquals(0, b.keptChunks());
        assertEquals(4, b.nextSeq());
    }

    @Test
    public void unacknowledgedChunksAreKeptUntilTheBufferNeedsTheirRows() {
        SampleBuffer b = new SampleBuffer();
        b.begin(names(32)); // 3,000 rows
        int seq = -1;
        for (int i = 0; i < 3000; i++) {
            b.add(rowOf(32, i), 32);
            if (b.pendingRows() == 50) seq = b.cut(50);
        }
        assertEquals(59, seq);
        assertEquals(60, b.keptChunks());
        assertEquals(0, b.lostChunks());
        // the 3,001st row overwrites chunk 0's first row: chunk 0 is recycled before the app acknowledged it
        b.add(rowOf(32, 3000), 32);
        assertEquals(1, b.lostChunks());
        assertEquals(59, b.keptChunks());
        Map<String, Object> lost = Json.parseObject(b.chunkJson(0));
        assertEquals(SampleBuffer.LOST, lost.get("error"));
        assertTrue(lost.containsKey("columns")); // chunk 0 always names the columns
        // chunk 1 still holds its own rows
        List<Object> r1 = rows(b.chunkJson(1));
        assertEquals(50.0, ((Number) ((List<?>) r1.get(0)).get(0)).doubleValue(), 1e-9);
        // with acknowledgments nothing is lost
        b.begin(names(32));
        for (int i = 0; i < 9000; i++) {
            b.add(rowOf(32, i), 32);
            if (b.pendingRows() == 50) b.ack(b.cut(50));
        }
        assertEquals(0, b.lostChunks());
    }

    @Test
    public void rowsWaitingForAChunkAreNeverOverwritten() {
        SampleBuffer b = new SampleBuffer();
        b.begin(names(32));
        for (int i = 0; i < 3000; i++) assertTrue(b.add(rowOf(32, i), 32));
        assertFalse(b.add(rowOf(32, 3000), 32));
        assertEquals(1, b.droppedRows());
        double[] first = new double[32];
        assertTrue(b.row(0, first));
        assertArrayEquals(rowOf(32, 0), first, 0);
    }

    @Test
    public void columnDeclarationsAreChecked() {
        SampleBuffer b = new SampleBuffer();
        assertFalse(b.add(new double[] {1}, 1)); // before begin
        try {
            b.begin(names(33));
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage().contains("at most 32"));
        }
        try {
            b.begin(new String[0]);
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage().contains("columns"));
        }
    }
}
