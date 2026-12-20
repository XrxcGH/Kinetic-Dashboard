// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import com.kinetic.core.Json;

/**
 * The sample store of one tuning test (MECHANISM-TOOLS-SPEC §3.6, DRIVE-TUNING-SPEC §4.5): one preallocated
 * {@code double[96000]} (the 12,000 × 8 budget) holding rows of the test's declared columns (up to 32, the first being
 * the time), so an 8-column test keeps 12,000 rows and a 32-column test 3,000. Rows go out as numbered
 * {@code testSamples} chunks; the first chunk ({@code seq} 0) names the {@code columns}. The app confirms chunks with
 * {@code testAck {seq}} (every chunk up to {@code seq} arrived) and asks for missing ones with {@code testResend}; a chunk
 * stays here until it is acknowledged or until the buffer needs its rows again, and a chunk recycled before its
 * acknowledgment answers a resend with {@code {seq, rows: [], error: "samples lost"}}.
 *
 * <p>Sequence numbers start at 0 for every test ({@link #begin}). No allocation per row: {@link #add} copies into the
 * array; only building a chunk's JSON allocates. Thread safety: every method is synchronized. Internal: not a team API.
 * Java 8, no lambdas.
 */
public final class SampleBuffer {
    /** Doubles in the buffer: 12,000 rows of 8, or 3,000 rows of 32. */
    public static final int CAPACITY = 96000;
    /** Columns per row, at most. */
    public static final int MAX_COLUMNS = 32;
    /** Chunks kept for resend, at most (one row per chunk at 8 columns fills the buffer at this count). */
    public static final int MAX_CHUNKS = CAPACITY / 8;
    /** {@code testSamples.error} for a chunk recycled before the app acknowledged it. */
    public static final String LOST = "samples lost";

    private final double[] data = new double[CAPACITY];
    private String[] columns = new String[0];
    private int cols;
    private int rowCap;
    /** Rows added since {@link #begin} (absolute index of the next row). */
    private long written;
    /** Rows already cut into chunks (absolute). */
    private long chunked;
    // chunk ring, indexed by seq % MAX_CHUNKS: first absolute row and row count
    private final long[] chunkStart = new long[MAX_CHUNKS];
    private final int[] chunkRows = new int[MAX_CHUNKS];
    private int nextSeq;
    /** Oldest chunk still kept ({@code == nextSeq} when none is kept). */
    private int headSeq;
    private int acked = -1;
    private int lost;
    private long dropped;

    public SampleBuffer() {
    }

    /**
     * A new test: forgets every row and chunk and declares the columns (1 to {@link #MAX_COLUMNS} names, the first being
     * the time). Throws with a readable message for an empty or too-long list.
     */
    public synchronized void begin(String[] names) {
        if (names == null || names.length == 0) throw new IllegalArgumentException("A test must declare its sample columns.");
        if (names.length > MAX_COLUMNS) {
            throw new IllegalArgumentException("A test declared " + names.length + " sample columns; at most "
                    + MAX_COLUMNS + " fit in a row.");
        }
        columns = names.clone();
        cols = names.length;
        rowCap = CAPACITY / cols;
        written = 0;
        chunked = 0;
        nextSeq = 0;
        headSeq = 0;
        acked = -1;
        lost = 0;
        dropped = 0;
    }

    /** The declared columns (a copy). */
    public synchronized String[] columns() {
        return columns.clone();
    }

    public synchronized int columnCount() {
        return cols;
    }

    /** Rows the buffer holds at the declared width (96,000 / columns). */
    public synchronized int rowCapacity() {
        return rowCap;
    }

    /**
     * Copies one row: the first {@code count} values of {@code row} (missing columns become NaN, extra values are
     * ignored). Overwrites the oldest rows when the buffer is full; a kept chunk whose rows are overwritten before its
     * acknowledgment is recycled (lost). Returns false, keeping nothing, before {@link #begin} or when every row is
     * still waiting to be cut into a chunk (the caller cuts chunks far more often than that).
     */
    public synchronized boolean add(double[] row, int count) {
        if (cols == 0 || row == null) return false;
        if (written - chunked >= rowCap) {
            dropped++;
            return false;
        }
        long r = written;
        long over = r - rowCap; // the absolute row this one overwrites, when >= 0
        while (over >= 0 && headSeq < nextSeq && chunkStart[headSeq % MAX_CHUNKS] <= over) {
            dropHead();
        }
        int base = (int) (r % rowCap) * cols;
        int k = Math.min(Math.max(count, 0), Math.min(cols, row.length));
        System.arraycopy(row, 0, data, base, k);
        for (int i = k; i < cols; i++) data[base + i] = Double.NaN;
        written++;
        return true;
    }

    /** Rows added but not yet cut into a chunk. */
    public synchronized int pendingRows() {
        return (int) (written - chunked);
    }

    /** Rows refused by {@link #add} because none had been cut into a chunk yet. */
    public synchronized long droppedRows() {
        return dropped;
    }

    /**
     * Cuts up to {@code maxRows} pending rows into the next chunk and returns its {@code seq}, or -1 when no row is
     * pending. The chunk is kept for {@link #chunkJson} until acknowledged or recycled.
     */
    public synchronized int cut(int maxRows) {
        int pending = (int) (written - chunked);
        if (pending <= 0 || maxRows <= 0) return -1;
        int n = Math.min(pending, maxRows);
        if (nextSeq - headSeq >= MAX_CHUNKS) dropHead();
        int seq = nextSeq++;
        chunkStart[seq % MAX_CHUNKS] = chunked;
        chunkRows[seq % MAX_CHUNKS] = n;
        chunked += n;
        return seq;
    }

    /**
     * The {@code testSamples} message for {@code seq}: its rows when the chunk is kept, {@code rows: []} with
     * {@code error: "samples lost"} when it was recycled or acknowledged, or null when no such chunk was cut yet. Chunk 0
     * always names the {@code columns}.
     */
    public synchronized String chunkJson(int seq) {
        if (seq < 0 || seq >= nextSeq) return null;
        StringBuilder sb = new StringBuilder(64);
        sb.append("{\"t\":\"testSamples\",\"seq\":").append(seq);
        if (seq == 0) {
            sb.append(",\"columns\":");
            Json.write(sb, columns);
        }
        if (seq < headSeq) {
            sb.append(",\"rows\":[],\"error\":");
            Json.writeString(sb, LOST);
            return sb.append('}').toString();
        }
        int slot = seq % MAX_CHUNKS;
        long start = chunkStart[slot];
        int n = chunkRows[slot];
        sb.ensureCapacity(sb.length() + n * cols * 10 + 16);
        sb.append(",\"rows\":[");
        for (int i = 0; i < n; i++) {
            if (i > 0) sb.append(',');
            int base = (int) ((start + i) % rowCap) * cols;
            sb.append('[');
            for (int c = 0; c < cols; c++) {
                if (c > 0) sb.append(',');
                Json.writeDouble(sb, data[base + c]);
            }
            sb.append(']');
        }
        return sb.append("]}").toString();
    }

    /** The app received every chunk up to and including {@code seq}: they are recycled. Values past the last cut are clamped. */
    public synchronized void ack(int seq) {
        int s = Math.min(seq, nextSeq - 1);
        if (s <= acked) return;
        acked = s;
        while (headSeq < nextSeq && headSeq <= acked) headSeq++;
    }

    /** The next chunk's {@code seq} (= chunks cut since {@link #begin}). */
    public synchronized int nextSeq() {
        return nextSeq;
    }

    /** Chunks kept for resend. */
    public synchronized int keptChunks() {
        return nextSeq - headSeq;
    }

    /** Chunks recycled before the app acknowledged them. */
    public synchronized int lostChunks() {
        return lost;
    }

    /** Copies row {@code index} (0 = the first row of the test) into {@code dst}; false when it was overwritten or not written. */
    public synchronized boolean row(long index, double[] dst) {
        if (cols == 0 || index < 0 || index >= written || index < written - rowCap || dst == null) return false;
        int base = (int) (index % rowCap) * cols;
        System.arraycopy(data, base, dst, 0, Math.min(cols, dst.length));
        return true;
    }

    private void dropHead() {
        if (headSeq > acked) lost++;
        headSeq++;
    }
}
