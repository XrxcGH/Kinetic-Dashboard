package org.firstinspires.ftc.teamcode;

// Synthetic test fixture shaped like a Road Runner 0.5 DriveConstants file, indented with tabs.
public class DriveConstants {
	public static final double TICKS_PER_REV = 537.7;
	public static double MAX_RPM = 312;

	/* Feedforward: power per in/s. */
	public static double kV = 1.0 / rpmToVelocity(MAX_RPM);
	public static double kA = 0;
	public static double kStatic = 0;
	public static float GAIN_F = 0.5f;
	public static int TRIALS = 3;

	public static PIDCoefficients TRANSLATIONAL_PID = new PIDCoefficients(8, 0, 0);
	public static RevHubOrientationOnRobot.LogoFacingDirection LOGO_FACING_DIR =
			RevHubOrientationOnRobot.LogoFacingDirection.UP;
	public static Class<?> DRIVE_CLASS = MecanumDrive.class;

	public double notStatic = 2.0;

	public static double rpmToVelocity(double rpm) {
		return rpm * 2 * Math.PI * 1.88 / 60.0;
	}
}
