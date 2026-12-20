package com.kinetic.desktop.config;

/** A file that is not a robot configuration Kinetic can read (not XML, or no {@code Robot} element). */
public final class ConfigException extends Exception {
    private static final long serialVersionUID = 1L;

    public ConfigException(String message) {
        super(message);
    }

    public ConfigException(String message, Throwable cause) {
        super(message, cause);
    }
}
