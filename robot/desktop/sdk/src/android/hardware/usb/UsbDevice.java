package android.hardware.usb;

/** Desktop stand-in for Android's {@code UsbDevice}: the simulator has no USB devices, so none are ever created. */
public class UsbDevice {
    private final String deviceName;
    private final int vendorId;
    private final int productId;
    private final String serialNumber;

    public UsbDevice(String deviceName, int vendorId, int productId, String serialNumber) {
        this.deviceName = deviceName;
        this.vendorId = vendorId;
        this.productId = productId;
        this.serialNumber = serialNumber;
    }

    public String getDeviceName() { return deviceName; }

    public int getVendorId() { return vendorId; }

    public int getProductId() { return productId; }

    public String getSerialNumber() { return serialNumber; }

    public String getProductName() { return null; }

    public String getManufacturerName() { return null; }
}
