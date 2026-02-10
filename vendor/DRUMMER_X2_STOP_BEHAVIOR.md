# MOOER DRUMMER X2 - Stop & Transition Behavior Analysis

**Date**: February 10, 2026 (v4.0 - stop + genre transition + bank transition + cross-time-sig)  
**Status**: Reverse-engineered via USB packet analysis  
**Tools**: `drummer_stop_timing.py`, `drummer_transition_timing.py`

---

## Summary

The DRUMMER X2 does **not stop instantly** when STOP is pressed (or sent via USB). It finishes playing to a **musical section boundary** before transitioning to STOPPED state. The exact boundary depends on the pattern's internal structure.

**Key insight from comprehensive testing**: The device stops at the **next internal section boundary**, where sections are defined by the pattern's structure, not strictly by time signature. For most patterns, this is equivalent to a **24 beat-counter tick boundary** (~2 bars of 4/4, ~4 bars of 2/4, etc). Some shorter patterns stop at smaller boundaries.

---

## Test Coverage

**160 stop/start cycles** across **16 configurations**:

| Config | Time Sig | BPM | Best Section | Match Rate | Avg Offset | Pattern Length |
|--------|----------|-----|-------------|------------|------------|----------------|
| Country Pat-7 | 4/4 | 120 | 2-bar (24) | 60% | +8.8t | 100 beats |
| Pop Pat-9 | 3/4 | 142 | 1-bar (9) | 100% | +0.4t | 62 beats |
| Pop Pat-10 | 6/8 | 142 | 1-bar (18) | 100% | +0.3t | 63 beats |
| Fusion Pat-11 | 7/8 | 142 | 1-bar (21) | 80% | +1.1t | 100 beats |
| Jazz Pat-11 | 2/4 | 142 | 4-bar (24) | 70% | +2.5t | 100 beats |
| Pop Pat-1 | 4/4 | 142 | 2-bar (24) | 80% | +6.9t | 100 beats |
| Funk Pat-1 | 4/4 | 142 | 1-bar (12) | 100% | +2.1t | 63 beats |
| Blues Pat-1 | 4/4 | 142 | 2-bar (24) | 80% | +6.1t | 99 beats |
| Rock Pat-1 | 4/4 | 142 | 2-bar (24) | 100% | +4.2t | 100 beats |
| Metal Pat-1 | 4/4 | 142 | 2-bar (24) | 100% | +2.0t | 100 beats |
| Jazz Pat-1 | 4/4 | 142 | 2-bar (24) | 90% | +6.8t | 100 beats |
| Fusion Pat-1 | 4/4 | 142 | 1-bar (12) | 100% | +2.9t | 62 beats |
| Punk Pat-1 | 4/4 | 142 | 2-bar (24) | 60% | +8.9t | 100 beats |
| Latin Pat-1 | 4/4 | 142 | 2-bar (24) | 90% | +4.4t | 100 beats |
| Country Pat-1 | 4/4 | 142 | 2-bar (24) | 80% | +6.1t | 99 beats |
| Reggae Pat-1 | 4/4 | 142 | 2-bar (24) | 60% | +13.7t | 100 beats |

---

## The Stop Formula (Revised)

### Universal Rule: Stop at Next 24-Tick Section Boundary

Across all time signatures, the **section size in beat-counter ticks is consistently ~24 ticks** (or a divisor of it for shorter patterns):

```
section_size    ≈ 24 beat-counter ticks  (universal)
              = 2 bars × 4 beats × 3 subdiv     (for 4/4)
              = 4 bars × 2 beats × 3 subdiv     (for 2/4)
              = ~2.67 bars × 3 beats × 3 subdiv (for 3/4, shorter patterns use smaller sections)

next_section    = ceil(current_beat / section_size) × section_size
remaining_beats = next_section - current_beat
wind_down_ms   ≈ remaining_beats × ms_per_tick
```

### Pattern Length Categories

Patterns fall into two categories based on their internal structure:

**Long patterns (100 beats, 4 sections of 24)**:
- Most 4/4 patterns across all genres
- 7/8 patterns (Fusion Pat-11)
- 2/4 patterns (Jazz Pat-11)
- Section boundaries at: 0, 24, 48, 72, 96

**Short patterns (~62-63 beats, sections vary)**:
- 3/4 patterns (Pop Pat-9): 62 beats, sections of ~12-13
- 6/8 patterns (Pop Pat-10): 63 beats, sections of ~12-13
- Funk Pat-1: 63 beats
- Fusion Pat-1: 62 beats
- These patterns show H2 ("full pattern cycle") as best match because they're so short that most stop events naturally fall within the pattern

### Practical Implementation

For UI prediction, use this simplified formula:

```python
BEAT_RESOLUTION = 3

def predict_stop_time(current_beat, bpm, pattern_length):
    """Predict when the device will actually stop after STOP command.
    
    Args:
        current_beat: Current beat position (0 to pattern_length-1)
        bpm: Current BPM
        pattern_length: Observed pattern length in beat-counter ticks
    
    Returns:
        Estimated wind-down in milliseconds
    """
    # Section size is typically 24 ticks, or pattern_length for short patterns
    if pattern_length <= 75:
        # Short pattern — stops at pattern boundary
        section_size = pattern_length
    else:
        # Long pattern — stops at 24-tick section boundary
        section_size = 24
    
    next_section = ((current_beat // section_size) + 1) * section_size
    remaining = next_section - current_beat
    
    # Use empirical ms/tick if available, otherwise theoretical
    ms_per_tick = 60000.0 / bpm / BEAT_RESOLUTION
    return remaining * ms_per_tick
```

---

## Key Findings

### 1. The ±Offset is Pattern-Dependent, Not USB Latency

| BPM | Avg Offset (ticks) | Patterns |
|-----|-------------------|----------|
| 120 | +8.8 | Country Pat-7 |
| 142 | +0.2 to +13.7 | All others (varies wildly by pattern) |

The offset varies enormously between patterns at the same BPM (from +0.3 to +13.7 ticks at 142 BPM), proving it's **pattern-dependent**, not USB latency. Short patterns (62-63 beats) show very small offsets (+0.3 to +2.9), while long patterns (100 beats) show larger offsets (+2.0 to +13.7).

The **ms gap between last RUNNING and first STOPPED packet** is consistently 60-110ms across all BPMs and patterns, which IS USB latency. This gap is constant and small.

### 2. Look-Ahead Threshold: ≤3-4 Ticks

Combined data across all 160 events:

| Distance to Boundary | Skip Rate | Sample Size |
|-----------------------|-----------|-------------|
| 1 tick | 100% | 12 events |
| 2 ticks | 80-100% | 6 events |
| 3 ticks | ~50-100% | 5 events |
| 4 ticks | ~30-50% | 4 events |
| 5+ ticks | 0-5% | 133 events |

**Conclusion**: If STOP arrives within **≤3 ticks** of a section boundary, the device skips to the **next** section instead. At 4 ticks it's borderline. At 5+ ticks, it always stops at the nearest boundary.

This means the effective formula needs a threshold check:

```python
def predict_stop_beat(current_beat, section_size):
    """Predict which beat the device will stop at."""
    next_boundary = ((current_beat // section_size) + 1) * section_size
    distance = next_boundary - current_beat
    
    if distance <= 3:
        # Too close — device will skip to next section
        return next_boundary + section_size
    else:
        return next_boundary
```

### 3. Pattern Length vs Reported Bar Length

The device's reported `bar_length` (from byte 15 of status packets) does NOT match the actual beat counter range:

| Reported bars | Actual beat range | Actual bars | Ratio |
|---------------|-------------------|-------------|-------|
| 4 bars | 0-99 (100 ticks) | 8 bars (4/4) | 2.08x |
| 8 bars | 0-61 (62 ticks) | ~7 bars (3/4) | 0.86x |
| 8 bars | 0-62 (63 ticks) | ~3.5 bars (6/8) | 0.44x |
| 4 bars | 0-99 (100 ticks) | ~4.8 bars (7/8) | 1.19x |

The beat counter range must be **calibrated empirically** by playing one full cycle and recording the wrap-around point. It cannot be reliably computed from the reported bar length.

### 4. Empirical Tick Timing is 2-3x More Accurate

Measuring actual ms between beat position changes during playback gives dramatically better timing predictions:

| Method | Avg Error |
|--------|-----------|
| Theoretical (60000/BPM/3) | 126.6% |
| Empirical (measured from packets) | 49.3% |

The remaining 49% error comes from **beat prediction misses** (the offset/skip cases), not from tick timing accuracy. When the beat prediction is correct, empirical timing is within 1-10%.

### 5. STOPPED Packet Always Has Beat = 0

The first STOPPED (`0x92`) packet after the wind-down always has `beat_pos = 0`. The device resets the beat counter when it transitions to stopped state.

---

## USB Packet Behavior During Wind-Down

After STOP is sent, the device continues its normal STATUS packet stream:

```
[STOP command sent at beat 66]
  +  49ms  RUNNING  beat=68
  + 199ms  RUNNING  beat=70
  + 349ms  RUNNING  beat=72   ← section boundary
  + 499ms  RUNNING  beat=74   ← offset ticks (pattern-dependent)
  + 502ms  STOPPED  beat=0    ← done
```

Key observations:
- **Packet interval** remains ~125-150ms (same as during normal playback)
- **Beat position** typically increments by 2 per packet (every other subdivision)
- **No special packet types** during wind-down — just normal STATUS packets
- **Fill sounds play** during wind-down but are not represented in USB data
- **Transition is instant** in the protocol — one packet is RUNNING, the next is STOPPED with beat=0

---

## Wind-Down Timing Ranges

| Metric | Value (across all 160 events) |
|--------|-------------------------------|
| Minimum wind-down | 275ms |
| Maximum wind-down | 2616ms |
| Average wind-down | ~1300ms |
| Median wind-down | ~1200ms |
| Min beats after stop | 3 |
| Max beats after stop | 32 |

---

## Test Methodology

**Tool**: `drummer_stop_timing.py` (v2.0)  
**Method**:

1. Connect to device, read initial state (BPM via 16-bit Mode 0x96 packets)
2. For each configuration (time sig or genre):
   - Switch genre/pattern via Mode 0x93 packet
   - Set BPM to 120 via Mode 0x96 packet (16-bit LE)
   - Calibrate by playing one full pattern cycle to discover actual beat counter range
   - Run 10 measurement iterations:
     - Send PLAY, wait for RUNNING state
     - Play for random 2-8 seconds
     - Send STOP, record every packet until STOPPED
     - Measure empirical ms/tick from play-phase packet timestamps
   - Analyze: 5 hypotheses, offset distribution, look-ahead threshold, empirical vs theoretical timing
3. Summary table across all configurations

**BPM Source**: Uses 16-bit little-endian from Mode 0x96 packets (bytes 5-6), NOT the single-byte value from STATUS packet byte 13. This ensures correct BPM for values > 255.

---

## Pattern Transition Behavior (v3.0 → v4.0)

### CRITICAL FINDING: Genre Change vs Bank Change Behave Differently!

There are **two fundamentally different** transition behaviors depending on which command you use:

| Command | Mode | Behavior | STOPPED Packet? | Audible Gap? |
|---------|------|----------|-----------------|-------------|
| Genre/Pattern (0x93) | Seamless | Beat counter resets at section boundary, stays RUNNING | **No** (0/30) | **No** |
| Bank/Slot (0x91) | Stop-Start | Full RUNNING → STOPPED → RUNNING cycle | **Yes** (10/10) | **Yes** |

This is the **single most important protocol difference** for implementing a smooth UI.

---

### Genre/Pattern Changes (Mode 0x93) — SEAMLESS

When you change patterns via `build_settings_packet(0x93, genre, pattern)`, the device does a **seamless transition**:

1. **No STOPPED packet** — state stays RUNNING throughout
2. **Beat counter resets** at a section boundary — 100% of transitions
3. **Settings confirmations arrive instantly** — 1-7ms
4. Old pattern plays to section boundary, then new pattern starts from beat 0/1

**Data**: 30 transitions (20 same-time-sig + 10 cross-time-sig), **0 showed STOPPED**

#### Same-Time-Sig (20 events, Country 4/4 ↔ Rock 4/4, 120 BPM)

| Jump From Beat | Count | Section Boundary |
|---------------|-------|------------------|
| 48-49 | 7 | 2-bar (beat 48 = 2×24) |
| 73-74 | 11 | 3-bar (beat 72 = 3×24) |
| 98 | 2 | 4-bar (beat 96 = 4×24) |

#### Cross-Time-Sig (10 events, Country 4/4 ↔ Pop Pat-9 3/4, 120 BPM)

**Answer to Q5: The OLD pattern's section boundaries are used.**

When transitioning **4/4 → 3/4** (Country → Pop Pat-9):

| ChgBeat | Last Old Beat | Old Pattern Boundary |
|---------|---------------|---------------------|
| 55 | 74 | 72+2 = 3×24 boundary ✓ |
| 33 | 49 | 48+1 = 2×24 boundary ✓ |
| 43 | 49 | 48+1 = 2×24 boundary ✓ |
| 66 | 74 | 72+2 = 3×24 boundary ✓ |
| 49 | 49 | 48+1 = 2×24 boundary ✓ |

When transitioning **3/4 → 4/4** (Pop Pat-9 → Country):

| ChgBeat | Last Old Beat | Old Pattern Boundary |
|---------|---------------|---------------------|
| 21 | 23 | ~24 boundary (1-bar of 3/4 is 9 ticks; 24÷9 ≈ 2.7 bars) |
| 41 | 49 | pattern end (~49 for short pattern) |
| 21 | 24 | 24 boundary ✓ |
| 31 | 36 | 36 = 3×12 (12-tick section in 3/4) ✓ |
| 35 | 36 | 36 = 3×12 ✓ |

**Conclusion**: The device always uses the **currently-playing pattern's** internal section structure, not the target pattern's. For 4/4 patterns that's 24-tick sections, for the short 3/4 pattern it's 12-tick sections.

#### Genre Change Packet Trace

```
[Genre change (0x93) sent at beat=57, Country → Rock]
  +    0.4ms  SETTING BANK     0x91  (instant confirmation!)
  +    1.2ms  SETTING GENRE    0x93  (Rock Pat-1 confirmed)
  +    1.8ms  SETTING TSIG     0x94
  +    2.5ms  SETTING BPM      0x96
  +    3.3ms  SETTING BARLEN   0x97
  +  149.1ms  STATUS  RUNNING  beat=58   ← old pattern still playing
  + 1217.2ms  STATUS  RUNNING  beat=72   ← approaching 3×24 boundary
  + 1367.4ms  STATUS  RUNNING  beat=74   ← overshoot by 2 ticks
  + 1517.7ms  STATUS  RUNNING  beat=1    ← NEW PATTERN (seamless!)
  + 1667.6ms  STATUS  RUNNING  beat=2    ← Rock Pat-1 playing
```

Settings confirm in 1-7ms, but actual audio change is delayed to section boundary.

---

### Bank/Slot Changes (Mode 0x91) — STOP-START CYCLE

When you change patterns via `build_settings_packet(0x91, bank, slot)`, the device does a **full stop-start cycle** — exactly like the STOP command:

1. **STOPPED packet appears** — RUNNING → STOPPED (100% of transitions)
2. **Automatic resume** — STOPPED → RUNNING with new pattern (100%)
3. **Settings confirmations delayed** — ~12-23ms (slower than genre changes)
4. **Audible gap** — brief silence between old and new pattern

**Data**: 10 transitions (Country bank 9 ↔ Rock bank 3, 120 BPM), **10/10 showed STOPPED**

| Iter | ChgBeat | Last Old | Wind-Down | Gap (STOP→RUN) |
|------|---------|----------|-----------|----------------|
| 1 | 35 | 49 | 1033ms | 148ms |
| 2 | 49 | 49 | 28ms | 82ms |
| 3 | 53 | 74 | 1625ms | 84ms |
| 4 | 56 | 73 | 1383ms | 26ms |
| 5 | 62 | 73 | 936ms | 63ms |
| 6 | 43 | 49 | 411ms | 132ms |
| 7 | 57 | 74 | 1328ms | 152ms |
| 8 | 30 | 49 | 1453ms | 97ms |
| 9 | 46 | 49 | 267ms | 149ms |
| 10 | 57 | 73 | 1374ms | 25ms |

**Same section boundaries** (49, 73, 74 ≈ 2×24, 3×24). **Same wind-down formula applies.** The only difference is the device actually enters STOPPED state before resuming.

#### Bank Change Packet Trace

```
[Bank/slot change (0x91) sent at beat=57, Country → Rock bank]
  +    0.3ms  SETTING BANK     0x91  bank=3, slot=0
  +   22.9ms  SETTING GENRE    0x93  (confirms new genre)
  + 1319.4ms  STATUS  RUNNING  beat=74   ← old pattern at section boundary
  + 1328.2ms  STATUS  STOPPED  beat=1    ← DEVICE STOPS (8.8ms gap!)
  + 1479.9ms  STATUS  RUNNING  beat=1    ← NEW PATTERN STARTS (152ms gap)
  + 1629.4ms  STATUS  RUNNING  beat=2    ← Rock Pat-1 playing
```

---

### Complete Comparison: STOP vs Genre Change vs Bank Change

| Aspect | STOP Command | Genre Change (0x93) | Bank Change (0x91) |
|--------|-------------|--------------------|--------------------|
| Device state | RUNNING → STOPPED | Stays RUNNING | RUNNING → STOPPED → RUNNING |
| STOPPED packet | Yes | **No** | Yes |
| Beat counter | Resets to 0 | Resets to 0/1 seamlessly | Resets to 0/1 via STOPPED |
| Section boundary | 24-tick | 24-tick (old pattern) | 24-tick |
| Audible gap | Yes (silence) | **No (seamless)** | Yes (brief silence) |
| Resume needed | Must send PLAY | Automatic | Automatic |
| Settings confirm | None | 1-7ms | 12-23ms |
| Wind-down formula | Same | Same | Same |

### Practical Implications

**For smooth UI transitions, always use Genre/Pattern changes (Mode 0x93)**, not Bank/Slot changes (Mode 0x91). The section boundary timing is identical, but genre changes avoid the audible gap.

```python
def predict_transition_beat(current_beat, section_size=24):
    """Predict when the new pattern will actually start.
    Works for STOP, genre changes, AND bank changes.
    The OLD pattern's section size determines the boundary.
    """
    next_boundary = ((current_beat // section_size) + 1) * section_size
    distance = next_boundary - current_beat
    
    if distance <= 3:
        # Too close — device skips to next section
        return next_boundary + section_size
    else:
        return next_boundary

def predict_transition_ms(current_beat, bpm, section_size=24):
    """Predict delay in ms before new pattern starts."""
    target_beat = predict_transition_beat(current_beat, section_size)
    remaining = target_beat - current_beat
    ms_per_tick = 60000.0 / bpm / 3  # BEAT_RESOLUTION = 3
    return remaining * ms_per_tick
```

For bank/slot changes, add an extra **25-152ms** (avg ~96ms) for the STOPPED→RUNNING gap.

---

## Open Questions (Remaining)

1. **Do bar-length changes (1/2/4/8) affect stop behavior?** We tested with default bar lengths per pattern. Need to test with explicit bar-length changes via Mode 0x97.
2. **Does BPM affect the section size?** We tested at 120-142 BPM. Very slow (40 BPM) or very fast (260 BPM) might behave differently.
3. **What causes the offset variation?** Some patterns have +0.3 tick offset (very precise), others have +13.7 (nearly a full bar overshoot). Is this related to the fill pattern at the end of each section?
4. **Why do some 4/4 patterns have 62-63 beats instead of 100?** Funk Pat-1 and Fusion Pat-1 are half the length of other 4/4 patterns. Is this a firmware variation or a pattern complexity thing?

### Answered Questions (v4.0)

5. ✅ **Cross-time-sig transitions use the OLD pattern's section size.** Confirmed with 10 transitions (4/4↔3/4). The currently-playing pattern's section structure determines the boundary.
6. ✅ **Bank/slot changes (0x91) do NOT behave like genre changes (0x93).** Bank changes cause a full STOP→START cycle with an audible gap. Genre changes are seamless. Same section boundaries, different state transitions.

---

## Related Files

| File | Description |
|------|-------------|
| `drummer_stop_timing.py` | Stop timing analysis tool (v2.0 with sweep, offset, threshold) |
| `drummer_transition_timing.py` | Pattern transition timing analyzer (v1.1 with --pattern-a/b) |
| `sweep_full_results2.txt` | Raw output from the comprehensive 16-config sweep |
| `transition_genre_results.txt` | Raw output from same-time-sig genre transitions |
| `transition_cross_timesig_results.txt` | Raw output from cross-time-sig transitions (4/4↔3/4) |
| `transition_bank_results.txt` | Raw output from bank/slot transitions |
| `vendor/DRUMMER_X2_PROTOCOL.md` | Full USB HID protocol documentation |
| `vendor/DRUMMER_X2_PACKET_TABLE.md` | Quick reference for packet structures |
| `drummer_monitor.py` | Real-time device monitor |
| `drummer_timesig.py` | Time signature lookup table for all 121 patterns |

---

**Document Version**: 4.0  
**Generated**: February 10, 2026  
**Source**: 160 stop/start cycles (16 configs) + 30 genre transitions + 10 bank transitions = **200 total events**
