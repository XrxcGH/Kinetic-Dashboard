package android.util;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

/** The sparse arrays FIRST's thread pool and config code use: sorted keys, Android's lookup rules. */
public class SparseArraysTest {
    @Test public void longSparseArrayKeepsKeysSorted() {
        LongSparseArray<String> a = new LongSparseArray<>();
        a.put(30, "c");
        a.put(10, "a");
        a.put(20, "b");
        assertEquals(3, a.size());
        assertEquals(10, a.keyAt(0));
        assertEquals("b", a.valueAt(1));
        assertEquals("c", a.get(30));
        assertNull(a.get(99));
        assertEquals("z", a.get(99, "z"));
        a.remove(20);
        assertEquals(2, a.size());
        assertEquals(1, a.indexOfKey(30));
        a.put(10, "A");
        assertEquals("A", a.get(10));
    }

    @Test public void sparseArrayAndSparseIntArray() {
        SparseArray<String> a = new SparseArray<>();
        a.put(5, "five");
        a.append(7, "seven");
        assertEquals("five", a.get(5));
        assertEquals(7, a.keyAt(1));
        SparseIntArray i = new SparseIntArray();
        i.put(3, 33);
        assertEquals(33, i.get(3));
        assertEquals(-1, i.get(4, -1));
    }

    @Test public void pairAndTextUtils() {
        Pair<String, Integer> p = Pair.create("a", 1);
        assertEquals("a", p.first);
        assertEquals(Integer.valueOf(1), p.second);
        assertEquals(true, android.text.TextUtils.isEmpty(""));
        assertEquals("a,b", android.text.TextUtils.join(",", new String[] { "a", "b" }));
    }
}
