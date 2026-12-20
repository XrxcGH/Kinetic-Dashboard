package org.firstinspires.ftc.vision;

import com.kinetic.desktop.DesktopWebcam;
import com.qualcomm.hardware.limelightvision.LLResult;
import com.qualcomm.hardware.limelightvision.Limelight3A;
import com.qualcomm.robotcore.hardware.HardwareDevice;
import com.qualcomm.robotcore.util.SerialNumber;

import org.firstinspires.ftc.robotcore.external.hardware.camera.WebcamName;
import org.firstinspires.ftc.vision.apriltag.AprilTagProcessor;
import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

/** Vision builds as in team code and reports nothing: the portal, the AprilTag processor, a webcam, and Limelight. */
public class VisionInertTest {
    @Test public void portalBuildsStreamsAndClosesWithNoDetections() {
        WebcamName cam = new DesktopWebcam("Webcam 1");
        AprilTagProcessor tags = AprilTagProcessor.easyCreateWithDefaults();
        VisionPortal portal = new VisionPortal.Builder().setCamera(cam).addProcessor(tags).build();
        assertEquals(VisionPortal.CameraState.STREAMING, portal.getCameraState());
        assertSame(cam, portal.getActiveCamera());
        assertTrue(portal.getProcessorEnabled(tags));
        assertTrue(tags.getDetections().isEmpty());
        assertNull(tags.getFreshDetections());
        portal.setProcessorEnabled(tags, false);
        assertFalse(portal.getProcessorEnabled(tags));
        portal.close();
        assertEquals(VisionPortal.CameraState.CAMERA_DEVICE_CLOSED, portal.getCameraState());
    }

    @Test public void webcamIsAttachedAndGrantsPermission() {
        DesktopWebcam cam = new DesktopWebcam("Webcam 1");
        assertTrue(cam.isWebcam());
        assertTrue(cam.isAttached());
        assertTrue(cam.requestCameraPermission(null));
        assertEquals("Webcam 1", cam.toString());
    }

    @Test public void limelightGivesAnEmptyResultNeverNull() {
        Limelight3A ll = new Limelight3A(SerialNumber.createFake(), "limelight", null);
        ll.start();
        assertTrue(ll.isRunning());
        assertFalse(ll.isConnected());
        LLResult r = ll.getLatestResult();
        assertNotNull(r);
        assertFalse(r.isValid());
        assertTrue(r.getFiducialResults().isEmpty());
        assertNotNull(ll.getStatus());
        assertFalse(ll.pipelineSwitch(1));
        assertEquals(HardwareDevice.Manufacturer.LimelightVision, ll.getManufacturer());
        ll.stop();
        assertFalse(ll.isRunning());
    }
}
