// SPDX-License-Identifier: Apache-2.0
package com.kinetic.ftc;

import com.kinetic.core.KineticCore;
import com.kinetic.core.LoopTimer;
import com.kinetic.core.TelemetryLines;

import org.firstinspires.ftc.robotcore.external.Func;
import org.firstinspires.ftc.robotcore.external.Telemetry;
import org.firstinspires.ftc.robotcore.internal.opmode.TelemetryInternal;

import java.text.DecimalFormat;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;

/**
 * Replaces {@code opMode.telemetry} (installed in onOpModePreInit). Every call is delegated to the SDK's telemetry, so the
 * Driver Station shows exactly what it showed before; a parallel model of the lines mirrors TelemetryImpl's semantics
 * (lines, retained items, auto-clear on the first add after update(), decimal formatting) and is published to Kinetic
 * on every update(): one TelemetryMsg snapshot plus one "Telemetry/&lt;caption&gt;" topic per caption. In competition
 * mode ({@link KineticCore#off()}) update() and tryUpdateIfDirty() only update the Driver Station: no snapshot is built,
 * so value producers are not evaluated a second time and nothing is handed to the core.
 *
 * <p>A bare {@code addLine} text of the form {@code name: number} (how Panels' telemetry reaches the SDK) also becomes
 * the numeric topic {@code Telemetry/<name>}, for at most {@value TelemetryLines#MAX_NAMES} names per OpMode (see
 * {@link TelemetryLines}); this is on by default and {@link #setNumberLines(boolean)} turns it off.
 */
public final class KineticTelemetry implements Telemetry, TelemetryInternal {
    private static final int MAX_LINES = 255;

    private final Telemetry delegate;
    private final KineticCore core;
    private final String opModeName;
    private final Object lock = new Object();
    private final ArrayList<Object> top = new ArrayList<Object>(); // ItemM or LineM
    private final DecimalFormat decimalFormat = new DecimalFormat("0.####");
    private boolean clearOnAdd;
    private WLog wlog;

    // INIT-only notice about saved tunable overrides (lives on the delegate only, never in the dashboard snapshot)
    private volatile boolean initPhase = true;
    private boolean noticeChecked;
    private Item noticeItem;
    private Item buildNoticeItem; // i3-prov (R35): a build with uncommitted changes, INIT only like the notice above

    // --- i2-tun3 --- bare "name: number" lines become Telemetry/<name> (INTEROP-SPEC §4.6, Q4)
    private static volatile boolean numberLinesOn = true;
    private final TelemetryLines numberLines = new TelemetryLines();

    /**
     * Turns the {@code name: number} line topics on or off for every OpMode (on by default). Off, such a line still
     * shows as text on the Driver Station and in the app's telemetry list; it just gets no {@code Telemetry/<name>}
     * topic. Never throws.
     *
     * @param on true to publish the topics
     */
    public static void setNumberLines(boolean on) {
        numberLinesOn = on;
    }

    /** True while the {@code name: number} line topics are on (the default). */
    public static boolean numberLines() {
        return numberLinesOn;
    }

    /**
     * A bare line's text: when it is a {@code name: number} line, its number is added to the caption topics as
     * {@code Telemetry/<name>}. The name is the tracker's cached String, so a name already seen parses without
     * allocating. Logs once per OpMode when the name cap is hit.
     */
    private void numberLineLocked(String text, List<Object[]> captions) {
        if (!numberLinesOn || text.isEmpty()) return;
        int slot = numberLines.offer(text);
        if (slot >= 0) {
            captions.add(new Object[]{numberLines.name(slot), numberLines.value()});
        } else if (slot == TelemetryLines.CAPPED && numberLines.takeCapNotice()) {
            try {
                core.logInternal("warn", "Only the first " + TelemetryLines.MAX_NAMES + " names from \"name: number\""
                        + " telemetry lines in " + opModeName + " became graphable topics; later names show as text"
                        + " only");
            } catch (Throwable ignored) {
            }
        }
    }
    // --- end i2-tun3 ---

    // ------------------------------------------------------------------------------------------------ model

    private static final class ItemM {
        String caption;
        String format;
        Object[] args;
        Func<?> func;
        Object value; // pre-formatted String for Double/Float, else the object itself
        Object raw; // original value of addData(caption, Object)
        Boolean retained;
        ArrayList<Object> parent;

        boolean isRetained() {
            return retained != null ? retained : func != null;
        }
    }

    private static final class LineM {
        String caption;
        final ArrayList<Object> items = new ArrayList<Object>();
    }

    public KineticTelemetry(Telemetry delegate, String opModeName, KineticCore core) {
        this.delegate = delegate;
        this.opModeName = opModeName;
        this.core = core;
    }

    public Telemetry delegate() {
        return delegate;
    }

    private void setObj(ItemM m, Object v) {
        m.format = null;
        m.args = null;
        m.func = null;
        m.raw = v;
        m.value = (v instanceof Double || v instanceof Float) ? decimalFormat.format(v) : v;
    }

    private static void setFmt(ItemM m, String format, Object[] args) {
        m.format = format;
        m.args = args;
        m.func = null;
        m.value = null;
        m.raw = null;
    }

    private static void setFunc(ItemM m, String format, Func<?> f) {
        m.format = format;
        m.args = null;
        m.func = f;
        m.value = null;
        m.raw = null;
    }

    private void onAddLocked() {
        if (clearOnAdd) {
            clearLocked();
            clearOnAdd = false;
        }
    }

    private void insertAfterLocked(ArrayList<Object> list, Object prev, Object node) {
        onAddLocked();
        if (list.size() >= MAX_LINES) return;
        int idx = prev == null ? -1 : list.indexOf(prev);
        if (idx < 0) list.add(node);
        else list.add(idx + 1, node);
        if (node instanceof ItemM) ((ItemM) node).parent = list;
    }

    private ItemM newItem(String caption) {
        ItemM m = new ItemM();
        m.caption = caption == null ? "" : caption;
        return m;
    }

    private void clearLocked() {
        Iterator<Object> it = top.iterator();
        while (it.hasNext()) {
            Object o = it.next();
            if (o instanceof ItemM) {
                if (!((ItemM) o).isRetained()) it.remove();
            } else {
                LineM l = (LineM) o;
                Iterator<Object> li = l.items.iterator();
                while (li.hasNext()) {
                    if (!((ItemM) li.next()).isRetained()) li.remove();
                }
                if (l.items.isEmpty()) it.remove();
            }
        }
    }

    private boolean removeNodeLocked(Object node) {
        if (top.remove(node)) return true;
        for (Object o : top) {
            if (o instanceof LineM && ((LineM) o).items.remove(node)) return true;
        }
        return false;
    }

    // ------------------------------------------------------------------------------------------------ snapshot

    /** True while competition mode is on (the core ignores telemetry then). Never throws. */
    private boolean kineticOff() {
        try {
            return core.off();
        } catch (Throwable t) {
            return false;
        }
    }

    private String sepCV() {
        try {
            String s = delegate.getCaptionValueSeparator();
            return s == null ? " : " : s;
        } catch (Throwable t) {
            return " : ";
        }
    }

    private String sepItem() {
        try {
            String s = delegate.getItemSeparator();
            return s == null ? " | " : s;
        } catch (Throwable t) {
            return " | ";
        }
    }

    /** Returns {text, raw}. */
    private static Object[] evaluate(ItemM m) {
        try {
            if (m.func != null) {
                Object r = m.func.value();
                String text = m.format != null ? String.format(m.format, r) : String.valueOf(r);
                return new Object[]{text, (r instanceof Number || r instanceof Boolean) ? r : text};
            }
            if (m.format != null && m.args != null) {
                String text = String.format(m.format, m.args);
                Object raw = text;
                if (m.args.length == 1 && (m.args[0] instanceof Number || m.args[0] instanceof Boolean)) raw = m.args[0];
                return new Object[]{text, raw};
            }
            if (m.value != null) {
                String text = m.value.toString();
                Object raw = (m.raw instanceof Number || m.raw instanceof Boolean) ? m.raw : text;
                return new Object[]{text, raw};
            }
            return new Object[]{"", ""};
        } catch (Throwable t) {
            return new Object[]{"", ""};
        }
    }

    private void publishSnapshotLocked(List<String[]> items, List<Object[]> captions) {
        String cv = sepCV();
        String is = sepItem();
        for (Object o : top) {
            if (o instanceof ItemM) {
                ItemM m = (ItemM) o;
                Object[] e = evaluate(m);
                String text = (String) e[0];
                if (m.caption.isEmpty()) items.add(new String[]{null, text});
                else items.add(new String[]{m.caption, text});
                captions.add(new Object[]{m.caption, e[1]});
            } else {
                LineM l = (LineM) o;
                String lc = l.caption == null ? "" : l.caption;
                if (lc.isEmpty() && l.items.size() == 1) {
                    ItemM m = (ItemM) l.items.get(0);
                    Object[] e = evaluate(m);
                    items.add(new String[]{m.caption.isEmpty() ? null : m.caption, (String) e[0]});
                    captions.add(new Object[]{m.caption, e[1]});
                } else {
                    StringBuilder sb = new StringBuilder(lc);
                    boolean first = true;
                    for (Object io : l.items) {
                        ItemM m = (ItemM) io;
                        Object[] e = evaluate(m);
                        if (!first) sb.append(is);
                        first = false;
                        sb.append(m.caption).append(cv).append((String) e[0]);
                        captions.add(new Object[]{m.caption, e[1]});
                    }
                    items.add(new String[]{null, sb.toString()});
                    if (l.items.isEmpty()) numberLineLocked(lc, captions); // i2-tun3
                }
            }
        }
    }

    // ------------------------------------------------------------------------------------------------ INIT notice

    private void maybeAddNoticeLocked() {
        if (!initPhase || noticeChecked) return;
        noticeChecked = true;
        // --- i3-prov (R35, QB-F16) --- text only; a dirty build never stops the OpMode
        String build;
        try {
            build = core.dirtyBuildNotice();
        } catch (Throwable t) {
            build = null;
        }
        if (build != null) {
            try {
                buildNoticeItem = delegate.addData("Kinetic", build);
                if (buildNoticeItem != null) buildNoticeItem.setRetained(true);
            } catch (Throwable ignored) {
                buildNoticeItem = null;
            }
        }
        // --- end i3-prov ---
        int n;
        try {
            n = core.tunables().savedActiveCount();
        } catch (Throwable t) {
            n = 0;
        }
        if (n <= 0) return;
        String msg = n == 1 ? "1 tuned value saved on this robot differs from the code"
                : n + " tuned values saved on this robot differ from the code";
        try {
            noticeItem = delegate.addData("Kinetic", msg);
            if (noticeItem != null) noticeItem.setRetained(true);
        } catch (Throwable ignored) {
            noticeItem = null;
        }
    }

    /** Called at onOpModePreStart: the notice is shown only during INIT. */
    void onStart() {
        synchronized (lock) {
            initPhase = false;
            if (noticeItem != null) {
                try {
                    delegate.removeItem(noticeItem);
                } catch (Throwable ignored) {
                }
                noticeItem = null;
            }
            if (buildNoticeItem != null) {
                try {
                    delegate.removeItem(buildNoticeItem);
                } catch (Throwable ignored) {
                }
                buildNoticeItem = null;
            }
        }
    }

    // ------------------------------------------------------------------------------------------------ Telemetry

    @Override
    public Item addData(String caption, String format, Object... args) {
        synchronized (lock) {
            Item d = delegate.addData(caption, format, args);
            ItemM m = newItem(caption);
            setFmt(m, format, args);
            insertAfterLocked(top, null, m);
            return wrap(d, m);
        }
    }

    @Override
    public Item addData(String caption, Object value) {
        synchronized (lock) {
            Item d = delegate.addData(caption, value);
            ItemM m = newItem(caption);
            setObj(m, value);
            insertAfterLocked(top, null, m);
            return wrap(d, m);
        }
    }

    @Override
    public <T> Item addData(String caption, Func<T> valueProducer) {
        synchronized (lock) {
            Item d = delegate.addData(caption, valueProducer);
            ItemM m = newItem(caption);
            setFunc(m, null, valueProducer);
            insertAfterLocked(top, null, m);
            return wrap(d, m);
        }
    }

    @Override
    public <T> Item addData(String caption, String format, Func<T> valueProducer) {
        synchronized (lock) {
            Item d = delegate.addData(caption, format, valueProducer);
            ItemM m = newItem(caption);
            setFunc(m, format, valueProducer);
            insertAfterLocked(top, null, m);
            return wrap(d, m);
        }
    }

    @Override
    public boolean removeItem(Item item) {
        synchronized (lock) {
            if (item instanceof WItem) {
                WItem w = (WItem) item;
                removeNodeLocked(w.m);
                return delegate.removeItem(w.d);
            }
            return delegate.removeItem(item);
        }
    }

    @Override
    public void clear() {
        synchronized (lock) {
            delegate.clear();
            clearLocked();
            clearOnAdd = false;
        }
    }

    @Override
    public void clearAll() {
        synchronized (lock) {
            delegate.clearAll();
            top.clear();
            clearOnAdd = false;
            noticeItem = null;
            buildNoticeItem = null;
            noticeChecked = false;
        }
    }

    @Override
    public Object addAction(Runnable action) {
        return delegate.addAction(action);
    }

    @Override
    public boolean removeAction(Object token) {
        return delegate.removeAction(token);
    }

    @Override
    public void speak(String text) {
        delegate.speak(text);
    }

    @Override
    public void speak(String text, String languageCode, String countryCode) {
        delegate.speak(text, languageCode, countryCode);
    }

    @Override
    public boolean update() {
        List<String[]> items = new ArrayList<String[]>();
        List<Object[]> captions = new ArrayList<Object[]>();
        boolean result;
        boolean publish = !kineticOff();
        synchronized (lock) {
            maybeAddNoticeLocked();
            result = delegate.update();
            if (publish) {
                try {
                    publishSnapshotLocked(items, captions);
                } catch (Throwable ignored) {
                    // never break the OpMode because of the dashboard
                }
            }
            // the model keeps following the SDK in competition mode, so a snapshot is right again once it turns off
            try {
                clearOnAdd = delegate.isAutoClear();
            } catch (Throwable t) {
                clearOnAdd = true;
            }
        }
        if (publish) {
            try {
                // one update() per loop is the usual pattern: Robot/LoopMs (Kinetic.loop() in robot code wins over this)
                core.loopTick(System.nanoTime(), LoopTimer.SOURCE_TELEMETRY);
                core.publishTelemetry(opModeName, items, captions);
            } catch (Throwable ignored) {
            }
        }
        return result;
    }

    @Override
    public Line addLine() {
        return addLine("");
    }

    @Override
    public Line addLine(String lineCaption) {
        synchronized (lock) {
            Line d = delegate.addLine(lineCaption);
            LineM l = new LineM();
            l.caption = lineCaption == null ? "" : lineCaption;
            insertAfterLocked(top, null, l);
            return new WLine(d, l);
        }
    }

    @Override
    public boolean removeLine(Line line) {
        synchronized (lock) {
            if (line instanceof WLine) {
                WLine w = (WLine) line;
                top.remove(w.l);
                return delegate.removeLine(w.d);
            }
            return delegate.removeLine(line);
        }
    }

    @Override
    public boolean isAutoClear() {
        return delegate.isAutoClear();
    }

    @Override
    public void setAutoClear(boolean autoClear) {
        delegate.setAutoClear(autoClear);
    }

    @Override
    public int getMsTransmissionInterval() {
        return delegate.getMsTransmissionInterval();
    }

    @Override
    public void setMsTransmissionInterval(int msTransmissionInterval) {
        delegate.setMsTransmissionInterval(msTransmissionInterval);
    }

    @Override
    public String getItemSeparator() {
        return delegate.getItemSeparator();
    }

    @Override
    public void setItemSeparator(String itemSeparator) {
        delegate.setItemSeparator(itemSeparator);
    }

    @Override
    public String getCaptionValueSeparator() {
        return delegate.getCaptionValueSeparator();
    }

    @Override
    public void setCaptionValueSeparator(String captionValueSeparator) {
        delegate.setCaptionValueSeparator(captionValueSeparator);
    }

    @Override
    public void setDisplayFormat(DisplayFormat displayFormat) {
        delegate.setDisplayFormat(displayFormat);
    }

    // No @Override and a reflective call: Telemetry.setNumDecimalPlaces does not exist in every SDK Kinetic supports.
    public void setNumDecimalPlaces(int minDecimalPlaces, int maxDecimalPlaces) {
        synchronized (lock) {
            try {
                Telemetry.class.getMethod("setNumDecimalPlaces", int.class, int.class)
                        .invoke(delegate, minDecimalPlaces, maxDecimalPlaces);
            } catch (java.lang.reflect.InvocationTargetException e) {
                Throwable c = e.getCause();
                if (c instanceof RuntimeException) throw (RuntimeException) c;
                if (c instanceof Error) throw (Error) c;
            } catch (Throwable ignored) {
                // this SDK's Telemetry has no setNumDecimalPlaces
            }
            try {
                decimalFormat.setMinimumFractionDigits(minDecimalPlaces);
                decimalFormat.setMaximumFractionDigits(maxDecimalPlaces);
            } catch (Throwable ignored) {
            }
        }
    }

    @Override
    public Log log() {
        Log d = delegate.log();
        synchronized (lock) {
            if (wlog == null || wlog.d != d) wlog = new WLog(d);
            return wlog;
        }
    }

    // ------------------------------------------------------------------------------------------------ TelemetryInternal

    @Override
    public boolean tryUpdateIfDirty() {
        if (!(delegate instanceof TelemetryInternal)) return false;
        List<String[]> items = new ArrayList<String[]>();
        List<Object[]> captions = new ArrayList<Object[]>();
        boolean sent;
        boolean publish = !kineticOff();
        synchronized (lock) {
            maybeAddNoticeLocked();
            sent = ((TelemetryInternal) delegate).tryUpdateIfDirty();
            if (sent && publish) {
                // The SDK flushed dirty telemetry to the Driver Station on its own (code that never calls update()):
                // publish the same snapshot. TelemetryImpl sets clearOnAdd only for user update() calls (verified in
                // its bytecode: UpdateReason.USER), so clearOnAdd is deliberately left unchanged here.
                try {
                    publishSnapshotLocked(items, captions);
                } catch (Throwable ignored) {
                    // never break the OpMode because of the dashboard
                }
            }
        }
        if (sent && publish) {
            try {
                core.publishTelemetry(opModeName, items, captions);
            } catch (Throwable ignored) {
            }
        }
        return sent;
    }

    @Override
    public void resetTelemetryForOpMode() {
        synchronized (lock) {
            if (delegate instanceof TelemetryInternal) ((TelemetryInternal) delegate).resetTelemetryForOpMode();
            top.clear();
            clearOnAdd = false;
            noticeItem = null;
            buildNoticeItem = null;
            noticeChecked = false;
            numberLines.reset(); // i2-tun3
        }
    }

    // ------------------------------------------------------------------------------------------------ wrappers

    private Item wrap(Item d, ItemM m) {
        return d == null ? null : new WItem(d, m);
    }

    private final class WItem implements Item {
        final Item d;
        final ItemM m;

        WItem(Item d, ItemM m) {
            this.d = d;
            this.m = m;
        }

        @Override
        public String getCaption() {
            return d.getCaption();
        }

        @Override
        public Item setCaption(String caption) {
            synchronized (lock) {
                d.setCaption(caption);
                m.caption = caption == null ? "" : caption;
            }
            return this;
        }

        @Override
        public Item setValue(String format, Object... args) {
            synchronized (lock) {
                d.setValue(format, args);
                setFmt(m, format, args);
            }
            return this;
        }

        @Override
        public Item setValue(Object value) {
            synchronized (lock) {
                d.setValue(value);
                setObj(m, value);
            }
            return this;
        }

        @Override
        public <T> Item setValue(Func<T> valueProducer) {
            synchronized (lock) {
                d.setValue(valueProducer);
                setFunc(m, null, valueProducer);
            }
            return this;
        }

        @Override
        public <T> Item setValue(String format, Func<T> valueProducer) {
            synchronized (lock) {
                d.setValue(format, valueProducer);
                setFunc(m, format, valueProducer);
            }
            return this;
        }

        @Override
        public Item setRetained(Boolean retained) {
            synchronized (lock) {
                d.setRetained(retained);
                m.retained = retained;
            }
            return this;
        }

        @Override
        public boolean isRetained() {
            return d.isRetained();
        }

        private Item sibling(Item nd, ItemM nm) {
            insertAfterLocked(m.parent != null ? m.parent : top, m, nm);
            return wrap(nd, nm);
        }

        @Override
        public Item addData(String caption, String format, Object... args) {
            synchronized (lock) {
                Item nd = d.addData(caption, format, args);
                ItemM nm = newItem(caption);
                setFmt(nm, format, args);
                return sibling(nd, nm);
            }
        }

        @Override
        public Item addData(String caption, Object value) {
            synchronized (lock) {
                Item nd = d.addData(caption, value);
                ItemM nm = newItem(caption);
                setObj(nm, value);
                return sibling(nd, nm);
            }
        }

        @Override
        public <T> Item addData(String caption, Func<T> valueProducer) {
            synchronized (lock) {
                Item nd = d.addData(caption, valueProducer);
                ItemM nm = newItem(caption);
                setFunc(nm, null, valueProducer);
                return sibling(nd, nm);
            }
        }

        @Override
        public <T> Item addData(String caption, String format, Func<T> valueProducer) {
            synchronized (lock) {
                Item nd = d.addData(caption, format, valueProducer);
                ItemM nm = newItem(caption);
                setFunc(nm, format, valueProducer);
                return sibling(nd, nm);
            }
        }
    }

    private final class WLine implements Line {
        final Line d;
        final LineM l;

        WLine(Line d, LineM l) {
            this.d = d;
            this.l = l;
        }

        @Override
        public Item addData(String caption, String format, Object... args) {
            synchronized (lock) {
                Item nd = d.addData(caption, format, args);
                ItemM nm = newItem(caption);
                setFmt(nm, format, args);
                insertAfterLocked(l.items, null, nm);
                return wrap(nd, nm);
            }
        }

        @Override
        public Item addData(String caption, Object value) {
            synchronized (lock) {
                Item nd = d.addData(caption, value);
                ItemM nm = newItem(caption);
                setObj(nm, value);
                insertAfterLocked(l.items, null, nm);
                return wrap(nd, nm);
            }
        }

        @Override
        public <T> Item addData(String caption, Func<T> valueProducer) {
            synchronized (lock) {
                Item nd = d.addData(caption, valueProducer);
                ItemM nm = newItem(caption);
                setFunc(nm, null, valueProducer);
                insertAfterLocked(l.items, null, nm);
                return wrap(nd, nm);
            }
        }

        @Override
        public <T> Item addData(String caption, String format, Func<T> valueProducer) {
            synchronized (lock) {
                Item nd = d.addData(caption, format, valueProducer);
                ItemM nm = newItem(caption);
                setFunc(nm, format, valueProducer);
                insertAfterLocked(l.items, null, nm);
                return wrap(nd, nm);
            }
        }
    }

    private final class WLog implements Log {
        final Log d;

        WLog(Log d) {
            this.d = d;
        }

        @Override
        public int getCapacity() {
            return d.getCapacity();
        }

        @Override
        public void setCapacity(int capacity) {
            d.setCapacity(capacity);
        }

        @Override
        public DisplayOrder getDisplayOrder() {
            return d.getDisplayOrder();
        }

        @Override
        public void setDisplayOrder(DisplayOrder displayOrder) {
            d.setDisplayOrder(displayOrder);
        }

        @Override
        public void add(String entry) {
            d.add(entry);
            try {
                core.log("info", "telemetry", entry);
            } catch (Throwable ignored) {
            }
        }

        @Override
        public void add(String format, Object... args) {
            d.add(format, args);
            try {
                core.log("info", "telemetry", String.format(format, args));
            } catch (Throwable ignored) {
            }
        }

        @Override
        public void clear() {
            d.clear();
        }
    }
}
