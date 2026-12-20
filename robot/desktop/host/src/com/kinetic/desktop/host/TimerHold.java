package com.kinetic.desktop.host;

/**
 * Holds Windows' 1 ms system timer for the life of the process (FS0): the JVM raises the timer resolution while any
 * thread sleeps for a time that is not a multiple of 10 ms, so one daemon thread sleeping {@code Long.MAX_VALUE} ms
 * keeps short sleeps and parks near 1 ms instead of 15.6 ms. Other systems need nothing.
 */
final class TimerHold {
    private static Thread thread;

    private TimerHold() { }

    static synchronized void hold() {
        if (thread != null || !System.getProperty("os.name", "").startsWith("Windows")) return;
        thread = new Thread(() -> {
            while (true) {
                try {
                    Thread.sleep(Long.MAX_VALUE); // not a multiple of 10: the JVM holds the 1 ms timer while it sleeps
                } catch (InterruptedException ignored) {
                    // keep holding
                }
            }
        }, "Kinetic timer hold");
        thread.setDaemon(true);
        thread.start();
    }

    static synchronized boolean held() {
        return thread != null && thread.isAlive();
    }
}
