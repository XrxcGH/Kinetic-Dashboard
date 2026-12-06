package com.kinetic.tuning.fakes.rr1;

import com.kinetic.tuning.DriveIO;

/**
 * A synthetic Road Runner 1.0 tank drive (shaped like the quickstart's TankDrive; no team's real code): Params with the
 * Ramsete and turn gains, a public pose field, no dead-wheel localizer, and actionBuilder(Pose2d) whose actions follow
 * the path with a Ramsete-style law. The drive IO (two sides) stands in for the HardwareMap.
 */
public final class TankDrive {
    public static class Params {
        public double inPerTick = 0;
        public double maxWheelVel = 50;
        public double minProfileAccel = -30;
        public double maxProfileAccel = 50;
        public double ramseteZeta = 0.7;
        public double ramseteBBar = 2.0;
        public double turnGain = 0.0;
        public double turnVelGain = 0.0;
    }

    public static Params PARAMS = new Params();
    static final double WHEEL = 60, HALF_TRACK = 7;

    final DriveIO io;
    public Pose2d pose;
    final TrajectoryFollow.Odometry odometry = new TrajectoryFollow.Odometry();
    final double[] pw = new double[2], zeros = new double[2];

    public TankDrive(DriveIO io, Pose2d pose) {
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

    public final class FollowTrajectoryAction implements Action {
        final TrajectoryFollow path;
        long beginNs = -1;

        FollowTrajectoryAction(double[] x, double[] y, double[] h, double[] s) {
            path = new TrajectoryFollow(x, y, h, s, PARAMS.maxWheelVel, PARAMS.maxProfileAccel, -PARAMS.minProfileAccel);
        }

        @Override
        public boolean run(TelemetryPacket p) {
            long now = io.nanoTime();
            if (beginNs < 0) beginNs = now;
            double t = (now - beginNs) / 1e9;
            if (t >= path.duration) {
                io.setPowers(zeros);
                return false;
            }
            Pose2d field = pose;
            if (!odometry.update(io, field, field.position.x, field.position.y, field.heading.toDouble())) return true;
            path.sample(t);
            double[] e = odometry.est, r = path.ref;
            double c = Math.cos(e[2]), sn = Math.sin(e[2]);
            double ex = r[0] - e[0], ey = r[1] - e[1];
            double ax = ex * c + ey * sn, ay = -ex * sn + ey * c, eh = TrajectoryFollow.wrap(r[2] - e[2]);
            double v = r[3] * Math.cos(r[2]) + r[4] * Math.sin(r[2]), w = r[5];
            double k = 2 * PARAMS.ramseteZeta * Math.sqrt(w * w + PARAMS.ramseteBBar * v * v);
            double sinc = Math.abs(eh) < 1e-6 ? 1 : Math.sin(eh) / eh;
            double cv = v * Math.cos(eh) + k * ax;
            double cw = w + k * eh + PARAMS.ramseteBBar * v * sinc * ay;
            pw[0] = (cv - cw * HALF_TRACK) / WHEEL;
            pw[1] = (cv + cw * HALF_TRACK) / WHEEL;
            io.setPowers(pw);
            return true;
        }
    }
}
