// SPDX-License-Identifier: Apache-2.0
package com.kinetic.adapt;

import com.kinetic.KineticVision;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;

import static com.kinetic.adapt.AdapterShapes.nameOr;
import static com.kinetic.adapt.AdapterShapes.publicField;
import static com.kinetic.adapt.AdapterShapes.publicNumberField;
import static com.kinetic.adapt.AdapterShapes.visionHandle;

/** FTC SDK 12 color blobs: one box per blob. */
final class ColorBlobAdapter {
    private ColorBlobAdapter() {
    }

    /**
     * SDK 12 {@code ColorBlobLocatorProcessor.Blob}: {@code getBoxFit()} returns an OpenCV {@code RotatedRect}. The
     * method is looked up on the nearest public class (the public abstract {@code Blob}; the SDK's
     * {@code BlobImpl} is package-private). A class without it is logged once.
     */
    private static final class BlobAccess {
        final Method boxFit;
        final String key;

        BlobAccess(Class<?> c) {
            Class<?> pub = publicType(c);
            key = "Kinetic.colorBlobs: " + pub.getName();
            boxFit = Reflect.method(pub, "getBoxFit", 0);
            if (boxFit == null) Reflect.note("colorBlobs:boxFit:" + pub.getName(), key
                    + " has no getBoxFit(); its blobs publish no box");
        }
    }

    /**
     * OpenCV {@code RotatedRect}: public {@code center} ({@code Point}), {@code size} ({@code Size}), and
     * {@code angle} (degrees), read as fields. A class missing one is logged once and gives no box.
     */
    private static final class RotatedRectAccess {
        final Field center, size, angle;
        final boolean ok;
        final String key;

        RotatedRectAccess(Class<?> c) {
            key = "Kinetic.colorBlobs: " + c.getName();
            center = publicField(c, "center");
            size = publicField(c, "size");
            angle = publicNumberField(c, new String[]{"angle"});
            ok = center != null && size != null && angle != null;
            if (!ok) Reflect.note("colorBlobs:rect:" + c.getName(), key
                    + " has no public center, size, and angle fields; no box published");
        }
    }

    /** Two public number fields of a small value class: OpenCV {@code Point} (x, y) or {@code Size} (width, height). */
    private static final class PairAccess {
        final Field a, b;
        final String key;

        PairAccess(Class<?> c, String an, String bn) {
            key = "Kinetic.colorBlobs: " + c.getName();
            a = publicNumberField(c, new String[]{an});
            b = publicNumberField(c, new String[]{bn});
            if (a == null || b == null) Reflect.note("colorBlobs:pair:" + c.getName(), key + " has no public " + an
                    + " and " + bn + " number fields; no box published");
        }
    }

    private static final ConcurrentHashMap<Class<?>, BlobAccess> BLOBS = new ConcurrentHashMap<Class<?>, BlobAccess>();
    private static final ConcurrentHashMap<Class<?>, RotatedRectAccess> ROTATED_RECTS = new ConcurrentHashMap<Class<?>, RotatedRectAccess>();
    private static final ConcurrentHashMap<Class<?>, PairAccess> CV_POINTS = new ConcurrentHashMap<Class<?>, PairAccess>();
    private static final ConcurrentHashMap<Class<?>, PairAccess> CV_SIZES = new ConcurrentHashMap<Class<?>, PairAccess>();
    /** Argument classes already logged as "not a List" by {@link #publish}. */
    private static final ConcurrentHashMap<Class<?>, Boolean> NOT_BLOB_LISTS = new ConcurrentHashMap<Class<?>, Boolean>();

    /** {@code c} or its nearest superclass that is public (and whose enclosing classes are public); else {@code c}. */
    private static Class<?> publicType(Class<?> c) {
        for (Class<?> k = c; k != null && k != Object.class; k = k.getSuperclass()) {
            boolean pub = true;
            for (Class<?> e = k; e != null && pub; e = e.getEnclosingClass()) {
                pub = java.lang.reflect.Modifier.isPublic(e.getModifiers());
            }
            if (pub) return k;
        }
        return c;
    }

    private static PairAccess pair(ConcurrentHashMap<Class<?>, PairAccess> map, Class<?> c, String an, String bn) {
        PairAccess p = map.get(c);
        if (p == null) {
            p = new PairAccess(c, an, bn);
            map.putIfAbsent(c, p);
        }
        return p;
    }

    /** See {@link KineticAdapters#colorBlobs(Object, String)}. */
    static void publish(Object blobList, String name) {
        if (Reflect.off()) return;
        KineticVision kv = null;
        try {
            if (blobList == null) {
                Reflect.note("colorBlobs:null", "Kinetic.colorBlobs: the blob list is null; nothing published");
                return;
            }
            if (!(blobList instanceof List)) {
                Class<?> c = blobList.getClass();
                if (NOT_BLOB_LISTS.putIfAbsent(c, Boolean.TRUE) == null) {
                    Reflect.warn("Kinetic.colorBlobs: " + c.getName() + " is not a List of blobs; nothing published");
                }
                return;
            }
            List<?> list = (List<?>) blobList;
            kv = visionHandle(nameOr(name, "ColorBlobs"));
            int n = list.size();
            int boxes = 0;
            for (int i = 0; i < n && boxes < KineticVision.MAX_DETECTIONS; i++) {
                Object b = list.get(i);
                if (b == null) continue;
                Class<?> bc = b.getClass();
                BlobAccess ba = BLOBS.get(bc);
                if (ba == null) {
                    ba = new BlobAccess(bc);
                    BLOBS.putIfAbsent(bc, ba);
                }
                if (ba.boxFit == null) continue;
                Object rr = Reflect.invoke(b, ba.boxFit, Reflect.NO_ARGS, ba.key);
                if (rr == null) continue;
                Class<?> rc = rr.getClass();
                RotatedRectAccess ra = ROTATED_RECTS.get(rc);
                if (ra == null) {
                    ra = new RotatedRectAccess(rc);
                    ROTATED_RECTS.putIfAbsent(rc, ra);
                }
                if (!ra.ok) continue;
                Object center = Reflect.get(rr, ra.center, ra.key);
                Object size = Reflect.get(rr, ra.size, ra.key);
                if (center == null || size == null) continue;
                PairAccess pa = pair(CV_POINTS, center.getClass(), "x", "y");
                PairAccess sa = pair(CV_SIZES, size.getClass(), "width", "height");
                double cx = Reflect.getDouble(center, pa.a, pa.key), cy = Reflect.getDouble(center, pa.b, pa.key);
                double w = Reflect.getDouble(size, sa.a, sa.key), h = Reflect.getDouble(size, sa.b, sa.key);
                double angle = Reflect.getDouble(rr, ra.angle, ra.key);
                if (Double.isNaN(cx) || Double.isNaN(cy) || Double.isNaN(w) || Double.isNaN(h) || Double.isNaN(angle)) {
                    continue;
                }
                kv.box(cx, cy, w, h, angle);
                boxes++;
            }
            // valid only when this loop's box arrays are fresh: a loop with no box leaves the last arrays in place
            kv.valid(boxes > 0);
        } catch (Throwable t) {
            Reflect.fail("Kinetic.colorBlobs", t);
        } finally {
            if (kv != null) kv.send();
        }
    }
}
