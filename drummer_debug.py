#!/usr/bin/env python3
"""
DRUMMER X2 USB HID Data Dumper
Captures and displays raw digital data from the DRUMMER X2 device
"""

import sys
import struct
import time
from datetime import datetime
from drummer_device import get_device_path

HIDRAW_DEVICE = get_device_path()  # Auto-detect or fallback to /dev/hidraw7


def format_hex(data):
    """Format bytes as hex string"""
    return " ".join(f"{b:02x}" for b in data)


def format_binary(data):
    """Format bytes as binary string"""
    return " ".join(f"{b:08b}" for b in data)


def format_decimal(data):
    """Format bytes as decimal values"""
    return " ".join(f"{b:3d}" for b in data)


def analyze_data(data, packet_count):
    """Analyze and display packet data in multiple formats"""
    timestamp = datetime.now().strftime("%H:%M:%S.%f")[:-3]

    print(f"\n{'=' * 80}")
    print(f"Packet #{packet_count} at {timestamp} | Length: {len(data)} bytes")
    print(f"{'=' * 80}")

    # Display in different formats
    print(f"HEX:    {format_hex(data)}")
    print(f"DEC:    {format_decimal(data)}")
    print(f"BIN:    {format_binary(data)}")

    # Try to interpret as different data types
    if len(data) >= 2:
        # 16-bit values
        values_16bit = [
            struct.unpack("<H", data[i : i + 2])[0] for i in range(0, len(data) - 1, 2)
        ]
        print(f"16-bit: {' '.join(f'{v:5d}' for v in values_16bit)}")

    # Look for patterns
    if len(data) > 0:
        print(
            f"\nFirst byte: 0x{data[0]:02x} ({data[0]:3d}) - Could be message type/status"
        )
        if len(data) > 1:
            print(f"Data bytes: {format_hex(data[1:])}")

    # Check for potential velocity/timing data
    non_zero = [i for i, b in enumerate(data) if b != 0]
    if non_zero:
        print(f"Non-zero positions: {non_zero}")
        print(f"Non-zero values: {[data[i] for i in non_zero]}")


def main():
    print("DRUMMER X2 Debug Tool")
    print("=" * 80)
    print(f"Opening device: {HIDRAW_DEVICE}")
    print("Hit the drum pads to see the data!")
    print("Press Ctrl+C to stop")
    print("=" * 80)

    packet_count = 0
    try:
        with open(HIDRAW_DEVICE, "rb") as device:
            while True:
                # Read data from HID device
                data = device.read(64)  # Read up to 64 bytes

                if data:
                    packet_count += 1
                    analyze_data(data, packet_count)

    except FileNotFoundError:
        print(f"Error: Device {HIDRAW_DEVICE} not found!")
        print("Make sure the DRUMMER X2 is connected.")
        sys.exit(1)
    except PermissionError:
        print(f"Error: Permission denied accessing {HIDRAW_DEVICE}")
        print("Try running with: sudo python3 drummer_debug.py")
        sys.exit(1)
    except KeyboardInterrupt:
        print("\n\nStopping capture...")
        print(f"Total packets captured: {packet_count}")
    except Exception as e:
        print(f"Error: {e}")
        sys.exit(1)


if __name__ == "__main__":
    main()
