// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

/**
 * Optional companion of {@link AssetProvider}: lists the entries of an asset folder (Android AssetManager.list). An
 * AssetProvider that also implements this interface lets {@link AutoFiles} find the Auto Builder files packaged in the
 * APK under kinetic/paths and kinetic/autos.
 */
public interface AssetLister {
    /** Names (not paths) of the entries in {@code dir}, for example "kinetic/paths"; null when unknown. */
    String[] list(String dir);
}
