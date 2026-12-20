package com.kinetic.desktop.testcode;

import android.content.Context;
import android.view.Menu;

import com.qualcomm.ftccommon.FtcEventLoop;
import com.qualcomm.robotcore.eventloop.opmode.OpModeManager;
import com.qualcomm.robotcore.eventloop.opmode.OpModeRegistrar;

import org.firstinspires.ftc.ftccommon.external.OnCreate;
import org.firstinspires.ftc.ftccommon.external.OnCreateEventLoop;
import org.firstinspires.ftc.ftccommon.external.OnCreateMenu;
import org.firstinspires.ftc.ftccommon.external.OnDestroy;

/** App hooks as libraries declare them (FTC Dashboard, Sloth); the tests check each runs once, in order. */
public final class TestHooks {
    public static final StringBuffer calls = new StringBuffer();
    public static volatile FtcEventLoop eventLoop;

    private TestHooks() { }

    @OnCreate public static void onCreate(Context context) { calls.append("create;"); }

    @OnCreateMenu public static void onCreateMenu(Context context, Menu menu) {
        calls.append("menu;");
        menu.add("Test hook item");
    }

    @OnCreateEventLoop public static void onCreateEventLoop(Context context, FtcEventLoop loop) {
        calls.append("eventLoop;");
        eventLoop = loop;
    }

    @OnDestroy public static void onDestroy(Context context) { calls.append("destroy;"); }

    @OpModeRegistrar public static void register(OpModeManager manager) {
        manager.register("Test: Instance", new TestIterativeOpMode());
    }
}
