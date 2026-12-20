package android.util;

import java.util.Arrays;

/** Desktop stand-in for Android's {@code LongSparseArray}: values kept in key order. */
public class LongSparseArray<E> implements Cloneable {
    private long[] keys;
    private Object[] values;
    private int size;

    public LongSparseArray() { this(10); }

    public LongSparseArray(int initialCapacity) {
        keys = new long[Math.max(1, initialCapacity)];
        values = new Object[keys.length];
    }

    @Override @SuppressWarnings("unchecked")
    public LongSparseArray<E> clone() {
        try {
            LongSparseArray<E> c = (LongSparseArray<E>) super.clone();
            c.keys = keys.clone();
            c.values = values.clone();
            return c;
        } catch (CloneNotSupportedException e) {
            throw new AssertionError(e);
        }
    }

    public E get(long key) { return get(key, null); }

    @SuppressWarnings("unchecked")
    public E get(long key, E valueIfKeyNotFound) {
        int i = Arrays.binarySearch(keys, 0, size, key);
        return i >= 0 ? (E) values[i] : valueIfKeyNotFound;
    }

    public void delete(long key) { remove(key); }

    public void remove(long key) {
        int i = Arrays.binarySearch(keys, 0, size, key);
        if (i >= 0) removeAt(i);
    }

    public void removeAt(int index) {
        System.arraycopy(keys, index + 1, keys, index, size - index - 1);
        System.arraycopy(values, index + 1, values, index, size - index - 1);
        values[--size] = null;
    }

    public void put(long key, E value) {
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

    public long keyAt(int index) { return keys[index]; }

    @SuppressWarnings("unchecked")
    public E valueAt(int index) { return (E) values[index]; }

    public void setValueAt(int index, E value) { values[index] = value; }

    public int indexOfKey(long key) { return Arrays.binarySearch(keys, 0, size, key); }

    public int indexOfValue(E value) {
        for (int i = 0; i < size; i++) if (values[i] == value) return i;
        return -1;
    }

    public void clear() {
        Arrays.fill(values, 0, size, null);
        size = 0;
    }

    public void append(long key, E value) { put(key, value); }
}
