#!/usr/bin/env python3
"""
DRUMMER X2 Pattern Sweep — Comprehensive Beat Length Calibration
================================================================
Plays every combination of genre (0-10) × pattern (0-10) = 121 patterns,
records the actual beat counter wrap point, section boundaries, and timing
for each. Produces a complete lookup table for patternLengths.ts.

This script:
  1. Connects to the device, sets BPM to a known value (default 200 for speed)
  2. For each genre × pattern combo:
     a. Switches pattern via Mode 0x93 (seamless)
     b. Plays until the beat counter wraps (full cycle observed)
     c. Records: max beat, section boundaries (where beat jumps back)
     d. Optionally plays a second cycle to confirm
  3. Outputs:
     - JSON results file (drummer_pattern_sweep_results.json)
     - TypeScript lookup table ready to paste into patternLengths.ts
     - Human-readable summary table

Usage:
  sudo python3 drummer_pattern_sweep.py
  sudo python3 drummer_pattern_sweep.py --bpm 200 --cycles 2
  sudo python3 drummer_pattern_sweep.py --genre 0 --pattern 9   # single pattern
  sudo python3 drummer_pattern_sweep.py --genre 2               # single genre, all patterns
  sudo python3 drummer_pattern_sweep.py --resume                 # resume from saved progress
  sudo python3 drummer_pattern_sweep.py --output results.json

Requirements:
  - MOOER DRUMMER X2 connected via USB
  - Run as root (sudo) for hidraw access
  - drummer_device.py and drummer_timesig.py in same directory
"""

import os
import sys
import json
import time
import select
import argparse
from dataclasses import dataclass, field, asdict
from datetime import datetime
from drummer_device import get_device_path
from drummer_timesig import get_time_signature

# ===========================================================================
# Constants
# ===========================================================================
PACKET_SIZE = 64
MAGIC = bytes([0xAA, 0x55])

STATE_RUNNING = 0x95
STATE_STOPPED = 0x92

BEAT_RESOLUTION = 3  # subdivisions per beat

NUM_GENRES = 11
NUM_PATTERNS = 11

GENRES = {
    0: "Pop",
    1: "Funk",
    2: "Blues",
    3: "Rock",
    4: "Metal",
    5: "Jazz",
    6: "Fusion",
    7: "Punk",
    8: "Latin",
    9: "Country",
    10: "Reggae",
}

BAR_CODE_MAP = {0x01: 2, 0x02: 1, 0x04: 4, 0x08: 8}

# Pre-built packets
PLAY_PACKET = bytearray(64)
PLAY_PACKET[0:12] = [
    0xAA,
    0x55,
    0x02,
    0x00,
    0x92,
    0x01,
    0x7C,
    0x3F,
    0x00,
    0x00,
    0x00,
    0x00,
]
PLAY_PACKET = bytes(PLAY_PACKET)

STOP_PACKET = bytearray(64)
STOP_PACKET[0:12] = [
    0xAA,
    0x55,
    0x02,
    0x00,
    0x92,
    0x00,
    0x6C,
    0x1E,
    0x10,
    0x3D,
    0xDB,
    0x68,
]
STOP_PACKET = bytes(STOP_PACKET)

CONNECT_PACKET = bytearray(64)
CONNECT_PACKET[0:8] = [0xAA, 0x55, 0x01, 0x00, 0x00, 0xC8, 0xCF, 0x00]
CONNECT_PACKET = bytes(CONNECT_PACKET)

STATE_REQ_PACKET = bytearray(64)
STATE_REQ_PACKET[0:8] = [0xAA, 0x55, 0x02, 0x00, 0x90, 0x00, 0x0A, 0x7C]
STATE_REQ_PACKET = bytes(STATE_REQ_PACKET)


def crc16_genibus(data):
    crc = 0x0000
    for byte in data:
        crc ^= byte << 8
        for _ in range(8):
            if crc & 0x8000:
                crc = ((crc << 1) ^ 0x1021) & 0xFFFF
            else:
                crc = (crc << 1) & 0xFFFF
    return crc ^ 0xFFFF


def build_settings_packet(mode, param1, param2=0x00):
    crc_data = [0x03, 0x00, mode, param1, param2]
    crc = crc16_genibus(crc_data)
    pkt = bytearray(64)
    pkt[0:2] = [0xAA, 0x55]
    pkt[2:7] = crc_data
    pkt[7] = (crc >> 8) & 0xFF
    pkt[8] = crc & 0xFF
    return bytes(pkt)


# ===========================================================================
# Data structures
# ===========================================================================
@dataclass
class PatternResult:
    genre: int = 0
    pattern: int = 0
    genre_name: str = ""
    time_sig: str = "?/?"
    # Beat counter range
    max_beat: int = 0  # Total beats in pattern (highest_counter + 1)
    highest_counter: int = 0  # Highest beat counter value seen (0-indexed)
    # Section boundary analysis
    wrap_points: list = field(
        default_factory=list
    )  # Beat values just before wrap (e.g., [99, 99] for two cycles)
    section_boundaries: list = field(
        default_factory=list
    )  # Detected internal section boundaries
    section_size: int = 0  # Computed section size (e.g., 24 for 4/4 long patterns)
    # Timing
    cycles_observed: int = 0  # Number of full cycles played
    ms_per_cycle: float = 0.0  # Average ms per full cycle
    confirmed: bool = False  # True if multiple cycles agree
    # Raw data
    bar_length: int = 0  # Device-reported bar length
    bpm_used: int = 0  # BPM during measurement


# ===========================================================================
# Pattern Sweeper
# ===========================================================================
class PatternSweeper:
    def __init__(self, device_path, verbose=False):
        self.device_path = device_path
        self.verbose = verbose
        self.fd = None
        self.bpm = 0
        self.genre = 0
        self.pattern = 0
        self.bar_length = 4
        self.state = None
        self.beat_pos = 0

    # --- Device I/O ---

    def open(self):
        try:
            self.fd = os.open(self.device_path, os.O_RDWR | os.O_NONBLOCK)
            return True
        except PermissionError:
            print(f"ERROR: Permission denied on {self.device_path}")
            print("Run with: sudo python3 drummer_pattern_sweep.py")
            return False
        except FileNotFoundError:
            print(f"ERROR: {self.device_path} not found. Is the device connected?")
            return False
        except OSError as e:
            print(f"ERROR: {e}")
            return False

    def close(self):
        if self.fd is not None:
            try:
                os.close(self.fd)
            except OSError:
                pass
            self.fd = None

    def read_packet(self, timeout=0.1):
        if self.fd is None:
            return None
        readable, _, _ = select.select([self.fd], [], [], timeout)
        if self.fd in readable:
            try:
                return os.read(self.fd, PACKET_SIZE)
            except OSError:
                return None
        return None

    def write_packet(self, pkt):
        if self.fd is None:
            return -1
        try:
            return os.write(self.fd, pkt)
        except OSError as e:
            print(f"  Write error: {e}")
            return -1

    def flush(self):
        n = 0
        while True:
            p = self.read_packet(timeout=0.02)
            if p:
                n += 1
            else:
                break
        return n

    # --- Packet parsing ---

    def parse_status(self, data):
        """Parse Type 0x02 status packet. Returns (state_byte, beat_pos) or None."""
        if len(data) < 10 or data[0:2] != MAGIC or data[2] != 0x02:
            return None
        state_byte = data[4]
        if state_byte not in (STATE_RUNNING, STATE_STOPPED):
            return None
        return (state_byte, data[5])

    def parse_settings(self, data):
        """Parse Type 0x03 settings packet for BPM, genre, bar length."""
        if len(data) < 10 or data[0:2] != MAGIC or data[2] != 0x03:
            return
        mode = data[4]
        if mode == 0x96:
            self.bpm = data[5] + (data[6] * 256)
        elif mode == 0x93:
            self.genre = data[5]
            self.pattern = data[6]
        elif mode == 0x97:
            bl = BAR_CODE_MAP.get(data[5])
            if bl:
                self.bar_length = bl

    def parse_status_config(self, data):
        """Parse status packet extended config (bytes 9+)."""
        if len(data) < 17 or data[2] != 0x02:
            return
        state_byte = data[4]
        if state_byte not in (STATE_RUNNING, STATE_STOPPED):
            return
        tempo = data[13]
        bar_code = data[15]
        if 10 <= tempo <= 255 and self.bpm == 0:
            self.bpm = tempo
        bl = BAR_CODE_MAP.get(bar_code)
        if bl:
            self.bar_length = bl

    # --- Connection ---

    def connect(self):
        self.flush()
        self.write_packet(CONNECT_PACKET)
        time.sleep(0.2)
        self._collect_state(0.8)
        self.write_packet(STATE_REQ_PACKET)
        time.sleep(0.2)
        self._collect_state(0.8)
        return self.bpm > 0

    def _collect_state(self, duration):
        start = time.monotonic()
        while time.monotonic() - start < duration:
            data = self.read_packet(timeout=0.1)
            if data and len(data) >= 10 and data[0:2] == MAGIC:
                if data[2] == 0x02:
                    s = self.parse_status(data)
                    if s:
                        self.state = "RUNNING" if s[0] == STATE_RUNNING else "STOPPED"
                        self.beat_pos = s[1]
                    self.parse_status_config(data)
                elif data[2] == 0x03:
                    self.parse_settings(data)
            elif not data and time.monotonic() - start > 0.3:
                break

    def ensure_stopped(self):
        self.write_packet(STOP_PACKET)
        time.sleep(0.3)
        self.flush()
        deadline = time.monotonic() + 3.0
        while time.monotonic() < deadline:
            data = self.read_packet(timeout=0.2)
            if data:
                s = self.parse_status(data)
                if s and s[0] == STATE_STOPPED:
                    self.state = "STOPPED"
                    self.flush()
                    return True
            else:
                self.state = "STOPPED"
                return True
        return False

    def set_genre_pattern(self, genre, pattern):
        """Switch pattern via Mode 0x93 (seamless during playback)."""
        pkt = build_settings_packet(0x93, genre, pattern)
        self.write_packet(pkt)
        time.sleep(0.15)
        # Drain confirmations
        for _ in range(20):
            data = self.read_packet(timeout=0.1)
            if data and len(data) >= 10 and data[0:2] == MAGIC:
                if data[2] == 0x03:
                    self.parse_settings(data)
            else:
                break
        self.genre = genre
        self.pattern = pattern

    def set_bpm(self, bpm):
        lo, hi = bpm & 0xFF, (bpm >> 8) & 0xFF
        pkt = build_settings_packet(0x96, lo, hi)
        self.write_packet(pkt)
        time.sleep(0.1)
        for _ in range(10):
            data = self.read_packet(timeout=0.05)
            if not data:
                break
            if data[0:2] == MAGIC and data[2] == 0x03:
                self.parse_settings(data)
        self.bpm = bpm

    # --- Core measurement ---

    def measure_pattern(self, genre, pattern, num_cycles=2, bpm=200):
        """
        Measure a single genre/pattern combination.

        Plays the pattern for `num_cycles` full cycles, recording:
        - Highest beat counter value (wrap point)
        - Section boundary candidates
        - Timing per cycle

        IMPORTANT: At high BPMs, USB HID polling (~125ms) can miss beats.
        The beat counter increments every ~100ms at 200 BPM (60000/200/3).
        So we may see beat 97 then beat 1 (missing 98, 99, 0).

        Strategy: Track the GLOBAL highest beat seen across ALL cycles.
        The more cycles we play, the higher our chance of seeing the true max.
        max_beat = global_highest + 1 (since counter is 0-indexed).

        Returns a PatternResult.
        """
        result = PatternResult(
            genre=genre,
            pattern=pattern,
            genre_name=GENRES.get(genre, f"Genre{genre}"),
            time_sig=get_time_signature(genre, pattern),
            bpm_used=bpm,
        )

        # Switch to this pattern (stopped)
        self.ensure_stopped()
        time.sleep(0.1)
        self.set_genre_pattern(genre, pattern)
        time.sleep(0.2)
        self.flush()

        # Start playback
        self.write_packet(PLAY_PACKET)

        # Wait for RUNNING
        deadline = time.monotonic() + 3.0
        running = False
        while time.monotonic() < deadline:
            data = self.read_packet(timeout=0.1)
            if data:
                s = self.parse_status(data)
                if s and s[0] == STATE_RUNNING and s[1] > 0:
                    running = True
                    break
                self.parse_settings(data)

        if not running:
            print(
                f"    WARNING: Could not start playback for Genre {genre} Pattern {pattern}"
            )
            self.ensure_stopped()
            return result

        # Play for num_cycles full cycles
        # Track beat positions, detect wraps
        global_max_bp = 0  # Highest beat counter value seen across ALL cycles
        prev_bp = -1
        wrap_points = []  # beat value just before wrap (last seen before jump-back)
        cycle_max_beats = []  # highest beat seen in each cycle
        cycle_start_times = []  # monotonic time at start of each cycle
        all_beats = []  # (time, beat) for section boundary analysis
        current_cycle_max = 0  # highest beat in current cycle

        cycle_start_times.append(time.monotonic())

        # Timeout: at 40 BPM, 100 beats = 50 seconds per cycle
        # At 200 BPM, 100 beats = 10 seconds per cycle
        # Give generous timeout: num_cycles * 60s max
        max_time = num_cycles * 60.0
        start = time.monotonic()

        while time.monotonic() - start < max_time:
            data = self.read_packet(timeout=0.05)
            if not data:
                continue

            s = self.parse_status(data)
            if not s:
                self.parse_settings(data)
                continue

            state_byte, bp = s

            if state_byte == STATE_STOPPED:
                # Device stopped unexpectedly
                if self.verbose:
                    print(f"    Device stopped unexpectedly at beat {bp}")
                break

            if state_byte == STATE_RUNNING:
                now = time.monotonic()
                all_beats.append((now, bp))

                if bp > global_max_bp:
                    global_max_bp = bp
                if bp > current_cycle_max:
                    current_cycle_max = bp

                # Detect wrap: previous beat was high, current is low
                if prev_bp > 10 and bp < prev_bp - 10:
                    wrap_points.append(prev_bp)
                    cycle_max_beats.append(current_cycle_max)
                    cycle_start_times.append(now)
                    current_cycle_max = bp  # Reset for new cycle

                    if len(wrap_points) >= num_cycles:
                        # We have enough cycles, stop
                        break

                prev_bp = bp

        # Stop playback
        self.ensure_stopped()

        # Fill results
        # max_beat = global highest + 1 (counter is 0-indexed: 0..99 means 100 beats)
        result.highest_counter = global_max_bp
        result.max_beat = global_max_bp + 1
        result.wrap_points = wrap_points
        result.cycles_observed = len(wrap_points)
        result.bar_length = self.bar_length

        # Confirmation: check if per-cycle maximums converge
        # At high BPM, individual wrap_points may differ due to USB polling jitter,
        # but the global max across all cycles should be stable.
        # Consider confirmed if the global max matches the max of any cycle's observed wrap.
        if len(cycle_max_beats) >= 2:
            # Confirmed if the two highest cycle maxes are equal
            sorted_maxes = sorted(cycle_max_beats, reverse=True)
            result.confirmed = sorted_maxes[0] == sorted_maxes[1]
            if not result.confirmed and self.verbose:
                print(
                    f"    Per-cycle maxes: {cycle_max_beats}, global: {global_max_bp}"
                )

        # Calculate ms per cycle
        if len(cycle_start_times) >= 2:
            cycle_durations = []
            for i in range(1, len(cycle_start_times)):
                dur_ms = (cycle_start_times[i] - cycle_start_times[i - 1]) * 1000.0
                cycle_durations.append(dur_ms)
            if cycle_durations:
                result.ms_per_cycle = sum(cycle_durations) / len(cycle_durations)

        # Compute section size
        # Section boundaries are where the beat counter is a multiple of section_size
        # For long patterns (100 beats): section_size = 24
        # For short patterns (~62-63): section_size = 12 or pattern_length itself
        max_beat = result.max_beat
        if max_beat >= 75:
            result.section_size = 24
        elif max_beat >= 50:
            result.section_size = 12
        else:
            result.section_size = max_beat  # Very short — whole pattern is one section

        # Compute section boundaries
        if result.section_size > 0:
            boundaries = []
            b = 0
            while b < max_beat:
                boundaries.append(b)
                b += result.section_size
            result.section_boundaries = boundaries

        return result

        # Play for num_cycles full cycles
        # Track beat positions, detect wraps
        max_bp = 0
        prev_bp = -1
        wrap_points = []  # beat value just before each wrap
        cycle_start_times = []  # monotonic time at start of each cycle
        all_beats = []  # (time, beat) for section boundary analysis

        cycle_start_times.append(time.monotonic())

        # Timeout: at 40 BPM, 100 beats = 50 seconds per cycle
        # At 200 BPM, 100 beats = 10 seconds per cycle
        # Give generous timeout: num_cycles * 60s max
        max_time = num_cycles * 60.0
        start = time.monotonic()

        while time.monotonic() - start < max_time:
            data = self.read_packet(timeout=0.05)
            if not data:
                continue

            s = self.parse_status(data)
            if not s:
                self.parse_settings(data)
                continue

            state_byte, bp = s

            if state_byte == STATE_STOPPED:
                # Device stopped unexpectedly
                if self.verbose:
                    print(f"    Device stopped unexpectedly at beat {bp}")
                break

            if state_byte == STATE_RUNNING:
                now = time.monotonic()
                all_beats.append((now, bp))

                if bp > max_bp:
                    max_bp = bp

                # Detect wrap: previous beat was high, current is low
                if prev_bp > 10 and bp < prev_bp - 10:
                    wrap_points.append(prev_bp)
                    cycle_start_times.append(now)

                    if len(wrap_points) >= num_cycles:
                        # We have enough cycles, stop
                        break

                prev_bp = bp

        # Stop playback
        self.ensure_stopped()

        # Fill results
        result.highest_counter = max_bp
        result.max_beat = max_bp + 1  # 0-indexed counter → total count
        result.wrap_points = wrap_points
        result.cycles_observed = len(wrap_points)
        result.bar_length = self.bar_length

        # Check consistency across wraps
        if len(wrap_points) >= 2:
            result.confirmed = all(wp == wrap_points[0] for wp in wrap_points)
            if not result.confirmed and self.verbose:
                print(f"    WARNING: Inconsistent wrap points: {wrap_points}")

        # Calculate ms per cycle
        if len(cycle_start_times) >= 2:
            cycle_durations = []
            for i in range(1, len(cycle_start_times)):
                dur_ms = (cycle_start_times[i] - cycle_start_times[i - 1]) * 1000.0
                cycle_durations.append(dur_ms)
            if cycle_durations:
                result.ms_per_cycle = sum(cycle_durations) / len(cycle_durations)

        # Compute section size
        # Section boundaries are where the beat counter is a multiple of section_size
        # For long patterns (100 beats): section_size = 24
        # For short patterns (~62-63): section_size = 12 or pattern_length itself
        max_beat = result.max_beat
        if max_beat >= 75:
            result.section_size = 24
        elif max_beat >= 50:
            result.section_size = 12
        else:
            result.section_size = max_beat  # Very short — whole pattern is one section

        # Compute section boundaries
        if result.section_size > 0:
            boundaries = []
            b = 0
            while b < max_beat:
                boundaries.append(b)
                b += result.section_size
            result.section_boundaries = boundaries

        return result


# ===========================================================================
# Output generators
# ===========================================================================


def generate_typescript_table(results: list[PatternResult]) -> str:
    """Generate TypeScript lookup table for patternLengths.ts."""
    lines = []
    lines.append("const PATTERN_MAX_BEATS: Record<number, Record<number, number>> = {")

    # Group by genre
    by_genre = {}
    for r in results:
        if r.genre not in by_genre:
            by_genre[r.genre] = {}
        by_genre[r.genre][r.pattern] = r

    for genre in range(NUM_GENRES):
        genre_name = GENRES.get(genre, f"Genre{genre}").upper()
        lines.append(f"  // {genre_name} (Genre {genre})")
        lines.append(f"  {genre}: {{")

        entries = []
        for pat in range(NUM_PATTERNS):
            r = by_genre.get(genre, {}).get(pat)
            if r and r.max_beat > 0:
                max_beat = r.max_beat
                comment = ""
                if max_beat != 100:
                    comment = f"  // {r.time_sig}, {max_beat} beats"
                    if not r.confirmed:
                        comment += " (unconfirmed)"
                entries.append(f"    {pat}: {max_beat},{comment}")
            else:
                entries.append(f"    {pat}: 100,  // NOT MEASURED")

        lines.append("\n".join(entries))
        lines.append("  },")

    lines.append("};")
    return "\n".join(lines)


def generate_summary_table(results: list[PatternResult]) -> str:
    """Generate human-readable summary table."""
    lines = []
    lines.append("")
    lines.append("=" * 100)
    lines.append("  PATTERN SWEEP RESULTS — Complete Beat Length Table")
    lines.append("=" * 100)
    lines.append("")

    # Header
    hdr = (
        f"  {'Genre':<10} {'Pat':>3} {'TimeSig':>7} {'MaxBeat':>7} "
        f"{'HiCount':>7} {'Wraps':>5} {'Confirm':>7} "
        f"{'SecSize':>7} {'Sections':>8} {'ms/cycle':>9}"
    )
    lines.append(hdr)
    lines.append("  " + "-" * (len(hdr) - 2))

    # Group by genre
    current_genre = -1
    mismatches_from_default = []

    for r in sorted(results, key=lambda x: (x.genre, x.pattern)):
        if r.genre != current_genre:
            if current_genre >= 0:
                lines.append("")  # blank between genres
            current_genre = r.genre

        confirm_str = (
            "YES" if r.confirmed else ("partial" if r.cycles_observed > 0 else "FAIL")
        )
        n_sections = len(r.section_boundaries) if r.section_boundaries else 0
        ms_str = f"{r.ms_per_cycle:.0f}ms" if r.ms_per_cycle > 0 else "-"

        # Flag if different from default assumption of 100
        flag = ""
        if r.max_beat != 100:
            flag = " ◀"

        lines.append(
            f"  {r.genre_name:<10} {r.pattern + 1:>3} {r.time_sig:>7} "
            f"{r.max_beat:>7} {r.highest_counter:>7} "
            f"{r.cycles_observed:>5} {confirm_str:>7} "
            f"{r.section_size:>7} {n_sections:>8} {ms_str:>9}{flag}"
        )

        if r.max_beat != 100:
            mismatches_from_default.append(r)

    # Summary of non-100 patterns
    lines.append("")
    lines.append("=" * 100)
    lines.append(f"  NON-100 PATTERNS ({len(mismatches_from_default)} found):")
    lines.append("=" * 100)
    for r in mismatches_from_default:
        lines.append(
            f"  Genre {r.genre} ({r.genre_name}) Pat {r.pattern + 1}: "
            f"{r.max_beat} beats ({r.time_sig})"
            f"{'  — CONFIRMED' if r.confirmed else '  — UNCONFIRMED'}"
        )

    # Stats
    total = len(results)
    confirmed = sum(1 for r in results if r.confirmed)
    failed = sum(1 for r in results if r.cycles_observed == 0)
    lines.append("")
    lines.append(f"  Total patterns: {total}")
    lines.append(f"  Confirmed (2+ matching cycles): {confirmed}")
    lines.append(f"  Failed to measure: {failed}")

    return "\n".join(lines)


def generate_wrap_points_table(results: list[PatternResult]) -> str:
    """Generate a compact table of wrap points for each pattern."""
    lines = []
    lines.append("")
    lines.append("=" * 80)
    lines.append("  WRAP POINTS (beat counter value just before wrap)")
    lines.append("=" * 80)

    for genre in range(NUM_GENRES):
        genre_name = GENRES.get(genre, f"Genre{genre}")
        lines.append(f"\n  {genre_name} (Genre {genre}):")
        for pat in range(NUM_PATTERNS):
            r = next(
                (r for r in results if r.genre == genre and r.pattern == pat), None
            )
            if r and r.wrap_points:
                wp_str = ", ".join(str(w) for w in r.wrap_points)
                lines.append(
                    f"    Pat {pat + 1:>2}: wraps at [{wp_str}] → max_beat = {r.max_beat}"
                )
            elif r:
                lines.append(
                    f"    Pat {pat + 1:>2}: NO WRAP DETECTED (max seen: {r.highest_counter})"
                )
            else:
                lines.append(f"    Pat {pat + 1:>2}: NOT MEASURED")

    return "\n".join(lines)


# ===========================================================================
# Main
# ===========================================================================
def main():
    parser = argparse.ArgumentParser(
        description="DRUMMER X2 Pattern Sweep — Comprehensive Beat Length Calibration",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="""
Examples:
  sudo python3 drummer_pattern_sweep.py                     # Full sweep (all 121 patterns)
  sudo python3 drummer_pattern_sweep.py --bpm 200           # Faster BPM = shorter test
  sudo python3 drummer_pattern_sweep.py --cycles 3          # 3 cycles per pattern for confidence
  sudo python3 drummer_pattern_sweep.py --genre 0           # Only Pop patterns
  sudo python3 drummer_pattern_sweep.py --genre 2 --pattern 0  # Just Blues Pat-1
  sudo python3 drummer_pattern_sweep.py --resume             # Resume from saved progress
""",
    )
    parser.add_argument(
        "--bpm",
        type=int,
        default=80,
        help="BPM for measurement (80=reliable every-tick, 200=fast but misses beats)",
    )
    parser.add_argument(
        "--cycles",
        type=int,
        default=3,
        help="Number of full cycles per pattern (default 2, more = more confidence)",
    )
    parser.add_argument(
        "--genre",
        type=int,
        default=-1,
        help="Only measure this genre (0-10, default all)",
    )
    parser.add_argument(
        "--pattern",
        type=int,
        default=-1,
        help="Only measure this pattern (0-10, requires --genre)",
    )
    parser.add_argument(
        "--output",
        "-o",
        type=str,
        default="drummer_pattern_sweep_results.json",
        help="Output JSON file (default: drummer_pattern_sweep_results.json)",
    )
    parser.add_argument(
        "--resume",
        action="store_true",
        help="Resume from existing results file (skip already-measured patterns)",
    )
    parser.add_argument("--verbose", "-v", action="store_true")
    parser.add_argument("--device", type=str, default=None)
    args = parser.parse_args()

    device_path = args.device or get_device_path()

    print("=" * 80)
    print("  DRUMMER X2 PATTERN SWEEP")
    print("=" * 80)
    print(f"  Device:     {device_path}")
    print(f"  BPM:        {args.bpm}")
    print(f"  Cycles:     {args.cycles} per pattern")

    # Determine which patterns to measure
    if args.genre >= 0 and args.pattern >= 0:
        combos = [(args.genre, args.pattern)]
        print(
            f"  Scope:      Single pattern (Genre {args.genre}, Pattern {args.pattern + 1})"
        )
    elif args.genre >= 0:
        combos = [(args.genre, p) for p in range(NUM_PATTERNS)]
        print(
            f"  Scope:      Genre {args.genre} ({GENRES.get(args.genre, '?')}), all {NUM_PATTERNS} patterns"
        )
    else:
        combos = [(g, p) for g in range(NUM_GENRES) for p in range(NUM_PATTERNS)]
        print(
            f"  Scope:      ALL {len(combos)} patterns ({NUM_GENRES} genres × {NUM_PATTERNS} patterns)"
        )

    print(f"  Output:     {args.output}")

    # Load existing results for resume
    existing_results = {}
    if args.resume and os.path.exists(args.output):
        try:
            with open(args.output, "r") as f:
                saved = json.load(f)
            for entry in saved.get("results", []):
                key = (entry["genre"], entry["pattern"])
                existing_results[key] = entry
            print(f"  Resume:     Loaded {len(existing_results)} existing results")
        except (json.JSONDecodeError, KeyError) as e:
            print(f"  Resume:     Failed to load ({e}), starting fresh")

    # Filter out already-measured patterns
    if existing_results:
        original_count = len(combos)
        combos = [(g, p) for g, p in combos if (g, p) not in existing_results]
        skipped = original_count - len(combos)
        if skipped > 0:
            print(f"  Skipping:   {skipped} already-measured patterns")

    if not combos:
        print("\n  All patterns already measured! Use without --resume to re-measure.")
        # Still generate output from existing data
        results = []
        for entry in existing_results.values():
            r = PatternResult(
                **{
                    k: v
                    for k, v in entry.items()
                    if k in PatternResult.__dataclass_fields__
                }
            )
            results.append(r)
        print(generate_summary_table(results))
        print(generate_wrap_points_table(results))
        print("\n  TypeScript lookup table:\n")
        print(generate_typescript_table(results))
        return

    print(f"  To measure: {len(combos)} patterns")

    # Estimate time
    # At 200 BPM: ~10s per cycle for 100-beat patterns, ~6s for 62-beat
    # Plus overhead (~2s per pattern for switching/stopping)
    est_seconds = len(combos) * (args.cycles * 10 + 2) * (120 / args.bpm)
    est_minutes = est_seconds / 60
    print(f"  Est. time:  ~{est_minutes:.0f} minutes")
    print()

    sweeper = PatternSweeper(device_path, verbose=args.verbose)

    if not sweeper.open():
        sys.exit(1)

    results = []

    # Include existing results in our list
    for entry in existing_results.values():
        r = PatternResult(
            **{
                k: v
                for k, v in entry.items()
                if k in PatternResult.__dataclass_fields__
            }
        )
        results.append(r)

    try:
        print("  Connecting...")
        if not sweeper.connect():
            print("  ERROR: Could not get device state")
            sys.exit(1)

        print(
            f"  Connected: BPM={sweeper.bpm} {GENRES.get(sweeper.genre, '?')} Pat-{sweeper.pattern + 1}"
        )

        # Set measurement BPM
        print(f"  Setting BPM to {args.bpm}...")
        sweeper.set_bpm(args.bpm)
        time.sleep(0.2)

        # Measure each pattern
        for idx, (genre, pattern) in enumerate(combos):
            genre_name = GENRES.get(genre, f"Genre{genre}")
            time_sig = get_time_signature(genre, pattern)
            progress = f"[{idx + 1}/{len(combos)}]"

            print(
                f"\n  {progress} {genre_name} Pat-{pattern + 1} ({time_sig})",
                end="",
                flush=True,
            )

            result = sweeper.measure_pattern(
                genre, pattern, num_cycles=args.cycles, bpm=args.bpm
            )
            results.append(result)

            # Print compact result
            confirm = "✓" if result.confirmed else "?"
            print(
                f"  → {result.max_beat} beats "
                f"(hi={result.highest_counter}, wraps={result.wrap_points}) "
                f"{confirm}"
            )

            # Incremental save (in case of crash/interrupt)
            save_results(args.output, results)

        # Final output
        print(generate_summary_table(results))
        print(generate_wrap_points_table(results))

        # TypeScript output
        print("\n" + "=" * 80)
        print("  TYPESCRIPT LOOKUP TABLE (paste into patternLengths.ts)")
        print("=" * 80)
        print()
        print(generate_typescript_table(results))

        # Also save to a .ts file for convenience
        ts_file = args.output.replace(".json", ".ts")
        with open(ts_file, "w") as f:
            f.write("// Auto-generated by drummer_pattern_sweep.py\n")
            f.write(f"// Date: {datetime.now().isoformat()}\n")
            f.write(f"// BPM: {args.bpm}, Cycles: {args.cycles}\n\n")
            f.write(generate_typescript_table(results))
            f.write("\n")
        print(f"\n  TypeScript table saved to: {ts_file}")

    except KeyboardInterrupt:
        print("\n\n  Interrupted! Saving progress...")
        save_results(args.output, results)
        print(f"  Saved {len(results)} results to {args.output}")
        print("  Use --resume to continue from here.")
        try:
            sweeper.write_packet(STOP_PACKET)
        except Exception:
            pass

    except Exception as e:
        print(f"\n  ERROR: {e}")
        import traceback

        traceback.print_exc()
        save_results(args.output, results)
        print(f"  Saved {len(results)} results to {args.output}")
        try:
            sweeper.write_packet(STOP_PACKET)
        except Exception:
            pass
        sys.exit(1)

    finally:
        try:
            sweeper.write_packet(STOP_PACKET)
        except Exception:
            pass
        sweeper.close()
        print("  Device closed.")


def save_results(filepath, results):
    """Save results to JSON file."""
    data = {
        "timestamp": datetime.now().isoformat(),
        "total_patterns": len(results),
        "results": [asdict(r) for r in results],
    }
    with open(filepath, "w") as f:
        json.dump(data, f, indent=2)


if __name__ == "__main__":
    main()
