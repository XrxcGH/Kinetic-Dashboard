// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/** Small stream and thread helpers shared inside this package. */
final class Io {
    private Io() {
    }

    /** Every byte left in the stream (the caller closes it). */
    static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int n;
        while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
        return bo.toByteArray();
    }

    /** Starts a daemon thread with this name. */
    static void daemon(String name, Runnable r) {
        Thread t = new Thread(r, name);
        t.setDaemon(true);
        t.start();
    }

    /** One thread, so files are written in the order asked for; it ends after 30 s without work. */
    private static final ThreadPoolExecutor DISK = new ThreadPoolExecutor(1, 1, 30, TimeUnit.SECONDS,
            new LinkedBlockingQueue<Runnable>(), new ThreadFactory() {
                @Override
                public Thread newThread(Runnable r) {
                    Thread t = new Thread(r, "kinetic-disk");
                    t.setDaemon(true);
                    return t;
                }
            });

    static {
        DISK.allowCoreThreadTimeOut(true);
    }

    /** Runs before a synced file takes the old one's place: a slow disk (a test seam). */
    static volatile Runnable slowDisk;

    /**
     * Runs {@code r} on the disk thread. A connection's own thread never waits for the disk: it could not read a STOP
     * meanwhile.
     */
    static void onDisk(Runnable r) {
        DISK.execute(r);
    }

    /** The file as UTF-8 text. */
    static String readFile(File f) throws IOException {
        InputStream in = new FileInputStream(f);
        try {
            return new String(readAll(in), WsCodec.UTF8);
        } finally {
            in.close();
        }
    }

    /**
     * Replaces the file so that a power loss at any moment leaves a readable copy for {@link #readSaved}: the new text
     * goes to "&lt;name&gt;.tmp" and is synced, then takes the file's place. Android replaces the file in one step; where
     * the system cannot (Windows), the old file is "&lt;name&gt;.bak" until the new one is in place. When it throws, the
     * old file is still there.
     */
    static synchronized void writeSaved(File f, String text) throws IOException {
        File tmp = sibling(f, ".tmp"), bak = sibling(f, ".bak");
        boolean done = false;
        try {
            FileOutputStream out = new FileOutputStream(tmp);
            try {
                out.write(text.getBytes(WsCodec.UTF8));
                out.flush();
                try {
                    out.getFD().sync();
                } catch (IOException ignored) {
                    // some file systems cannot sync
                }
            } finally {
                out.close();
            }
            Runnable slow = slowDisk;
            if (slow != null) slow.run();
            replace(f, tmp, bak);
            done = true;
        } finally {
            if (!done) tmp.delete();
        }
    }

    /** Puts the temporary file in the file's place. When it throws, the old file is still there. */
    private static void replace(File f, File tmp, File bak) throws IOException {
        if (!tmp.renameTo(f)) {
            if (f.exists()) {
                bak.delete();
                if (!f.renameTo(bak)) throw new IOException("Cannot replace " + f);
            }
            if (!tmp.renameTo(f)) {
                bak.renameTo(f);
                throw new IOException("Cannot rename " + tmp + " to " + f);
            }
        }
        bak.delete();
    }

    /**
     * The text of a JSON file written by {@link #writeSaved}; null when there is none. When the file is missing or is not
     * complete JSON, a complete temporary file or backup takes its place first (logged; {@code log} may be null). A
     * damaged file without such a copy is returned as it is.
     *
     * <p>A complete temporary file next to a complete file is the newer one: a write deletes or renames its temporary
     * file, so one is left only when the power went before the rename was on the disk. File times cannot tell, because
     * a Control Hub starts with a wrong clock.
     */
    static String readSaved(File f, KineticCore log) throws IOException {
        File from = null;
        boolean newer = false;
        String text = null;
        IOException unreadable = null;
        synchronized (Io.class) {
            File tmp = sibling(f, ".tmp"), bak = sibling(f, ".bak");
            try {
                if (f.isFile()) text = readFile(f);
            } catch (IOException e) {
                unreadable = e;
            }
            if (isJson(text)) {
                String t = readCopy(tmp);
                newer = isJson(t) && !t.equals(text);
                if (!newer) {
                    // leftovers of an interrupted write: they must not come back when a person deletes the file
                    tmp.delete();
                    bak.delete();
                    return text;
                }
                try {
                    replace(f, tmp, bak);
                } catch (IOException ignored) {
                    // the newer text is used all the same
                }
                from = tmp;
                text = t;
            }
            for (File c : new File[]{tmp, bak}) { // the temporary file is the newer one
                if (from != null) break;
                String t = readCopy(c);
                if (!isJson(t)) continue;
                // now, because the next write starts by overwriting the temporary file
                if (!c.renameTo(f) && f.delete()) c.renameTo(f);
                from = c;
                text = t;
            }
        }
        if (from == null && unreadable != null) throw unreadable;
        if (newer && log != null) {
            log.logInternal("warn", "Used the newer copy of " + f + " from " + from.getName()
                    + " (the power went before the last save took the place of the older one)");
        } else if (from != null && log != null) {
            log.logInternal("warn", "Restored " + f + " from " + from.getName() + " (its last write was interrupted)");
        }
        return text;
    }

    /** The text of a copy, or null when there is none to read. */
    private static String readCopy(File c) {
        try {
            return c.isFile() ? readFile(c) : null;
        } catch (IOException e) {
            return null;
        }
    }

    private static File sibling(File f, String suffix) {
        return new File(f.getParentFile(), f.getName() + suffix);
    }

    private static boolean isJson(String text) {
        if (text == null) return false;
        try {
            Json.parse(text);
            return true;
        } catch (RuntimeException e) {
            return false;
        }
    }
}
