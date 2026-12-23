// SPDX-License-Identifier: Apache-2.0
package com.kinetic;

/**
 * Publishes RoutePlan JSON that was built elsewhere (the Auto Builder runtime builds it from an auto file): topic
 * "Field/&lt;name&gt;" (kind "route"), the same topic {@link Kinetic#route(String)} sends. Most robot code should use the
 * {@link RoutePlan} builder instead. Never throws.
 */
public final class RouteTopics {
    private RouteTopics() {
    }

    /** Sends routePlanJson (the RoutePlan shape of app/shared/protocol.ts; it should name its own "frame"). */
    public static void send(String name, String routePlanJson) {
        if (name == null || routePlanJson == null) return;
        FieldTopics.sendRoute(name, routePlanJson);
    }
}
