package org.firstinspires.ftc.teamcode

import com.seattlesolvers.solverslib.controller.PIDFController
import com.seattlesolvers.solverslib.hardware.motors.MotorEx
import com.seattlesolvers.solverslib.util.InterpLUT

// Synthetic fixture for tests/javaPatternsFtcLib.test.mjs: the same forms in Kotlin with SolversLib (no `new`, no `;`).
class FtcLibShooter(private val flywheel: MotorEx, private val arm: MotorEx) {
    private val armPid = PIDFController(0.02, 0.0, 0.001, 0.0)
    private val lut = InterpLUT()

    init {
        flywheel.setVeloCoefficients(0.6, 0.03, 0.0)
        flywheel.setFeedforwardCoefficients(0.92, 0.47, 0.3)
        arm.setPositionCoefficient(0.05)
        lut.add(24.0, 0.45)
        lut.add(36.0, 0.52)
        lut.createLUT()
    }

    companion object {
        @JvmField var LAUNCH_KP = 0.004
        const val MAX_RPM = 6000
    }
}
