"""
DRUMMER X2 Device Detection Module
Provides automatic hidraw device detection for MOOER DRUMMER X2
"""

import os
import glob


# DRUMMER X2 USB identifiers
VENDOR_ID = "0483"
PRODUCT_ID = "5703"


def find_drummer_device():
    """
    Automatically find the DRUMMER X2 hidraw device

    Returns:
        Path to hidraw device (e.g., "/dev/hidraw7") or None if not found
    """
    # Search in /sys/class/hidraw/
    hidraw_devices = glob.glob("/sys/class/hidraw/hidraw*")

    for hidraw_path in hidraw_devices:
        try:
            # Follow symlink to get device path
            device_path = os.path.realpath(hidraw_path)

            # Navigate up to find USB device info
            current = device_path

            # Walk up the directory tree looking for idVendor and idProduct files
            for _ in range(10):  # Limit depth to avoid infinite loop
                parent = os.path.dirname(current)
                if parent == current:  # Reached root
                    break

                vendor_file = os.path.join(parent, "idVendor")
                product_file = os.path.join(parent, "idProduct")

                if os.path.exists(vendor_file) and os.path.exists(product_file):
                    # Read vendor and product IDs
                    with open(vendor_file, "r") as f:
                        device_vid = f.read().strip()
                    with open(product_file, "r") as f:
                        device_pid = f.read().strip()

                    # Check if this is our device
                    if device_vid == VENDOR_ID and device_pid == PRODUCT_ID:
                        # Found it! Return the /dev/hidrawN path
                        hidraw_name = os.path.basename(hidraw_path)
                        dev_path = f"/dev/{hidraw_name}"
                        return dev_path

                current = parent

        except (OSError, IOError):
            # Skip devices we can't read
            continue

    return None


def get_device_path(fallback="/dev/hidraw7"):
    """
    Get DRUMMER X2 device path with fallback

    Args:
        fallback: Default path if auto-detection fails

    Returns:
        Device path string
    """
    # Try auto-detection first
    detected = find_drummer_device()

    if detected:
        return detected

    # Fall back to default
    return fallback


if __name__ == "__main__":
    # Test the detection
    device = find_drummer_device()
    if device:
        print(f"Found DRUMMER X2 at: {device}")
    else:
        print("DRUMMER X2 not found")
