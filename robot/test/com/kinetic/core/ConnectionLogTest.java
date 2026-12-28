package com.kinetic.core;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

/**
 * The connection lines in the robot log: a connection is logged once it has lasted CONNECT_LOG_MIN_MS, shorter ones
 * are summed up at most once per CONNECT_SUMMARY_MS, and a client never gets a log line twice (once from the ring its
 * sync replays and once more as a broadcast).
 */
public class ConnectionLogTest {
    private KineticCore core;
    private final List<String> logs = Collections.synchronizedList(new ArrayList<String>());

    @Before
    public void setUp() {
        core = new KineticCore();
        core.setLogSink(new LogSink() {
            @Override
            public void log(String level, String src, String msg) {
                logs.add(level + " " + msg);
            }
        });
    }

    @After
    public void tearDown() throws Exception {
        setRunning(false);
        core.stop();
    }

    private List<String> dashboardLines() {
        List<String> out = new ArrayList<String>();
        synchronized (logs) {
            for (String l : logs) if (l.contains("Dashboard")) out.add(l);
        }
        return out;
    }

    private WsClient connect(int id) {
        WsClient c = GamepadTestSupport.fakeClient(core, id);
        GamepadTestSupport.connect(core, c);
        return c;
    }

    private void setRunning(boolean on) throws Exception {
        Field f = KineticCore.class.getDeclaredField("running");
        f.setAccessible(true);
        f.setBoolean(core, on);
    }

    private void invoke(String name, Class<?>[] types, Object... args) throws Exception {
        Method m = Broadcaster.class.getDeclaredMethod(name, types);
        m.setAccessible(true);
        m.invoke(core.broadcaster, args);
    }

    /** How many queued messages for c contain text. */
    @SuppressWarnings("unchecked")
    private static int queued(WsClient c, String text) throws Exception {
        Field f = WsClient.class.getDeclaredField("queue");
        f.setAccessible(true);
        int n = 0;
        for (Object o : (Iterable<Object>) f.get(c)) {
            if (o instanceof byte[] && new String((byte[]) o, WsCodec.UTF8).contains(text)) n++;
        }
        return n;
    }

    @Test
    public void aLastingConnectionIsLoggedOnceAndItsEndToo() {
        WsClient c = connect(1);
        core.connections.connectionLogTick(c.connectedMs + ClientConnections.CONNECT_LOG_MIN_MS - 1);
        assertEquals("nothing before it lasted 2 s", Collections.<String>emptyList(), dashboardLines());
        core.connections.connectionLogTick(c.connectedMs + ClientConnections.CONNECT_LOG_MIN_MS);
        core.connections.connectionLogTick(c.connectedMs + ClientConnections.CONNECT_LOG_MIN_MS + 1000);
        assertEquals(Collections.singletonList("info Dashboard connected from " + c.remote), dashboardLines());
        c.close();
        assertEquals(2, dashboardLines().size());
        assertEquals("info Dashboard disconnected (" + c.remote + ")", dashboardLines().get(1));
    }

    @Test
    public void shortConnectionsAreSummedUpAtMostOncePerMinute() {
        long start = KineticCore.monoMs();
        for (int i = 1; i <= 3; i++) connect(i).close();
        core.connections.connectionLogTick(start + 1000);
        assertEquals("a short connection writes no line of its own", Collections.<String>emptyList(), dashboardLines());
        core.connections.connectionLogTick(KineticCore.monoMs() + ClientConnections.CONNECT_SUMMARY_MS);
        assertEquals(Collections.singletonList("info Dashboard: 3 short connections (under 2 s) in the last minute"),
                dashboardLines());
        core.connections.connectionLogTick(KineticCore.monoMs() + 2 * ClientConnections.CONNECT_SUMMARY_MS);
        assertEquals("nothing new to sum up", 1, dashboardLines().size());
        connect(4).close();
        core.connections.connectionLogTick(KineticCore.monoMs() + ClientConnections.CONNECT_SUMMARY_MS);
        assertEquals("info Dashboard: 1 short connection (under 2 s) in the last minute", dashboardLines().get(1));
    }

    @Test
    public void manySyncRequestsAreAnsweredOncePerCycle() throws Exception {
        WsClient c = connect(1);
        for (int i = 0; i < 1000; i++) core.commands.onClientMessage(c, "{\"t\":\"sync\"}");
        invoke("tick", new Class<?>[0]);
        assertEquals(1, queued(c, "\"t\":\"hello\""));
        invoke("tick", new Class<?>[0]);
        assertEquals("nothing new was asked", 1, queued(c, "\"t\":\"hello\""));
        core.commands.onClientMessage(c, "{\"t\":\"sync\"}");
        invoke("tick", new Class<?>[0]);
        assertEquals(2, queued(c, "\"t\":\"hello\""));
    }

    private static String repeat(char ch, int n) {
        char[] a = new char[n];
        java.util.Arrays.fill(a, ch);
        return new String(a);
    }

    /** One client that sends huge unknown commands must not lock the others out: a new client gets the whole ring. */
    @Test
    public void aHugeUnknownCommandLeavesAShortLogLine() {
        WsClient bad = connect(1);
        String name = repeat('x', 4 * 1024 * 1024);
        core.commands.onClientMessage(bad, "{\"t\":\"" + name + "\"}");
        String line;
        synchronized (core.robotLog.logRing) {
            line = core.robotLog.logRing.peekLast();
        }
        assertTrue("length " + line.length(), line.length() < 2500);
        assertTrue(line, line.contains("Unknown command 'xxx") && line.contains("more characters)"));
    }

    @Test
    public void aCutTextKeepsWholeCharacters() {
        String fits = repeat('a', RobotLog.MAX_TEXT);
        assertEquals(fits, RobotLog.shorten(fits, RobotLog.MAX_TEXT));
        assertEquals("aaa\u2026 (4 more characters)", RobotLog.shorten("aaa\uD83D\uDE00bc", 4));
    }

    /** The robot's own state may be larger than the queue limit: a new client gets it all and stays connected. */
    @Test
    public void aLargeInitialStateDoesNotDisconnectANewClient() throws Exception {
        WsClient c = GamepadTestSupport.fakeClient(core, 1);
        core.connections.clients.add(c);
        String big = repeat('y', 8 * 1024 * 1024);
        for (int i = 0; i < 5; i++) c.send(big, false);
        c.firstSyncDone();
        c.send("{\"t\":\"after\"}", false);
        assertTrue("still connected", !c.isClosed());
        assertEquals(1, queued(c, "after"));
        // it still has to read: with the limit unread on top of that, it is disconnected
        for (int i = 0; i < 6 && !c.isClosed(); i++) c.send(big, false);
        assertTrue("disconnected", c.isClosed());
    }

    /** The Driver Station can set the hub's wall clock while a dashboard is connected: its times must not use it. */
    @Test
    public void connectionTimesUseTheSteadyClock() {
        long before = KineticCore.monoMs();
        WsClient c = connect(1);
        long after = KineticCore.monoMs();
        assertTrue(before <= c.connectedMs && c.connectedMs <= after);
        assertTrue(before <= c.lastReceiveMs && c.lastReceiveMs <= after);
    }

    @Test
    public void anAcceptErrorThatLastsIsLoggedOnceAndDoesNotSpin() throws Exception {
        final int[] calls = {0};
        ServerSocket failing = new ServerSocket() {
            @Override
            public Socket accept() throws java.io.IOException {
                if (++calls[0] == 4) close(); // ends the loop
                throw new SocketException("Too many open files");
            }
        };
        setRunning(true);
        long start = KineticCore.monoMs();
        core.connections.acceptLoop(failing, core.generation);
        assertEquals(4, calls[0]);
        assertTrue("waits after each failure", KineticCore.monoMs() - start >= 3 * ClientConnections.ACCEPT_RETRY_MS - 20);
        assertEquals(Collections.singletonList("warn Accept failed: Too many open files"), new ArrayList<String>(logs));
    }

    @Test
    public void aLineTheSyncReplayedIsNotBroadcastAgain() throws Exception {
        setRunning(true);
        WsClient old = connect(1); // synced before the line
        WsClient c = GamepadTestSupport.fakeClient(core, 2);
        GamepadTestSupport.connect(core, c);
        c.synced = false; // a new connection, not synced yet
        core.logInternal("info", "Line during the sync");
        invoke("doSync", new Class<?>[]{WsClient.class, boolean.class}, c, true);
        invoke("tick", new Class<?>[0]);
        String text = "\"msg\":\"Line during the sync\"";
        assertEquals("the new client gets the line once (from the replayed ring)", 1, queued(c, text));
        assertEquals("a client synced earlier gets the broadcast", 1, queued(old, text));
        core.logInternal("info", "Line after the sync");
        invoke("tick", new Class<?>[0]);
        assertEquals(1, queued(c, "\"msg\":\"Line after the sync\""));
        assertTrue(c.synced);
    }
}
