// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Socket;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

/**
 * One WebSocket client: the connection thread reads frames; a writer thread drains a bounded queue so a slow client never
 * blocks robot code. Value batches are coalesced per client (latest value per topic, samples appended) instead of queued.
 */
public final class WsClient {
    static final int MAX_MESSAGE = 8 * 1024 * 1024;
    static final int SOFT_QUEUE_LIMIT = 2000; // above this, droppable messages (telemetry, logs) are dropped
    static final int HARD_QUEUE_LIMIT = 20000; // above this, the client is disconnected
    static final long HARD_QUEUE_BYTES = 32L * 1024 * 1024; // the same, for a few large messages

    private static final Object VALUES_TOKEN = new Object();
    private static final Object CLOSE_TOKEN = new Object();

    final int id;
    final String remote;
    private final Socket socket;
    private final KineticCore core;
    private final LinkedBlockingQueue<Object> queue = new LinkedBlockingQueue<Object>();
    private final AtomicLong queuedBytes = new AtomicLong();
    private volatile long firstSyncBytes; // what the first sync left to read: the robot's own data never disconnects a client
    /** This client's commands that wait for a file to be written (ClientCommands). */
    final AtomicInteger waitingCommands = new AtomicInteger();
    private final AtomicBoolean closed = new AtomicBoolean();
    /** This client asked for the whole state again: the broadcaster sends it once per cycle, however often it asks. */
    final AtomicBoolean syncAsked = new AtomicBoolean();
    volatile boolean synced; // set by the broadcaster once the initial state was queued
    final long connectedMs = KineticCore.monoMs();
    int connLog; // 0 = not logged yet, 1 = "Dashboard connected" logged, 2 = closed (guarded by connLogLock)
    long logFloor; // the last log line the initial sync replayed (broadcaster thread only)
    volatile long lastReceiveMs = KineticCore.monoMs();
    volatile long dropped;
    /** The gamepad slots (bits 1 and 2) this client was refused, until it turns them off (its connection thread only). */
    int padRefused;
    /** Per gamepad slot, guarded by the slot: its frames timed out, and it was neither at rest nor turned off since. */
    final boolean[] padTimedOut = new boolean[2];
    /** Per gamepad slot, guarded by the slot: the timeout (Slot.timeouts) it last turned off after, and was told about. */
    final int[] padOffAt = new int[2], padToldAt = new int[2];

    // pending (coalesced) values, guarded by pendLock
    private final Object pendLock = new Object();
    private LinkedHashMap<String, Object> pendV = new LinkedHashMap<String, Object>();
    private LinkedHashMap<String, Topic.Samples> pendH = new LinkedHashMap<String, Topic.Samples>();
    private boolean valuesQueued;

    WsClient(int id, Socket socket, KineticCore core) {
        this.id = id;
        this.socket = socket;
        this.core = core;
        this.remote = String.valueOf(socket.getRemoteSocketAddress());
    }

    boolean isClosed() {
        return closed.get();
    }

    /** Queues one JSON message. droppable = may be skipped when the client is far behind. */
    void send(String json, boolean droppable) {
        if (closed.get()) return;
        int size = queue.size();
        if (notReading(size)) return;
        if (droppable && size > SOFT_QUEUE_LIMIT) {
            dropped++;
            return;
        }
        add(WsCodec.text(json));
    }

    void sendFrame(byte[] frame) {
        if (!closed.get() && !notReading(queue.size())) add(frame);
    }

    private void add(byte[] frame) {
        queuedBytes.addAndGet(frame.length);
        queue.add(frame);
    }

    /** The broadcaster queued the whole initial state. */
    void firstSyncDone() {
        if (synced) return;
        firstSyncBytes = queuedBytes.get();
        synced = true;
    }

    /** Disconnects a client that leaves too much unread. */
    private boolean notReading(int size) {
        if (size <= HARD_QUEUE_LIMIT && (!synced || queuedBytes.get() <= HARD_QUEUE_BYTES + firstSyncBytes)) return false;
        core.logInternal("warn", "Dashboard " + remote + " is not reading; disconnecting it");
        close();
        return true;
    }

    /** Merges a batch of changed values into this client's pending values. */
    void offerValues(TopicStore.Batch b) {
        if (closed.get()) return;
        synchronized (pendLock) {
            for (int i = 0; i < b.names.size(); i++) {
                String n = b.names.get(i);
                pendV.put(n, b.values.get(i));
                Topic.Samples s = b.samples.get(i);
                if (s != null) {
                    Topic.Samples prev = pendH.get(n);
                    if (prev == null) pendH.put(n, s.copy());
                    else prev.append(s);
                } else {
                    pendH.remove(n);
                }
            }
            if (!valuesQueued && !pendV.isEmpty()) {
                valuesQueued = true;
                queue.add(VALUES_TOKEN);
            }
        }
    }

    private String takeValuesJson() {
        LinkedHashMap<String, Object> v;
        LinkedHashMap<String, Topic.Samples> h;
        synchronized (pendLock) {
            v = pendV;
            h = pendH;
            pendV = new LinkedHashMap<String, Object>();
            pendH = new LinkedHashMap<String, Topic.Samples>();
            valuesQueued = false;
        }
        if (v.isEmpty()) return null;
        StringBuilder sb = new StringBuilder(64 + v.size() * 24);
        sb.append("{\"t\":\"values\",\"ts\":");
        Json.writeDouble(sb, KineticCore.round3(KineticCore.now()));
        sb.append(",\"v\":");
        Json.write(sb, v);
        boolean anyH = false;
        for (Map.Entry<String, Topic.Samples> e : h.entrySet()) {
            Topic.Samples s = e.getValue();
            if (s.n <= 1) continue;
            sb.append(anyH ? "," : ",\"h\":{");
            anyH = true;
            Json.writeString(sb, e.getKey());
            sb.append(":[");
            for (int i = 0; i < s.n; i++) {
                if (i > 0) sb.append(',');
                sb.append('[');
                Json.writeDouble(sb, KineticCore.round3(s.ts[i]));
                sb.append(',');
                Json.writeDouble(sb, s.v[i]);
                sb.append(']');
            }
            sb.append(']');
        }
        if (anyH) sb.append('}');
        sb.append('}');
        return sb.toString();
    }

    void startWriter() {
        Io.daemon("kinetic-ws-writer-" + id, new Runnable() {
            @Override
            public void run() {
                writerLoop();
            }
        });
    }

    private void writerLoop() {
        try {
            OutputStream out = new BufferedOutputStream(socket.getOutputStream(), 32768);
            while (!closed.get()) {
                Object o = queue.poll(1, TimeUnit.SECONDS);
                if (o == null) continue;
                if (o == CLOSE_TOKEN) break;
                if (o == VALUES_TOKEN) {
                    String json = takeValuesJson();
                    if (json != null) out.write(WsCodec.text(json));
                } else {
                    byte[] frame = (byte[]) o;
                    out.write(frame);
                    queuedBytes.addAndGet(-frame.length);
                }
                if (queue.isEmpty()) out.flush();
            }
            out.flush();
        } catch (Exception e) {
            // connection gone
        } finally {
            close();
        }
    }

    /** Runs on the connection thread until the socket closes. */
    void readLoop(InputStream in) {
        ByteArrayOutputStream partial = null;
        int partialOp = 0;
        try {
            while (!closed.get()) {
                WsCodec.Frame f = WsCodec.read(in, MAX_MESSAGE);
                lastReceiveMs = KineticCore.monoMs();
                switch (f.opcode) {
                    case WsCodec.OP_TEXT:
                    case WsCodec.OP_BINARY:
                        if (f.fin) {
                            if (f.opcode == WsCodec.OP_TEXT) deliver(f.payload);
                        } else {
                            partial = new ByteArrayOutputStream();
                            partial.write(f.payload);
                            partialOp = f.opcode;
                        }
                        break;
                    case WsCodec.OP_CONT:
                        if (partial == null) break;
                        partial.write(f.payload);
                        if (partial.size() > MAX_MESSAGE) throw new IOException("message too large");
                        if (f.fin) {
                            if (partialOp == WsCodec.OP_TEXT) deliver(partial.toByteArray());
                            partial = null;
                        }
                        break;
                    case WsCodec.OP_PING:
                        sendFrame(WsCodec.encode(WsCodec.OP_PONG, f.payload, true, null));
                        break;
                    case WsCodec.OP_PONG:
                        break;
                    case WsCodec.OP_CLOSE:
                        byte[] code = f.payload.length >= 2 ? new byte[]{f.payload[0], f.payload[1]} : new byte[0];
                        queue.add(WsCodec.encode(WsCodec.OP_CLOSE, code, true, null));
                        queue.add(CLOSE_TOKEN);
                        return;
                    default:
                        throw new IOException("unknown opcode " + f.opcode);
                }
            }
        } catch (Exception e) {
            // closed or protocol error
        } finally {
            closeSoon();
        }
    }

    private void deliver(byte[] payload) {
        String text = new String(payload, WsCodec.UTF8);
        core.commands.onClientMessage(this, text);
    }

    private void closeSoon() {
        // let the writer flush a pending close frame, then close
        queue.add(CLOSE_TOKEN);
        Io.daemon("kinetic-ws-close-" + id, new Runnable() {
            @Override
            public void run() {
                try {
                    Thread.sleep(300);
                } catch (InterruptedException ignored) {
                }
                close();
            }
        });
    }

    void close() {
        if (closed.compareAndSet(false, true)) {
            try {
                socket.close();
            } catch (IOException ignored) {
            }
            queue.clear();
            queue.add(CLOSE_TOKEN);
            core.connections.onClientClosed(this);
        }
    }
}
