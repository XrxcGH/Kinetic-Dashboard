// Compile-only stub of an FTC SDK type for robot/examples/check-examples (signatures from the public SDK API; every
// body throws). Not the SDK: never copy it into TeamCode. See robot/sdkstubs/README.md.
// Stubbed: get, tryGet, getAll, getAllNames, getNamesOf, size, iteration, and the device mappings whose types are stubbed
// (dcMotor, servo, crservo, digitalChannel, voltageSensor). Not stubbed: the Android context, serial-number lookups, and
// the mappings for unstubbed types.
package com.qualcomm.robotcore.hardware;

import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.SortedSet;

public class HardwareMap implements Iterable<HardwareDevice> {
    public static class DeviceMapping<DEVICE_TYPE extends HardwareDevice> implements Iterable<DEVICE_TYPE> {
        public DeviceMapping(Class<DEVICE_TYPE> deviceTypeClass) {
            throw new RuntimeException("Stub!");
        }

        public Class<DEVICE_TYPE> getDeviceTypeClass() {
            throw new RuntimeException("Stub!");
        }

        public DEVICE_TYPE cast(Object obj) {
            throw new RuntimeException("Stub!");
        }

        public DEVICE_TYPE get(String deviceName) {
            throw new RuntimeException("Stub!");
        }

        public boolean contains(String deviceName) {
            throw new RuntimeException("Stub!");
        }

        @Override
        public Iterator<DEVICE_TYPE> iterator() {
            throw new RuntimeException("Stub!");
        }

        public Set<Map.Entry<String, DEVICE_TYPE>> entrySet() {
            throw new RuntimeException("Stub!");
        }

        public int size() {
            throw new RuntimeException("Stub!");
        }
    }

    public DeviceMapping<DcMotor> dcMotor;
    public DeviceMapping<Servo> servo;
    public DeviceMapping<CRServo> crservo;
    public DeviceMapping<DigitalChannel> digitalChannel;
    public DeviceMapping<VoltageSensor> voltageSensor;

    protected HardwareMap() {
        throw new RuntimeException("Stub!");
    }

    public <T> T get(Class<? extends T> classOrInterface, String deviceName) {
        throw new RuntimeException("Stub!");
    }

    public <T> T tryGet(Class<? extends T> classOrInterface, String deviceName) {
        throw new RuntimeException("Stub!");
    }

    public HardwareDevice get(String deviceName) {
        throw new RuntimeException("Stub!");
    }

    public <T> List<T> getAll(Class<? extends T> classOrInterface) {
        throw new RuntimeException("Stub!");
    }

    public SortedSet<String> getAllNames(Class<? extends HardwareDevice> classOrInterface) {
        throw new RuntimeException("Stub!");
    }

    public Set<String> getNamesOf(HardwareDevice device) {
        throw new RuntimeException("Stub!");
    }

    public int size() {
        throw new RuntimeException("Stub!");
    }

    @Override
    public Iterator<HardwareDevice> iterator() {
        throw new RuntimeException("Stub!");
    }
}
