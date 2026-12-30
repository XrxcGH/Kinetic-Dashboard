package com.kinetic;

import com.kinetic.core.GamepadFeedback;
import com.kinetic.core.GamepadSnapshot;
import com.kinetic.core.GamepadState;
import com.kinetic.tuning.TuneLimits;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.lang.management.ManagementFactory;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * KineticTestGuard: every stop path, exemptKeys never holding X, B, or BACK, the
 * competition-mode refusal, the A gate, the 0.3 power for 0.75 s stall rule in its drive and mechanism forms, the time
 * limit, the output cap, and no allocation per loop.
 */
public class KineticTestGuardTest {
    static final long MS = 1000000L;

    /** A clock the test moves. */
    static final class FakeClock implements KineticTestGuard.Clock {
        long now = 5000 * MS;

        @Override
        public long nanoTime() {
            return now;
        }

        void ms(long ms) {
            now += ms * MS;
        }
    }

    /** An object shaped like the SDK's Gamepad (public boolean button fields and an int id), read by reflection. */
    public static final class SdkLikePad {
        public volatile boolean a, b, x, y, dpad_up, dpad_down, dpad_left, dpad_right, left_bumper, right_bumper, back,
                start, guide, left_stick_button, right_stick_button, touchpad;
        public volatile int id = 1;
    }

    /** A second SDK-shaped class (a team wrapper that copies the SDK's fields), for the two-class reflection cache. */
    public static final class OtherSdkLikePad {
        public volatile boolean a, b, x, y, dpad_up, dpad_down, dpad_left, dpad_right, left_bumper, right_bumper, back,
                start, guide, left_stick_button, right_stick_button, touchpad;
        public volatile int id = 2;
    }

    /** A gamepad wrapper with none of the SDK's button fields (an FTCLib GamepadEx, say): the guard cannot read it. */
    public static final class WrapperPad {
        public boolean isDown(int key) {
            return false;
        }
    }

    FakeClock clock;
    GamepadState g1, g2;

    @Before
    public void setUp() {
        KineticTestSupport.reset();
        GamepadFeedback.setPlatform(null);
        TuneLimits.setTeamMax(1.0); // most cases check the guard's own rules; the default cap has its own test
        clock = new FakeClock();
        g1 = new GamepadState();
        g2 = new GamepadState();
    }

    @After
    public void tearDown() {
        GamepadFeedback.setPlatform(null);
        TuneLimits.setTeamMax(Double.NaN);
        Kinetic.competitionMode(false);
        KineticTestSupport.reset();
    }

    KineticTestGuard armed(KineticTestGuard g) {
        g.clock(clock);
        assertTrue(g.arm());
        assertNull(g.reason());
        return g;
    }

    KineticTestGuard stand() {
        return armed(KineticTestGuard.drive(KineticTestGuard.Tier.STAND));
    }

    // ------------------------------------------------------------------------------------------------ keys

    @Test
    public void xBAndBackStopOnEitherGamepadEvenWhenEverythingElseIsExempt() {
        String[] keys = {"x", "b", "back"};
        for (int pad = 1; pad <= 2; pad++) {
            for (String k : keys) {
                KineticTestGuard g = stand().exemptKeys(KineticTestGuard.ALL_KEYS);
                assertFalse(g.mustStop(g1, g2, 0, 0));
                GamepadState s = new GamepadState();
                if ("x".equals(k)) s.x = true;
                else if ("b".equals(k)) s.b = true;
                else s.back = true;
                boolean stop = pad == 1 ? g.mustStop(s, g2, 0, 0) : g.mustStop(g1, s, 0, 0);
                assertTrue(k + " on gamepad " + pad, stop);
                assertEquals(KineticTestGuard.STOP_KEY, g.reason());
                assertFalse(g.armed());
            }
        }
    }

    @Test
    public void exemptKeysNeverIncludeXBOrBack() {
        KineticTestGuard g = KineticTestGuard.drive(KineticTestGuard.Tier.STAND)
                .exemptKeys(KineticTestGuard.X | KineticTestGuard.B | KineticTestGuard.BACK | KineticTestGuard.DPAD);
        assertEquals(KineticTestGuard.DPAD, g.exemptKeys());
        g.exemptKeys(KineticTestGuard.ALL_KEYS);
        assertEquals(KineticTestGuard.ALL_KEYS & ~KineticTestGuard.STOP_KEYS, g.exemptKeys());
        assertEquals(0, g.exemptKeys() & KineticTestGuard.STOP_KEYS);
    }

    @Test
    public void aNewPressStopsUnlessItsKeyIsExempt() {
        KineticTestGuard g = stand().exemptKeys(KineticTestGuard.DPAD);
        assertFalse(g.mustStop(g1, g2, 0, 0));
        g1.dpad_up = true;
        assertFalse(g.mustStop(g1, g2, 0, 0));
        g2.y = true;
        assertTrue(g.mustStop(g1, g2, 0, 0));
        assertEquals(KineticTestGuard.STOP_NEW_KEY, g.reason());
    }

    @Test
    public void aKeyHeldWhenArmedIsNotANewPressUntilPressedAgain() {
        g1.a = true; // still held from the A gate
        KineticTestGuard g = stand();
        assertFalse(g.mustStop(g1, g2, 0, 0));
        assertFalse(g.mustStop(g1, g2, 0, 0));
        g1.a = false;
        assertFalse(g.mustStop(g1, g2, 0, 0));
        g1.a = true;
        assertTrue(g.mustStop(g1, g2, 0, 0));
        assertEquals(KineticTestGuard.STOP_NEW_KEY, g.reason());
    }

    @Test
    public void virtualGamepadInputStopsButNeverConfirms() {
        double[] injected = GamepadSnapshot.create();
        GamepadSnapshot.pack(injected, 0, 0, 0, 0, 0, 0, GamepadSnapshot.BIT_X, 0, 0, 0, 0, GamepadSnapshot.FLAG_INJECTED);
        KineticTestGuard g = stand();
        assertTrue(g.mustStop(injected, null, 0, 0));
        assertEquals(KineticTestGuard.STOP_KEY, g.reason());

        KineticTestGuard c = KineticTestGuard.drive(KineticTestGuard.Tier.STAND);
        double[] up = GamepadSnapshot.create();
        GamepadSnapshot.pack(up, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, GamepadSnapshot.FLAG_INJECTED);
        double[] a = GamepadSnapshot.create();
        GamepadSnapshot.pack(a, 0, 0, 0, 0, 0, 0, GamepadSnapshot.BIT_A, 0, 0, 0, 0, GamepadSnapshot.FLAG_INJECTED);
        assertFalse(c.confirmed(up, null));
        assertFalse(c.confirmed(a, null));
        double[] synthetic = GamepadSnapshot.create();
        GamepadSnapshot.pack(synthetic, 0, 0, 0, 0, 0, 0, GamepadSnapshot.BIT_A, 0, 0, 0, 0,
                GamepadSnapshot.FLAG_SYNTHETIC);
        assertFalse(c.confirmed(up, null));
        assertFalse(c.confirmed(synthetic, null));
    }

    @Test
    public void anSdkShapedGamepadIsReadByItsFields() {
        SdkLikePad p = new SdkLikePad();
        KineticTestGuard g = stand();
        assertFalse(g.mustStop(p, null, 0, 0));
        p.b = true;
        assertTrue(g.mustStop(p, null, 0, 0));
        assertEquals(KineticTestGuard.STOP_KEY, g.reason());

        SdkLikePad synthetic = new SdkLikePad();
        synthetic.id = -2;
        KineticTestGuard c = KineticTestGuard.drive(KineticTestGuard.Tier.STAND);
        assertFalse(c.confirmed(synthetic, null));
        synthetic.a = true;
        assertFalse(c.confirmed(synthetic, null));
    }

    @Test
    public void aGamepadObjectItCannotReadStopsTheRun() {
        KineticTestGuard g = stand();
        assertTrue(g.mustStop(new WrapperPad(), g2, 0, 0));
        assertEquals(KineticTestGuard.STOP_UNREADABLE, g.reason());
        KineticTestGuard s = stand();
        assertTrue(s.mustStop(g1, new double[3], 0, 0)); // not a valid snapshot
        assertEquals(KineticTestGuard.STOP_UNREADABLE, s.reason());
        KineticTestGuard n = stand();
        assertFalse(n.mustStop(null, null, 0, 0)); // no gamepad at all (the simulator) is allowed
    }

    @Test
    public void aSnapshotWithoutTheAssignedFlagReadsAsDisconnected() {
        double[] pad = GamepadSnapshot.create();
        GamepadSnapshot.pack(pad, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, GamepadSnapshot.FLAG_ASSIGNED);
        double[] absent = GamepadSnapshot.create();
        GamepadSnapshot.pack(absent, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
        assertEquals(0, GamepadFeedback.buttons(pad));
        assertEquals(GamepadFeedback.DISCONNECTED, GamepadFeedback.buttons(absent));
        KineticTestGuard g = stand();
        assertFalse(g.mustStop(pad, absent, 0, 0));
        assertFalse(g.mustStop(pad, absent, 0, 0)); // absent from the start: not a stop
        GamepadSnapshot.pack(pad, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
        assertTrue(g.mustStop(pad, absent, 0, 0));
        assertEquals(KineticTestGuard.STOP_DISCONNECTED, g.reason());
    }

    @Test
    public void aGamepadThatDisconnectsMidRunStopsIt() {
        SdkLikePad p = new SdkLikePad();
        SdkLikePad absent = new SdkLikePad();
        absent.id = -1; // the SDK's unassociated id: nothing plugged in for gamepad2
        KineticTestGuard g = stand();
        assertFalse(g.mustStop(p, absent, 0, 0));
        assertFalse(g.mustStop(p, absent, 0, 0)); // a gamepad absent from the start is not a stop
        p.id = -1;
        assertTrue(g.mustStop(p, absent, 0, 0));
        assertEquals(KineticTestGuard.STOP_DISCONNECTED, g.reason());
    }

    // ------------------------------------------------------------------------------------------------ lost link

    /** The Driver Station link of a platform; it reads the gamepads as the library does. */
    static final class Link implements GamepadFeedback.Platform {
        double ageS = 0.05;

        @Override
        public Object pad(int slot) {
            return null;
        }

        @Override
        public int buttons(Object pad) {
            return -1;
        }

        @Override
        public double linkAgeS() {
            return ageS;
        }

        @Override
        public boolean cue(Object pad, GamepadFeedback.Cue cue) {
            return false;
        }
    }

    /** A path follower drives the motors, and the test only asks mustStop: A stays held in the last packet. */
    @Test
    public void aLostLinkStopsARunThatOnlyAsksMustStop() {
        for (KineticTestGuard.Tier tier : new KineticTestGuard.Tier[] {KineticTestGuard.Tier.HOLD, KineticTestGuard.Tier.STAND}) {
            Link link = new Link();
            GamepadFeedback.setPlatform(link);
            g1.a = true;
            KineticTestGuard g = armed(KineticTestGuard.drive(tier));
            for (int i = 0; i < 200; i++) { // heartbeats come late now and then, and the gamepad sends nothing new
                clock.ms(20);
                link.ageS = i % 50 == 0 ? 0.45 : 0.1;
                assertFalse(tier + " " + g.reason(), g.mustStop(g1, g2, g.maxPower(), 40));
            }
            link.ageS = 0.51;
            assertTrue(tier.name(), g.mustStop(g1, g2, g.maxPower(), 40));
            assertEquals("Stopped: the Driver Station link was lost.", g.reason());
            link.ageS = 0.05;
            assertTrue("the link coming back does not start the robot", g.mustStop(g1, g2, g.maxPower(), 40));
            assertFalse(g.arm());
        }
    }

    @Test
    public void aLinkLostBetweenAAndArmStopsAtTheFirstLoop() {
        Link link = new Link();
        GamepadFeedback.setPlatform(link);
        KineticTestGuard g = KineticTestGuard.drive(KineticTestGuard.Tier.STAND).clock(clock);
        assertFalse(g.confirmed(g1, g2));
        g1.a = true;
        assertTrue(g.confirmed(g1, g2));
        link.ageS = 1;
        assertTrue(g.arm());
        assertTrue(g.mustStop(g1, g2, 0.3, 40));
        assertEquals(KineticTestGuard.STOP_LINK, g.reason());
    }

    @Test
    public void aLinkThatWasLostBeforeArmStopsEveryTierWithoutConfirmed() {
        Link link = new Link();
        GamepadFeedback.setPlatform(link);
        for (KineticTestGuard.Tier tier : KineticTestGuard.Tier.values()) {
            KineticTestGuard g = KineticTestGuard.drive(tier).clock(clock);
            g1.a = tier == KineticTestGuard.Tier.HOLD;
            for (int run = 0; run < 2; run++) { // the second one after disarm()
                link.ageS = 0.1;
                assertTrue(g.arm());
                assertFalse(tier + " " + g.reason(), g.mustStop(g1, g2, 0, 40));
                g.disarm();
            }
            link.ageS = 0.7;
            assertTrue(g.arm());
            assertTrue(tier.name(), g.mustStop(g1, g2, 0, 40));
            assertEquals(KineticTestGuard.STOP_LINK, g.reason());
        }
    }

    @Test
    public void aRunThatNeverHadALinkGoesOnUnlessAMustBeHeld() {
        Link link = new Link();
        link.ageS = Double.POSITIVE_INFINITY; // no Driver Station since the robot started
        GamepadFeedback.setPlatform(link);
        KineticTestGuard g = stand();
        assertFalse(g.mustStop(g1, g2, 0.3, 40));
        link.ageS = 0.1; // one connects: from now on it counts
        assertFalse(g.mustStop(g1, g2, 0.3, 40));
        link.ageS = 0.6;
        assertTrue(g.mustStop(g1, g2, 0.3, 40));
        assertEquals(KineticTestGuard.STOP_LINK, g.reason());

        link.ageS = Double.POSITIVE_INFINITY;
        g1.a = true;
        KineticTestGuard h = armed(KineticTestGuard.drive(KineticTestGuard.Tier.HOLD));
        assertTrue(h.mustStop(g1, g2, 0.3, 40));
        assertEquals(KineticTestGuard.STOP_LINK, h.reason());

        link.ageS = Double.NaN; // an SDK that does not tell: as before
        KineticTestGuard n = armed(KineticTestGuard.drive(KineticTestGuard.Tier.HOLD));
        assertFalse(n.mustStop(g1, g2, 0.3, 40));
    }

    // ------------------------------------------------------------------------------------------------ A gate

    @Test
    public void fullDrivePowerInStandNeedsABeforeEveryRun() {
        KineticTestGuard g = KineticTestGuard.drive(KineticTestGuard.Tier.STAND).clock(clock).allowFullDrivePower(true);
        TuneLimits.setTeamMax(Double.NaN);
        for (int run = 0; run < 2; run++) {
            assertFalse(g.arm());
            assertEquals("Not started: full power needs A pressed first.", g.reason());
            g1.a = false;
            g.confirmed(g1, g2);
            g1.a = true;
            assertTrue(g.confirmed(g1, g2));
            assertTrue(g.arm());
            assertEquals(1.0, g.clamp(1), 0);
            assertFalse(g.mustStop(g1, g2, 1, 40));
            g.disarm();
        }
        // asked for only after arm(): the default cap stays for this run
        KineticTestGuard late = stand().allowFullDrivePower(true);
        assertEquals(TuneLimits.KINETIC_DEFAULT_MAX_POWER, late.clamp(1), 1e-12);
    }

    @Test
    public void confirmedSaysWhenItCannotReadAGamepad() {
        KineticTestGuard g = KineticTestGuard.drive(KineticTestGuard.Tier.STAND).clock(clock);
        assertFalse(g.confirmed(new WrapperPad(), g2));
        assertFalse(g.confirmed(new WrapperPad(), g2));
        assertEquals(KineticTestGuard.REFUSED_UNREADABLE, g.reason());
        g2.a = true;
        assertTrue(g.confirmed(new WrapperPad(), g2)); // the gamepad it can read still confirms
    }

    @Test
    public void confirmedIsANewPressOfAWithNoStopKeyHeld() {
        KineticTestGuard g = KineticTestGuard.drive(KineticTestGuard.Tier.STAND).clock(clock);
        g1.a = true;
        assertFalse(g.confirmed(g1, g2)); // the first call only reads: an A already held does not count
        assertFalse(g.confirmed(g1, g2));
        g1.a = false;
        assertFalse(g.confirmed(g1, g2));
        g2.a = true;
        assertTrue(g.confirmed(g1, g2));
        assertFalse(g.confirmed(g1, g2)); // held, not new
        g2.a = false;
        g1.b = true;
        assertFalse(g.confirmed(g1, g2));
        g1.a = true; // A while B is held
        assertFalse(g.confirmed(g1, g2));
    }

    // ------------------------------------------------------------------------------------------------ refusals

    @Test
    public void itRefusesToArmInCompetitionModeAndNeverLetsARunGoOn() {
        Kinetic.competitionMode(true);
        KineticTestGuard g = KineticTestGuard.drive(KineticTestGuard.Tier.STAND).clock(clock);
        assertFalse(g.arm());
        assertEquals(KineticTestGuard.REFUSED_COMPETITION, g.reason());
        assertTrue(g.mustStop(g1, g2, 0, 0));
        assertEquals(0, g.clamp(0.5), 0);
        g1.a = false;
        assertFalse(g.confirmed(g1, g2));
        g1.a = true;
        assertFalse(g.confirmed(g1, g2));
        assertEquals(KineticTestGuard.REFUSED_COMPETITION, g.reason());
    }

    @Test
    public void confirmedInCompetitionModeLeavesAnArmedGuardsReasonAlone() {
        KineticTestGuard g = stand();
        Kinetic.competitionMode(true);
        assertFalse(g.confirmed(g1, g2));
        assertNull(g.reason());
        assertTrue(g.mustStop(g1, g2, 0, 0));
        assertEquals(KineticTestGuard.STOP_COMPETITION, g.reason());
    }

    @Test
    public void competitionModeTurningOnStopsAnArmedRun() {
        KineticTestGuard g = stand();
        assertFalse(g.mustStop(g1, g2, 0.2, 10));
        Kinetic.competitionMode(true);
        assertTrue(g.mustStop(g1, g2, 0.2, 10));
        assertEquals(KineticTestGuard.STOP_COMPETITION, g.reason());
    }

    @Test
    public void armingInCompetitionModeEndsAnArmedRunAndNeedsAAgain() {
        KineticTestGuard g = stand();
        Kinetic.competitionMode(true);
        assertFalse(g.arm());
        assertEquals(KineticTestGuard.STOP_COMPETITION, g.reason());
        Kinetic.competitionMode(false);
        assertFalse(g.arm());
        assertEquals(KineticTestGuard.REFUSED_CONFIRM, g.reason());
        assertFalse(g.confirmed(g1, g2));
        g1.a = true;
        assertTrue(g.confirmed(g1, g2));
        assertTrue(g.arm());
    }

    @Test
    public void elapsedCountsFromAnArmAtClockZero() {
        clock.now = 0;
        KineticTestGuard g = KineticTestGuard.drive(KineticTestGuard.Tier.STAND).clock(clock);
        assertEquals(0, g.elapsedS(), 0);
        assertTrue(g.arm());
        clock.ms(1500);
        assertEquals(1.5, g.elapsedS(), 1e-9);
    }

    @Test
    public void aGuardThatNeverArmedStopsAndClampsToZero() {
        KineticTestGuard g = KineticTestGuard.drive(KineticTestGuard.Tier.STAND).clock(clock);
        assertTrue(g.mustStop(g1, g2, 0, 0));
        assertEquals(KineticTestGuard.NOT_ARMED, g.reason());
        assertEquals(0, g.clamp(0.3), 0);
    }

    @Test
    public void aMechanismGuardNeedsItsTopEncoderSpeed() {
        KineticTestGuard g = KineticTestGuard.mechanism(KineticTestGuard.Tier.STAND, 0).clock(clock);
        assertFalse(g.arm());
        assertEquals(KineticTestGuard.REFUSED_TOP_SPEED, g.reason());
        assertFalse(KineticTestGuard.mechanism(KineticTestGuard.Tier.STAND, Double.NaN).clock(clock).arm());
    }

    // ------------------------------------------------------------------------------------------------ stall

    @Test
    public void aDriveStallsAt0_3PowerFor0_75sUnder1InPerS() {
        KineticTestGuard g = stand();
        for (int i = 0; i < 74; i++) {
            assertFalse("at " + (i * 10) + " ms", g.mustStop(g1, g2, -0.3, 0.9));
            clock.ms(10);
        }
        assertFalse(g.mustStop(g1, g2, -0.3, 0.9)); // 740 ms
        clock.ms(10);
        assertTrue(g.mustStop(g1, g2, -0.3, 0.9)); // 750 ms
        assertEquals(KineticTestGuard.STOP_STALL_DRIVE, g.reason());
    }

    @Test
    public void lowPowerMotionOrABreakInTheStallResetsIt() {
        KineticTestGuard g = stand();
        for (int i = 0; i < 200; i++) {
            assertFalse(g.mustStop(g1, g2, 0.29, 0)); // under 0.3: never a stall
            clock.ms(10);
        }
        for (int i = 0; i < 200; i++) {
            assertFalse(g.mustStop(g1, g2, 0.8, 1.0)); // 1 in/s is moving
            clock.ms(10);
        }
        assertFalse(g.mustStop(g1, g2, 0.5, 0));
        clock.ms(700);
        assertFalse(g.mustStop(g1, g2, 0.5, 5)); // it moved ...
        clock.ms(100);
        assertFalse(g.mustStop(g1, g2, 0.5, 5)); // ... for 0.1 s: the stall starts over
        clock.ms(10);
        assertFalse(g.mustStop(g1, g2, 0.5, 0));
        clock.ms(700);
        assertFalse(g.mustStop(g1, g2, 0.5, 0));
        clock.ms(50);
        assertTrue(g.mustStop(g1, g2, 0.5, 0));
    }

    @Test
    public void oneJitterySampleDoesNotPutTheStallOff() {
        KineticTestGuard g = stand();
        assertFalse(g.mustStop(g1, g2, 0.5, 0));
        for (int i = 1; i < 75; i++) { // every third sample reads 1 in/s, or power dips under 0.3, for under 0.1 s
            clock.ms(10);
            boolean jitter = i % 3 == 0;
            double power = jitter && i % 2 == 0 ? 0.2 : 0.5, speed = jitter && i % 2 != 0 ? 1.0 : 0;
            assertFalse("at " + (i * 10) + " ms", g.mustStop(g1, g2, power, speed));
        }
        clock.ms(10);
        assertTrue(g.mustStop(g1, g2, 0.5, 0)); // 750 ms from the first stalled sample
        assertEquals(KineticTestGuard.STOP_STALL_DRIVE, g.reason());

        KineticTestGuard p = stand();
        assertFalse(p.mustStop(g1, g2, 0.5, 0));
        clock.ms(700);
        assertFalse(p.mustStop(g1, g2, 0.1, 0)); // power under 0.3 ...
        clock.ms(100);
        assertFalse(p.mustStop(g1, g2, 0.1, 0)); // ... for 0.1 s restarts the count
        clock.ms(10);
        assertFalse(p.mustStop(g1, g2, 0.5, 0));
        clock.ms(740);
        assertFalse(p.mustStop(g1, g2, 0.5, 0));
        clock.ms(10);
        assertTrue(p.mustStop(g1, g2, 0.5, 0));
    }

    @Test
    public void anUnknownSpeedCountsAsNotMoving() {
        KineticTestGuard g = stand();
        assertFalse(g.mustStop(g1, g2, 0.4, Double.NaN));
        clock.ms(750);
        assertTrue(g.mustStop(g1, g2, 0.4, Double.NaN));
        assertEquals(KineticTestGuard.STOP_STALL_DRIVE, g.reason());
    }

    @Test
    public void anInfiniteSpeedCountsAsNotMoving() {
        KineticTestGuard g = stand();
        assertFalse(g.mustStop(g1, g2, 0.4, Double.POSITIVE_INFINITY));
        clock.ms(750);
        assertTrue(g.mustStop(g1, g2, 0.4, Double.NEGATIVE_INFINITY));
        assertEquals(KineticTestGuard.STOP_STALL_DRIVE, g.reason());
    }

    @Test
    public void aTurnInPlaceCountsAsMovingWhenTheTurnRateIsGiven() {
        double rate = Math.toRadians(KineticTestGuard.STALL_TURN_DEG_PER_S);
        KineticTestGuard g = stand();
        for (int i = 0; i < 200; i++) {
            assertFalse(g.mustStop(g1, g2, 0.5, 0, i % 2 == 0 ? rate : -rate));
            clock.ms(10);
        }
        assertFalse(g.mustStop(g1, g2, 0.5, 0, rate * 0.99));
        clock.ms(740);
        assertFalse(g.mustStop(g1, g2, 0.5, 0, Double.NaN));
        clock.ms(10);
        assertTrue(g.mustStop(g1, g2, 0.5, 0, Double.POSITIVE_INFINITY));
        assertEquals(KineticTestGuard.STOP_STALL_DRIVE, g.reason());

        KineticTestGuard m = armed(KineticTestGuard.mechanism(KineticTestGuard.Tier.STAND, 2000));
        assertFalse(m.mustStop(g1, g2, 0.5, 0, 10));
        clock.ms(750);
        assertTrue(m.mustStop(g1, g2, 0.5, 0, 10)); // a mechanism guard ignores the turn rate
        assertEquals(KineticTestGuard.STOP_STALL_MECHANISM, m.reason());
    }

    @Test
    public void stallAfterMotionWaitsForTheFirstMotion() {
        KineticTestGuard g = armed(KineticTestGuard.drive(KineticTestGuard.Tier.STAND).stallAfterMotion(true));
        for (int i = 0; i < 290; i++) {
            assertFalse(g.mustStop(g1, g2, 0.3 + i * 0.001, 0)); // a ramp: still at 0.3 and above for 2.9 s
            clock.ms(10);
        }
        assertFalse(g.mustStop(g1, g2, 0.6, 2)); // it moved
        clock.ms(10);
        assertFalse(g.mustStop(g1, g2, 0.6, 0));
        clock.ms(740);
        assertFalse(g.mustStop(g1, g2, 0.6, 0)); // the count before the motion did not carry over
        clock.ms(10);
        assertTrue(g.mustStop(g1, g2, 0.6, 0));
        assertEquals(KineticTestGuard.STOP_STALL_DRIVE, g.reason());
    }

    @Test
    public void stallAfterMotionStillStopsAJammedRampAfter3s() {
        KineticTestGuard g = armed(
                KineticTestGuard.mechanism(KineticTestGuard.Tier.STAND, 2000).stallAfterMotion(true));
        for (int i = 0; i < 100; i++) {
            assertFalse(g.mustStop(g1, g2, i * 0.003, 0)); // under 0.3 for the first second: no count
            clock.ms(10);
        }
        for (int i = 0; i < 300; i++) {
            assertFalse("at " + (i * 10) + " ms", g.mustStop(g1, g2, 0.3 + i * 0.001, 0));
            clock.ms(10);
        }
        assertTrue(g.mustStop(g1, g2, 0.6, 0)); // 3 s at 0.3 and above, never moving
        assertEquals(KineticTestGuard.STOP_STALL_MECHANISM, g.reason());
    }

    @Test
    public void aMechanismStallsUnder2PercentOfItsTopEncoderSpeed() {
        KineticTestGuard g = armed(KineticTestGuard.mechanism(KineticTestGuard.Tier.STAND, 2000));
        assertFalse(g.mustStop(g1, g2, 0.5, 40)); // exactly 2%: moving
        clock.ms(1000);
        assertFalse(g.mustStop(g1, g2, 0.5, -40));
        assertFalse(g.mustStop(g1, g2, 0.5, 39.9));
        clock.ms(749);
        assertFalse(g.mustStop(g1, g2, 0.5, 39.9));
        clock.ms(1);
        assertTrue(g.mustStop(g1, g2, 0.5, 39.9));
        assertEquals(KineticTestGuard.STOP_STALL_MECHANISM, g.reason());
    }

    // ------------------------------------------------------------------------------------------------ time, power

    @Test
    public void theTimeLimitStopsTheRun() {
        KineticTestGuard g = KineticTestGuard.drive(KineticTestGuard.Tier.STAND).timeLimit(2);
        armed(g);
        clock.ms(1999);
        assertFalse(g.mustStop(g1, g2, 0, 0));
        clock.ms(1);
        assertTrue(g.mustStop(g1, g2, 0, 0));
        assertEquals(KineticTestGuard.STOP_TIME, g.reason());
        assertEquals(KineticTestGuard.DEFAULT_TIME_LIMIT_S, KineticTestGuard.drive(null).timeLimit(), 0);
        assertEquals(KineticTestGuard.MAX_TIME_LIMIT_S, KineticTestGuard.drive(null).timeLimit(9999).timeLimit(), 0);
        assertEquals(KineticTestGuard.DEFAULT_TIME_LIMIT_S, KineticTestGuard.drive(null).timeLimit(-1).timeLimit(), 0);
    }

    @Test
    public void powerAboveTheCapOrNotANumberStops() {
        KineticTestGuard g = armed(KineticTestGuard.drive(KineticTestGuard.Tier.STAND).maxPower(0.4));
        assertEquals(0.4, g.maxPower(), 1e-12);
        assertEquals(0.4, g.clamp(0.9), 1e-12);
        assertEquals(-0.4, g.clamp(-0.9), 1e-12);
        assertFalse(g.mustStop(g1, g2, -0.4, 10));
        assertTrue(g.mustStop(g1, g2, 0.41, 10));
        assertEquals(KineticTestGuard.STOP_OVER_CAP, g.reason());

        KineticTestGuard n = stand();
        assertTrue(n.mustStop(g1, g2, Double.NaN, 10));
        assertEquals(KineticTestGuard.STOP_BAD_POWER, n.reason());
    }

    @Test
    public void tiersSetTheDefaultCapAndTheTeamCapIsAlwaysTheCeiling() {
        assertEquals(0, KineticTestGuard.drive(KineticTestGuard.Tier.READ).maxPower(), 0);
        assertEquals(0, KineticTestGuard.drive(KineticTestGuard.Tier.HAND).maxPower(), 0);
        assertEquals(0.5, KineticTestGuard.drive(KineticTestGuard.Tier.WALK).maxPower(), 0);
        assertEquals(0.5, KineticTestGuard.drive(null).maxPower(), 0); // a null tier is WALK
        assertEquals(1.0, KineticTestGuard.drive(KineticTestGuard.Tier.STAND).maxPower(), 0);
        assertEquals(1.0, KineticTestGuard.drive(KineticTestGuard.Tier.HOLD).maxPower(), 0);
        // maxPower only lowers a tier's cap
        assertEquals(0.5, KineticTestGuard.drive(KineticTestGuard.Tier.WALK).maxPower(0.8).maxPower(), 1e-12);
        assertEquals(0.3, KineticTestGuard.drive(KineticTestGuard.Tier.WALK).maxPower(0.3).maxPower(), 1e-12);
        assertEquals(0, KineticTestGuard.drive(KineticTestGuard.Tier.READ).maxPower(1).maxPower(), 0);
        assertEquals(0, KineticTestGuard.mechanism(KineticTestGuard.Tier.HAND, 2000).maxPower(1).maxPower(), 0);
        assertEquals(0.5, KineticTestGuard.drive(KineticTestGuard.Tier.STAND).maxPower(-0.5).maxPower(), 1e-12);
        assertEquals(1.0, KineticTestGuard.drive(KineticTestGuard.Tier.STAND).maxPower(-3).maxPower(), 1e-12);
        Kinetic.tuning.maxPower(0.7);
        assertEquals(0.7, KineticTestGuard.drive(KineticTestGuard.Tier.STAND).maxPower(), 1e-12);
        assertEquals(0.7, KineticTestGuard.drive(KineticTestGuard.Tier.STAND).maxPower(0.9).maxPower(), 1e-12);
        TuneLimits.setTeamMax(Double.NaN);
        assertEquals(TuneLimits.KINETIC_DEFAULT_MAX_POWER, KineticTestGuard.drive(KineticTestGuard.Tier.STAND).maxPower(),
                1e-12);
        KineticTestGuard hand = armed(KineticTestGuard.drive(KineticTestGuard.Tier.HAND));
        assertTrue(hand.mustStop(g1, g2, 0.05, 0)); // hand runs are unpowered
        assertEquals(KineticTestGuard.STOP_OVER_CAP, hand.reason());
    }

    // ------------------------------------------------------------------------------------------------ hold, latch

    @Test
    public void holdRunsOnlyWhileAPersonHoldsA() {
        g1.a = true;
        KineticTestGuard g = armed(KineticTestGuard.drive(KineticTestGuard.Tier.HOLD));
        assertFalse(g.mustStop(g1, g2, 0.5, 10));
        g2.a = true; // A on the other gamepad is not a stop in HOLD
        assertFalse(g.mustStop(g1, g2, 0.5, 10));
        g1.a = false;
        g2.a = false;
        assertTrue(g.mustStop(g1, g2, 0.5, 10));
        assertEquals(KineticTestGuard.STOP_RELEASED, g.reason());

        double[] virtualA = GamepadSnapshot.create();
        GamepadSnapshot.pack(virtualA, 0, 0, 0, 0, 0, 0, GamepadSnapshot.BIT_A, 0, 0, 0, 0,
                GamepadSnapshot.FLAG_INJECTED);
        KineticTestGuard v = armed(KineticTestGuard.drive(KineticTestGuard.Tier.HOLD));
        assertTrue(v.mustStop(virtualA, null, 0.5, 10)); // a virtual A does not hold the run
        assertEquals(KineticTestGuard.STOP_RELEASED, v.reason());
    }

    @Test
    public void aStopLatchesUntilTheNextArm() {
        KineticTestGuard g = stand();
        g1.x = true;
        assertTrue(g.mustStop(g1, g2, 0, 0));
        g1.x = false;
        assertTrue(g.mustStop(g1, g2, 0, 0));
        assertEquals(KineticTestGuard.STOP_KEY, g.reason());
        assertEquals(0, g.clamp(0.2), 0);
        assertFalse(g.arm()); // a stop never restarts by itself: A first
        assertEquals(KineticTestGuard.REFUSED_CONFIRM, g.reason());
        assertFalse(g.confirmed(g1, g2)); // reads only
        g1.a = true;
        assertTrue(g.confirmed(g1, g2));
        assertTrue(g.arm());
        assertNull(g.reason());
        assertFalse(g.mustStop(g1, g2, 0, 0));
        g.disarm();
        assertTrue(g.mustStop(g1, g2, 0, 0));
        assertEquals(KineticTestGuard.ENDED, g.reason());
        assertTrue(g.arm()); // a run your loop ended needs no A to start again
    }

    @Test
    public void armWhileArmedChangesNothing() {
        KineticTestGuard g = armed(KineticTestGuard.drive(KineticTestGuard.Tier.STAND).timeLimit(1));
        for (int i = 0; i < 9; i++) {
            clock.ms(100);
            assertTrue(g.arm()); // a loop that calls arm() every cycle does not restart the time limit
            assertFalse(g.mustStop(g1, g2, 0, 0));
        }
        clock.ms(100);
        assertTrue(g.arm());
        assertTrue(g.mustStop(g1, g2, 0, 0));
        assertEquals(KineticTestGuard.STOP_TIME, g.reason());

        KineticTestGuard s = armed(KineticTestGuard.drive(KineticTestGuard.Tier.STAND));
        assertFalse(s.mustStop(g1, g2, 0.5, 0));
        clock.ms(500);
        assertTrue(s.arm()); // nor the stall rule
        clock.ms(250);
        assertTrue(s.mustStop(g1, g2, 0.5, 0));
        assertEquals(KineticTestGuard.STOP_STALL_DRIVE, s.reason());
        assertFalse(s.arm());
        assertEquals(KineticTestGuard.REFUSED_CONFIRM, s.reason());
    }

    @Test
    public void disarmBeforeAnyStopSaysEndedAndKeepsARealReason() {
        KineticTestGuard g = stand();
        g.disarm();
        assertEquals(KineticTestGuard.ENDED, g.reason());
        KineticTestGuard t = stand();
        g1.x = true;
        assertTrue(t.mustStop(g1, g2, 0, 0));
        t.disarm();
        assertEquals(KineticTestGuard.STOP_KEY, t.reason());
        KineticTestGuard n = KineticTestGuard.drive(KineticTestGuard.Tier.STAND);
        n.disarm();
        assertEquals(KineticTestGuard.NOT_ARMED, n.reason());
    }

    @Test
    public void aFailureMidRunStopsWithItsOwnReason() {
        final boolean[] fail = {false};
        KineticTestGuard g = KineticTestGuard.drive(KineticTestGuard.Tier.STAND).clock(new KineticTestGuard.Clock() {
            @Override
            public long nanoTime() {
                if (fail[0]) throw new IllegalStateException("clock failed");
                return 1000 * MS;
            }
        });
        assertTrue(g.arm());
        assertFalse(g.mustStop(g1, g2, 0, 0));
        fail[0] = true;
        assertTrue(g.mustStop(g1, g2, 0, 0));
        assertEquals(KineticTestGuard.STOP_GUARD_FAILED, g.reason());
    }

    // ------------------------------------------------------------------------------------------------ allocation

    @Test
    public void mustStopAndConfirmedAllocateNothingPerLoop() {
        java.lang.management.ThreadMXBean bean = ManagementFactory.getThreadMXBean();
        if (!(bean instanceof com.sun.management.ThreadMXBean)) return; // not measurable on this JVM
        com.sun.management.ThreadMXBean b = (com.sun.management.ThreadMXBean) bean;
        if (!b.isThreadAllocatedMemorySupported() || !b.isThreadAllocatedMemoryEnabled()) return;
        SdkLikePad sdk = new SdkLikePad();
        OtherSdkLikePad other = new OtherSdkLikePad();
        KineticTestGuard g = KineticTestGuard.drive(KineticTestGuard.Tier.STAND).exemptKeys(KineticTestGuard.DPAD)
                .timeLimit(600).clock(clock);
        KineticTestGuard c = KineticTestGuard.drive(KineticTestGuard.Tier.STAND).clock(clock);
        assertTrue(g.arm());
        boolean any = false;
        for (int i = 0; i < 2000; i++) { // warm up (the reflection lookup, JIT)
            any |= g.mustStop(other, sdk, 0.5, 5) | c.confirmed(g1, sdk) | g.mustStop(g1, other, 0.5, 0, 1.0);
            clock.ms(1);
        }
        long tid = Thread.currentThread().getId();
        long before = b.getThreadAllocatedBytes(tid);
        for (int i = 0; i < 20000; i++) { // two reflected classes in turn: both stay cached
            any |= g.mustStop(other, sdk, 0.5, 5) | c.confirmed(g1, sdk) | g.mustStop(g1, other, 0.5, 0, 1.0);
            clock.ms(1);
        }
        long used = b.getThreadAllocatedBytes(tid) - before;
        assertFalse(any);
        assertTrue("allocated " + used + " bytes in 20000 loops", used < 4096);
    }
}
