package org.firstinspires.ftc.robotcore.internal.network;

import com.kinetic.desktop.DesktopDeviceNameManager;
import com.kinetic.desktop.DesktopNetwork;
import com.qualcomm.robotcore.robocol.Command;
import com.qualcomm.robotcore.wifi.NetworkType;

import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

/** The desktop network handler: commands go to the host's sink, injected commands reach the robot's callbacks. */
public class NetworkConnectionHandlerTest {
    private final NetworkConnectionHandler nch = NetworkConnectionHandler.getInstance();

    @Test public void sentCommandsReachTheHostSink() {
        final List<String> got = new ArrayList<>();
        DesktopNetwork.setSink(c -> got.add(c.getName()));
        try {
            long before = DesktopNetwork.sentCount();
            nch.sendCommand(new Command("CMD_TEST_SEND", "x"));
            assertTrue(got.contains("CMD_TEST_SEND"));
            assertEquals(before + 1, DesktopNetwork.sentCount());
            assertEquals("CMD_TEST_SEND", DesktopNetwork.recent().get(DesktopNetwork.recent().size() - 1).getName());
        } finally {
            DesktopNetwork.setSink(null);
        }
    }

    @Test public void injectedCommandsReachReceiveCallbacks() {
        final List<String> got = new ArrayList<>();
        RecvLoopRunnable.RecvLoopCallback cb = new RecvLoopRunnable.DegenerateCallback() {
            @Override public CallbackResult commandEvent(Command command) {
                got.add(command.getName() + "=" + command.getExtra());
                return CallbackResult.HANDLED;
            }
        };
        nch.pushReceiveLoopCallback(cb);
        try {
            nch.injectReceivedCommand(new Command("CMD_TEST_INJECT", "42"));
            assertEquals("CMD_TEST_INJECT=42", got.get(0));
        } finally {
            nch.removeReceiveLoopCallback(cb);
        }
    }

    @Test public void loopbackNetworkWithNoPeer() {
        assertEquals(NetworkType.LOOPBACK, nch.getNetworkType());
        assertFalse(nch.isPeerConnected());
    }

    @Test public void deviceNameComesFromTheFactory() throws Exception {
        DeviceNameManager m = DeviceNameManagerFactory.getInstance();
        assertSame(m, DeviceNameManagerFactory.getInstance());
        assertEquals(System.getProperty(DesktopDeviceNameManager.PROPERTY, DesktopDeviceNameManager.DEFAULT_NAME), nch.getDeviceName());
        final List<String> heard = new ArrayList<>();
        DeviceNameListener l = heard::add;
        m.registerCallback(l);
        String old = m.getDeviceName();
        try {
            m.setDeviceName("Test-RC", true);
            assertEquals("Test-RC", nch.getDeviceName());
            assertTrue(heard.contains("Test-RC"));
        } finally {
            m.unregisterCallback(l);
            m.setDeviceName(old, false);
        }
    }
}
