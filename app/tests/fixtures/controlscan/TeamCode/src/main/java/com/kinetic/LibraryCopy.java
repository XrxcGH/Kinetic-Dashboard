package com.kinetic;

// Fixture for tests/controlScan.test.mjs: the Kinetic library folder is never scanned.
public class LibraryCopy {
    void loop(Object gamepad1) {
        if (gamepad1.a) {
            run();
        }
    }
}
