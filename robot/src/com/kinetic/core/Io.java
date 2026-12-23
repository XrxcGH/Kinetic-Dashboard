// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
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
}
