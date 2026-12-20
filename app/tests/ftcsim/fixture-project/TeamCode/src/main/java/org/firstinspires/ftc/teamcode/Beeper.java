package org.firstinspires.ftc.teamcode;

import android.media.ToneGenerator;
import android.os.SystemClock;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;

/**
 * Uses an Android class the simulator has (SystemClock) and one it does not (ToneGenerator): the report names only the
 * second.
 */
@TeleOp(name = "Beeper")
public class Beeper extends LinearOpMode {
    @Override
    public void runOpMode() {
        ToneGenerator tone = new ToneGenerator(0, 50);
        waitForStart();
        long start = SystemClock.elapsedRealtime();
        while (opModeIsActive() && SystemClock.elapsedRealtime() - start < 1000) {
            tone.startTone(ToneGenerator.TONE_PROP_BEEP);
            sleep(250);
        }
    }
}
