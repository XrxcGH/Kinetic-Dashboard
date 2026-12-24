// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import com.kinetic.core.Json;
import com.kinetic.core.TestHandler;

import java.util.List;
import java.util.Map;

/** The mechanism tests ({@link MechanismTests}) over guarded devices. */
final class MechanismFamily implements TestFamily {
    final MechanismTests.Devices raw;
    final GuardedDevices devices;
    final MechanismTests tests;

    MechanismFamily(MechanismTests.Devices devices) {
        this.raw = devices;
        this.devices = new GuardedDevices(devices);
        this.tests = new MechanismTests(this.devices);
    }

    @Override
    public String kind() {
        return TestHandler.KIND_MECHANISM;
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
        return false;
    }

    @Override
    public Map<String, Object> rebuild(String factory) {
        return Json.obj("factory", factory, "ok", false, "className", null, "error",
                "testRebuild is for drive targets only.");
    }

    @Override
    public void stopDirect() {
        tests.stopDirect();
    }

    @Override
    public void drivenMotors(Map<String, Object> params, List<String> out) {
        MechanismTests.motorNames(params, out);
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
        return MechanismTests.LONGEST_DEFAULT_TIMEOUT_S; // SWEEP; each procedure's own cap is shorter or equal
    }

    @Override
    public String takeNonFinite() {
        return devices.take();
    }

    /** Binds every test's {@link TuneIO} through a {@link GuardedTuneIO}, and reports what the last one replaced. */
    static final class GuardedDevices implements MechanismTests.Devices {
        final MechanismTests.Devices devices;
        volatile GuardedTuneIO last;

        GuardedDevices(MechanismTests.Devices devices) {
            this.devices = devices;
        }

        @Override
        public TuneIO bind(MechanismTests.Channels channels) throws Exception {
            TuneIO io = devices.bind(channels);
            if (io == null) throw new IllegalStateException("The mechanism's devices could not be opened.");
            GuardedTuneIO g = new GuardedTuneIO(io, channels == null ? 0 : channels.motorCount());
            last = g;
            return g;
        }

        @Override
        public long nanoTime() {
            return devices.nanoTime();
        }

        @Override
        public double batteryVolts() {
            return devices.batteryVolts();
        }

        String take() {
            GuardedTuneIO g = last;
            return g == null ? null : g.take();
        }
    }
}
