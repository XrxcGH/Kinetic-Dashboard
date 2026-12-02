// Compile-only stub of an FTC SDK type for robot/examples/check-examples (signatures from the public SDK API; every
// body throws). Not the SDK: never copy it into TeamCode. See robot/sdkstubs/README.md.
// Stubbed: the button, stick, trigger, and touchpad fields, rumble and LED calls, and the edge methods (aWasPressed and
// the rest, SDK 11 and later). Not stubbed: the gamepad type, user, effect queues, and network (robocol) members.
package com.qualcomm.robotcore.hardware;

public class Gamepad {
    public static final int ID_UNASSOCIATED = -1;
    public static final int ID_SYNTHETIC = -2;
    public static final float DEFAULT_TRIGGER_THRESHOLD = 0.5f;
    public static final int LED_DURATION_CONTINUOUS = -1;
    public static final int RUMBLE_DURATION_CONTINUOUS = -1;

    public volatile float left_stick_x;
    public volatile float left_stick_y;
    public volatile float right_stick_x;
    public volatile float right_stick_y;
    public volatile boolean dpad_up;
    public volatile boolean dpad_down;
    public volatile boolean dpad_left;
    public volatile boolean dpad_right;
    public volatile boolean a;
    public volatile boolean b;
    public volatile boolean x;
    public volatile boolean y;
    public volatile boolean guide;
    public volatile boolean start;
    public volatile boolean back;
    public volatile boolean left_bumper;
    public volatile boolean right_bumper;
    public volatile boolean left_stick_button;
    public volatile boolean right_stick_button;
    public volatile float left_trigger;
    public volatile float right_trigger;
    public volatile boolean left_trigger_pressed;
    public volatile boolean right_trigger_pressed;
    public volatile boolean circle;
    public volatile boolean cross;
    public volatile boolean triangle;
    public volatile boolean square;
    public volatile boolean share;
    public volatile boolean options;
    public volatile boolean touchpad;
    public volatile boolean touchpad_finger_1;
    public volatile boolean touchpad_finger_2;
    public volatile float touchpad_finger_1_x;
    public volatile float touchpad_finger_1_y;
    public volatile float touchpad_finger_2_x;
    public volatile float touchpad_finger_2_y;
    public volatile boolean ps;
    public volatile int id;
    public volatile long timestamp;

    public Gamepad() {
        throw new RuntimeException("Stub!");
    }

    public void setTriggerThreshold(float threshold) { throw new RuntimeException("Stub!"); }

    public float getTriggerThreshold() { throw new RuntimeException("Stub!"); }

    public int getGamepadId() { throw new RuntimeException("Stub!"); }

    public void copy(Gamepad gamepad) { throw new RuntimeException("Stub!"); }

    public void reset() { throw new RuntimeException("Stub!"); }

    public boolean atRest() { throw new RuntimeException("Stub!"); }

    public void setLedColor(double r, double g, double b, int durationMs) { throw new RuntimeException("Stub!"); }

    public void rumble(int durationMs) { throw new RuntimeException("Stub!"); }

    public void rumble(double rumble1, double rumble2, int durationMs) { throw new RuntimeException("Stub!"); }

    public void stopRumble() { throw new RuntimeException("Stub!"); }

    public void rumbleBlips(int count) { throw new RuntimeException("Stub!"); }

    public boolean isRumbling() { throw new RuntimeException("Stub!"); }

    public void resetEdgeDetection() { throw new RuntimeException("Stub!"); }

    public boolean dpadUpWasPressed() { throw new RuntimeException("Stub!"); }

    public boolean dpadUpWasReleased() { throw new RuntimeException("Stub!"); }

    public boolean dpadDownWasPressed() { throw new RuntimeException("Stub!"); }

    public boolean dpadDownWasReleased() { throw new RuntimeException("Stub!"); }

    public boolean dpadLeftWasPressed() { throw new RuntimeException("Stub!"); }

    public boolean dpadLeftWasReleased() { throw new RuntimeException("Stub!"); }

    public boolean dpadRightWasPressed() { throw new RuntimeException("Stub!"); }

    public boolean dpadRightWasReleased() { throw new RuntimeException("Stub!"); }

    public boolean aWasPressed() { throw new RuntimeException("Stub!"); }

    public boolean aWasReleased() { throw new RuntimeException("Stub!"); }

    public boolean bWasPressed() { throw new RuntimeException("Stub!"); }

    public boolean bWasReleased() { throw new RuntimeException("Stub!"); }

    public boolean xWasPressed() { throw new RuntimeException("Stub!"); }

    public boolean xWasReleased() { throw new RuntimeException("Stub!"); }

    public boolean yWasPressed() { throw new RuntimeException("Stub!"); }

    public boolean yWasReleased() { throw new RuntimeException("Stub!"); }

    public boolean guideWasPressed() { throw new RuntimeException("Stub!"); }

    public boolean guideWasReleased() { throw new RuntimeException("Stub!"); }

    public boolean startWasPressed() { throw new RuntimeException("Stub!"); }

    public boolean startWasReleased() { throw new RuntimeException("Stub!"); }

    public boolean backWasPressed() { throw new RuntimeException("Stub!"); }

    public boolean backWasReleased() { throw new RuntimeException("Stub!"); }

    public boolean leftBumperWasPressed() { throw new RuntimeException("Stub!"); }

    public boolean leftBumperWasReleased() { throw new RuntimeException("Stub!"); }

    public boolean rightBumperWasPressed() { throw new RuntimeException("Stub!"); }

    public boolean rightBumperWasReleased() { throw new RuntimeException("Stub!"); }

    public boolean leftStickButtonWasPressed() { throw new RuntimeException("Stub!"); }

    public boolean leftStickButtonWasReleased() { throw new RuntimeException("Stub!"); }

    public boolean rightStickButtonWasPressed() { throw new RuntimeException("Stub!"); }

    public boolean rightStickButtonWasReleased() { throw new RuntimeException("Stub!"); }

    public boolean circleWasPressed() { throw new RuntimeException("Stub!"); }

    public boolean circleWasReleased() { throw new RuntimeException("Stub!"); }

    public boolean crossWasPressed() { throw new RuntimeException("Stub!"); }

    public boolean crossWasReleased() { throw new RuntimeException("Stub!"); }

    public boolean triangleWasPressed() { throw new RuntimeException("Stub!"); }

    public boolean triangleWasReleased() { throw new RuntimeException("Stub!"); }

    public boolean squareWasPressed() { throw new RuntimeException("Stub!"); }

    public boolean squareWasReleased() { throw new RuntimeException("Stub!"); }

    public boolean shareWasPressed() { throw new RuntimeException("Stub!"); }

    public boolean shareWasReleased() { throw new RuntimeException("Stub!"); }

    public boolean optionsWasPressed() { throw new RuntimeException("Stub!"); }

    public boolean optionsWasReleased() { throw new RuntimeException("Stub!"); }

    public boolean touchpadWasPressed() { throw new RuntimeException("Stub!"); }

    public boolean touchpadWasReleased() { throw new RuntimeException("Stub!"); }

    public boolean psWasPressed() { throw new RuntimeException("Stub!"); }

    public boolean psWasReleased() { throw new RuntimeException("Stub!"); }

    public boolean leftTriggerWasPressed() { throw new RuntimeException("Stub!"); }

    public boolean leftTriggerWasReleased() { throw new RuntimeException("Stub!"); }

    public boolean rightTriggerWasPressed() { throw new RuntimeException("Stub!"); }

    public boolean rightTriggerWasReleased() { throw new RuntimeException("Stub!"); }
}
