// Compile-only stub of an FTC SDK type for robot/examples/check-examples (signatures from the public SDK API).
// Not the SDK: never copy it into TeamCode. See robot/sdkstubs/README.md.
// Not stubbed: addAction, removeAction, speak, the separator getters and setters, setNumDecimalPlaces, and log().
package org.firstinspires.ftc.robotcore.external;

public interface Telemetry {
    enum DisplayFormat {
        CLASSIC, MONOSPACE, HTML
    }

    interface Item {
        String getCaption();

        Item setCaption(String caption);

        Item setValue(String format, Object... args);

        Item setValue(Object value);

        <T> Item setValue(Func<T> valueProducer);

        <T> Item setValue(String format, Func<T> valueProducer);

        Item setRetained(Boolean retained);

        boolean isRetained();

        Item addData(String caption, String format, Object... args);

        Item addData(String caption, Object value);

        <T> Item addData(String caption, Func<T> valueProducer);

        <T> Item addData(String caption, String format, Func<T> valueProducer);
    }

    interface Line {
        Item addData(String caption, String format, Object... args);

        Item addData(String caption, Object value);

        <T> Item addData(String caption, Func<T> valueProducer);

        <T> Item addData(String caption, String format, Func<T> valueProducer);
    }

    Item addData(String caption, String format, Object... args);

    Item addData(String caption, Object value);

    <T> Item addData(String caption, Func<T> valueProducer);

    <T> Item addData(String caption, String format, Func<T> valueProducer);

    boolean removeItem(Item item);

    void clear();

    void clearAll();

    boolean update();

    Line addLine();

    Line addLine(String lineCaption);

    boolean removeLine(Line line);

    boolean isAutoClear();

    void setAutoClear(boolean autoClear);

    int getMsTransmissionInterval();

    void setMsTransmissionInterval(int msTransmissionInterval);

    void setDisplayFormat(DisplayFormat displayFormat);
}
