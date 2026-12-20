package com.qualcomm.robotcore.hardware;

import android.content.Context;

import com.kinetic.desktop.hardware.MissingDevices;
import com.qualcomm.robotcore.eventloop.opmode.OpMode;
import com.qualcomm.robotcore.eventloop.opmode.OpModeManagerNotifier;
import com.qualcomm.robotcore.util.RobotLog;
import com.qualcomm.robotcore.util.SerialNumber;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.SortedSet;
import java.util.TreeSet;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Kinetic desktop SDK stand-in for FTC SDK 12.0's {@code HardwareMap}. The real class's lookups are kept as they are
 * (names trimmed, the same error text, lazy I2C initialization, the warning when two drivers of one configured device
 * are both retrieved); what differs is that its Android pieces are gone. The simulator fills it through
 * {@code com.kinetic.desktop.hardware.SimHardwareBuilder}, and a device the configuration lacks can be added on demand
 * through {@link MissingDevices}.
 */
public class HardwareMap implements Iterable<HardwareDevice> {
    public DeviceMapping<DcMotorController> dcMotorController = new DeviceMapping<DcMotorController>(DcMotorController.class);
    public DeviceMapping<DcMotor> dcMotor = new DeviceMapping<DcMotor>(DcMotor.class);
    public DeviceMapping<ServoController> servoController = new DeviceMapping<ServoController>(ServoController.class);
    public DeviceMapping<Servo> servo = new DeviceMapping<Servo>(Servo.class);
    public DeviceMapping<CRServo> crservo = new DeviceMapping<CRServo>(CRServo.class);
    public DeviceMapping<TouchSensorMultiplexer> touchSensorMultiplexer = new DeviceMapping<TouchSensorMultiplexer>(TouchSensorMultiplexer.class);
    public DeviceMapping<AnalogInput> analogInput = new DeviceMapping<AnalogInput>(AnalogInput.class);
    public DeviceMapping<DigitalChannel> digitalChannel = new DeviceMapping<DigitalChannel>(DigitalChannel.class);
    public DeviceMapping<OpticalDistanceSensor> opticalDistanceSensor = new DeviceMapping<OpticalDistanceSensor>(OpticalDistanceSensor.class);
    public DeviceMapping<TouchSensor> touchSensor = new DeviceMapping<TouchSensor>(TouchSensor.class);
    public DeviceMapping<PWMOutput> pwmOutput = new DeviceMapping<PWMOutput>(PWMOutput.class);
    public DeviceMapping<I2cDevice> i2cDevice = new DeviceMapping<I2cDevice>(I2cDevice.class);
    public DeviceMapping<I2cDeviceSynch> i2cDeviceSynch = new DeviceMapping<I2cDeviceSynch>(I2cDeviceSynch.class);
    public DeviceMapping<ColorSensor> colorSensor = new DeviceMapping<ColorSensor>(ColorSensor.class);
    public DeviceMapping<LED> led = new DeviceMapping<LED>(LED.class);
    public DeviceMapping<AccelerationSensor> accelerationSensor = new DeviceMapping<AccelerationSensor>(AccelerationSensor.class);
    public DeviceMapping<CompassSensor> compassSensor = new DeviceMapping<CompassSensor>(CompassSensor.class);
    public DeviceMapping<GyroSensor> gyroSensor = new DeviceMapping<GyroSensor>(GyroSensor.class);
    public DeviceMapping<IrSeekerSensor> irSeekerSensor = new DeviceMapping<IrSeekerSensor>(IrSeekerSensor.class);
    public DeviceMapping<LightSensor> lightSensor = new DeviceMapping<LightSensor>(LightSensor.class);
    public DeviceMapping<UltrasonicSensor> ultrasonicSensor = new DeviceMapping<UltrasonicSensor>(UltrasonicSensor.class);
    public DeviceMapping<VoltageSensor> voltageSensor = new DeviceMapping<VoltageSensor>(VoltageSensor.class);

    protected Map<String, List<HardwareDevice>> allDevicesMap = new HashMap<String, List<HardwareDevice>>();
    protected List<HardwareDevice> allDevicesList = null;
    protected Map<HardwareDevice, Set<String>> deviceNames = null;
    protected Map<SerialNumber, HardwareDevice> serialNumberMap = new HashMap<SerialNumber, HardwareDevice>();
    protected Map<String, List<DeviceInstancesFromSingleConfigEntry>> devicesWithMultipleDriversMap =
            new HashMap<String, List<DeviceInstancesFromSingleConfigEntry>>();
    private final OpModeManagerNotifier.Notifications opModeNotifications;
    public final List<DeviceMapping<? extends HardwareDevice>> allDeviceMappings;
    public final Context appContext;
    protected final Object lock = new Object();

    private static final String TAG = "HardwareMap";
    private static final Class<I2cDeviceSynchDevice> i2cDriverBaseClass = I2cDeviceSynchDevice.class;
    private static final String LOG_FORMAT = "%-50s %-30s %s";

    /** Both arguments may be null on the simulator. */
    public HardwareMap(Context appContext, OpModeManagerNotifier notifier) {
        this.appContext = appContext;
        this.allDeviceMappings = new ArrayList<DeviceMapping<? extends HardwareDevice>>(22);
        allDeviceMappings.add(dcMotorController);
        allDeviceMappings.add(dcMotor);
        allDeviceMappings.add(servoController);
        allDeviceMappings.add(servo);
        allDeviceMappings.add(crservo);
        allDeviceMappings.add(touchSensorMultiplexer);
        allDeviceMappings.add(analogInput);
        allDeviceMappings.add(digitalChannel);
        allDeviceMappings.add(opticalDistanceSensor);
        allDeviceMappings.add(touchSensor);
        allDeviceMappings.add(pwmOutput);
        allDeviceMappings.add(i2cDevice);
        allDeviceMappings.add(i2cDeviceSynch);
        allDeviceMappings.add(colorSensor);
        allDeviceMappings.add(led);
        allDeviceMappings.add(accelerationSensor);
        allDeviceMappings.add(compassSensor);
        allDeviceMappings.add(gyroSensor);
        allDeviceMappings.add(irSeekerSensor);
        allDeviceMappings.add(lightSensor);
        allDeviceMappings.add(ultrasonicSensor);
        allDeviceMappings.add(voltageSensor);
        this.opModeNotifications = new OpModeManagerNotifier.Notifications() {
            @Override
            public void onOpModePreInit(OpMode opMode) {
                synchronized (lock) {
                    RobotLog.dd(TAG, "Clearing which device instances have been retrieved");
                    for (List<DeviceInstancesFromSingleConfigEntry> list : devicesWithMultipleDriversMap.values()) {
                        for (DeviceInstancesFromSingleConfigEntry entry : list) {
                            for (DeviceInstanceHolder holder : entry.deviceInstanceHolders) holder.hasBeenRetrieved = false;
                        }
                    }
                }
            }

            @Override
            public void onOpModePreStart(OpMode opMode) {
            }

            @Override
            public void onOpModePostStop(OpMode opMode) {
            }
        };
        if (notifier != null) notifier.registerListener(opModeNotifications);
    }

    /** The device named {@code deviceName} that is an instance of {@code classOrInterface}. */
    public <T> T get(Class<? extends T> classOrInterface, String deviceName) {
        synchronized (lock) {
            deviceName = deviceName.trim();
            T result = tryGet(classOrInterface, deviceName);
            if (result == null && MissingDevices.resolve(this, classOrInterface, deviceName)) {
                result = tryGet(classOrInterface, deviceName);
            }
            if (result == null) {
                throw new IllegalArgumentException(String.format("Unable to find a hardware device with name \"%s\" and type %s",
                        deviceName, classOrInterface.getSimpleName()));
            }
            return result;
        }
    }

    public <T> T tryGet(Class<? extends T> classOrInterface, String deviceName) {
        synchronized (lock) {
            deviceName = deviceName.trim();
            List<HardwareDevice> list = allDevicesMap.get(deviceName);
            T result = null;
            if (list != null) {
                for (HardwareDevice device : list) {
                    if (classOrInterface.isInstance(device)) {
                        initializeDeviceIfNecessary(device);
                        result = classOrInterface.cast(device);
                        break;
                    }
                }
            }
            if (result == null) {
                String wanted = classOrInterface.getSimpleName();
                if (wanted.contains("BNO055") || wanted.equals("LynxEmbeddedIMU")) {
                    boolean bhi260 = false;
                    for (HardwareDevice d : this) {
                        if (d.getClass().getSimpleName().contains("BHI260")) {
                            bhi260 = true;
                            break;
                        }
                    }
                    if (bhi260) {
                        RobotLog.addGlobalWarningMessage("You attempted to use the BNO055 interface when only a BHI260AP IMU "
                                + "is configured. This Control Hub contains a BHI260AP IMU, and you need to update your code "
                                + "to use the IMU interface rather than the BNO055 interface.");
                    }
                }
            } else if (devicesWithMultipleDriversMap.containsKey(deviceName)) {
                for (DeviceInstancesFromSingleConfigEntry entry : devicesWithMultipleDriversMap.get(deviceName)) {
                    if (entry.warnIfOtherDriverHasBeenRetrieved((HardwareDevice) result, deviceName)) break;
                }
            }
            return result;
        }
    }

    public <T> T get(Class<? extends T> classOrInterface, SerialNumber serialNumber) {
        synchronized (lock) {
            Object device = serialNumberMap.get(serialNumber);
            if (device != null && classOrInterface.isInstance(device)) {
                initializeDeviceIfNecessary((HardwareDevice) device);
                return classOrInterface.cast(device);
            }
            return null;
        }
    }

    public HardwareDevice get(String deviceName) {
        synchronized (lock) {
            deviceName = deviceName.trim();
            List<HardwareDevice> list = allDevicesMap.get(deviceName);
            if (list == null && MissingDevices.resolve(this, HardwareDevice.class, deviceName)) {
                list = allDevicesMap.get(deviceName);
            }
            if (list != null) {
                for (HardwareDevice device : list) {
                    initializeDeviceIfNecessary(device);
                    return device;
                }
            }
            throw new IllegalArgumentException(String.format("Unable to find a hardware device with name \"%s\"", deviceName));
        }
    }

    public <T> List<T> getAll(Class<? extends T> classOrInterface) {
        synchronized (lock) {
            List<T> result = new LinkedList<T>();
            for (HardwareDevice device : unsafeIterable()) {
                if (classOrInterface.isInstance(device)) {
                    initializeDeviceIfNecessary(device);
                    result.add(classOrInterface.cast(device));
                }
            }
            return result;
        }
    }

    public SortedSet<String> getAllNames(Class<? extends HardwareDevice> classOrInterface) {
        synchronized (lock) {
            rebuildDeviceNamesIfNecessary();
            SortedSet<String> result = new TreeSet<String>();
            for (HardwareDevice device : unsafeIterable()) {
                if (classOrInterface.isInstance(device)) {
                    Set<String> names = deviceNames.get(device);
                    if (names != null) result.addAll(names);
                }
            }
            return result;
        }
    }

    public void put(String deviceName, HardwareDevice device) {
        internalPut(null, deviceName, device);
    }

    /** Several drivers for one configured device (the SDK does this when a sensor can be read more than one way). */
    public void put(String deviceName, List<HardwareDevice> devices) {
        synchronized (lock) {
            for (HardwareDevice device : devices) internalPut(null, deviceName, device);
            List<DeviceInstancesFromSingleConfigEntry> list = devicesWithMultipleDriversMap.get(deviceName);
            if (list == null) {
                list = new ArrayList<DeviceInstancesFromSingleConfigEntry>(1);
                devicesWithMultipleDriversMap.put(deviceName, list);
            }
            list.add(new DeviceInstancesFromSingleConfigEntry(devices));
        }
    }

    public void put(SerialNumber serialNumber, String deviceName, HardwareDevice device) {
        if (serialNumber == null) throw new NullPointerException("serialNumber");
        internalPut(serialNumber, deviceName, device);
    }

    protected void internalPut(SerialNumber serialNumber, String deviceName, HardwareDevice device) {
        synchronized (lock) {
            deviceName = deviceName.trim();
            List<HardwareDevice> list = allDevicesMap.get(deviceName);
            if (list == null) {
                list = new ArrayList<HardwareDevice>(1);
                allDevicesMap.put(deviceName, list);
            }
            if (!list.contains(device)) {
                allDevicesList = null;
                list.add(device);
            }
            if (serialNumber != null) serialNumberMap.put(serialNumber, device);
            rebuildDeviceNamesIfNecessary();
            recordDeviceName(deviceName, device);
        }
    }

    public boolean remove(String deviceName, HardwareDevice device) {
        return remove(null, deviceName, device);
    }

    public boolean remove(SerialNumber serialNumber, String deviceName, HardwareDevice device) {
        synchronized (lock) {
            deviceName = deviceName.trim();
            List<HardwareDevice> list = allDevicesMap.get(deviceName);
            if (list != null) {
                list.remove(device);
                if (list.isEmpty()) allDevicesMap.remove(deviceName);
                allDevicesList = null;
                deviceNames = null;
                if (serialNumber != null) serialNumberMap.remove(serialNumber);
                return true;
            }
            return false;
        }
    }

    public Set<String> getNamesOf(HardwareDevice device) {
        synchronized (lock) {
            rebuildDeviceNamesIfNecessary();
            Set<String> names = deviceNames.get(device);
            return names == null ? new HashSet<String>() : names;
        }
    }

    protected void recordDeviceName(String deviceName, HardwareDevice device) {
        deviceName = deviceName.trim();
        Set<String> names = deviceNames.get(device);
        if (names == null) {
            names = new HashSet<String>();
            deviceNames.put(device, names);
        }
        names.add(deviceName);
    }

    protected void rebuildDeviceNamesIfNecessary() {
        if (deviceNames == null) {
            deviceNames = new ConcurrentHashMap<HardwareDevice, Set<String>>();
            for (Map.Entry<String, List<HardwareDevice>> entry : allDevicesMap.entrySet()) {
                for (HardwareDevice device : entry.getValue()) recordDeviceName(entry.getKey(), device);
            }
        }
    }

    private void buildAllDevicesList() {
        if (allDevicesList == null) {
            Set<HardwareDevice> set = new HashSet<HardwareDevice>();
            List<HardwareDevice> ordered = new ArrayList<HardwareDevice>();
            for (List<HardwareDevice> list : allDevicesMap.values()) {
                for (HardwareDevice device : list) {
                    if (set.add(device)) ordered.add(device);
                }
            }
            allDevicesList = ordered;
        }
    }

    public int size() {
        synchronized (lock) {
            buildAllDevicesList();
            return allDevicesList.size();
        }
    }

    @Override
    public Iterator<HardwareDevice> iterator() {
        synchronized (lock) {
            buildAllDevicesList();
            initializeMultipleDevicesIfNecessary(allDevicesList);
            return new ArrayList<HardwareDevice>(allDevicesList).iterator();
        }
    }

    /** All devices, without initializing I2C devices that have not been used yet. */
    public Iterable<HardwareDevice> unsafeIterable() {
        return new Iterable<HardwareDevice>() {
            @Override
            public Iterator<HardwareDevice> iterator() {
                synchronized (lock) {
                    buildAllDevicesList();
                    return new ArrayList<HardwareDevice>(allDevicesList).iterator();
                }
            }
        };
    }

    private void initializeDeviceIfNecessary(HardwareDevice device) {
        if (i2cDriverBaseClass.isAssignableFrom(device.getClass())) {
            i2cDriverBaseClass.cast(device).initializeIfNecessary();
        }
    }

    private void initializeMultipleDevicesIfNecessary(Iterable<? extends HardwareDevice> devices) {
        for (HardwareDevice device : devices) initializeDeviceIfNecessary(device);
    }

    public void logDevices() {
        RobotLog.i("========= Device Information ===================================================");
        RobotLog.i(String.format(LOG_FORMAT, "Type", "Name", "Connection"));
        for (Map.Entry<String, List<HardwareDevice>> entry : allDevicesMap.entrySet()) {
            for (HardwareDevice device : entry.getValue()) {
                RobotLog.i(String.format(LOG_FORMAT, device.getDeviceName(), entry.getKey(), device.getConnectionInfo()));
            }
        }
    }

    // ------------------------------------------------------------------------------------------------ nested types

    /** The devices of one kind ({@code hardwareMap.dcMotor}, {@code hardwareMap.servo}, ...), by name. */
    public class DeviceMapping<DEVICE_TYPE extends HardwareDevice> implements Iterable<DEVICE_TYPE> {
        private final Map<String, DEVICE_TYPE> map = new HashMap<String, DEVICE_TYPE>();
        private final Class<DEVICE_TYPE> deviceTypeClass;

        public DeviceMapping(Class<DEVICE_TYPE> deviceTypeClass) {
            this.deviceTypeClass = deviceTypeClass;
        }

        public Class<DEVICE_TYPE> getDeviceTypeClass() {
            return deviceTypeClass;
        }

        public DEVICE_TYPE cast(Object obj) {
            return deviceTypeClass.cast(obj);
        }

        public DEVICE_TYPE get(String deviceName) {
            synchronized (lock) {
                deviceName = deviceName.trim();
                DEVICE_TYPE device = map.get(deviceName);
                if (device == null && MissingDevices.resolve(HardwareMap.this, deviceTypeClass, deviceName)) {
                    device = map.get(deviceName);
                }
                if (device == null) {
                    throw new IllegalArgumentException(String.format("Unable to find a hardware device with the name \"%s\"", deviceName));
                }
                initializeDeviceIfNecessary(device);
                return device;
            }
        }

        public void put(String deviceName, DEVICE_TYPE device) {
            internalPut(null, deviceName, device);
        }

        public void put(SerialNumber serialNumber, String deviceName, DEVICE_TYPE device) {
            internalPut(serialNumber, deviceName, device);
        }

        protected void internalPut(SerialNumber serialNumber, String deviceName, DEVICE_TYPE device) {
            synchronized (lock) {
                deviceName = deviceName.trim();
                remove(serialNumber, deviceName);
                HardwareMap.this.internalPut(serialNumber, deviceName, device);
                putLocal(deviceName, device);
            }
        }

        public void putLocal(String deviceName, DEVICE_TYPE device) {
            synchronized (lock) {
                deviceName = deviceName.trim();
                map.put(deviceName, device);
            }
        }

        public boolean contains(String deviceName) {
            synchronized (lock) {
                return map.containsKey(deviceName.trim());
            }
        }

        public boolean remove(String deviceName) {
            return remove(null, deviceName);
        }

        public boolean remove(SerialNumber serialNumber, String deviceName) {
            synchronized (lock) {
                deviceName = deviceName.trim();
                HardwareDevice device = map.remove(deviceName);
                if (device != null) {
                    HardwareMap.this.remove(serialNumber, deviceName, device);
                    return true;
                }
                return false;
            }
        }

        @Override
        public Iterator<DEVICE_TYPE> iterator() {
            synchronized (lock) {
                List<DEVICE_TYPE> values = new ArrayList<DEVICE_TYPE>(map.values());
                initializeMultipleDevicesIfNecessary(values);
                return values.iterator();
            }
        }

        public Set<Map.Entry<String, DEVICE_TYPE>> entrySet() {
            synchronized (lock) {
                initializeMultipleDevicesIfNecessary(map.values());
                return new HashMap<String, DEVICE_TYPE>(map).entrySet();
            }
        }

        public int size() {
            synchronized (lock) {
                return map.size();
            }
        }
    }

    /** The drivers made for one configured device, to warn when the code retrieves more than one of them. */
    public static class DeviceInstancesFromSingleConfigEntry {
        final List<DeviceInstanceHolder> deviceInstanceHolders;

        protected DeviceInstancesFromSingleConfigEntry(List<HardwareDevice> devices) {
            deviceInstanceHolders = new ArrayList<DeviceInstanceHolder>(devices.size());
            for (HardwareDevice device : devices) deviceInstanceHolders.add(new DeviceInstanceHolder(device));
        }

        /** True when {@code device} is one of this entry's drivers (and warns if another one was retrieved this OpMode). */
        public boolean warnIfOtherDriverHasBeenRetrieved(HardwareDevice device, String deviceName) {
            boolean found = false;
            String other = null;
            for (DeviceInstanceHolder holder : deviceInstanceHolders) {
                if (holder.instance == device) {
                    holder.hasBeenRetrieved = true;
                    found = true;
                } else if (holder.hasBeenRetrieved) {
                    other = holder.instance.getDeviceName();
                }
            }
            if (found && other != null) {
                RobotLog.addGlobalWarningMessage(String.format("The device \"%s\" was retrieved as both %s and %s. Only one "
                        + "driver can be used for a device at a time.", deviceName, other, device.getDeviceName()));
            }
            return found;
        }
    }

    public static class DeviceInstanceHolder {
        boolean hasBeenRetrieved = false;
        final HardwareDevice instance;

        protected DeviceInstanceHolder(HardwareDevice instance) {
            this.instance = instance;
        }
    }
}
