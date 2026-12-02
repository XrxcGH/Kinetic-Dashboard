package org.firstinspires.ftc.teamcode

import com.qualcomm.robotcore.eventloop.opmode.OpMode
import com.qualcomm.robotcore.eventloop.opmode.TeleOp

// Fixture for tests/controlScan.test.mjs: a TeleOp in the Gradle Kotlin source set (src/main/kotlin, neutral names).
@TeleOp(name = "Kotlin TeleOp")
class KotlinTeleOp : OpMode() {
    override fun init() {}

    override fun loop() {
        if (gamepad1.y) claw.close()
    }
}