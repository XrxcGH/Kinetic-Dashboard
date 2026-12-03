package com.kinetic.adapt.fakes.panels;

/**
 * Synthetic stand-in for Panels' base plugin config (written for these tests, not copied): a plugin is on while
 * {@link #isEnabled()} is true. Teams turn a plugin off with a subclass that returns false.
 */
public class BasePluginConfig {
    public boolean isDev() {
        return false;
    }

    public boolean isEnabled() {
        return true;
    }
}
