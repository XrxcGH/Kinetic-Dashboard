// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.io.IOException;
import java.io.OutputStream;

/** Handles one HTTP GET. Write a complete response (use {@link HttpUtil}); the connection is closed afterward. */
public interface HttpHandler {
    void handle(HttpUtil.Request req, OutputStream out) throws IOException;
}
