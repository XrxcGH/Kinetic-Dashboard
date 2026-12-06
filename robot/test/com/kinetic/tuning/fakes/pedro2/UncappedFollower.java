package com.kinetic.tuning.fakes.pedro2;

/**
 * A follower with the 2.x loop switches but no max power and no heading switch (synthetic): Kinetic refuses a power cap
 * below 1 on it, and refuses the heading loop by name, both before any hardware is touched.
 */
public class UncappedFollower {
    public int deactivations;

    public void update() {
    }

    public boolean isBusy() {
        return false;
    }

    public void breakFollowing() {
    }

    public void activateAllPIDFs() {
    }

    public void deactivateAllPIDFs() {
        deactivations++;
    }

    public void activateTranslational() {
    }

    public void holdPoint(Pose pose) {
    }

    public Pose getPose() {
        return new Pose();
    }
}
