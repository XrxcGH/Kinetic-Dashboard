package com.kinetic.core;

import org.junit.Test;

import java.io.File;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;

/** hello.build and /api/build leave out an empty build user or computer instead of sending "". */
public class BuildInfoTest {
    private static Map<String, Object> buildInfo(final String json) {
        KineticCore core = new KineticCore();
        core.setAssets(new AssetProvider() {
            @Override
            public byte[] read(String path) {
                return "kinetic/build.json".equals(path) ? json.getBytes(WsCodec.UTF8) : null;
            }
        });
        return core.buildInfo();
    }

    @Test
    public void emptyUserAndHostAreLeftOut() {
        Map<String, Object> b = buildInfo("{\"commit\":\"abc1234\",\"user\":\"\",\"host\":\"\"}");
        assertFalse(b.containsKey("user"));
        assertFalse(b.containsKey("host"));
        assertEquals("abc1234", b.get("commit"));
    }

    @Test
    public void filledUserAndHostAreKept() {
        Map<String, Object> b = buildInfo("{\"commit\":\"abc1234\",\"user\":\"student\",\"host\":\"laptop\"}");
        assertEquals("student", b.get("user"));
        assertEquals("laptop", b.get("host"));
    }

    /** The build info goes to every laptop and into every recording, so the snapshot names no person and no computer. */
    @Test
    public void theSnapshotNamesNoPersonAndNoComputer() throws Exception {
        File robot = new File(BuildInfoTest.class.getProtectionDomain().getCodeSource().getLocation().toURI());
        while (!new File(robot, "kinetic.gradle").isFile()) robot = robot.getParentFile();
        String gradle = Io.readFile(new File(robot, "kinetic.gradle"));
        for (String s : new String[]{"user.name", "hostName", "HOSTNAME", "COMPUTERNAME", "USERNAME", "info.user", "info.host"}) {
            assertFalse(s, gradle.contains(s));
        }
    }

    // the Driver Station line for a dirty build

    private static String notice(final String json) {
        KineticCore core = new KineticCore();
        core.setAssets(new AssetProvider() {
            @Override
            public byte[] read(String path) {
                return json != null && "kinetic/build.json".equals(path) ? json.getBytes(WsCodec.UTF8) : null;
            }
        });
        return core.dirtyBuildNotice();
    }

    @Test
    public void aDirtyBuildNamesItsBranchAndShortCommit() {
        assertEquals("Built with uncommitted changes (main@0123456)",
                notice("{\"commit\":\"0123456789abcdef\",\"branch\":\"main\",\"dirty\":true}"));
        assertEquals("Built with uncommitted changes (0123456)", notice("{\"commit\":\"0123456789abcdef\",\"dirty\":true}"));
        assertEquals("Built with uncommitted changes", notice("{\"dirty\":true}"));
    }

    @Test
    public void aCleanBuildOrNoSnapshotHasNoNotice() {
        assertNull(notice("{\"commit\":\"0123456789abcdef\",\"branch\":\"main\",\"dirty\":false}"));
        assertNull(notice("{\"commit\":\"0123456789abcdef\",\"branch\":\"main\"}"));
        assertNull(notice("{\"dirty\":\"true\"}"));
        assertNull(notice(null));
        assertNull(notice("not json"));
        assertNull(new KineticCore().dirtyBuildNotice());
    }
}
