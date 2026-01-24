#!/bin/bash
# Setup script for DRUMMER X2 USB HID access
# This script installs a udev rule to allow access without sudo

set -e

echo "=================================="
echo "DRUMMER X2 Setup Script"
echo "=================================="
echo ""

# Check if running as root
if [ "$EUID" -ne 0 ]; then 
    echo "This script needs root privileges to install udev rules."
    echo "Re-running with sudo..."
    echo ""
    exec sudo "$0" "$@"
fi

echo "Installing udev rule for DRUMMER X2..."

# Copy udev rule to system directory
cp 99-drummer-x2.rules /etc/udev/rules.d/

echo "✓ Udev rule installed to /etc/udev/rules.d/99-drummer-x2.rules"

# Reload udev rules
echo "Reloading udev rules..."
udevadm control --reload-rules

echo "✓ Udev rules reloaded"

# Trigger udev to apply rules
echo "Applying rules to connected devices..."
udevadm trigger

echo "✓ Rules applied"
echo ""
echo "=================================="
echo "Setup Complete!"
echo "=================================="
echo ""
echo "The DRUMMER X2 device should now be accessible without sudo."
echo "You may need to unplug and replug the device for changes to take effect."
echo ""
echo "You can now run: python3 drummer_debug.py"
echo ""
