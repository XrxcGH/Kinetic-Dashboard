package android.util;

import java.util.Arrays;

/** Desktop stand-in for Android's {@code SparseArray}: values kept in key order. */
public class SparseArray<E> implements Cloneable {
    private int[] keys;
    private Object[] values;
    private int size;

    public SparseArray() { this(10); }

    public SparseArray(int initialCapacity) {
        keys = new int[Math.max(1, initialCapacity)];
        values = new Object[keys.length];
    }

    @Override @SuppressWarnings("unchecked")
    public SparseArray<E> clone() {
        try {
            SparseArray<E> c = (SparseArray<E>) super.clone();
            c.keys = keys.clone();
            c.values = values.clone();
            return c;
        } catch (CloneNotSupportedException e) {
            throw new AssertionError(e);
        }
    }

    public E get(int key) { return get(key, null); }

    @SuppressWarnings("unchecked")
    public E get(int key, E valueIfKeyNotFound) {
        int i = Arrays.binarySearch(keys, 0, size, key);
        return i >= 0 ? (E) values[i] : valueIfKeyNotFound;
    }

    public void delete(int key) { remove(key); }

    public void remove(int key) {
        int i = Arrays.binarySearch(keys, 0, size, key);
        if (i >= 0) removeAt(i);
    }

    public void removeAt(int index) {
        System.arraycopy(keys, index + 1, keys, index, size - index - 1);
        System.arraycopy(values, index + 1, values, index, size - index - 1);
        values[--size] = null;
    }

    public void put(int key, E value) {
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

    @SuppressWarnings("unchecked")
    public E valueAt(int index) { return (E) values[index]; }

    public void setValueAt(int index, E value) { values[index] = value; }

    public int indexOfKey(int key) { return Arrays.binarySearch(keys, 0, size, key); }

    public int indexOfValue(E value) {
        for (int i = 0; i < size; i++) if (values[i] == value) return i;
        return -1;
    }

    public void clear() {
        Arrays.fill(values, 0, size, null);
        size = 0;
    }

    public void append(int key, E value) { put(key, value); }
}
