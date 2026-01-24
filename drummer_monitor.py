#!/usr/bin/env python3
"""
DRUMMER X2 Real-Time Monitor
Displays current state: RUN/STOP, BPM, Genre, Pattern, Time Signature, Bank
"""

import sys
import time
from datetime import datetime
from drummer_device import get_device_path

HIDRAW_DEVICE = get_device_path()  # Auto-detect or fallback to /dev/hidraw7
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

# Time signature mapping (lower 6 bits of byte 8)
TIME_SIGNATURES = {
    0x40: "4/4",
    0x2D: "3/4",
    0x30: "6/8",
    0x38: "7/8",
    0x24: "2/4",
}

# Bar length encoding (upper 2 bits of byte 8)
BAR_LENGTHS = {
    0: 8,  # 00 = 8 bars
    1: 4,  # 01 = 4 bars
    2: 1,  # 10 = 1 bar
    3: 2,  # 11 = 2 bars
}


class DrummerMonitor:
    def __init__(self, device_path):
        self.device_path = device_path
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
        self.current_bank = None  # Bank number (0-6)

    def timestamp(self):
        """Get current timestamp string"""
        return datetime.now().strftime("%H:%M:%S.%f")[:-3]

    def parse_packet(self, data):
        """Parse a 64-byte HID packet"""
        if len(data) < 14:
            return None

        # Check for magic header
        if data[0:2] != MAGIC_HEADER:
            return None

        packet_type = data[2]

        # Type 02: Status packet (has run/stop state, beat position, time signature, and bar length)
        if packet_type == 0x02:
            state_byte = data[4]
            beat_position = data[
                5
            ]  # Beat position counter (increments during playback)
            time_sig_byte = data[8]

            # CORRECTED: 0x95 = RUNNING, 0x92 = STOPPED (inverted from original assumption)
            if state_byte == 0x95:
                state = "RUNNING"
            elif state_byte == 0x92:
                state = "STOPPED"
            else:
                state = "UNKNOWN"

            # Decode bar length (upper 2 bits of byte 8)
            bar_code = (time_sig_byte >> 6) & 0x03
            bar_length = BAR_LENGTHS.get(bar_code)

            # Decode time signature (for now, use full byte - lower 6 bits encoding TBD)
            time_sig = TIME_SIGNATURES.get(time_sig_byte, f"?? (0x{time_sig_byte:02x})")

            return {
                "type": "STATUS",
                "state": state,
                "beat_position": beat_position,
                "time_sig": time_sig,
                "bar_length": bar_length,
                "raw_data": data,
            }

        # Type 03: Settings packet (BPM, genre, pattern, bank, etc.)
        elif packet_type == 0x03:
            mode_byte = data[4]

            # Mode 0x96: BPM change
            if mode_byte == 0x96:
                bpm = data[5]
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

            # Mode 0x91: Bank change
            elif mode_byte == 0x91:
                # Bank is in byte 6 (byte 5 is always 0x00)
                bank_num = data[6]
                return {"type": "BANK_CHANGE", "bank": bank_num, "raw_data": data}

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
        print("┌" + "─" * 78 + "┐")

        # Line 1: State and BPM
        state_str = self.current_state or "UNKNOWN"
        bpm_str = str(self.current_bpm) if self.current_bpm else "???"
        beat_str = (
            str(self.current_beat_position)
            if self.current_beat_position is not None
            else "?"
        )
        print(
            f"│ State: {state_str:10s}  BPM: {bpm_str:>3s}  Beat: {beat_str:>3s}"
            + " " * 43
            + "│"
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
            f"│ Genre: {genre_str:12s}  Pattern: {pattern_display:>2s}  Time: {time_sig_str:>3s}  Bars: {bar_str:>1s}  Bank: {bank_str:>2s}"
            + " " * 24
            + "│"
        )

        print("└" + "─" * 78 + "┘")

    def run(self):
        """Main monitoring loop"""
        print("╔" + "═" * 78 + "╗")
        print("║" + " " * 25 + "DRUMMER X2 MONITOR" + " " * 35 + "║")
        print("╚" + "═" * 78 + "╝")
        print()

        # Show if we're using auto-detected or fallback device
        from drummer_device import find_drummer_device

        detected = find_drummer_device()
        if detected == self.device_path:
            print(f"Device: {self.device_path} (auto-detected)")
        else:
            print(f"Device: {self.device_path} (fallback - auto-detect failed)")

        print("Press Ctrl+C to stop")
        print()
        print("NOTE: Genre/Pattern display will populate after you change any knob")
        print("      or switch banks. This info is not in the initial packets.")
        print()
        print("─" * 80)

        try:
            with open(self.device_path, "rb") as device:
                while True:
                    # Read 64-byte packet
                    data = device.read(64)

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
                        time_sig = parsed["time_sig"]
                        bar_length = parsed["bar_length"]

                        # Update time signature if changed
                        if time_sig != self.current_time_sig:
                            self.current_time_sig = time_sig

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
                        state_changed = state != self.current_state
                        if state_changed:
                            self.current_state = state

                            # Display state change
                            timestamp = self.timestamp()
                            if state == "RUNNING":
                                print(f"\n{timestamp}  ▶️  START")
                                self.display_current_status()
                            elif state == "STOPPED":
                                print(f"\n{timestamp}  ⏸️  STOP")
                                self.display_current_status()
                            else:
                                print(f"\n{timestamp}  ❓ UNKNOWN STATE")

                        # Show beat position updates EVERY packet while running (smooth animation)
                        if state == "RUNNING":
                            progress = (
                                (beat_pos / max(self.max_beat_position, 1)) * 100
                                if self.max_beat_position
                                else 0
                            )
                            bars = int(progress / 5)  # 20 bars for 100%
                            bar_display = "█" * bars + "░" * (20 - bars)
                            print(
                                f"\r  Beat: {beat_pos:3d}/{self.max_beat_position or 0:3d}  [{bar_display}] {progress:5.1f}%",
                                end="",
                                flush=True,
                            )

                    # Handle BPM change
                    elif parsed["type"] == "BPM_CHANGE":
                        bpm = parsed["bpm"]

                        # Fix BPM wrap-around for values > 255 (manual says BPM 40-260)
                        if (
                            self.current_bpm is not None
                            and bpm < 40
                            and self.current_bpm > 200
                        ):
                            bpm += 256  # Unwrap BPM value

                        # Only display if BPM actually changed
                        if bpm != self.current_bpm:
                            old_bpm = self.current_bpm
                            self.current_bpm = bpm

                            timestamp = self.timestamp()
                            if old_bpm is not None:
                                delta = bpm - old_bpm
                                print(
                                    f"\n{timestamp}  🎵 TEMPO   BPM: {bpm:3d}  ({delta:+4d})"
                                )
                            else:
                                print(f"\n{timestamp}  🎵 TEMPO   BPM: {bpm:3d}")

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

                        timestamp = self.timestamp()
                        if genre_changed and pattern_changed:
                            print(
                                f"\n{timestamp}  🎸 GENRE/PATTERN  {genre_name} / Pattern {pattern_display}"
                            )
                        elif genre_changed:
                            print(f"\n{timestamp}  🎸 GENRE    {genre_name}")
                        elif pattern_changed:
                            print(f"\n{timestamp}  🥁 PATTERN  {pattern_display}")

                        self.display_current_status()

                    # Handle Bank change
                    elif parsed["type"] == "BANK_CHANGE":
                        bank_raw = parsed["bank"]
                        bank_display = bank_raw + 1  # Convert 0-6 to 1-7 for display
                        if bank_raw != self.current_bank:
                            self.current_bank = bank_raw
                            timestamp = self.timestamp()
                            print(f"\n{timestamp}  🏦 BANK     {bank_display}")
                            self.display_current_status()

                    # Ignore confirmation packets (0x94, 0x97)
                    elif parsed["type"] in ["PATTERN_CONFIRM", "TIMESIG_UPDATE"]:
                        pass  # Silent, these follow genre/pattern changes

        except FileNotFoundError:
            print(f"\n❌ ERROR: Device {self.device_path} not found!")
            print("Make sure the DRUMMER X2 is connected.")
            sys.exit(1)

        except PermissionError:
            print(f"\n❌ ERROR: Permission denied accessing {self.device_path}")
            print("Run with: sudo python3 drummer_monitor.py")
            print("Or run: ./setup_drummer.sh (once) to fix permissions")
            sys.exit(1)

        except KeyboardInterrupt:
            print()
            print("─" * 80)
            print()
            print("Monitor stopped.")
            print()
            print("Final state:")
            self.display_current_status()
            print()

        except Exception as e:
            print(f"\n❌ ERROR: {e}")
            import traceback

            traceback.print_exc()
            sys.exit(1)


def main():
    monitor = DrummerMonitor(HIDRAW_DEVICE)
    monitor.run()


if __name__ == "__main__":
    main()
