package com.kinetic.tuning.fakes.rr1;

import com.kinetic.tuning.DriveIO;

/**
 * A synthetic Road Runner 1.0 team drive (shaped like the quickstart's MecanumDrive; no team's real code): a nested
 * Params class reached as MecanumDrive.PARAMS with the six path gains, a public pose field, a Pinpoint localizer, and
 * actionBuilder(Pose2d) whose actions follow the path in time and correct with the gains (1/s, robot frame). The drive
 * IO stands in for the HardwareMap. Nothing is allocated per action loop. The names and values in Params are the
 * quickstart's: Copyright (c) 2014-2022 FIRST, license in app/tests/fixtures/road-runner-quickstart-LICENSE.txt.
 */
public final class MecanumDrive {
    public static class Params {
        public double inPerTick = 1;
        public double maxWheelVel = 50;
        public double minProfileAccel = -30;
        public double maxProfileAccel = 50;
        public double axialGain = 0.0;
        public double lateralGain = 0.0;
        public double headingGain = 0.0;
        public double axialVelGain = 0.0;
        public double lateralVelGain = 0.0;
        public double headingVelGain = 0.0;
    }

    public static Params PARAMS = new Params();
    static final double WHEEL = 60, R = 13.5;
    public static int built;
    public static MecanumDrive last;

    final DriveIO io;
    public final PinpointLocalizer localizer = new PinpointLocalizer();
    public Pose2d pose;
    public int runs;
    final TrajectoryFollow.Odometry odometry = new TrajectoryFollow.Odometry();
    final double[] vel = new double[3], pw = new double[4], zeros = new double[4];

    public MecanumDrive(DriveIO io, Pose2d pose) {
        built++;
        last = this;
        this.io = io;
        this.pose = pose;
    }

    public TrajectoryActionBuilder actionBuilder(Pose2d beginPose) {
        return new TrajectoryActionBuilder(new TrajectoryActionBuilder.Factory() {
            @Override
            public Action make(double[] x, double[] y, double[] h, double[] s) {
                return new FollowTrajectoryAction(x, y, h, s);
            }
        }, beginPose.position.x, beginPose.position.y, beginPose.heading.toDouble());
    }

    /** The quickstart's follow action shape: time-based reference, gains on the robot-frame error. */
    public final class FollowTrajectoryAction implements Action {
        final TrajectoryFollow path;
        long beginNs = -1;

        FollowTrajectoryAction(double[] x, double[] y, double[] h, double[] s) {
            path = new TrajectoryFollow(x, y, h, s, PARAMS.maxWheelVel, PARAMS.maxProfileAccel, -PARAMS.minProfileAccel);
        }

        @Override
        public boolean run(TelemetryPacket p) {
            runs++;
            long now = io.nanoTime();
            if (beginNs < 0) beginNs = now;
            double t = (now - beginNs) / 1e9;
            if (t >= path.duration) {
                io.setPowers(zeros);
                return false;
            }
            Pose2d field = pose;
            if (!odometry.update(io, field, field.position.x, field.position.y, field.heading.toDouble())) return true;
            io.robotVelocity(vel);
            path.sample(t);
            double[] e = odometry.est, r = path.ref;
            double c = Math.cos(e[2]), sn = Math.sin(e[2]);
            double ex = r[0] - e[0], ey = r[1] - e[1];
            double ax = ex * c + ey * sn, ay = -ex * sn + ey * c, eh = TrajectoryFollow.wrap(r[2] - e[2]);
            double vx = r[3] * c + r[4] * sn, vy = -r[3] * sn + r[4] * c;
            Params g = PARAMS;
            double cx = vx + g.axialGain * ax + g.axialVelGain * (vx - vel[0]);
            double cy = vy + g.lateralGain * ay + g.lateralVelGain * (vy - vel[1]);
            double cw = r[5] + g.headingGain * eh + g.headingVelGain * (r[5] - vel[2]);
            double f = cx / WHEEL, l = cy / WHEEL, w = cw * R / WHEEL;
            pw[0] = f - l - w;
            pw[1] = f + l + w;
            pw[2] = f + l - w;
            pw[3] = f - l + w;
            io.setPowers(pw);
            return true;
        }
    }
}
