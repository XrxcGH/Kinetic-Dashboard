package com.kinetic.desktop.host;

import org.firstinspires.ftc.robotcore.external.Telemetry;
import org.firstinspires.ftc.robotcore.internal.opmode.TelemetryInternal;

import java.lang.reflect.InvocationHandler;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;

/**
 * Wraps a linear OpMode's {@code telemetry} so that {@code telemetry.update()} is a yield point (spec §4.1, Wave 1 answer 9):
 * every call goes to the OpMode's own telemetry object unchanged, and after {@code update()} the OpMode thread yields
 * to the simulator's clock. FIRST's {@code TelemetryImpl} stays the real class underneath. This wrapper must be the outer
 * one: it parks after the inner {@code update()} returns, so it never parks while an inner wrapper holds its lock (the
 * host calls Kinetic's listener, which wraps the telemetry too, before it wraps).
 */
final class YieldingTelemetry implements InvocationHandler {
    private final Telemetry delegate;
    private final SimClock clock;

    private YieldingTelemetry(Telemetry delegate, SimClock clock) {
        this.delegate = delegate;
        this.clock = clock;
    }

    /** The wrapped telemetry (a Telemetry, and a TelemetryInternal when the delegate is one). */
    static Telemetry wrap(Telemetry delegate, SimClock clock) {
        if (delegate == null || isWrapped(delegate)) return delegate;
        Class<?>[] types = delegate instanceof TelemetryInternal
                ? new Class<?>[]{Telemetry.class, TelemetryInternal.class}
                : new Class<?>[]{Telemetry.class};
        return (Telemetry) Proxy.newProxyInstance(YieldingTelemetry.class.getClassLoader(), types,
                new YieldingTelemetry(delegate, clock));
    }

    static boolean isWrapped(Object telemetry) {
        return telemetry != null && Proxy.isProxyClass(telemetry.getClass())
                && Proxy.getInvocationHandler(telemetry) instanceof YieldingTelemetry;
    }

    @Override
    public Object invoke(Object proxy, Method method, Object[] args) throws Throwable {
        String name = method.getName();
        if (method.getDeclaringClass() == Object.class) {
            if (name.equals("equals")) return proxy == args[0];
            if (name.equals("hashCode")) return System.identityHashCode(proxy);
            if (name.equals("toString")) return String.valueOf(delegate);
        }
        Object result;
        try {
            result = method.invoke(delegate, args);
        } catch (InvocationTargetException e) {
            throw e.getCause();
        }
        if (name.equals("update") && (args == null || args.length == 0)) clock.telemetryUpdated();
        return result;
    }
}
