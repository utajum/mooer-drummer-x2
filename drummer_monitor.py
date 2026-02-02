#!/usr/bin/env python3
"""
DRUMMER X2 Real-Time Monitor
Displays current state: RUN/STOP, BPM, Genre, Pattern, Time Signature, Bar Length, Bank

Sends connect request on startup to get device info and initial state.
"""

import os
import sys
import select
import time
from datetime import datetime
from drummer_device import get_device_path
from drummer_timesig import get_time_signature

PACKET_SIZE = 64
MAGIC_HEADER = bytes([0xAA, 0x55])

# Genre mapping (11 genres: 0x00-0x0A)
# Order from device: POP, FUNK, BLUES, ROCK, METAL, JAZZ, FUSION, PUNK, LATIN, COUNTRY, REGGAE
GENRES = {
    0x00: "Pop",
    0x01: "Funk",
    0x02: "Blues",
    0x03: "Rock",
    0x04: "Metal",
    0x05: "Jazz",
    0x06: "Fusion",
    0x07: "Punk",
    0x08: "Latin",
    0x09: "Country",
    0x0A: "Reggae",
}

# Bar length encoding (upper 2 bits of byte 8)
BAR_LENGTHS = {
    0: 8,  # 00 = 8 bars
    1: 4,  # 01 = 4 bars
    2: 1,  # 10 = 1 bar
    3: 2,  # 11 = 2 bars
}


def create_request_packet(packet_type, data=None):
    """
    Create a 64-byte request packet with AA 55 header.

    Args:
        packet_type: Packet type byte (0x01, 0x02, etc.)
        data: Optional additional data bytes

    Returns:
        64-byte packet
    """
    packet = bytearray(PACKET_SIZE)
    packet[0] = 0xAA
    packet[1] = 0x55
    packet[2] = packet_type

    if data:
        for i, b in enumerate(data):
            if 3 + i < PACKET_SIZE:
                packet[3 + i] = b

    return bytes(packet)


class DrummerMonitor:
    def __init__(self, device_path):
        self.device_path = device_path
        self.fd = None  # File descriptor for bidirectional I/O
        self.device_name = None  # Device name from connect response
        self.firmware_version = None  # Firmware version from connect response
        self.current_state = None  # "RUNNING" or "STOPPED"
        self.current_bpm = None
        self.current_beat_position = None  # Current beat position in pattern
        self.max_beat_position = (
            None  # Max beat value (depends on time signature/pattern length)
        )
        self.current_genre = None  # Genre name (e.g., "Rock")
        self.current_genre_num = None  # Genre number (0-10)
        self.current_pattern = None  # Pattern number (0-10)
        self.current_time_sig = None  # Time signature (e.g., "4/4")
        self.current_bar_length = None  # Bar length (1, 2, 4, 8)
        self.current_bank = None  # Bank number (0-10, 11 banks total)
        self.current_slot = None  # Slot number (0-6, 7 slots per bank)
        self.tempo_mode = None  # "Global" or "Parts"

    def timestamp(self):
        """Get current timestamp string"""
        return datetime.now().strftime("%H:%M:%S.%f")[:-3]

    def open_device(self):
        """Open device for bidirectional read/write"""
        try:
            self.fd = os.open(self.device_path, os.O_RDWR | os.O_NONBLOCK)
            return True
        except PermissionError:
            print(f"ERROR: Permission denied accessing {self.device_path}")
            print("Run with: sudo python3 drummer_monitor.py")
            print("Or run: ./setup_drummer.sh (once) to fix permissions")
            return False
        except FileNotFoundError:
            print(f"ERROR: Device {self.device_path} not found!")
            print("Make sure the DRUMMER X2 is connected.")
            return False
        except OSError as e:
            print(f"ERROR: Could not open device: {e}")
            return False

    def close_device(self):
        """Close device file descriptor"""
        if self.fd is not None:
            try:
                os.close(self.fd)
            except:
                pass
            self.fd = None

    def read_packet(self, timeout=0.1):
        """
        Read a single packet from device with timeout.

        Args:
            timeout: Timeout in seconds (0 for non-blocking)

        Returns:
            64-byte packet or None if no data
        """
        if self.fd is None:
            return None

        readable, _, _ = select.select([self.fd], [], [], timeout)
        if self.fd in readable:
            try:
                return os.read(self.fd, PACKET_SIZE)
            except OSError:
                return None
        return None

    def write_packet(self, packet):
        """
        Write a packet to the device.

        Args:
            packet: 64-byte packet to send

        Returns:
            Number of bytes written, or -1 on error
        """
        if self.fd is None:
            return -1

        try:
            return os.write(self.fd, packet)
        except OSError as e:
            print(f"Write error: {e}")
            return -1

    def flush_pending(self):
        """Flush any pending data from the device"""
        count = 0
        while True:
            data = self.read_packet(timeout=0.05)
            if data:
                count += 1
            else:
                break
        return count

    def send_connect_request(self):
        """
        Send connect request and collect initial state.

        Returns:
            True if successful, False otherwise
        """
        # Flush any pending data
        self.flush_pending()

        # Send Type 0x01 - Connect/Device Info Request
        request1 = create_request_packet(0x01, [0x00, 0x00, 0xC8, 0xCF])
        written = self.write_packet(request1)
        if written < 0:
            print("ERROR: Failed to send connect request")
            return False

        # Collect responses (timeout after 1 second)
        start_time = time.time()
        responses = []
        while time.time() - start_time < 1.0 and len(responses) < 30:
            data = self.read_packet(timeout=0.1)
            if data:
                responses.append(data)
            elif responses:
                # Got some responses and no more coming
                break

        if not responses:
            print("ERROR: No response from device")
            return False

        # Parse responses
        for data in responses:
            self.parse_connect_response(data)

        # Now send Type 0x02 - State Request for full state dump
        request2 = create_request_packet(0x02, [0x00, 0x90, 0x00, 0x0A, 0x7C])
        written = self.write_packet(request2)
        if written < 0:
            print("ERROR: Failed to send state request")
            return False

        # Collect more responses
        start_time = time.time()
        while time.time() - start_time < 1.0 and len(responses) < 50:
            data = self.read_packet(timeout=0.1)
            if data:
                self.parse_connect_response(data)
            elif time.time() - start_time > 0.3:
                break

        return True

    def parse_connect_response(self, data):
        """Parse response from connect request and update state"""
        if len(data) < 10:
            return

        if data[0:2] != MAGIC_HEADER:
            return

        pkt_type = data[2]

        # Type 0x31: Device Info
        if pkt_type == 0x31:
            # Extract device name (starts at byte 5, null-terminated ASCII)
            try:
                name_bytes = data[5:21]
                self.device_name = name_bytes.split(b"\x00")[0].decode("ascii")
            except:
                self.device_name = "Unknown"

            # Look for firmware version string
            for i in range(len(data) - 7):
                if data[i : i + 2] == b"V1":
                    try:
                        self.firmware_version = (
                            data[i : i + 8].split(b"\x00")[0].decode("ascii")
                        )
                        break
                    except:
                        pass

        # Type 0x02: Status (includes Mode 0x9A tempo mode indicator)
        elif pkt_type == 0x02:
            state_byte = data[4]

            parsed = self.parse_packet(data)
            if parsed:
                if parsed["type"] == "TEMPO_MODE":
                    # Mode 0x9A: Global/Parts tempo mode (NEW in v1.0)
                    self.tempo_mode = parsed["mode"]
                    return

                if parsed["type"] == "STATUS":
                    # Only accept definitive RUNNING (0x95) or STOPPED (0x92) states
                    # Ignore intermediate states
                    if state_byte == 0x92 and self.current_state is None:
                        self.current_state = "STOPPED"
                    elif state_byte == 0x95 and self.current_state is None:
                        self.current_state = "RUNNING"

                    self.current_beat_position = parsed["beat_position"]
                    if parsed["bar_length"]:
                        self.current_bar_length = parsed["bar_length"]

        # Type 0x03: Settings
        elif pkt_type == 0x03:
            parsed = self.parse_packet(data)
            if parsed:
                if parsed["type"] == "BPM_CHANGE":
                    # BPM is now 16-bit little-endian, no wrap-around needed
                    self.current_bpm = parsed["bpm"]
                elif parsed["type"] == "GENRE_PATTERN":
                    self.current_genre_num = parsed["genre_num"]
                    self.current_genre = parsed["genre_name"]
                    self.current_pattern = parsed["pattern"]
                    # Update time signature from lookup table
                    self.current_time_sig = get_time_signature(
                        self.current_genre_num, self.current_pattern
                    )
                elif parsed["type"] == "BANK_SLOT_CHANGE":
                    self.current_bank = parsed["bank"]
                    # Note: slot is also in the packet but we track it separately

        # Type 0x69: Extended Status
        elif pkt_type == 0x69:
            # Byte 5 might contain BPM
            if len(data) > 5 and self.current_bpm is None:
                bpm = data[5]
                if 40 <= bpm <= 255:
                    self.current_bpm = bpm

    def parse_packet(self, data):
        """Parse a 64-byte HID packet"""
        if len(data) < 14:
            return None

        # Check for magic header
        if data[0:2] != MAGIC_HEADER:
            return None

        packet_type = data[2]

        # Type 02: Status packet (has run/stop state, beat position, time signature, and bar length)
        # Also handles Mode 0x9A (Global/Parts tempo mode) - NEW in v1.0
        if packet_type == 0x02:
            state_byte = data[4]

            # Mode 0x9A: Global/Parts tempo mode indicator (NEW in v1.0)
            if state_byte == 0x9A:
                tempo_mode = data[5]
                mode_str = "Global" if tempo_mode == 0x00 else "Parts"
                return {"type": "TEMPO_MODE", "mode": mode_str, "raw_data": data}

            beat_position = data[
                5
            ]  # Beat position counter (increments during playback)
            time_sig_byte = data[8]

            # CORRECTED: 0x95 = RUNNING, 0x92 = STOPPED
            if state_byte == 0x95:
                state = "RUNNING"
            elif state_byte == 0x92:
                state = "STOPPED"
            else:
                state = "UNKNOWN"

            # Decode bar length (upper 2 bits of byte 8)
            bar_code = (time_sig_byte >> 6) & 0x03
            bar_length = BAR_LENGTHS.get(bar_code)

            # Note: Time signature is NOT reliably encoded in byte 8
            # It must be derived from genre+pattern using the lookup table

            return {
                "type": "STATUS",
                "state": state,
                "beat_position": beat_position,
                "bar_length": bar_length,
                "raw_data": data,
            }

        # Type 03: Settings packet (BPM, genre, pattern, bank, etc.)
        elif packet_type == 0x03:
            mode_byte = data[4]

            # Mode 0x96: BPM change (16-bit little-endian)
            if mode_byte == 0x96:
                bpm_lo = data[5]
                bpm_hi = data[6]
                bpm = bpm_lo + (bpm_hi * 256)
                return {"type": "BPM_CHANGE", "bpm": bpm, "raw_data": data}

            # Mode 0x93: Genre/Pattern change
            elif mode_byte == 0x93:
                genre_num = data[5]
                pattern_num = data[6]
                genre_name = GENRES.get(genre_num, f"Unknown ({genre_num})")
                return {
                    "type": "GENRE_PATTERN",
                    "genre_num": genre_num,
                    "genre_name": genre_name,
                    "pattern": pattern_num,
                    "raw_data": data,
                }

            # Mode 0x91: Bank/Slot change
            elif mode_byte == 0x91:
                # Byte 5 = Bank, Byte 6 = Slot
                bank_num = data[5]
                slot_num = data[6]
                return {
                    "type": "BANK_SLOT_CHANGE",
                    "bank": bank_num,
                    "slot": slot_num,
                    "raw_data": data,
                }

            # Mode 0x94: Pattern confirmation (follows 0x93, can ignore for display)
            elif mode_byte == 0x94:
                return {"type": "PATTERN_CONFIRM", "raw_data": data}

            # Mode 0x97: Time signature update (follows genre/pattern change)
            elif mode_byte == 0x97:
                return {"type": "TIMESIG_UPDATE", "raw_data": data}

            # Unknown mode
            else:
                return {"type": "SETTINGS_UNKNOWN", "mode": mode_byte, "raw_data": data}

        return None

    def display_current_status(self):
        """Display current device status (called on major changes)"""
        print()
        print("+" + "-" * 78 + "+")

        # Line 1: State and BPM
        state_str = self.current_state or "UNKNOWN"
        bpm_str = str(self.current_bpm) if self.current_bpm else "???"
        beat_str = (
            str(self.current_beat_position)
            if self.current_beat_position is not None
            else "?"
        )
        print(
            f"| State: {state_str:10s}  BPM: {bpm_str:>3s}  Beat: {beat_str:>3s}"
            + " " * 43
            + "|"
        )

        # Line 2: Genre, Pattern, Time Signature, Bar Length, Bank
        genre_str = self.current_genre or "??"
        # Display pattern as 1-11 (convert from 0-10 internal representation)
        pattern_display = (
            str(self.current_pattern + 1) if self.current_pattern is not None else "??"
        )
        time_sig_str = self.current_time_sig or "?/?"
        bar_str = (
            str(self.current_bar_length) if self.current_bar_length is not None else "?"
        )
        # Display bank as 1-7 (convert from 0-6 internal representation)
        bank_str = str(self.current_bank + 1) if self.current_bank is not None else "?"
        print(
            f"| Genre: {genre_str:12s}  Pattern: {pattern_display:>2s}  Time: {time_sig_str:>3s}  Bars: {bar_str:>1s}  Bank: {bank_str:>2s}"
            + " " * 24
            + "|"
        )

        print("+" + "-" * 78 + "+")

    def run(self):
        """Main monitoring loop"""
        print("=" * 80)
        print(" " * 25 + "DRUMMER X2 MONITOR")
        print("=" * 80)
        print()

        # Show if we're using auto-detected or fallback device
        from drummer_device import find_drummer_device

        detected = find_drummer_device()
        if detected == self.device_path:
            print(f"Device: {self.device_path} (auto-detected)")
        else:
            print(f"Device: {self.device_path} (fallback - auto-detect failed)")

        # Open device for bidirectional I/O
        if not self.open_device():
            sys.exit(1)

        try:
            # Send connect request to get device info and initial state
            print("Connecting to device...")
            if not self.send_connect_request():
                print("ERROR: Failed to connect to device")
                sys.exit(1)

            # Display device info
            if self.device_name:
                print(f"Device Name: {self.device_name}")
            if self.firmware_version:
                print(f"Firmware: {self.firmware_version}")

            print()
            print("Press Ctrl+C to stop")
            print()
            print("-" * 80)

            # Show initial state
            self.display_current_status()

            # Main monitoring loop
            while True:
                # Read packet (blocking with short timeout for responsiveness)
                data = self.read_packet(timeout=0.05)

                if not data:
                    continue

                # Parse packet
                parsed = self.parse_packet(data)

                if not parsed:
                    continue

                # Handle STATUS packets
                if parsed["type"] == "STATUS":
                    state = parsed["state"]
                    beat_pos = parsed["beat_position"]
                    bar_length = parsed["bar_length"]

                    # Update bar length if changed
                    if bar_length != self.current_bar_length:
                        self.current_bar_length = bar_length

                    # Update beat position EVERY packet
                    prev_beat = self.current_beat_position
                    self.current_beat_position = beat_pos

                    # Track max beat position to calculate progress
                    if beat_pos > (self.max_beat_position or 0):
                        self.max_beat_position = beat_pos

                    # Reset max if we wrapped around (beat position decreased significantly)
                    if prev_beat is not None and beat_pos < prev_beat - 10:
                        self.max_beat_position = beat_pos

                    # Detect state change
                    state_changed = state != self.current_state and state in [
                        "RUNNING",
                        "STOPPED",
                    ]
                    if state_changed:
                        self.current_state = state

                        # Display state change
                        timestamp = self.timestamp()
                        if state == "RUNNING":
                            print(f"\n{timestamp}  >>  START")
                            self.display_current_status()
                        elif state == "STOPPED":
                            print(f"\n{timestamp}  ||  STOP")
                            self.display_current_status()

                    # Show beat position updates EVERY packet while running (smooth animation)
                    if state == "RUNNING":
                        progress = (
                            (beat_pos / max(self.max_beat_position, 1)) * 100
                            if self.max_beat_position
                            else 0
                        )
                        bars = int(progress / 5)  # 20 bars for 100%
                        bar_display = "#" * bars + "-" * (20 - bars)
                        print(
                            f"\r  Beat: {beat_pos:3d}/{self.max_beat_position or 0:3d}  [{bar_display}] {progress:5.1f}%",
                            end="",
                            flush=True,
                        )

                # Handle BPM change
                elif parsed["type"] == "BPM_CHANGE":
                    bpm = parsed["bpm"]

                    # Fix BPM wrap-around for values > 255 (manual says BPM 40-260)
                    # Values 0-4 are actually 256-260 (wrapped)
                    if bpm < 40:
                        bpm += 256  # Unwrap BPM value

                    # Only display if BPM actually changed
                    if bpm != self.current_bpm:
                        old_bpm = self.current_bpm
                        self.current_bpm = bpm

                        timestamp = self.timestamp()
                        if old_bpm is not None:
                            delta = bpm - old_bpm
                            print(
                                f"\n{timestamp}  TEMPO   BPM: {bpm:3d}  ({delta:+4d})"
                            )
                        else:
                            print(f"\n{timestamp}  TEMPO   BPM: {bpm:3d}")

                        self.display_current_status()

                # Handle Genre/Pattern change
                elif parsed["type"] == "GENRE_PATTERN":
                    genre_num = parsed["genre_num"]
                    genre_name = parsed["genre_name"]
                    pattern_raw = parsed["pattern"]
                    pattern_display = (
                        pattern_raw + 1
                    )  # Convert 0-10 to 1-11 for display

                    # Check what changed
                    genre_changed = genre_num != self.current_genre_num
                    pattern_changed = pattern_raw != self.current_pattern

                    self.current_genre_num = genre_num
                    self.current_genre = genre_name
                    self.current_pattern = pattern_raw

                    # Update time signature from lookup table
                    self.current_time_sig = get_time_signature(genre_num, pattern_raw)

                    timestamp = self.timestamp()
                    if genre_changed and pattern_changed:
                        print(
                            f"\n{timestamp}  GENRE/PATTERN  {genre_name} / Pattern {pattern_display}"
                        )
                    elif genre_changed:
                        print(f"\n{timestamp}  GENRE    {genre_name}")
                    elif pattern_changed:
                        print(f"\n{timestamp}  PATTERN  {pattern_display}")

                    self.display_current_status()

                # Handle Bank/Slot change
                elif parsed["type"] == "BANK_SLOT_CHANGE":
                    bank_raw = parsed["bank"]
                    slot_raw = parsed["slot"]
                    bank_display = bank_raw + 1  # Convert 0-6 to 1-7 for display
                    slot_display = slot_raw + 1  # Convert 0-6 to 1-7 for display
                    if bank_raw != self.current_bank:
                        self.current_bank = bank_raw
                        timestamp = self.timestamp()
                        print(
                            f"\n{timestamp}  BANK/SLOT  Bank {bank_display}, Slot {slot_display}"
                        )
                        self.display_current_status()

                # Ignore confirmation packets (0x94, 0x97)
                elif parsed["type"] in ["PATTERN_CONFIRM", "TIMESIG_UPDATE"]:
                    pass  # Silent, these follow genre/pattern changes

        except KeyboardInterrupt:
            print()
            print("-" * 80)
            print()
            print("Monitor stopped.")
            print()
            print("Final state:")
            self.display_current_status()
            print()

        except Exception as e:
            print(f"\nERROR: {e}")
            import traceback

            traceback.print_exc()
            sys.exit(1)

        finally:
            self.close_device()


def main():
    device_path = get_device_path()
    monitor = DrummerMonitor(device_path)
    monitor.run()


if __name__ == "__main__":
    main()
