package com.kinetic.ftc;

import com.kinetic.core.HwSetHandler;
import com.kinetic.core.KineticCore;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;
import com.qualcomm.robotcore.hardware.CRServo;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.DcMotorSimple;
import com.qualcomm.robotcore.hardware.HardwareDevice;
import com.qualcomm.robotcore.hardware.Servo;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentLinkedQueue;

/**
 * Built-in OpMode that lets the Kinetic Devices page drive single motors and servos. Commands are accepted only while
 * this OpMode is in INIT or running; they are applied on this OpMode's thread. Dead-man: a motor or continuous servo
 * stops when no power/velocity command arrived for it in the last second (the dashboard re-sends while a control is
 * held). Everything stops when the OpMode stops.
 */
@TeleOp(name = "Kinetic Device Tester", group = "Kinetic")
public class KineticDeviceTester extends LinearOpMode {
    static final long DEADMAN_MS = 1000;

    private static final class Cmd {
        final String name, prop;
        final double value;

        Cmd(String name, String prop, double value) {
            this.name = name;
            this.prop = prop;
            this.value = value;
        }
    }

    private static final class Active {
        String what;
        long lastMs;
        boolean deadman;
    }

    private final ConcurrentLinkedQueue<Cmd> queue = new ConcurrentLinkedQueue<Cmd>();
    private final Map<String, Active> active = new LinkedHashMap<String, Active>();
    private final Set<String> velocityMode = new HashSet<String>();
    private String lastMessage = "Waiting for commands";

    private HardwareDevice find(String name) {
        HardwareDevice d = hardwareMap.tryGet(DcMotor.class, name);
        if (d == null) d = hardwareMap.tryGet(CRServo.class, name);
        if (d == null) d = hardwareMap.tryGet(Servo.class, name);
        return d;
    }

    private final HwSetHandler handler = new HwSetHandler() {
        @Override
        public String handle(String name, String prop, double value) {
            if ("stop".equals(prop)) {
                queue.add(new Cmd(null, "stop", 0));
                return "Stopping all motors and continuous servos";
            }
            if (Double.isNaN(value) || Double.isInfinite(value)) throw new IllegalArgumentException("Value must be finite");
            HardwareDevice d = find(name);
            if (d == null) {
                throw new IllegalArgumentException("No motor, servo, or continuous servo named '" + name
                        + "' in the active configuration");
            }
            if ("power".equals(prop)) {
                if (!(d instanceof DcMotorSimple)) {
                    throw new IllegalArgumentException("'" + name + "' is a servo; set its position instead");
                }
            } else if ("position".equals(prop)) {
                if (!(d instanceof Servo)) {
                    throw new IllegalArgumentException("'" + name + "' is not a servo; set its power instead");
                }
            } else if ("velocity".equals(prop)) {
                if (!(d instanceof DcMotorEx)) {
                    throw new IllegalArgumentException("'" + name + "' does not support velocity control");
                }
            } else {
                throw new IllegalArgumentException("Unknown property '" + prop
                        + "' (use power, position, velocity, or stop)");
            }
            queue.add(new Cmd(name, prop, value));
            return name + " " + prop + " = " + format(value);
        }
    };

    private static String format(double v) {
        return String.format(Locale.US, "%.3f", v);
    }

    @Override
    public void runOpMode() {
        KineticCore core = KineticCore.get();
        core.setHwSetHandler(handler);
        try {
            while (!isStopRequested()) {
                Cmd c;
                while ((c = queue.poll()) != null) apply(c);
                enforceDeadman();
                showTelemetry();
                sleep(20);
            }
        } finally {
            if (core.hwSetHandler() == handler) core.setHwSetHandler(null);
            stopAll();
        }
    }

    private void apply(Cmd c) {
        try {
            long now = System.currentTimeMillis();
            if ("stop".equals(c.prop)) {
                stopAll();
                active.clear();
                lastMessage = "Stopped everything";
                return;
            }
            HardwareDevice d = find(c.name);
            if (d == null) return;
            Active a = active.get(c.name);
            if (a == null) {
                a = new Active();
                active.put(c.name, a);
            }
            a.lastMs = now;
            if ("power".equals(c.prop)) {
                double p = Math.max(-1, Math.min(1, c.value));
                if (d instanceof DcMotor && velocityMode.remove(c.name)) {
                    ((DcMotor) d).setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER);
                }
                ((DcMotorSimple) d).setPower(p);
                a.what = "power " + format(p);
                a.deadman = p != 0;
            } else if ("position".equals(c.prop)) {
                double p = Math.max(0, Math.min(1, c.value));
                ((Servo) d).setPosition(p);
                a.what = "position " + format(p);
                a.deadman = false;
            } else if ("velocity".equals(c.prop)) {
                DcMotorEx m = (DcMotorEx) d;
                if (velocityMode.add(c.name)) m.setMode(DcMotor.RunMode.RUN_USING_ENCODER);
                m.setVelocity(c.value);
                a.what = "velocity " + String.format(Locale.US, "%.0f", c.value) + " ticks/s";
                a.deadman = c.value != 0;
            }
            lastMessage = c.name + ": " + a.what;
        } catch (Throwable t) {
            lastMessage = "Error on " + c.name + ": " + t.getMessage();
        }
    }

    private void enforceDeadman() {
        long now = System.currentTimeMillis();
        List<String> stopped = new ArrayList<String>();
        for (Map.Entry<String, Active> e : active.entrySet()) {
            Active a = e.getValue();
            if (a.deadman && now - a.lastMs > DEADMAN_MS) {
                HardwareDevice d = find(e.getKey());
                try {
                    if (d instanceof DcMotorEx && velocityMode.contains(e.getKey())) ((DcMotorEx) d).setVelocity(0);
                    if (d instanceof DcMotorSimple) ((DcMotorSimple) d).setPower(0);
                } catch (Throwable ignored) {
                }
                a.deadman = false;
                a.what = "stopped (no command for 1 s)";
                stopped.add(e.getKey());
            }
        }
        if (!stopped.isEmpty()) lastMessage = "Dead-man stop: " + stopped;
    }

    private void stopAll() {
        try {
            for (DcMotor m : hardwareMap.getAll(DcMotor.class)) {
                try {
                    m.setPower(0);
                } catch (Throwable ignored) {
                }
            }
        } catch (Throwable ignored) {
        }
        try {
            for (CRServo s : hardwareMap.getAll(CRServo.class)) {
                try {
                    s.setPower(0);
                } catch (Throwable ignored) {
                }
            }
        } catch (Throwable ignored) {
        }
    }

    private void showTelemetry() {
        telemetry.addLine("Kinetic Device Tester (" + (isStarted() ? "running" : "INIT") + ")");
        telemetry.addLine("Use the Devices page in Kinetic to drive one motor or servo at a time.");
        telemetry.addLine("Motors and continuous servos stop when no command arrives for 1 second.");
        telemetry.addData("Last", lastMessage);
        if (active.isEmpty()) {
            telemetry.addLine("No device is active.");
        } else {
            for (Map.Entry<String, Active> e : active.entrySet()) telemetry.addData(e.getKey(), e.getValue().what);
        }
        telemetry.update();
    }
}
