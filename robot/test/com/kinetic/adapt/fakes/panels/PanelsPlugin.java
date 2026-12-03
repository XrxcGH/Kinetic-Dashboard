package com.kinetic.adapt.fakes.panels;

/** Synthetic stand-in for Panels' generic plugin base class: it holds the config Panels chose for the plugin. */
public abstract class PanelsPlugin<T extends BasePluginConfig> {
    private Object config;

    protected PanelsPlugin(T baseConfig) {
        config = baseConfig;
    }

    public BasePluginConfig getConfig() {
        return (BasePluginConfig) config;
    }

    /** Panels swaps in the team's config subclass when it finds one. */
    public void setConfig(Object newConfig) {
        config = newConfig;
    }
}
