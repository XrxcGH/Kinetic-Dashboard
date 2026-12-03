package com.kinetic.adapt.fakes.panels;

/** Plugin shapes whose state cannot be read (a future Panels release that renamed a member). */
public final class OddPlugins {
    private OddPlugins() {
    }

    /** No static INSTANCE. */
    public static final class NoInstance extends PanelsPlugin<LimelightProxyConfig> {
        public NoInstance() {
            super(new LimelightProxyConfig());
        }
    }

    /** An INSTANCE but no getConfig(). */
    public static final class NoConfigGetter {
        public static final NoConfigGetter INSTANCE = new NoConfigGetter();
    }

    /** A config without an isEnabled() getter. */
    public static final class BareConfig {
        public boolean enabled = true;
    }

    /** An INSTANCE whose getConfig() returns a config without isEnabled(). */
    public static final class BareConfigPlugin {
        public static final BareConfigPlugin INSTANCE = new BareConfigPlugin();

        public Object getConfig() {
            return new BareConfig();
        }
    }

    /** An INSTANCE whose getConfig() returns null (not set up yet). */
    public static final class NullConfigPlugin {
        public static final NullConfigPlugin INSTANCE = new NullConfigPlugin();

        public Object getConfig() {
            return null;
        }
    }

    /** An INSTANCE whose getConfig() throws. */
    public static final class ThrowingPlugin {
        public static final ThrowingPlugin INSTANCE = new ThrowingPlugin();

        public Object getConfig() {
            throw new IllegalStateException("not ready");
        }
    }
}
