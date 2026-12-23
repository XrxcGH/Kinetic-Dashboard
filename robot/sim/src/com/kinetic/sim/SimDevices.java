// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.core.DeviceInfo;
import com.kinetic.core.DeviceLinks;
import com.kinetic.core.KineticCore;
import com.kinetic.sim.DemoConstants.Hardware;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static com.kinetic.sim.SimMath.round2;
import static com.kinetic.sim.SimMath.round3;

/** The simulated robot's configured devices, and what the hardware monitor reads from them. */
final class SimDevices {
    private final KineticSim sim;

    SimDevices(KineticSim sim) {
        this.sim = sim;
    }

    /**
     * The active configuration: {@link #configuredDevices()} with {@code hubName} on every motor and servo (from its
     * connection text; null when that hub is not configured, as with --hubs 1), then one entry per configured hub with
     * its {@code hub} identity map, then the Control Hub's voltage sensor.
     */
    List<DeviceInfo> list() {
        SimHubs h = sim.simHubs;
        List<DeviceInfo> l = profile();
        for (DeviceInfo d : l) {
            if (SimHubs.isActuator(d)) {
                d.hubName = h.hubOfConnection(d.connection);
            } else if (d.connection != null) {
                // as the library does: an I2C device's hub and bus, a network or USB device's link
                d.hubName = h.hubOfConnection(d.connection);
                if (d.hubName != null) d.bus = DeviceLinks.i2cBus(d.connection);
                else d.link = DeviceLinks.link(d.connection);
            }
        }
        l.addAll(h.hubDevices());
        l.add(new DeviceInfo("Control Hub voltage", "VoltageSensor", "com.qualcomm.hardware.lynx.LynxVoltageSensor",
                "Embedded; module 173", null));
        return l;
    }

    /**
     * The profile's configured devices: {@link #configuredDevices()}, then the mechanisms profile's
     * ({@link MechanismRig#configuredDevices()}, and its turret).
     */
    List<DeviceInfo> profile() {
        if (sim.templateRobot != null) return TemplateRobot.configuredDevices();
        List<DeviceInfo> l = configuredDevices();
        if (sim.mechRig != null) {
            l.addAll(MechanismRig.configuredDevices());
            l.addAll(sim.mechRig.turretDevices());
        }
        if (sim.physicsFlywheel != null) l.add(PhysicsFlywheel.hoodDevice());
        return l;
    }

    /** Every configured device of the demo robot except the hubs and the voltage sensor (the same for any --hubs). */
    static List<DeviceInfo> configuredDevices() {
        String motor = "com.qualcomm.robotcore.hardware.DcMotorImplEx";
        String crServo = "com.qualcomm.robotcore.hardware.CRServoImplEx";
        List<DeviceInfo> l = new ArrayList<DeviceInfo>();
        l.add(new DeviceInfo(Hardware.FRONT_LEFT_MOTOR, "DcMotor", motor, "Control Hub, port 0", 0));
        l.add(new DeviceInfo(Hardware.BACK_LEFT_MOTOR, "DcMotor", motor, "Control Hub, port 1", 1));
        l.add(new DeviceInfo(Hardware.FRONT_RIGHT_MOTOR, "DcMotor", motor, "Control Hub, port 2", 2));
        l.add(new DeviceInfo(Hardware.BACK_RIGHT_MOTOR, "DcMotor", motor, "Control Hub, port 3", 3));
        l.add(new DeviceInfo(Hardware.FLYWHEEL, "DcMotor", motor, "Expansion Hub 2, port 0", 0));
        l.add(new DeviceInfo(Hardware.INTAKE_MOTOR, "DcMotor", motor, "Expansion Hub 2, port 1", 1));
        l.add(new DeviceInfo(Hardware.FEEDER, "CRServo", crServo, "Control Hub, servo port 0", 0));
        l.add(new DeviceInfo(Hardware.LEFT_INTAKE_SERVO, "CRServo", crServo, "Control Hub, servo port 1", 1));
        l.add(new DeviceInfo(Hardware.RIGHT_INTAKE_SERVO, "CRServo", crServo, "Control Hub, servo port 2", 2));
        l.add(new DeviceInfo(Hardware.PINPOINT, "Pinpoint", "com.qualcomm.hardware.gobilda.GoBildaPinpointDriver",
                "Control Hub, I2C bus 1, address 0x31", null));
        l.add(new DeviceInfo(Hardware.LIMELIGHT, "Limelight", "com.qualcomm.hardware.limelightvision.Limelight3A",
                "Ethernet over USB, 172.29.0.1", null));
        l.add(new DeviceInfo(Hardware.IMU, "IMU", "com.qualcomm.hardware.rev.RevHubImuImpl",
                "Control Hub, I2C bus 0, address 0x28", null));
        l.addAll(SimTesterSensors.devices());
        return l;
    }

    /** Publishes every motor's and servo's readings ({@code HW/<name>/*}). */
    void sample(KineticCore c, boolean includeCurrent) {
        for (Map.Entry<String, double[]> e : sim.motors.entrySet()) {
            String n = "HW/" + e.getKey();
            double[] m = e.getValue();
            c.putHardware(n + "/power", round3(m[0]));
            c.putHardware(n + "/position", Math.round(m[1]));
            c.putHardware(n + "/velocity", round2(m[2]));
            if (includeCurrent && m.length > MechanismRig.AMPS) {
                // a plant-backed motor (mechanisms profile): the plant's current, no noise draw
                c.putHardware(n + "/current", round3(m[MechanismRig.AMPS]));
            } else if (includeCurrent) {
                double amps = Math.abs(m[0]) * 4.2 + 0.05 + sim.rnd.nextDouble() * 0.05;
                // Sim/Fault/overCurrent: the intake motor reads 12 A (the same draw from rnd, so the noise stays in step)
                if (sim.simHubs.overCurrentOn(e.getKey())) amps = SimHubs.OVER_CURRENT_AMPS + amps * 0.01;
                c.putHardware(n + "/current", round3(amps));
            }
        }
        for (Map.Entry<String, double[]> e : sim.crServos.entrySet()) {
            c.putHardware("HW/" + e.getKey() + "/power", round3(e.getValue()[0]));
        }
        for (Map.Entry<String, double[]> e : sim.servos.entrySet()) {
            c.putHardware("HW/" + e.getKey() + "/position", round3(e.getValue()[0]));
        }
    }

    /** The configured hub a motor or servo is plugged into (from its connection text), or null. */
    String hubOf(String name) {
        String hub = sim.simHubs.motorHub.get(name);
        if (hub != null) return hub;
        for (DeviceInfo d : profile()) {
            if (d.name.equals(name)) return sim.simHubs.hubOfConnection(d.connection);
        }
        return null;
    }
}
