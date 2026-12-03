package com.kinetic.adapt.fakes.panels;

/** A team's config subclass that turns the LimelightProxy plugin off. */
public class TeamLimelightOff extends LimelightProxyConfig {
    @Override
    public boolean isEnabled() {
        return false;
    }
}
