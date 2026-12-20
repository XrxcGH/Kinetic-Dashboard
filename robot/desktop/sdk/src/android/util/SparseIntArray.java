package android.util;

import java.util.Arrays;

/** Desktop stand-in for Android's {@code SparseIntArray}: int values kept in key order. */
public class SparseIntArray implements Cloneable {
    private int[] keys;
    private int[] values;
    private int size;

    public SparseIntArray() { this(10); }

    public SparseIntArray(int initialCapacity) {
        keys = new int[Math.max(1, initialCapacity)];
        values = new int[keys.length];
    }

    @Override public SparseIntArray clone() {
        try {
            SparseIntArray c = (SparseIntArray) super.clone();
            c.keys = keys.clone();
            c.values = values.clone();
            return c;
        } catch (CloneNotSupportedException e) {
            throw new AssertionError(e);
        }
    }

    public int get(int key) { return get(key, 0); }

    public int get(int key, int valueIfKeyNotFound) {
        int i = Arrays.binarySearch(keys, 0, size, key);
        return i >= 0 ? values[i] : valueIfKeyNotFound;
    }

    public void delete(int key) {
        int i = Arrays.binarySearch(keys, 0, size, key);
        if (i >= 0) removeAt(i);
    }

    public void removeAt(int index) {
        System.arraycopy(keys, index + 1, keys, index, size - index - 1);
        System.arraycopy(values, index + 1, values, index, size - index - 1);
        size--;
    }

    public void put(int key, int value) {
        int i = Arrays.binarySearch(keys, 0, size, key);
        if (i >= 0) { values[i] = value; return; }
        i = ~i;
        if (size == keys.length) {
            keys = Arrays.copyOf(keys, size * 2);
            values = Arrays.copyOf(values, size * 2);
        }
        System.arraycopy(keys, i, keys, i + 1, size - i);
        System.arraycopy(values, i, values, i + 1, size - i);
        keys[i] = key;
        values[i] = value;
        size++;
    }

    public int size() { return size; }

    public int keyAt(int index) { return keys[index]; }

    public int valueAt(int index) { return values[index]; }

    public int indexOfKey(int key) { return Arrays.binarySearch(keys, 0, size, key); }

    public int indexOfValue(int value) {
        for (int i = 0; i < size; i++) if (values[i] == value) return i;
        return -1;
    }

    public void clear() { size = 0; }

    public void append(int key, int value) { put(key, value); }
}
