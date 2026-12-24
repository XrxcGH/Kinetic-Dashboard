// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import com.kinetic.core.GamepadSource;
import com.kinetic.core.TestHandler;

import java.util.Arrays;
import java.util.List;
import java.util.Map;

/** The drive tests ({@link DriveTests}) over a guarded {@link DriveIO}. */
final class DriveFamily implements TestFamily {
    final DriveIO raw;
    final GuardedDriveIO io;
    final DriveTests tests;
    final Object hardwareMap;

    DriveFamily(DriveIO io, GamepadSource gamepad, Object hardwareMap) {
        this.raw = io;
        this.io = new GuardedDriveIO(io);
        this.tests = new DriveTests(this.io, gamepad);
        this.hardwareMap = hardwareMap;
    }

    @Override
    public String kind() {
        return TestHandler.KIND_DRIVE;
    }

    @Override
    public TestProcedure create(String test) throws Exception {
        return tests.create(test);
    }

    @Override
    public Map<String, Object> apply(Map<String, Object> target, Object value) {
        return tests.apply(target, value);
    }

    @Override
    public Map<String, Object> read(Map<String, Object> target) {
        return tests.read(target);
    }

    @Override
    public boolean canRebuild() {
        return true;
    }

    @Override
    public Map<String, Object> rebuild(String factory) {
        return tests.rebuild(factory, hardwareMap);
    }

    @Override
    public void stopDirect() {
        FollowerBridge.stopDirect(raw);
    }

    @Override
    public void drivenMotors(Map<String, Object> params, List<String> out) {
        Map<String, Object> m = KineticTestRunner.map(params == null ? null : params.get("motors"));
        for (String k : Arrays.asList("fl", "fr", "bl", "br")) addName(m.get(k), out);
        for (String k : Arrays.asList("left", "right")) {
            Object side = m.get(k);
            if (side instanceof List) {
                for (Object o : (List<?>) side) addName(o, out);
            } else {
                addName(side, out);
            }
        }
    }

    private static void addName(Object spec, List<String> out) {
        Object name = spec instanceof Map ? ((Map<?, ?>) spec).get("name") : spec;
        if (name instanceof String && !((String) name).isEmpty() && !out.contains(name)) out.add((String) name);
    }

    @Override
    public double batteryVolts() {
        try {
            return raw.batteryVolts();
        } catch (Throwable e) {
            return Double.NaN;
        }
    }

    @Override
    public long nanoTime() {
        return raw.nanoTime();
    }

    @Override
    public double defaultTimeCapS() {
        return 300; // the longest drive default (LOCALIZATION); each procedure's own cap is shorter or equal
    }

    @Override
    public String takeNonFinite() {
        return io.take();
    }
}
