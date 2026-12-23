// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.lang.annotation.Annotation;
import java.lang.reflect.Field;
import java.lang.reflect.Modifier;

/**
 * The one background search of the app's classes for FTC Dashboard {@code @Config} classes, whose fields become
 * tunables. Its state is guarded by the lock of {@link Tunables}.
 */
final class ConfigClassScan {
    /** A {@code @Config} class that also has an annotation with this simple name is skipped (the SDK's and others'). */
    static final String DISABLED_ANNOTATION = "Disabled";
    /** Name of the one background thread that searches the app's classes. */
    static final String SCAN_THREAD_NAME = "kinetic-config-scan";
    /**
     * Package prefixes the class listing skips: the JDK, Android, Kotlin, the FTC SDK, and common libraries, never team
     * code (the SDK's {@code org.firstinspires.ftc.teamcode} is listed).
     */
    private static final String[] SCAN_SKIP = {"java.", "javax.", "jdk.", "sun.", "com.sun.", "android.",
            "androidx.", "dalvik.", "kotlin.", "kotlinx.", "com.google.", "com.vuforia.", "com.qualcomm.",
            "org.firstinspires.ftc.robotcore.", "org.firstinspires.ftc.robotserver.", "org.firstinspires.inspection.",
            "org.opencv.", "org.openftc.", "org.tensorflow.", "org.intellij.", "org.jetbrains.", "org.apache.",
            "org.json.", "junit.", "org.junit.", "okhttp3.", "okio.", "fi.iki.elonen.", "com.kinetic.",
            "com.acmerobotics.dashboard."};

    private final KineticCore core;
    private final Tunables tunables;
    private final TunableRegistry registry;
    private Tunables.AppClasses appClasses;
    private String configAnnotation = Tunables.FTC_DASHBOARD_CONFIG;
    /** True once the search was asked for (read without the lock, so a repeated request allocates nothing). */
    private volatile boolean scanRequested;
    private boolean scanStarted;
    private Thread scanThread;

    ConfigClassScan(KineticCore core, Tunables tunables, TunableRegistry registry) {
        this.core = core;
        this.tunables = tunables;
        this.registry = registry;
    }

    /** See {@link Tunables#scanSkips}. */
    static boolean scanSkips(String className) {
        if (className == null) return true;
        for (String p : SCAN_SKIP) {
            if (className.startsWith(p)) return true;
        }
        return false;
    }

    /** See {@link Tunables#setAppClasses}. */
    void setAppClasses(Tunables.AppClasses source) {
        boolean start;
        synchronized (tunables) {
            appClasses = source;
            start = source != null && scanRequested && !scanStarted;
            if (start) scanStarted = true;
        }
        if (start) startScan(source);
    }

    /** Tests: the annotation that marks a class to register (FTC Dashboard's {@code @Config} by default). */
    void useConfigAnnotation(String name) {
        synchronized (tunables) {
            configAnnotation = name;
        }
    }

    /** Tests: the search thread, or null before it starts. */
    Thread scanThread() {
        synchronized (tunables) {
            return scanThread;
        }
    }

    /** See {@link Tunables#scanAnnotationsAsync}. */
    void scanAnnotationsAsync() {
        if (scanRequested) return;
        Tunables.AppClasses src;
        synchronized (tunables) {
            if (scanRequested) return;
            scanRequested = true;
            src = appClasses;
            if (src != null) scanStarted = true;
        }
        if (src == null) {
            core.logInternal("info", "FTC Dashboard @Config classes are added once the Robot Controller app lists the"
                    + " app's classes (on the robot only)");
            return;
        }
        startScan(src);
    }

    private void startScan(final Tunables.AppClasses src) {
        final String annotation;
        synchronized (tunables) {
            annotation = configAnnotation;
        }
        Thread t = new Thread(new Runnable() {
            @Override
            public void run() {
                Iterable<Class<?>> classes;
                try {
                    classes = src.list();
                } catch (Throwable e) {
                    core.logInternal("warn", "Cannot list the app's classes to find FTC Dashboard @Config classes: "
                            + e);
                    return;
                }
                registerConfigClasses(classes, annotation);
            }
        }, SCAN_THREAD_NAME);
        t.setDaemon(true);
        t.setPriority(Thread.MIN_PRIORITY);
        synchronized (tunables) {
            scanThread = t;
        }
        t.start();
    }

    /**
     * Registers the classes annotated with {@code annotation} (matched by its full name) with source
     * {@link Tunables#SOURCE_FTC_DASHBOARD}, the way FTC Dashboard reads them: the group is the annotation's
     * {@code value} or the class's simple name, and each public static non-final field is registered through
     * {@link Tunables#registerField} (a plain-class field as a nested group). A class that also has an annotation named
     * {@code Disabled} is skipped, and so is a class already walked by {@link Tunables#register} (given to it, or nested
     * in a class given to it). Never throws.
     *
     * @return the number of classes registered
     */
    int registerConfigClasses(Iterable<Class<?>> classes, String annotation) {
        if (classes == null || annotation == null) return 0;
        int found = 0, before = tunables.size();
        try {
            for (Class<?> c : classes) {
                if (c == null) continue;
                Annotation cfg = annotationNamed(c, annotation, false);
                if (cfg == null || annotationNamed(c, DISABLED_ANNOTATION, true) != null) continue;
                if (alreadyWalked(c)) {
                    core.logInternal("info", c.getName() + " is already registered with Kinetic.tunables; its @Config"
                            + " fields keep their Kinetic names");
                    continue;
                }
                Field[] fs;
                try {
                    fs = c.getFields();
                } catch (Throwable t) {
                    core.logInternal("warn", "Cannot read the fields of " + c.getName() + ": " + t);
                    continue;
                }
                String group = configGroup(c, cfg);
                found++;
                for (Field f : fs) {
                    int mod = f.getModifiers();
                    if (!Modifier.isStatic(mod) || Modifier.isFinal(mod) || f.isSynthetic()) continue;
                    tunables.registerField(group, f.getName(), f, null, Tunables.SOURCE_FTC_DASHBOARD);
                }
            }
        } catch (Throwable t) {
            core.logInternal("warn", "The search for FTC Dashboard @Config classes stopped: " + t);
        }
        int added = tunables.size() - before;
        core.logInternal("info", found == 0 ? "Found no FTC Dashboard @Config classes"
                : "Found " + found + (found == 1 ? " FTC Dashboard @Config class" : " FTC Dashboard @Config classes")
                + " and added " + added + (added == 1 ? " tunable" : " tunables"));
        return found;
    }

    /**
     * True when {@link Tunables#register} already walked {@code c}: it was given to it, or it is a static nested
     * class of one that was (the class walk covers static nested classes), so its fields keep their Kinetic names.
     */
    private boolean alreadyWalked(Class<?> c) {
        synchronized (tunables) {
            try {
                for (Class<?> k = c; k != null;
                        k = Modifier.isStatic(k.getModifiers()) ? k.getEnclosingClass() : null) {
                    if (registry.registered.contains(k)) return true;
                }
            } catch (Throwable ignored) {
                // an enclosing class that cannot load: only the class itself counts
            }
            return registry.registered.contains(c);
        }
    }

    /**
     * The annotation on {@code c} whose type has the full name (or, with {@code simple}, the simple name)
     * {@code name}; null when there is none or the annotations cannot be read.
     */
    private static Annotation annotationNamed(Class<?> c, String name, boolean simple) {
        try {
            for (Annotation a : c.getDeclaredAnnotations()) {
                Class<?> t = a.annotationType();
                if (name.equals(simple ? t.getSimpleName() : t.getName())) return a;
            }
        } catch (Throwable ignored) {
            // an annotation whose class is missing: treat the class as unannotated
        }
        return null;
    }

    /** FTC Dashboard's group name: the annotation's non-empty {@code value}, else the class's simple name. */
    private static String configGroup(Class<?> c, Annotation cfg) {
        try {
            Object v = cfg.annotationType().getMethod("value").invoke(cfg);
            if (v instanceof String && !((String) v).trim().isEmpty()) return ((String) v).trim();
        } catch (Throwable ignored) {
            // no value: the class name below
        }
        String s = c.getSimpleName();
        return s == null || s.isEmpty() ? TunableRegistry.groupName(c, c) : s;
    }
}
