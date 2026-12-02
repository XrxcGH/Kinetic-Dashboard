package org.firstinspires.ftc.teamcode

import com.qualcomm.robotcore.eventloop.opmode.TeleOp

// Fixture for tests/controlScan.test.mjs: NextFTC-style calls in Kotlin (neutral names).
@TeleOp(name = "Next TeleOp")
class NextTeleOp : NextFTCOpMode() {
    override fun onStartButtonPressed() {
        gamepad1.a().whenBecomesTrue(lift.toHigh)
        gamepad2.rightBumper().whenBecomesTrue { intake.reverse() }
        val strafe = gamepad1.leftStickX
    }
}
