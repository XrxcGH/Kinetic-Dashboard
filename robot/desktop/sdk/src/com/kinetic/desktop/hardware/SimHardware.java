package com.kinetic.desktop.hardware;

import com.qualcomm.hardware.bosch.BHI260IMU;
import com.qualcomm.hardware.lynx.LynxModule;
import com.qualcomm.robotcore.hardware.HardwareMap;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * A simulated robot's hardware, as {@link SimHardwareBuilder} made it: the {@link HardwareMap} the OpMode gets, and by
 * configured name the state the plants (FS4 onward) read and drive: motor ports, servo ports, digital channels, IMUs,
 * and hubs.
 */
public final class SimHardware {
    private final HardwareMap hardwareMap;
    final Map<String, LynxModule> hubs = new LinkedHashMap<String, LynxModule>();
    final Map<String, SimHub> simHubs = new LinkedHashMap<String, SimHub>();
    final Map<String, SimMotorController.MotorPort> motors = new LinkedHashMap<String, SimMotorController.MotorPort>();
    final Map<String, SimServoController.ServoPort> servos = new LinkedHashMap<String, SimServoController.ServoPort>();
    final Map<String, SimDigitalController.DigitalPort> digitals = new LinkedHashMap<String, SimDigitalController.DigitalPort>();
    final Map<String, BHI260IMU> imus = new LinkedHashMap<String, BHI260IMU>();

    SimHardware(HardwareMap hardwareMap) {
        this.hardwareMap = hardwareMap;
    }

    public HardwareMap hardwareMap() {
        return hardwareMap;
    }

    public SimMotorController.MotorPort motor(String name) {
        return require(motors, name, "motor");
    }

    public SimServoController.ServoPort servo(String name) {
        return require(servos, name, "servo");
    }

    public SimDigitalController.DigitalPort digital(String name) {
        return require(digitals, name, "digital channel");
    }

    public SimImu imu(String name) {
        return SimImu.of(require(imus, name, "IMU"));
    }

    public LynxModule module(String hubName) {
        return require(hubs, hubName, "hub");
    }

    public SimHub hub(String hubName) {
        return require(simHubs, hubName, "hub");
    }

    public Map<String, SimMotorController.MotorPort> motors() {
        return Collections.unmodifiableMap(motors);
    }

    public Map<String, SimServoController.ServoPort> servos() {
        return Collections.unmodifiableMap(servos);
    }

    public Map<String, SimDigitalController.DigitalPort> digitals() {
        return Collections.unmodifiableMap(digitals);
    }

    public Map<String, SimHub> hubs() {
        return Collections.unmodifiableMap(simHubs);
    }

    /** As the SDK does before each OpMode: every device back to its OpMode-start state (motors float at 0, servos off). */
    public void resetForOpMode() {
        for (com.qualcomm.robotcore.hardware.HardwareDevice d : hardwareMap.unsafeIterable()) {
            d.resetDeviceConfigurationForOpMode();
        }
    }

    private static <T> T require(Map<String, T> map, String name, String what) {
        T t = map.get(name);
        if (t == null) throw new IllegalArgumentException("no simulated " + what + " named \"" + name + "\"");
        return t;
    }
}
