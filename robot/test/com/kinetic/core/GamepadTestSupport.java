package com.kinetic.core;

import java.io.File;
import java.lang.reflect.Field;
import java.net.Socket;
import java.net.URISyntaxException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Test-only helpers for the gamepad monitor and Kinetic.controls tests (core internals and the shared fixtures). */
public final class GamepadTestSupport {
    private GamepadTestSupport() {
    }

    /** The values queued since the last call (name → value), as the broadcaster would send them. */
    public static Map<String, Object> drainValues(TopicStore s) {
        Map<String, Object> out = new LinkedHashMap<String, Object>();
        TopicStore.Batch b = s.drainValues();
        for (int i = 0; i < b.names.size(); i++) out.put(b.names.get(i), b.values.get(i));
        return out;
    }

    /** A WebSocket client with no connection behind it. */
    static WsClient fakeClient(KineticCore core, int id) {
        return new WsClient(id, new Socket(), core);
    }

    /** Adds a client to the core's list as a synced dashboard (isDashboardConnected() is then true). */
    @SuppressWarnings("unchecked")
    static void connect(KineticCore core, WsClient c) {
        try {
            Field f = KineticCore.class.getDeclaredField("clients");
            f.setAccessible(true);
            ((List<WsClient>) f.get(core)).add(c);
            c.synced = true;
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
    }

    /** A shared app/robot fixture: app/tests/fixtures/NAME, found from the compiled classes or the working directory. */
    public static File fixture(String name) {
        try {
            File out = new File(GamepadTestSupport.class.getProtectionDomain().getCodeSource().getLocation().toURI());
            // robot/test/out -> repository root
            File root = out.getParentFile().getParentFile().getParentFile();
            File f = new File(root, "app/tests/fixtures/" + name);
            if (f.isFile()) return f;
        } catch (URISyntaxException | RuntimeException ignored) {
            // fall through
        }
        String[] tries = {"app/tests/fixtures/", "../app/tests/fixtures/", "../../app/tests/fixtures/"};
        for (String t : tries) {
            File f = new File(t + name);
            if (f.isFile()) return f;
        }
        throw new IllegalStateException("app/tests/fixtures/" + name + " not found");
    }

    /** A fixture parsed as a JSON object. */
    public static Map<String, Object> fixtureJson(String name) throws Exception {
        String text = new String(Files.readAllBytes(fixture(name).toPath()), StandardCharsets.UTF_8);
        return Json.parseObject(text);
    }
}
