package com.kinetic.auto.fakes.foreign;

import java.util.ArrayList;
import java.util.List;

/** The calls the fake commands received, in order ("initialize", "execute", "end(true)", ...). */
public final class CallLog {
    public final List<String> calls = new ArrayList<String>();

    public void add(String call) {
        calls.add(call);
    }

    public int count(String call) {
        int n = 0;
        for (String c : calls) if (c.equals(call)) n++;
        return n;
    }

    public String last() {
        return calls.isEmpty() ? null : calls.get(calls.size() - 1);
    }

    @Override
    public String toString() {
        return calls.toString();
    }
}
