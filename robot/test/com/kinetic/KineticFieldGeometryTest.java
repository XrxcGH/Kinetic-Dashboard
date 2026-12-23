package com.kinetic;

import com.kinetic.core.CoreTestAccess;
import com.kinetic.core.Topic;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.util.List;
import java.util.Map;

import static com.kinetic.KineticTestSupport.meta;
import static com.kinetic.KineticTestSupport.store;
import static com.kinetic.KineticTestSupport.topic;
import static com.kinetic.KineticTestSupport.value;
import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

/** Kinetic.targetPose and Kinetic.setRobotExtents (a robot box around an off-center rotation point). */
public class KineticFieldGeometryTest {
    @Before
    public void setUp() {
        KineticTestSupport.reset();
        KineticBuildersTest.resetFieldMeta();
    }

    @After
    public void tearDown() {
        Kinetic.competitionMode(false);
        KineticBuildersTest.resetFieldMeta();
        KineticTestSupport.reset();
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> robot(String name) {
        return (Map<String, Object>) meta(name, "robot");
    }

    // ------------------------------------------------------------------------------------------------ extents

    @Test
    public void extentsSendWidthLengthAndEachSide() {
        // an 18 x 18 in box whose turning point is 1.5 in behind its center
        Kinetic.setRobotExtents(10.5, 7.5, 9, 9);
        Kinetic.pose("Robot", 72, 72, 0);
        Map<String, Object> r = robot("Field/Robot");
        assertEquals(18.0, (Double) r.get("w"), 1e-12);
        assertEquals(18.0, (Double) r.get("l"), 1e-12);
        assertEquals(10.5, r.get("front"));
        assertEquals(7.5, r.get("rear"));
        assertEquals(9.0, r.get("left"));
        assertEquals(9.0, r.get("right"));
    }

    @Test
    public void setRobotSizeAfterExtentsIsCenteredAgain() {
        Kinetic.setRobotExtents(10, 6, 9, 7);
        Kinetic.pose("Robot", 1, 2, 0);
        assertEquals(10.0, robot("Field/Robot").get("front"));
        Kinetic.setRobotSize(16, 16);
        Map<String, Object> r = robot("Field/Robot");
        assertEquals(16.0, r.get("w"));
        assertEquals(16.0, r.get("l"));
        assertFalse(r.containsKey("front"));
        assertFalse(r.containsKey("left"));
        // and the other way round
        Kinetic.setRobotExtents(10, 6, 9, 7);
        r = robot("Field/Robot");
        assertEquals(16.0, r.get("w"));
        assertEquals(16.0, r.get("l"));
        assertEquals(6.0, r.get("rear"));
        assertEquals(7.0, r.get("right"));
    }

    @Test
    public void badExtentsAreIgnored() {
        Kinetic.setRobotExtents(9, 9, 9, 9);
        Kinetic.pose("Robot", 1, 2, 0);
        Kinetic.setRobotExtents(-1, 9, 9, 9);
        Kinetic.setRobotExtents(Double.NaN, 9, 9, 9);
        Kinetic.setRobotExtents(9, Double.POSITIVE_INFINITY, 9, 9);
        Kinetic.setRobotExtents(0, 0, 9, 9);
        Kinetic.setRobotExtents(9, 9, 0, 0);
        Map<String, Object> r = robot("Field/Robot");
        assertEquals(18.0, r.get("w"));
        assertEquals(9.0, r.get("front"));
        // a rotation point on the box edge (a side of 0) is allowed
        Kinetic.setRobotExtents(18, 0, 9, 9);
        assertEquals(0.0, robot("Field/Robot").get("rear"));
    }

    @Test
    public void extentsReannounceExistingFieldTopicsOnce() {
        Kinetic.setFieldFrame("ftc");
        Kinetic.pose("Bot", 1, 2, 0.5);
        Kinetic.path("Line", new double[]{0, 0, 1, 1});
        Kinetic.targetPose(3, 4, 0);
        CoreTestAccess.drainAnnouncedNames(store());
        Kinetic.setRobotExtents(10.5, 7.5, 9, 9);
        List<String> a = CoreTestAccess.drainAnnouncedNames(store());
        assertEquals(a.toString(), 4, a.size());
        assertTrue(a.contains(Kinetic.ROBOT_SIZE_TOPIC));
        for (String n : new String[]{"Field/Bot", "Field/Line", "Field/Target"}) {
            assertTrue(n, a.contains(n));
            assertEquals(10.5, robot(n).get("front"));
            assertEquals("ftc", meta(n, "frame"));
        }
        assertEquals(KineticRoles.TARGET_POSE, meta("Field/Target", "role"));
        // the same extents again, and every loop after: nothing is re-announced
        Kinetic.setRobotExtents(10.5, 7.5, 9, 9);
        Kinetic.pose("Bot", 2, 2, 0.5);
        Kinetic.targetPose(5, 4, 0);
        assertTrue(CoreTestAccess.drainAnnouncedNames(store()).isEmpty());
    }

    // ------------------------------------------------------------------------------------------------ Kinetic/RobotSize

    @Test
    public void robotSizeIsPublishedWithoutAPose() {
        Kinetic.setRobotExtents(10.5, 7.5, 9, 9);
        Topic t = topic(Kinetic.ROBOT_SIZE_TOPIC);
        assertEquals(Topic.DOUBLE_ARR, t.type());
        assertEquals(KineticRoles.ROBOT_SIZE, meta(Kinetic.ROBOT_SIZE_TOPIC, "role"));
        assertEquals("robotSize", KineticRoles.ROBOT_SIZE);
        assertEquals("in", meta(Kinetic.ROBOT_SIZE_TOPIC, "units"));
        assertArrayEquals(new double[]{18, 18, 10.5, 7.5, 9, 9}, (double[]) value(Kinetic.ROBOT_SIZE_TOPIC), 1e-12);
        assertNull("no pose topic is made", store().get("Field/Robot"));
        // setRobotSize: a centered box, equal halves
        Kinetic.setRobotSize(16, 17);
        assertArrayEquals(new double[]{16, 17, 8.5, 8.5, 8, 8}, (double[]) value(Kinetic.ROBOT_SIZE_TOPIC), 1e-12);
        assertEquals("[16,17,8.5,8.5,8,8]", KineticTestSupport.wire(Kinetic.ROBOT_SIZE_TOPIC));
    }

    @Test
    public void robotSizeIsPublishedOnlyWhenItChanges() {
        Kinetic.setRobotSize(16, 17);
        Topic t = topic(Kinetic.ROBOT_SIZE_TOPIC);
        Object first = t.value();
        long writes = t.writeCount();
        CoreTestAccess.drainAnnouncedNames(store());
        // the same size on every loop: no announce, no write, no new value
        for (int i = 0; i < 10; i++) Kinetic.setRobotSize(16, 17);
        assertTrue(CoreTestAccess.drainAnnouncedNames(store()).isEmpty());
        assertEquals(writes, t.writeCount());
        assertSame(first, t.value());
        // extents that make the same box as setRobotSize: the same value, nothing sent
        Kinetic.setRobotExtents(8.5, 8.5, 8, 8);
        assertEquals(writes, t.writeCount());
        for (int i = 0; i < 10; i++) Kinetic.setRobotExtents(8.5, 8.5, 8, 8);
        assertEquals(writes, t.writeCount());
        // a new size: written once, the declaration stays
        Kinetic.setRobotExtents(10.5, 7.5, 9, 9);
        assertEquals(writes + 1, t.writeCount());
        assertTrue(CoreTestAccess.drainAnnouncedNames(store()).isEmpty());
        // a bad value changes nothing
        Kinetic.setRobotSize(-1, 17);
        Kinetic.setRobotExtents(Double.NaN, 1, 1, 1);
        assertEquals(writes + 1, t.writeCount());
    }

    @Test
    public void robotSizeComesBackAfterTheTopicsAreCleared() {
        Kinetic.setRobotSize(16, 17);
        KineticTestSupport.reset(); // the store is cleared, the size stays set
        assertNull(store().get(Kinetic.ROBOT_SIZE_TOPIC));
        Kinetic.setRobotSize(16, 17);
        assertArrayEquals(new double[]{16, 17, 8.5, 8.5, 8, 8}, (double[]) value(Kinetic.ROBOT_SIZE_TOPIC), 1e-12);
    }

    @Test
    public void robotSizeSendsNothingInCompetitionMode() {
        Kinetic.competitionMode(true);
        Kinetic.setRobotSize(16, 17);
        Kinetic.setRobotExtents(10.5, 7.5, 9, 9);
        assertEquals("no topic created", 0, store().size());
        // the next call after competition mode is off publishes it
        Kinetic.competitionMode(false);
        Kinetic.setRobotExtents(10.5, 7.5, 9, 9);
        assertArrayEquals(new double[]{18, 18, 10.5, 7.5, 9, 9}, (double[]) value(Kinetic.ROBOT_SIZE_TOPIC), 1e-12);
    }

    @Test
    public void poseMetaRobotIsUnchanged() {
        Kinetic.setRobotSize(16, 17);
        Kinetic.pose("Robot", 1, 2, 0);
        Map<String, Object> r = robot("Field/Robot");
        assertEquals(2, r.size());
        assertEquals(16.0, r.get("w"));
        assertEquals(17.0, r.get("l"));
        assertNull("the size topic is not a field topic", meta(Kinetic.ROBOT_SIZE_TOPIC, "robot"));
    }

    // ------------------------------------------------------------------------------------------------ target pose

    @Test
    public void targetPosePublishesFieldTargetWithItsRole() {
        Kinetic.targetPose(24, 36, Math.PI / 2);
        assertEquals("pose", topic("Field/Target").kind());
        assertEquals(KineticRoles.TARGET_POSE, meta("Field/Target", "role"));
        assertArrayEquals(new double[]{24, 36, Math.PI / 2}, (double[]) value("Field/Target"), 0);
        assertNull(meta("Field/Target", "frame"));
        assertNull(meta("Field/Target", "robot"));
        assertEquals(Kinetic.TARGET_POSE_NAME, "Target");
    }

    @Test
    public void targetPoseFollowsSetFieldFrameAndRobotSize() {
        Kinetic.setFieldFrame("ftc");
        Kinetic.setRobotSize(17, 18);
        Kinetic.targetPose(1, 2, 3);
        assertEquals("ftc", meta("Field/Target", "frame"));
        assertEquals(17.0, robot("Field/Target").get("w"));
        Kinetic.setFieldFrame("pedro");
        assertEquals("pedro", meta("Field/Target", "frame"));
        assertEquals(KineticRoles.TARGET_POSE, meta("Field/Target", "role"));
    }

    @Test
    public void targetPoseFrameOverloadWinsOverSetFieldFrame() {
        Kinetic.setFieldFrame("pedro");
        Kinetic.targetPose(0, 0, 0, "FTC");
        assertEquals("ftc", meta("Field/Target", "frame"));
        Kinetic.setFieldFrame("ftc");
        Kinetic.setFieldFrame("pedro");
        assertEquals("ftc", meta("Field/Target", "frame"));
        // a later call without a frame follows setFieldFrame again
        Kinetic.targetPose(0, 0, 0);
        assertEquals("pedro", meta("Field/Target", "frame"));
        Kinetic.setFieldFrame("ftc");
        assertEquals("ftc", meta("Field/Target", "frame"));
    }

    @Test
    public void namedTargetPoseKeepsItsGroupAndFrame() {
        Kinetic.targetPose("RobotTarget", 10, 20, 0.25, "ftc");
        assertEquals(KineticRoles.TARGET_POSE, meta("Field/RobotTarget", "role"));
        assertEquals("ftc", meta("Field/RobotTarget", "frame"));
        assertArrayEquals(new double[]{10, 20, 0.25}, (double[]) value("Field/RobotTarget"), 0);
        // a group set elsewhere stays
        Kinetic.topic("Field/RobotTarget").group("Robot");
        Kinetic.topic("Field/RobotTarget").put(new double[]{10, 20, 0.25});
        Kinetic.setRobotSize(15, 15);
        Kinetic.targetPose("RobotTarget", 11, 20, 0.25, "ftc");
        assertEquals("Robot", meta("Field/RobotTarget", "group"));
        assertEquals(KineticRoles.TARGET_POSE, meta("Field/RobotTarget", "role"));
        // null name = the default topic
        Kinetic.targetPose(null, 1, 1, 0, null);
        assertEquals(KineticRoles.TARGET_POSE, meta("Field/Target", "role"));
    }

    @Test
    public void unchangedTargetPoseAllocatesNoNewValue() {
        Kinetic.targetPose(5, 6, 0.5);
        Object first = value("Field/Target");
        CoreTestAccess.drainAnnouncedNames(store());
        for (int i = 0; i < 10; i++) Kinetic.targetPose(5, 6, 0.5);
        assertSame(first, value("Field/Target"));
        assertTrue(CoreTestAccess.drainAnnouncedNames(store()).isEmpty());
        Kinetic.targetPose(5, 7, 0.5);
        assertArrayEquals(new double[]{5, 7, 0.5}, (double[]) value("Field/Target"), 0);
    }

    @Test
    public void targetPoseRoleAddedToAPoseTopicThatExists() {
        // Kinetic Auto and older team code send Field/Target through pose(): the role is added once
        Kinetic.pose("Target", 1, 2, 0);
        assertNull(meta("Field/Target", "role"));
        Kinetic.targetPose(1, 2, 0);
        assertEquals(KineticRoles.TARGET_POSE, meta("Field/Target", "role"));
        Kinetic.pose("Target", 3, 2, 0);
        assertEquals(KineticRoles.TARGET_POSE, meta("Field/Target", "role"));
    }

    @Test
    public void targetPoseWithoutAFrameDropsTheFrameOfAnEarlierPose() {
        Kinetic.setFieldFrame("pedro");
        Kinetic.pose("LastCall", 1, 2, 0, -1, "ftc");
        Kinetic.targetPose("LastCall", 1, 2, 0);
        assertEquals("pedro", meta("Field/LastCall", "frame"));
        Kinetic.setRobotSize(15, 16);
        assertEquals("pedro", meta("Field/LastCall", "frame"));
        // again, now that the target pose is known, and with the frames the other way around
        Kinetic.pose("LastCall", 1, 2, 0, -1, "ftc");
        Kinetic.targetPose("LastCall", 1, 2, 0);
        assertEquals("pedro", meta("Field/LastCall", "frame"));
        Kinetic.targetPose("LastCall", 1, 2, 0, "ftc");
        Kinetic.pose("LastCall", 1, 2, 0);
        Kinetic.targetPose("LastCall", 1, 2, 0, "ftc");
        assertEquals("ftc", meta("Field/LastCall", "frame"));
        Kinetic.setRobotSize(17, 18);
        assertEquals("ftc", meta("Field/LastCall", "frame"));
    }

    @Test
    public void competitionModeTargetPoseDoesNothing() {
        Kinetic.competitionMode(true);
        Kinetic.targetPose(1, 2, 3);
        Kinetic.targetPose(1, 2, 3, "ftc");
        Kinetic.targetPose("Goal", 1, 2, 3);
        Kinetic.targetPose("Goal", 1, 2, 3, "pedro");
        Kinetic.setRobotExtents(9, 8, 9, 9);
        assertEquals("no topic created", 0, store().size());
    }
}
