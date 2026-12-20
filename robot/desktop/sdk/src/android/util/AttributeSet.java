package android.util;

/** Desktop stand-in for Android's {@code AttributeSet}: the attributes of the current XML tag. */
public interface AttributeSet {
    int getAttributeCount();

    String getAttributeName(int index);

    String getAttributeValue(int index);

    String getAttributeValue(String namespace, String name);

    String getPositionDescription();

    int getAttributeNameResource(int index);

    boolean getAttributeBooleanValue(String namespace, String attribute, boolean defaultValue);

    boolean getAttributeBooleanValue(int index, boolean defaultValue);

    int getAttributeIntValue(String namespace, String attribute, int defaultValue);

    float getAttributeFloatValue(String namespace, String attribute, float defaultValue);

    String getIdAttribute();

    String getClassAttribute();
}
