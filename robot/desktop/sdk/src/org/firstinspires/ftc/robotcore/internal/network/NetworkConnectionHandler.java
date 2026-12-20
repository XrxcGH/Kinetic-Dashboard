package org.firstinspires.ftc.robotcore.internal.network;

import android.content.Context;
import android.net.wifi.WifiManager;

import com.kinetic.desktop.DesktopNetwork;
import com.qualcomm.robotcore.exception.RobotCoreException;
import com.qualcomm.robotcore.exception.RobotProtocolException;
import com.qualcomm.robotcore.robocol.Command;
import com.qualcomm.robotcore.robocol.PeerDiscovery;
import com.qualcomm.robotcore.robocol.RobocolDatagram;
import com.qualcomm.robotcore.robocol.RobocolDatagramSocket;
import com.qualcomm.robotcore.robocol.RobocolParsable;
import com.qualcomm.robotcore.util.ElapsedTime;
import com.qualcomm.robotcore.util.RobotLog;
import com.qualcomm.robotcore.wifi.NetworkConnection;
import com.qualcomm.robotcore.wifi.NetworkType;

import org.firstinspires.ftc.robotcore.internal.ui.RobotCoreGamepadManager;

import java.net.InetAddress;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;

/**
 * Desktop replacement for FIRST's Robot Controller network link to the Driver Station. The simulator has no radio
 * and no Driver Station peer: nothing is sent on a socket. Commands the SDK sends go to {@link DesktopNetwork}, where
 * the simulator host can watch them, and {@link #injectReceivedCommand} delivers a command to the registered receive
 * callbacks as if a Driver Station had sent it. Every public and protected member of FIRST's class is kept.
 */
@SuppressWarnings("WeakerAccess")
public class NetworkConnectionHandler {
    public static final String TAG = "NetworkConnectionHandler";

    protected final WifiManager.WifiLock wifiLock;
    protected volatile boolean setupNeeded = true;
    protected Context context;
    protected final ElapsedTime lastRecvPacket = new ElapsedTime();
    protected volatile InetAddress remoteAddr;
    protected volatile RobocolDatagramSocket socket;
    protected ScheduledExecutorService sendLoopService;
    protected ScheduledFuture<?> sendLoopFuture;
    protected volatile NetworkSetupRunnable setupRunnable;
    protected String connectionOwner;
    protected String connectionOwnerPassword;
    /** Always null on the desktop: there is no Wi-Fi Direct or access point connection. */
    protected NetworkConnection networkConnection;
    protected final NetworkConnectionCallbackChainer theNetworkConnectionCallback = new NetworkConnectionCallbackChainer();
    protected RecvLoopRunnable recvLoopRunnable;
    protected final RecvLoopCallbackChainer theRecvLoopCallback = new RecvLoopCallbackChainer();
    protected final Object callbackLock = new Object();
    protected static WifiManager wifiManager = new WifiManager();
    private static final NetworkConnectionHandler INSTANCE = new NetworkConnectionHandler();
    /** Always null on the desktop: nothing is sent on a socket. */
    protected final SendOnceRunnable sendOnceRunnable = null;

    private volatile NetworkType networkType = NetworkType.LOOPBACK;
    private volatile boolean shutDown;
    private final CopyOnWriteArrayList<PeerStatusCallback> peerStatusCallbacks = new CopyOnWriteArrayList<>();

    public NetworkConnectionHandler() {
        wifiLock = newWifiLock();
    }

    public static NetworkConnectionHandler getInstance() { return INSTANCE; }

    public static WifiManager getWifiManager() { return wifiManager; }

    protected static WifiManager.WifiLock newWifiLock() {
        return wifiManager.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "");
    }

    /** The desktop link is local, so it reports as loopback. */
    public static NetworkType getNetworkType(Context context) { return NetworkType.LOOPBACK; }

    public void init(NetworkType networkType, String owner, String password, Context context,
                     RobotCoreGamepadManager gameManager) {
        this.networkType = networkType == null ? NetworkType.LOOPBACK : networkType;
        this.connectionOwner = owner;
        this.connectionOwnerPassword = password;
        this.context = context;
        this.setupNeeded = false;
        this.shutDown = false;
    }

    public void init(NetworkType networkType, Context context) {
        init(networkType, null, null, context, null);
    }

    public void setRecvLoopRunnable(RecvLoopRunnable recvLoopRunnable) {
        synchronized (callbackLock) { this.recvLoopRunnable = recvLoopRunnable; }
    }

    public NetworkConnection getNetworkConnection() { return networkConnection; }

    public NetworkType getNetworkType() { return networkType; }

    public void startKeepAlives() { }

    public void stopKeepAlives() { }

    public void startWifiAndDiscoverConnections() { }

    public void startConnection(String owner, String password) {
        connectionOwner = owner;
        connectionOwnerPassword = password;
    }

    public boolean connectedWithUnexpectedDevice() { return false; }

    public void acquireWifiLock() { wifiLock.acquire(); }

    public boolean isNetworkConnected() { return false; }

    public boolean isWifiDirect() { return false; }

    public void discoverPotentialConnections() { }

    public void cancelConnectionSearch() { }

    public String getFailureReason() { return ""; }

    public String getConnectionOwnerName() { return connectionOwner == null ? "" : connectionOwner; }

    public String getExpectedConnectionOwnerName() { return getConnectionOwnerName(); }

    public String getDeviceName() {
        return DeviceNameManagerFactory.getInstance().getDeviceName();
    }

    public void stop() { }

    public boolean connectingOrConnected() { return false; }

    public boolean connectionMatches(String name) {
        return connectionOwner != null && connectionOwner.equals(name);
    }

    public boolean readyForCommandProcessing() { return !shutDown; }

    /** No Driver Station is attached on the desktop. */
    public boolean isPeerConnected() { return false; }

    public boolean isShutDown() { return shutDown; }

    public boolean registerPeerStatusCallback(PeerStatusCallback callback) {
        return callback != null && peerStatusCallbacks.addIfAbsent(callback);
    }

    public synchronized CallbackResult handleConnectionInfoAvailable() { return CallbackResult.HANDLED; }

    public synchronized CallbackResult handlePeersAvailable() { return CallbackResult.HANDLED; }

    public synchronized PeerDiscovery updateConnection(RobocolDatagram packet)
            throws RobotCoreException, RobotProtocolException {
        return null;
    }

    public boolean removeCommand(Command cmd) { return false; }

    /** Hands the command to the simulator host instead of a socket. */
    public void sendCommand(Command cmd) {
        DesktopNetwork.sent(cmd);
    }

    public void sendReply(Command commandRequest, Command commandResponse) {
        sendCommand(commandResponse);
    }

    protected boolean wasTransmittedRemotely(Command command) { return false; }

    /** Delivers a command to the receive callbacks as if the Driver Station had sent it. */
    public void injectReceivedCommand(Command cmd) {
        try {
            theRecvLoopCallback.commandEvent(cmd);
        } catch (RobotCoreException e) {
            RobotLog.ee(TAG, e, "injected command %s failed", cmd == null ? null : cmd.getName());
        }
    }

    public CallbackResult processAcknowledgments(Command command) throws RobotCoreException {
        return CallbackResult.NOT_HANDLED;
    }

    /** Hands the data (telemetry and the like) to the simulator host instead of a socket. */
    public void sendDataToPeer(RobocolParsable data) throws RobotCoreException {
        DesktopNetwork.data(data);
    }

    public void sendDatagram(RobocolDatagram datagram) { }

    public synchronized void clientDisconnect() { remoteAddr = null; }

    public synchronized void shutdown() { shutDown = true; }

    public void stopPeerDiscovery() { }

    public long getRxDataCount() { return 0; }

    public long getTxDataCount() { return 0; }

    public long getBytesPerSecond() { return 0; }

    public int getWifiChannel() { return 0; }

    public InetAddress getCurrentPeerAddr() { return remoteAddr; }

    public void pushNetworkConnectionCallback(NetworkConnection.NetworkConnectionCallback callback) {
        synchronized (callbackLock) { theNetworkConnectionCallback.callbacks.addIfAbsent(callback); }
    }

    public void removeNetworkConnectionCallback(NetworkConnection.NetworkConnectionCallback callback) {
        synchronized (callbackLock) { theNetworkConnectionCallback.callbacks.remove(callback); }
    }

    public void pushReceiveLoopCallback(RecvLoopRunnable.RecvLoopCallback callback) {
        synchronized (callbackLock) { theRecvLoopCallback.callbacks.addIfAbsent(callback); }
    }

    public void removeReceiveLoopCallback(RecvLoopRunnable.RecvLoopCallback callback) {
        synchronized (callbackLock) { theRecvLoopCallback.callbacks.remove(callback); }
    }

    private interface RecvEvent {
        CallbackResult apply(RecvLoopRunnable.RecvLoopCallback c) throws RobotCoreException;
    }

    /** Passes a network event to each callback, newest first, until one stops the dispatch. */
    public class NetworkConnectionCallbackChainer implements NetworkConnection.NetworkConnectionCallback {
        protected final CopyOnWriteArrayList<NetworkConnection.NetworkConnectionCallback> callbacks =
                new CopyOnWriteArrayList<>();

        protected NetworkConnectionCallbackChainer() { }

        @Override public CallbackResult onNetworkConnectionEvent(NetworkConnection.NetworkEvent event) {
            for (int i = callbacks.size() - 1; i >= 0; i--) {
                CallbackResult r = callbacks.get(i).onNetworkConnectionEvent(event);
                if (r.stopDispatch()) return CallbackResult.HANDLED;
            }
            return CallbackResult.NOT_HANDLED;
        }
    }

    /** Passes a received packet or command to each callback, newest first, until one stops the dispatch. */
    public class RecvLoopCallbackChainer implements RecvLoopRunnable.RecvLoopCallback {
        protected final CopyOnWriteArrayList<RecvLoopRunnable.RecvLoopCallback> callbacks = new CopyOnWriteArrayList<>();

        protected RecvLoopCallbackChainer() { }

        private CallbackResult each(RecvEvent e) throws RobotCoreException {
            for (int i = callbacks.size() - 1; i >= 0; i--) {
                if (e.apply(callbacks.get(i)).stopDispatch()) return CallbackResult.HANDLED;
            }
            return CallbackResult.NOT_HANDLED;
        }

        @Override public CallbackResult packetReceived(final RobocolDatagram packet) throws RobotCoreException {
            return each(c -> c.packetReceived(packet));
        }

        @Override public CallbackResult peerDiscoveryEvent(final RobocolDatagram packet) throws RobotCoreException {
            return each(c -> c.peerDiscoveryEvent(packet));
        }

        @Override public CallbackResult heartbeatEvent(final RobocolDatagram packet) throws RobotCoreException {
            return each(c -> c.heartbeatEvent(packet));
        }

        @Override public CallbackResult commandEvent(final Command command) throws RobotCoreException {
            return each(c -> c.commandEvent(command));
        }

        @Override public CallbackResult telemetryEvent(final RobocolDatagram packet) throws RobotCoreException {
            return each(c -> c.telemetryEvent(packet));
        }

        @Override public CallbackResult gamepadEvent(final RobocolDatagram packet) throws RobotCoreException {
            return each(c -> c.gamepadEvent(packet));
        }

        @Override public CallbackResult emptyEvent(final RobocolDatagram packet) throws RobotCoreException {
            return each(c -> c.emptyEvent(packet));
        }

        @Override public CallbackResult reportGlobalError(String error, boolean recoverable) {
            for (int i = callbacks.size() - 1; i >= 0; i--) {
                if (callbacks.get(i).reportGlobalError(error, recoverable).stopDispatch()) return CallbackResult.HANDLED;
            }
            return CallbackResult.NOT_HANDLED;
        }
    }
}
