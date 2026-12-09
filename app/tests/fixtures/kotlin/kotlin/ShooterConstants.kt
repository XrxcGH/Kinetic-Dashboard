package org.firstinspires.ftc.teamcode

import com.acmerobotics.dashboard.config.Config

// Synthetic fixture for tests/writeCodeKotlin.test.mjs (INTEROP-SPEC §6.8): every Kotlin form Write to code meets.
// Neutral names, no team code.  Copied into a temporary project before any write.
@Config
object ShooterConstants {
    /** Flywheel proportional gain. */
    @JvmField var FLYWHEEL_KP = 0.012 // tuned on the bench
    @JvmField
    var FLYWHEEL_KV: Double = 0.00042
    var TARGET_RPM = 3200
    @JvmField var HOOD_ANGLE = 0.35f
    @JvmField var SPIN_UP_MS = 1500L
    @JvmField var USE_VOLTAGE_COMP = true
    @JvmField var LABEL = "near"
    @JvmField var GAINS = doubleArrayOf(0.1, 0.0, 0.002)
    @JvmField var MODE: FeedMode = FeedMode.ONE_AT_A_TIME
    @JvmField var COMPUTED = 48.0 / 2000
    const val MAX_RPM = 6000
    val WHEEL_DIAMETER_IN = 4.0
    lateinit var name: String

    object Hood {
        @JvmField var MIN = 0.1
        @JvmField var MAX = 0.9
    }

    fun rpmToPower(rpm: Double): Double {
        val local = rpm / MAX_RPM
        return local
    }
}

enum class FeedMode { CONTINUOUS, ONE_AT_A_TIME }
