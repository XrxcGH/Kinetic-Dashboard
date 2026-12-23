// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;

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
            done = true;
        } finally {
            if (!done) tmp.delete();
        }
    }

    /**
     * The text of a JSON file written by {@link #writeSaved}; null when there is none. When the file is missing or is not
     * complete JSON, a complete temporary file or backup takes its place first (logged; {@code log} may be null). A
     * damaged file without such a copy is returned as it is.
     */
    static String readSaved(File f, KineticCore log) throws IOException {
        File from = null;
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
                // leftovers of an interrupted write: they must not come back when a person deletes the file
                tmp.delete();
                bak.delete();
                return text;
            }
            for (File c : new File[]{tmp, bak}) { // the temporary file is the newer one
                String t = null;
                try {
                    if (c.isFile()) t = readFile(c);
                } catch (IOException ignored) {
                    // no copy to use
                }
                if (!isJson(t)) continue;
                // now, because the next write starts by overwriting the temporary file
                if (!c.renameTo(f) && f.delete()) c.renameTo(f);
                from = c;
                text = t;
                break;
            }
        }
        if (from == null && unreadable != null) throw unreadable;
        if (from != null && log != null) {
            log.logInternal("warn", "Restored " + f + " from " + from.getName() + " (its last write was interrupted)");
        }
        return text;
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
