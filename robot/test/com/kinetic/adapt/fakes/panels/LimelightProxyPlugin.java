package com.kinetic.adapt.fakes.panels;

/**
 * Synthetic stand-in for the LimelightProxy plugin, a Kotlin object: one static {@code INSTANCE} (the probe maps the
 * real plugin class name to this class).
 */
public final class LimelightProxyPlugin extends PanelsPlugin<LimelightProxyConfig> {
    public static final LimelightProxyPlugin INSTANCE = new LimelightProxyPlugin();

    private LimelightProxyPlugin() {
        super(new LimelightProxyConfig());
    }

    /** Restores the default config (tests). */
    public static void reset() {
        INSTANCE.setConfig(new LimelightProxyConfig());
    }
}
