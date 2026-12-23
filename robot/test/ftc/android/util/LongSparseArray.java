package android.util;

import java.util.TreeMap;

/** Stands in for android.jar's class, whose methods only throw: the SDK's ThreadPool keeps its threads in one. */
public class LongSparseArray<E> {
    private final TreeMap<Long, E> map = new TreeMap<Long, E>();

    public void put(long key, E value) {
        map.put(key, value);
    }

    public E get(long key) {
        return map.get(key);
    }

    public E get(long key, E missing) {
        E value = map.get(key);
        return value == null ? missing : value;
    }

    public void remove(long key) {
        map.remove(key);
    }

    public int size() {
        return map.size();
    }

    public long keyAt(int index) {
        return (Long) map.keySet().toArray()[index];
    }

    public E valueAt(int index) {
        return map.get(keyAt(index));
    }
}