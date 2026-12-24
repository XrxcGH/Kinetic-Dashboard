// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import com.kinetic.KineticTestGuard;
import com.kinetic.core.Json;
import com.kinetic.core.TestHandler;

import java.util.Map;

/** Builds the guard of a solo run. Package-private. */
final class SoloGuards {
    private SoloGuards() {
    }

    /** True for a test the Kinetic default output cap does not apply to (Max speed). */
    static boolean exemptFromDefaultCap(TestProcedure p) {
        return p instanceof MechanismProc && ((MechanismProc) p).exemptFromDefaultCap();
    }

    /**
     * The solo guard of a testStart with {@code params.run} (null without it), armed now: the tier from
     * {@code run.attend} ("hold" runs on the app's hold-to-run control, so it is guarded as STAND), the time cap,
     * {@code limits.powerCap} when given and otherwise full power (so the team's output cap and the procedure's own
     * cap govern, never the tier's default: the app sends the Walk-up 0.5 limit as {@code limits.powerCap} where it
     * applies), and every key but X, B, and BACK exempt (the procedures read the others). The guard form follows the
     * family: a mechanism test that reports its power and speed ({@link GuardFeed}) gets the mechanism form (2% of its
     * top speed; refused without one), a drive test the drive form, and a procedure without a feed the drive form (it
     * reports no power, so only the keys, competition mode, and the time apply). Throws the guard's refusal
     * (competition mode, no top speed). Lock held.
     */
    static KineticTestGuard soloGuard(final TestFamily family, Map<String, Object> run, TestProcedure p0,
            Map<String, Object> limits, double cap) {
        if (run == null) return null;
        String attend = Json.str(run, "attend");
        KineticTestGuard.Tier tier = KineticTestGuard.Tier.STAND;
        if ("read".equals(attend)) tier = KineticTestGuard.Tier.READ;
        else if ("hand".equals(attend)) tier = KineticTestGuard.Tier.HAND;
        else if ("walk".equals(attend)) tier = KineticTestGuard.Tier.WALK;
        double top = 0;
        boolean afterMotion = false;
        boolean feed = p0 instanceof GuardFeed;
        if (feed) {
            try {
                top = ((GuardFeed) p0).guardTopSpeed();
                afterMotion = ((GuardFeed) p0).guardStallAfterMotion();
            } catch (Throwable ignored) {
                top = 0;
                afterMotion = false;
            }
        }
        KineticTestGuard g = feed && TestHandler.KIND_MECHANISM.equals(family.kind())
                ? KineticTestGuard.mechanism(tier, top) : KineticTestGuard.drive(tier);
        g.clock(new KineticTestGuard.Clock() {
            @Override
            public long nanoTime() {
                return family.nanoTime();
            }
        });
        g.timeLimit(cap).exemptKeys(KineticTestGuard.ALL_KEYS & ~KineticTestGuard.STOP_KEYS)
                .stallAfterMotion(afterMotion);
        double pc = TuneLimits.number(limits, "powerCap", Double.NaN);
        g.maxPower(TuneLimits.finite(pc) ? pc : TuneLimits.MAX_POWER_CAP)
                .exemptFromDefaultCap(exemptFromDefaultCap(p0));
        if (!g.arm()) throw new IllegalStateException(g.reason());
        return g;
    }
}
