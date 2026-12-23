// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.core.KineticCore;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;

/**
 * What the Kinetic app needs when it runs the simulator itself: {@code --local-only} and {@code --exit-with-parent}.
 *
 * <p>The robot library always listens on every network adapter, because a laptop must reach it over the robot's Wi-Fi.
 * On a laptop that would show the simulator to everyone on the network, and Windows would ask about its firewall. The
 * library is the same code robots run, so it has no option for this: the simulator hands it a socket bound to 127.0.0.1
 * through its own private start methods. When those change, this throws instead of opening the port to the network.
 */
final class LocalOnly {
    private LocalOnly() {
    }

    /** Starts the core on 127.0.0.1, on the first of {@code ports} that is free. Returns the port, or -1. */
    static int start(KineticCore core, int[] ports, File storage) throws IOException {
        synchronized (core) {
            try {
                Method prepare = KineticCore.class.getDeclaredMethod("prepareStart", File.class, int.class);
                Method startOn = KineticCore.class.getDeclaredMethod("startOn", ServerSocket.class);
                Field reason = KineticCore.class.getDeclaredField("portReason");
                prepare.setAccessible(true);
                startOn.setAccessible(true);
                reason.setAccessible(true);
                prepare.invoke(core, storage, ports[0]);
                if (core.off()) return -1;
                for (int i = 0; i < ports.length; i++) {
                    ServerSocket ss = new ServerSocket();
                    try {
                        ss.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), ports[i]));
                    } catch (IOException e) {
                        ss.close();
                        continue;
                    }
                    reason.set(core, i == 0 ? KineticCore.REASON_CONFIGURED : KineticCore.REASON_FALLBACK_BUSY);
                    startOn.invoke(core, ss);
                    return core.port();
                }
                return -1;
            } catch (ReflectiveOperationException e) {
                throw new IOException("--local-only does not fit this version of the robot library: " + e, e);
            }
        }
    }

    /** Ends the simulator when standard input closes: the app that started it is gone, even if it crashed. */
    static void exitWithParent(final InputStream in) {
        Thread t = new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    while (in.read() >= 0) {
                        // nothing is expected; only the end matters
                    }
                } catch (IOException ignored) {
                    // a broken pipe is the end too
                }
                System.exit(0);
            }
        }, "sim-parent-watch");
        t.setDaemon(true);
        t.start();
    }
}
