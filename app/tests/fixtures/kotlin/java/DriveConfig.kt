package org.firstinspires.ftc.teamcode

/* Synthetic fixture: a Kotlin file kept in src/main/java (Kotlin allows it), with a class, its companion object, and a
   nested /* block */ comment. */
class DriveConfig(private val name: String) : Any() {
    var instanceSpeed = 0.5

    companion object {
        @JvmField var TRACK_WIDTH_IN = 13.5
        @JvmField
        var STRAFE_MULT: Double = 1.1
    }

    class Params {
        var inPerTick = 1.0
        var lateralInPerTick = inPerTick
    }
}
