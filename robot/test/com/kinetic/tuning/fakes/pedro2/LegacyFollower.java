package com.kinetic.tuning.fakes.pedro2;

/** A follower without the 2.x loop switches or a max power (synthetic): PIDF_LOOP refuses it by name. */
public class LegacyFollower {
    public void update() {
    }

    public boolean isBusy() {
        return false;
    }

    public void breakFollowing() {
    }

    public void activateAllPIDFs() {
    }

    public Pose getPose() {
        return new Pose();
    }
}
