// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

/** Platform hook: reads files embedded at build time (kinetic/build.json, kinetic/source.zip). */
public interface AssetProvider {
    /** Returns the bytes, or null if the asset does not exist. */
    byte[] read(String path);
}
