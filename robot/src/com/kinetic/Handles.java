// SPDX-License-Identifier: Apache-2.0
package com.kinetic;

import java.util.concurrent.ConcurrentHashMap;

/** The handles and builders the API gives out: one cached instance per name. */
final class Handles {
    private static final ConcurrentHashMap<String, KineticTopic> TOPICS = new ConcurrentHashMap<String, KineticTopic>();
    private static final ConcurrentHashMap<String, KineticGroup> GROUPS = new ConcurrentHashMap<String, KineticGroup>();
    private static final ConcurrentHashMap<String, KineticPidf> PIDFS = new ConcurrentHashMap<String, KineticPidf>();
    private static final ConcurrentHashMap<String, KineticOdometry> ODOMETRY =
            new ConcurrentHashMap<String, KineticOdometry>();
    private static final ConcurrentHashMap<String, KineticVision> VISION = new ConcurrentHashMap<String, KineticVision>();
    private static final ConcurrentHashMap<String, KineticMechanism> MECHANISMS =
            new ConcurrentHashMap<String, KineticMechanism>();
    private static final ConcurrentHashMap<String, KineticDrive> DRIVES = new ConcurrentHashMap<String, KineticDrive>();
    private static final ConcurrentHashMap<String, KineticGains> GAINS = new ConcurrentHashMap<String, KineticGains>();
    private static final ConcurrentHashMap<String, KineticMechanismControl> MECHANISM_CONTROLS =
            new ConcurrentHashMap<String, KineticMechanismControl>();
    private static final ConcurrentHashMap<String, KineticControls> CONTROLS =
            new ConcurrentHashMap<String, KineticControls>();
    private static final KineticTopic NULL_TOPIC = new KineticTopic(null);

    private Handles() {
    }

    /** See {@link Kinetic#topic(String)}. */
    static KineticTopic topic(String name) {
        if (name == null) return NULL_TOPIC;
        KineticTopic h = TOPICS.get(name);
        if (h == null) {
            KineticTopic n = new KineticTopic(name);
            h = TOPICS.putIfAbsent(name, n);
            if (h == null) h = n;
        }
        return h;
    }

    /** See {@link Kinetic#group(String)}. */
    static KineticGroup group(String prefix) {
        String key = prefix == null ? "" : prefix;
        KineticGroup g = GROUPS.get(key);
        if (g != null) return g;
        String norm = KineticGroup.normalize(key);
        g = GROUPS.get(norm);
        if (g == null) {
            KineticGroup n = new KineticGroup(norm);
            g = GROUPS.putIfAbsent(norm, n);
            if (g == null) g = n;
        }
        GROUPS.putIfAbsent(key, g);
        return g;
    }

    /** See {@link Kinetic#odometry(String)}. */
    static KineticOdometry odometry(String name) {
        String key = name == null ? "" : name;
        KineticOdometry o = ODOMETRY.get(key);
        if (o == null) {
            KineticOdometry n = new KineticOdometry(name);
            o = ODOMETRY.putIfAbsent(key, n);
            if (o == null) o = n;
        }
        return o;
    }

    /** See {@link Kinetic#vision(String)}. */
    static KineticVision vision(String name) {
        String key = name == null ? "" : name;
        KineticVision v = VISION.get(key);
        if (v == null) {
            KineticVision n = new KineticVision(name);
            v = VISION.putIfAbsent(key, n);
            if (v == null) v = n;
        }
        return v;
    }

    /** See {@link Kinetic#mechanism(String)}. */
    static KineticMechanism mechanism(String name) {
        String key = name == null ? "" : name;
        KineticMechanism m = MECHANISMS.get(key);
        if (m == null) {
            KineticMechanism n = new KineticMechanism(name);
            m = MECHANISMS.putIfAbsent(key, n);
            if (m == null) m = n;
        }
        return m;
    }

    /** See {@link Kinetic#mechanismControl}. */
    static KineticMechanismControl mechanismControl(String name, KineticMechanismControl.Type type) {
        String key = name == null ? "" : name;
        KineticMechanismControl c = MECHANISM_CONTROLS.get(key);
        if (c == null) {
            KineticMechanismControl n = new KineticMechanismControl(name, type);
            c = MECHANISM_CONTROLS.putIfAbsent(key, n);
            if (c == null) c = n;
        }
        return c;
    }

    /** See {@link Kinetic#drive(String)}. */
    static KineticDrive drive(String name) {
        String key = name == null ? "" : name;
        KineticDrive d = DRIVES.get(key);
        if (d == null) {
            KineticDrive n = new KineticDrive(name);
            d = DRIVES.putIfAbsent(key, n);
            if (d == null) d = n;
        }
        return d;
    }

    /** See {@link Kinetic#controls(String)}. */
    static KineticControls controls(String name) {
        String key = KineticControls.mapName(name);
        KineticControls c = CONTROLS.get(key);
        if (c == null) {
            synchronized (CONTROLS) {
                c = CONTROLS.get(key);
                if (c == null) {
                    if (CONTROLS.size() >= KineticControls.MAX_MAPS) {
                        Kinetic.failOnce("controls", key, new IllegalStateException("more than "
                                + KineticControls.MAX_MAPS + " control maps; this one is ignored"));
                        return new KineticControls(key, true);
                    }
                    c = new KineticControls(key, false);
                    CONTROLS.put(key, c);
                    Kinetic.core().addCycleHook(FLUSH_CONTROLS);
                }
            }
        }
        c.flush();
        return c;
    }

    /** Publishes control-map changes that waited for more calls; runs before every broadcaster cycle. */
    private static final Runnable FLUSH_CONTROLS = new Runnable() {
        @Override
        public void run() {
            flushControls();
        }
    };

    static void flushControls() {
        for (KineticControls c : CONTROLS.values()) c.flush();
    }

    /** Forgets every control map (tests; the published topics stay). */
    static void clearControls() {
        CONTROLS.clear();
    }

    /** See {@link Kinetic#pidf}. */
    static KineticPidf pidf(String name, double kP, double kI, double kD, double kF) {
        String key = name == null ? "" : name;
        KineticPidf p = PIDFS.get(key);
        if (p == null) {
            KineticPidf n = new KineticPidf(name, kP, kI, kD, kF);
            p = PIDFS.putIfAbsent(key, n);
            if (p == null) {
                p = n;
                p.publish(); // the app lists the gains before the first p() call
            }
        }
        return p;
    }

    /** See {@link Kinetic#gains}. */
    static KineticGains gains(String name, KineticGains defaults) {
        if (name == null) return defaults != null ? defaults : new KineticGains();
        KineticGains g = GAINS.get(name);
        if (g == null) {
            KineticGains n = defaults == null ? new KineticGains() : defaults.bound() ? defaults.copy() : defaults;
            g = GAINS.putIfAbsent(name, n);
            if (g == null) {
                g = n;
                try {
                    g.bind(name);
                } catch (Throwable t) {
                    Kinetic.failOnce("gains", name, t);
                }
            }
        }
        return g;
    }
}
