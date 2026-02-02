# MOOER DRUMMER X2 - USB HID Protocol Documentation

**Version**: 1.3  
**Date**: February 2, 2026  
**Status**: Reverse-engineered protocol (unofficial) - Complete slot grid in Type 0x69!

---

## Table of Contents

1. [Device Information](#device-information)
2. [Overview](#overview)
3. [Packet Structure](#packet-structure)
4. [Packet Types](#packet-types)
5. [Known State Values](#known-state-values)
6. [BPM Encoding](#bpm-encoding)
7. [Bar Length Encoding](#bar-length-encoding)
8. [CRC-16 Checksum Algorithm](#crc-16-checksum-algorithm) ← **NEW in v0.8**
9. [Unknown Fields](#unknown-fields)
10. [Capture Examples](#capture-examples)
11. [Tools](#tools)

---

## Device Information

### USB Identifiers
- **Vendor ID**: `0x0483` (STMicroelectronics)
- **Product ID**: `0x5703`
- **Device Class**: HID (Human Interface Device)
- **Interface**: Custom HID protocol (NOT standard MIDI)

### Linux Device
- **Device Node**: `/dev/hidrawN` (typically `/dev/hidraw7`)
- **Access**: Requires read permission (root or udev rule)
- **Udev Rule**: See `99-drummer-x2.rules` for non-root access

### Hardware Specifications
- **BPM Range**: 40-260 BPM (per manual)
- **Genres**: 11 (Pop, Funk, Blues, Rock, Metal, Jazz, Fusion, Punk, Latin, Country, Reggae)
- **Patterns per Genre**: 11 (total 121 unique drum patterns)
- **Time Signatures**: 4/4, 3/4, 6/8, 7/8, 2/4, 2/8, 4/8 (pattern-dependent)

---

## Overview

The DRUMMER X2 communicates via USB HID using 64-byte packets. The device sends packets in **bursts** rather than continuously:

- **Burst Pattern**: ~16 packets sent together
- **Burst Interval**: ~160ms between bursts
- **Packet Size**: 64 bytes (fixed)
- **Endianness**: Little-endian (assumed, typical for STM32)

### Communication Pattern

```
Host → Device:  Connect request (Type 0x01) to initialize communication
Device → Host:  Device info response (Type 0x31) + state dump
Host → Device:  State request (Type 0x02) to query full state
Device → Host:  Continuous status packets (Type 0x02, 0x03) every ~160ms
```

The device supports **bidirectional communication**:
- **Host → Device**: Request packets to query state or send commands
- **Device → Host**: Response packets with device info, status, and settings

All packets use the same **magic header** (`0xAA 0x55`) and **type byte** format.

---

## Packet Structure

All packets follow this general structure:

```
┌─────┬─────┬──────┬──────┬───────┬───────┬────────────┬─────────────┐
│ Byte│ Byte│ Byte │ Byte │ Byte  │ Byte  │ Bytes      │ Bytes       │
│ 0-1 │  2  │  3   │  4   │   5   │  6-9  │  10-63     │             │
├─────┼─────┼──────┼──────┼───────┼───────┼────────────┼─────────────┤
│Magic│Type │Resv'd│State │ Data  │CRC/   │ Config     │ Description │
│     │     │      │      │       │Timing │ Data       │             │
└─────┴─────┴──────┴──────┴───────┴───────┴────────────┴─────────────┘
```

### Byte-by-Byte Breakdown

| Byte(s) | Field Name     | Description                                    | Values                    |
|---------|----------------|------------------------------------------------|---------------------------|
| 0       | Magic Byte 1   | Packet header magic (constant)                 | `0xAA` (170)              |
| 1       | Magic Byte 2   | Packet header magic (constant)                 | `0x55` (85)               |
| 2       | Packet Type    | Identifies packet purpose                      | `0x02`, `0x03`, others?   |
| 3       | Reserved       | Always zero (observed)                         | `0x00`                    |
| 4       | State Byte     | Device state or mode indicator                 | See [State Values](#known-state-values) |
| 5       | Data Byte      | Type-dependent data (BPM, frame counter, etc.) | Variable                  |
| 6-9     | CRC/Timing     | Checksum or timing data (changes each packet)  | Variable                  |
| 10-63   | Config Data    | Configuration records (8-byte structures)      | Variable                  |

---

## Packet Types

### Request Packets (Host → Device)

#### Type `0x01` - Connect Request

**Purpose**: Initial connection request to query device information and trigger state dump

**Structure**:
```
Offset  0   1   2   3   4   5   6   7   ...  63
        ┌───┬───┬───┬───┬───┬───┬───┬───┬─────┬───┐
Bytes   │AA │55 │01 │00 │00 │C8 │CF │00 │ ... │00 │
        └───┴───┴───┴───┴───┴───┴───┴───┴─────┴───┘
Field   │ Magic │Typ│    Optional data    │Padding│
```

**Fields**:
- **Bytes 0-1**: Magic header `0xAA 0x55`
- **Byte 2**: Packet type `0x01`
- **Bytes 3-6**: Optional parameters (can be zeros)
- **Bytes 7-63**: Padding (zeros)

**Response**: Device responds with:
1. **Type 0x31** - Device Info (name, firmware version)
2. **Type 0x02** - Status packets (running state, beat position, time signature)

**Example Request**:
```hex
AA 55 01 00 00 C8 CF 00 00 00 00 00 00 00 00 00 ...  (64 bytes)
```

**Minimal Request** (also works):
```hex
AA 55 01 00 00 00 00 00 00 00 00 00 00 00 00 00 ...  (64 bytes)
```

---

#### Type `0x02` - State Request

**Purpose**: Request full device state dump (BPM, genre, pattern, bank, time signature)

**Structure**:
```
Offset  0   1   2   3   4   5   6   7   8   9   ...  63
        ┌───┬───┬───┬───┬───┬───┬───┬───┬───┬───┬─────┬───┐
Bytes   │AA │55 │02 │00 │90 │00 │0A │7C │00 │00 │ ... │00 │
        └───┴───┴───┴───┴───┴───┴───┴───┴───┴───┴─────┴───┘
Field   │ Magic │Typ│    Request parameters     │Padding│
```

**Fields**:
- **Bytes 0-1**: Magic header `0xAA 0x55`
- **Byte 2**: Packet type `0x02`
- **Byte 3**: Reserved (`0x00`)
- **Byte 4**: Mode byte (`0x90` observed)
- **Bytes 5-7**: Additional parameters
- **Bytes 8-63**: Padding (zeros)

**Response**: Device responds with multiple packets:
1. **Type 0x69** - Extended status (BPM info)
2. **Type 0x03 mode 0x91** - Bank number
3. **Type 0x03 mode 0x93** - Genre and pattern
4. **Type 0x03 mode 0x94** - Pattern confirmation
5. **Type 0x03 mode 0x96** - BPM value
6. **Type 0x03 mode 0x97** - Time signature update
7. **Type 0x02** - Status packets (continuous)

**Example Request**:
```hex
AA 55 02 00 90 00 0A 7C 00 00 00 00 00 00 00 00 ...  (64 bytes)
```

---

#### Type `0x03` - Settings Command

**Purpose**: Send settings changes to the device (bank/slot, genre/pattern, BPM)

**IMPORTANT**: This packet type requires a valid CRC-16/GENIBUS checksum! See [CRC-16 Checksum Algorithm](#crc-16-checksum-algorithm).

**Structure**:
```
Offset  0   1   2   3   4   5   6   7   8   ...  63
        ┌───┬───┬───┬───┬───┬───┬───┬───┬───┬─────┬───┐
Bytes   │AA │55 │03 │00 │MD │P1 │P2 │CH │CL │ ... │00 │
        └───┴───┴───┴───┴───┴───┴───┴───┴───┴─────┴───┘
Field   │ Magic │Typ│Res│Mod│Params │ CRC │ Padding │
```

**Fields**:
- **Bytes 0-1**: Magic header `0xAA 0x55`
- **Byte 2**: Packet type `0x03`
- **Byte 3**: Reserved (`0x00`)
- **Byte 4**: Mode byte (command type)
- **Bytes 5-6**: Parameters (varies by mode)
- **Bytes 7-8**: CRC-16 checksum (big-endian)
- **Bytes 9-63**: Padding (zeros)

**Mode Bytes**:

| Mode | Command | Param1 | Param2 |
|------|---------|--------|--------|
| `0x91` | Bank/Slot Change | Bank (0-6) | Slot (0-6) |
| `0x93` | Genre/Pattern Change | Genre (0-10) | Pattern (0-10) |
| `0x96` | BPM Change | BPM (40-260) | 0x00 |

**CRC Calculation**:
```
CRC input = [0x03, 0x00, mode, param1, param2]
CRC = CRC-16/GENIBUS(input)
```

**Example - Change to Bank 2, Slot 1**:
```
CRC input: 03 00 91 01 00
CRC result: 6D 15
Full packet: AA 55 03 00 91 01 00 6D 15 00 00 ... (64 bytes)
```

**Example - Change to Genre 2 (Blues), Pattern 5**:
```
CRC input: 03 00 93 02 04
CRC result: 16 A2
Full packet: AA 55 03 00 93 02 04 16 A2 00 00 ... (64 bytes)
```

---

### Response Packets (Device → Host)

#### Type `0x31` - Device Info Response

**Purpose**: Returns device identification and firmware version

**Structure**:
```
Offset  0   1   2   3   4   5        21  22       30  ...
        ┌───┬───┬───┬───┬───┬────────┬───┬────────┬───────┐
Bytes   │AA │55 │31 │00 │00 │ name   │00 │version │ ...   │
        └───┴───┴───┴───┴───┴────────┴───┴────────┴───────┘
Field   │ Magic │Typ│Res│Res│ ASCII  │NUL│ ASCII  │Config │
```

**Fields**:
- **Bytes 0-1**: Magic header `0xAA 0x55`
- **Byte 2**: Packet type `0x31`
- **Bytes 3-4**: Reserved (`0x00 0x00`)
- **Bytes 5-20**: Device name (ASCII, null-terminated): `"drummer x2"`
- **Bytes 21+**: Firmware version string: `"V1.2.1"` (at offset ~37)

**Example Response**:
```hex
AA 55 31 00 00 64 72 75 6D 6D 65 72 20 78 32 00 ...
                d  r  u  m  m  e  r     x  2  NUL
```

**Parsed Values**:
- Device name: `"drummer x2"`
- Firmware: `"V1.2.1"`

---

#### Type `0x69` - Extended Status Response (COMPLETE SLOT GRID!)

**Purpose**: Extended status information containing **the complete 77-slot grid data**. Sent in response to Type 0x02 state request.

**MAJOR DISCOVERY (v1.3)**: This packet contains **ALL 77 slot assignments** (11 banks × 7 slots) in one response! Each slot's genre, pattern, tempo, time signature, and bar length are included.

**This eliminates the need for individual slot enumeration!** The entire grid loads instantly on connection.

**Header Structure**:
```
Offset  0   1   2   3   4   5   6+
        ┌───┬───┬───┬───┬───┬───┬────────────────────
Bytes   │AA │55 │69 │02 │98 │78 │ Slot Data (77 × 8 bytes)
        └───┴───┴───┴───┴───┴───┴────────────────────
Field   │ Magic │Typ│Sub│Mod│BPM│ 77 × 8-byte slot records
```

**Header Fields**:
- **Bytes 0-1**: Magic header `0xAA 0x55`
- **Byte 2**: Packet type `0x69`
- **Byte 3**: Subtype (`0x02` observed)
- **Byte 4**: Mode byte (`0x98` observed)
- **Byte 5**: Global BPM value (e.g., `0x78` = 120 BPM)
- **Bytes 6+**: 77 slot records (8 bytes each = 616 bytes total)

**Slot Record Structure** (8 bytes each):
```
Offset  0   1   2   3   4   5   6   7
        ┌───┬───┬───┬───┬───┬───┬───┬───┐
Bytes   │00 │BAR│00 │GNR│PTN│TSN│TSD│TMP│
        └───┴───┴───┴───┴───┴───┴───┴───┘
```

| Byte | Field | Description | Values |
|------|-------|-------------|--------|
| 0 | Reserved | Always 0x00 | `0x00` |
| 1 | Bar Code | Bar length encoding | `0x01`=2bar, `0x02`=1bar, `0x04`=4bar, `0x08`=8bar |
| 2 | Reserved | Always 0x00 | `0x00` |
| 3 | Genre | Genre index | `0x00`-`0x0A` (0-10, maps to genre names) |
| 4 | Pattern | Pattern index | `0x00`-`0x0A` (0-10, patterns 1-11) |
| 5 | TimeSig Num | Time signature numerator | `3`, `4`, `6`, `7` |
| 6 | TimeSig Denom | Time signature denominator | `4`, `8` |
| 7 | Tempo | Slot tempo (BPM) | 40-260 |

**Slot Index Mapping (BANK-MAJOR ORDER)**:
```
Record Index = (Bank × 7) + Slot    (0-indexed)

Records  0- 6: Bank  1, Slots 1-7
Records  7-13: Bank  2, Slots 1-7
Records 14-20: Bank  3, Slots 1-7
Records 21-27: Bank  4, Slots 1-7
Records 28-34: Bank  5, Slots 1-7
Records 35-41: Bank  6, Slots 1-7
Records 42-48: Bank  7, Slots 1-7
Records 49-55: Bank  8, Slots 1-7
Records 56-62: Bank  9, Slots 1-7
Records 63-69: Bank 10, Slots 1-7
Records 70-76: Bank 11, Slots 1-7
```

**Bar Code Mapping** (confirmed):
- `0x01` = 2 bars
- `0x02` = 1 bar
- `0x04` = 4 bars
- `0x08` = 8 bars

**Example Response** (showing first slot = Bank 1, Slot 1):
```hex
AA 55 69 02 98 78  00 08 00 09 05 04 04 6E ...
      ^^ ^^ ^^ ^^  ^^^^^^^^^^^^^^^^^^^^^^
      |  |  |  |   First slot record: bar=8bar, genre=9 (Country), pattern=6, 
      |  |  |  |                      timesig=4/4, tempo=110
      |  |  |  Global BPM=120
      |  |  Mode=0x98
      |  Subtype=0x02
      Type=0x69
```

**Verified Example** (Bank 2, Slot 4 = Record index 10):
- From capture: Bank 2, Slot 4 contains Funk (genre=1), Pattern 9 (idx=8)
- Record 10: `00 04 00 01 08 04 04 6E` → Funk Pat-9, 4/4, 110 BPM ✓

**Implementation (TypeScript)**:
```typescript
function parseSlotGrid(data: Uint8Array): SlotInfo[][] {
  const barCodes: Record<number, number> = {0x01: 2, 0x02: 1, 0x04: 4, 0x08: 8};
  const grid: SlotInfo[][] = [];
  
  // Start after 6-byte header
  for (let bank = 0; bank < 11; bank++) {
    const slots: SlotInfo[] = [];
    for (let slot = 0; slot < 7; slot++) {
      const idx = 6 + (bank * 7 + slot) * 8;
      const rec = data.slice(idx, idx + 8);
      
      slots.push({
        barLength: barCodes[rec[1]] ?? 4,
        genreNum: rec[3],
        patternNum: rec[4],
        timeSig: `${rec[5]}/${rec[6]}`,
        tempo: rec[7],
      });
    }
    grid.push(slots);
  }
  return grid;
}
```

**Key Benefits**:
1. **Instant grid loading** - No more 8-second enumeration delay
2. **Single packet** - All 77 slots in one response
3. **Complete data** - Each slot has genre, pattern, tempo, time sig, bar length
4. **No position change** - Device doesn't need to switch slots to read grid

---

### Type `0x02` - Status Packet

**Purpose**: Reports device running state, frame counter, and time signature

**Structure**:
```
Offset  0   1   2   3   4   5   6   7   8   9   10...
        ┌───┬───┬───┬───┬───┬───┬───┬───┬───┬───┬─────
Bytes   │AA │55 │02 │00 │ST │FR │??│??│TS│??│ Config
        └───┴───┴───┴───┴───┴───┴───┴───┴───┴───┴─────
Field   │ Magic │Typ│Res│Sta│Frm│  CRC  │TS│??│
```

**Fields**:
- **Byte 4 (State)**: `0x95` = RUNNING, `0x92` = STOPPED
- **Byte 5 (Beat Position)**: Beat position counter (0-255), increments during playback, wraps based on pattern length
- **Bytes 6-7**: CRC or timing data (varies per packet)
- **Byte 8 (Time Sig / Bar Length)**: **COMPOUND VALUE** - Contains both time signature and bar length information:
  - **Full byte**: Used for time signature lookup (see [Time Signature](#time-signature))
  - **Upper 2 bits**: Encode bar length (see [Bar Length Encoding](#bar-length-encoding))
- **Byte 9**: Additional timing/CRC data
- **Bytes 10+**: Configuration data (see [Config Data](#config-data-structure))

**Beat Position Details**:
- Increments continuously during playback (updates every packet, ~10-20Hz)
- Maximum value depends on pattern length and time signature
  - 4/4 patterns typically max at ~48 (0x30)
  - Other time signatures have different maximums
- Wraps back to small value at end of pattern
- Can be used to calculate playback progress: `progress = (beat_pos / max_beat_pos) * 100%`
- Enables real-time progress bar display in monitoring tools

**Time Signature / Bar Length Encoding (Byte 8)**:
- **COMPOUND VALUE**: This byte encodes both time signature and bar length
- **Full byte** is used for time signature lookup:
  - `0x40` (64) = 4/4 time
  - `0x2d` (45) = 3/4 time
  - `0x30` (48) = 6/8 time (estimated)
  - `0x38` (56) = 7/8 time (estimated)
  - `0x24` (36) = 2/4 time (estimated)
- **Upper 2 bits** encode bar length (see [Bar Length Encoding](#bar-length-encoding))

**Observed State Transitions**:
```
STOPPED (0x95) → START pressed → RUNNING (0x92)
RUNNING (0x92) → STOP pressed  → STOPPED (0x95)
```

**Frame Counter Behavior**:
- Increments by 1 each packet burst while RUNNING
- Wraps at 255 (rolls over to 0)
- **Resets to 0** when START is pressed
- **Freezes** at current value when STOPPED

**Example Packet** (RUNNING state):
```hex
AA 55 02 00 95 1A F5 89 40 09 05 04 04 6E 00 04 00 00 00 04 ...
         ^^    ^^ ^^    ^^
         Type  |  |     Time signature=4/4 (0x40)
               |  Beat position=0x1A (26)
               State=RUNNING (0x95)
```

---

### Type `0x03` - Settings Packet

**Purpose**: Reports all setting changes (BPM, genre, pattern, time signature)

**Structure**:
```
Offset  0   1   2   3   4   5   6   7   8   9   10...
        ┌───┬───┬───┬───┬───┬───┬───┬───┬───┬───┬─────
Bytes   │AA │55 │03 │00 │MD │DT1│DT2│??│??│??│ Config
        └───┴───┴───┴───┴───┴───┴───┴───┴───┴───┴─────
Field   │ Magic │Typ│Res│Mod│Data  │ CRC/Timing │
```

**Fields**:
- **Byte 4 (Mode)**: Setting type indicator
  - `0x91` = Bank change (byte 5 = bank 1-11)
  - `0x93` = Genre/Pattern change (byte 5 = genre, byte 6 = pattern)
  - `0x94` = Pattern confirmation (follows 0x93)
  - `0x96` = BPM change (byte 5 = BPM value)
  - `0x97` = Time signature update (byte 5 = time sig code)
- **Byte 5**: Primary data (varies by mode)
- **Byte 6**: Secondary data (pattern number for mode 0x93)
- **Bytes 7-9**: CRC or checksum
- **Bytes 10+**: Configuration data

**When This Packet Is Sent**:
- When TEMPO knob is turned (mode 0x96)
- When GENRE knob is turned (mode 0x93)
- When PATTERN knob is turned (mode 0x93)
- When BANK button is pressed (mode 0x91)
- After settings change (mode 0x94, 0x97)

**Example Packets**:

*BPM Change (120 BPM)*:
```hex
AA 55 03 00 96 78 00 5A 44 06 09 03 04 6E 00 04 00 00 00 04 ...
         ^^    ^^ ^^
         Type  |  BPM=120 (0x78)
               Mode=BPM_CHANGE
```

*Genre/Pattern Change (Rock, Pattern 5)*:
```hex
AA 55 03 00 93 02 05 26 C1 09 05 04 04 6E 00 04 00 00 00 04 ...
         ^^    ^^ ^^
         Type  |  Pattern=5
               |
               Genre=2 (Rock)
```

---

## Known State Values

### Byte 4 (State/Mode Byte)

| Value  | Name                | Observed In      | Description                              |
|--------|---------------------|------------------|------------------------------------------|
| `0x90` | STATE_REQUEST       | Type 0x02 (req)  | State request mode byte                  |
| `0x91` | BANK_CHANGE         | Type 0x03        | Bank selection changed                   |
| `0x92` | STOPPED             | Type 0x02        | Pattern is stopped                       |
| `0x93` | GENRE_PATTERN       | Type 0x03        | Genre or pattern changed                 |
| `0x94` | PATTERN_CONFIRM     | Type 0x03        | Pattern change confirmation              |
| `0x95` | RUNNING             | Type 0x02        | Pattern is playing                       |
| `0x96` | BPM_CHANGE          | Type 0x03        | Tempo/BPM changed                        |
| `0x97` | TIMESIG_UPDATE      | Type 0x03        | Time signature updated                   |
| `0x98` | EXTENDED_STATUS     | Type 0x69        | Extended status mode byte                |
| `0x9a` | TEMPO_MODE          | Type 0x02        | Tempo mode GET/SET (byte 5: 0=Global, 1=Parts) - same packet for read and write! |

**Note**: Type 0x03 packets often come in sequences (e.g., 0x93 → 0x94 → 0x97 when changing genre).

---

## BPM Encoding

### Range and Encoding

The BPM value is encoded as a **16-bit little-endian** integer in the protocol:

- **Byte 5**: BPM low byte (bits 0-7)
- **Byte 6**: BPM high byte (bits 8-15)
- **Formula**: `BPM = byte5 + (byte6 * 256)`

**BPM Range:**
- **Official (per manual)**: 40-260 BPM
- **MOOER Studio app**: 40-260 BPM
- **Actual device capability**: **10-360+ BPM** (tested and working!)

The device accepts BPM values far beyond what the official MOOER Studio application allows. This extended range is not documented in the manual but works reliably via USB HID commands.

### Encoding Details

| BPM Value | Byte 5 (Low) | Byte 6 (High) | Hex Encoding | Notes           |
|-----------|--------------|---------------|--------------|-----------------|
| 10        | `0x0A` (10)  | `0x00` (0)    | `0A 00`      | Extended min (tested) |
| 40        | `0x28` (40)  | `0x00` (0)    | `28 00`      | Official minimum |
| 120       | `0x78` (120) | `0x00` (0)    | `78 00`      | Common tempo    |
| 200       | `0xC8` (200) | `0x00` (0)    | `C8 00`      | Fast tempo      |
| 255       | `0xFF` (255) | `0x00` (0)    | `FF 00`      | Last single-byte value |
| 256       | `0x00` (0)   | `0x01` (1)    | `00 01`      | First 16-bit value |
| 260       | `0x04` (4)   | `0x01` (1)    | `04 01`      | Official maximum |
| 360       | `0x68` (104) | `0x01` (1)    | `68 01`      | Extended max (tested) |

### Decoding Algorithm

```python
def decode_bpm(byte5, byte6):
    """
    Decode BPM from 16-bit little-endian encoding
    
    Args:
        byte5: Low byte of BPM (packet byte 5)
        byte6: High byte of BPM (packet byte 6)
    
    Returns:
        BPM value
    """
    return byte5 + (byte6 * 256)
```

### Encoding Algorithm (for sending commands)

```python
def encode_bpm(bpm):
    """
    Encode BPM as 16-bit little-endian for sending to device
    
    Args:
        bpm: BPM value (10-360+ works, official 40-260)
    
    Returns:
        Tuple of (low_byte, high_byte)
    """
    # Extended range works! Official app limits to 40-260
    clamped = max(10, min(360, bpm))
    return (clamped & 0xFF, (clamped >> 8) & 0xFF)
```

### TypeScript Implementation

```typescript
// Encode BPM for sending
const bpmLo = bpm & 0xFF;
const bpmHi = (bpm >> 8) & 0xFF;
// CRC data: [0x03, 0x00, 0x96, bpmLo, bpmHi]

// Decode BPM from received packet
const bpm = packet[5] + (packet[6] * 256);
```

### CRC Calculation for BPM Commands

BPM change packets require CRC-16/GENIBUS checksum calculated over: `[0x03, 0x00, 0x96, bpm_lo, bpm_hi]`

**Example - BPM 260:**
```
BPM: 260 = 0x104
Low byte: 0x04
High byte: 0x01
CRC input: 03 00 96 04 01
CRC result: 07 51
Full packet: AA 55 03 00 96 04 01 07 51 00 00 ... (64 bytes)
```

### Historical Note

Previous documentation incorrectly described BPM as single-byte with wrap-around. Analysis of MOOER Studio USB captures (February 2026) confirmed the 16-bit little-endian encoding.

---

## Bar Length Encoding

### Overview

The **bar length** (number of bars in the pattern loop) is encoded in the **upper 2 bits** of **byte 8** in Type 0x02 (STATUS) packets. This is the same byte that encodes time signature information, making it a **compound value**.

### Encoding Details

| Upper 2 Bits | Binary | Bar Length | Pattern Loop |
|--------------|--------|------------|--------------|
| `00`         | `00xx xxxx` | 8 bars     | 8-bar loop   |
| `01`         | `01xx xxxx` | 4 bars     | 4-bar loop   |
| `10`         | `10xx xxxx` | 1 bar      | 1-bar loop   |
| `11`         | `11xx xxxx` | 2 bars     | 2-bar loop   |

### Decoding Algorithm

To extract bar length from byte 8:

```python
def decode_bar_length(byte8):
    """
    Extract bar length from byte 8 (upper 2 bits)
    
    Args:
        byte8: Byte 8 from STATUS packet (0x02)
    
    Returns:
        Bar length: 1, 2, 4, or 8
    """
    upper_bits = (byte8 >> 6) & 0x03  # Extract upper 2 bits
    
    bar_map = {
        0b00: 8,  # 0 → 8 bars
        0b01: 4,  # 1 → 4 bars
        0b10: 1,  # 2 → 1 bar
        0b11: 2,  # 3 → 2 bars
    }
    
    return bar_map.get(upper_bits, 0)
```

### Examples

**Example 1: 4/4 time, 4-bar pattern**
```hex
AA 55 02 00 95 1A F5 89 40 09 ...
                      ^^
                      Byte 8 = 0x40 (64 decimal, 0b01000000)
                      Upper 2 bits = 01 → 4 bars
                      Full byte = 0x40 → 4/4 time
```

**Example 2: 4/4 time, 8-bar pattern**
```hex
AA 55 02 00 95 1A F5 89 00 09 ...
                      ^^
                      Byte 8 = 0x00 (0 decimal, 0b00000000)
                      Upper 2 bits = 00 → 8 bars
                      Full byte = 0x00 → 4/4 time (special case)
```

**Example 3: 3/4 time, 1-bar pattern**
```hex
AA 55 02 00 92 01 7C 3F AD 09 ...
                      ^^
                      Byte 8 = 0xAD (173 decimal, 0b10101101)
                      Upper 2 bits = 10 → 1 bar
                      Full byte = 0xAD → 3/4 time
```

### Compound Encoding Details

**Important**: Byte 8 serves **dual purpose**:

1. **Time Signature**: The full byte value is used for time signature lookup
2. **Bar Length**: Only the upper 2 bits encode bar length

This means:
- Lower 6 bits contribute to time signature encoding (exact mapping TBD)
- Upper 2 bits override to specify bar length
- Same time signature can have different bar lengths (e.g., 4/4 in 1-bar, 2-bar, 4-bar, or 8-bar loops)

### Pattern Dependency

**Key observation**: Bar length is **pattern-dependent**:
- Each pattern has a fixed bar length (not separately changeable)
- Changing patterns may change bar length
- Bar length cannot be set independently of pattern selection
- Different patterns with the same time signature can have different bar lengths

### Further Investigation Needed

- **Lower 6 bits**: Exact encoding for time signature lookup is not fully understood
- Some time signature values may have special encodings when combined with different bar lengths
- Comprehensive mapping of all 121 patterns to their bar lengths would be valuable

---

## CRC-16 Checksum Algorithm

### SOLVED: CRC-16/GENIBUS

The checksum for Type 0x03 (Settings) command packets has been reverse-engineered.

**Algorithm**: CRC-16/GENIBUS (also known as CRC-16/EPC, CRC-16/I-CODE, CRC-16/DARC)

| Parameter | Value |
|-----------|-------|
| Polynomial | `0x1021` |
| Initial Value | `0x0000` |
| XOR Output | `0xFFFF` |
| Reflect Input | No |
| Reflect Output | No |

### Data to CRC

The CRC is calculated over bytes starting from the **packet type** (byte 2), NOT including the magic header:

```
CRC input: [0x03, 0x00, mode, param1, param2, ...]
```

For a bank/slot change command:
- CRC input: `[0x03, 0x00, 0x91, bank, slot]`

### Implementation

**Python**:
```python
def crc16_genibus(data):
    """CRC-16/GENIBUS: poly=0x1021, init=0x0000, xor_out=0xFFFF"""
    crc = 0x0000
    for byte in data:
        crc ^= byte << 8
        for _ in range(8):
            if crc & 0x8000:
                crc = ((crc << 1) ^ 0x1021) & 0xFFFF
            else:
                crc = (crc << 1) & 0xFFFF
    return crc ^ 0xFFFF

# Example: Bank 2, Slot 1 (indices 1, 0)
crc_data = [0x03, 0x00, 0x91, 0x01, 0x00]
crc = crc16_genibus(crc_data)  # Returns 0x6D15
crc_hi = (crc >> 8) & 0xFF     # 0x6D
crc_lo = crc & 0xFF            # 0x15
```

**TypeScript/JavaScript**:
```typescript
function calculateCRC16(data: number[]): number {
  let crc = 0x0000;
  for (const byte of data) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) {
      if (crc & 0x8000) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc ^ 0xffff;
}
```

### Packet Structure with CRC

Type 0x03 command packets require the CRC appended after the parameters:

```
Full packet: AA 55 03 00 <mode> <param1> <param2> <crc_hi> <crc_lo> 00 00 ... (pad to 64 bytes)
```

**Examples** (verified working):

| Command | Mode | Params | CRC Input | CRC | Full Packet |
|---------|------|--------|-----------|-----|-------------|
| Bank 1, Slot 1 | 0x91 | 00 00 | 03 00 91 00 00 | 5E 24 | AA 55 03 00 91 00 00 5E 24 |
| Bank 1, Slot 2 | 0x91 | 00 01 | 03 00 91 00 01 | 4E 05 | AA 55 03 00 91 00 01 4E 05 |
| Bank 2, Slot 1 | 0x91 | 01 00 | 03 00 91 01 00 | 6D 15 | AA 55 03 00 91 01 00 6D 15 |
| Bank 3, Slot 1 | 0x91 | 02 00 | 03 00 91 02 00 | 38 46 | AA 55 03 00 91 02 00 38 46 |
| Genre 2, Pattern 1 | 0x93 | 02 00 | 03 00 93 02 00 | 56 26 | AA 55 03 00 93 02 00 56 26 |
| Genre 2, Pattern 2 | 0x93 | 02 01 | 03 00 93 02 01 | 46 07 | AA 55 03 00 93 02 01 46 07 |

### Important Notes

1. **CRC is REQUIRED** for Type 0x03 commands - packets without valid CRC are silently ignored by the device
2. **CRC bytes are big-endian** - high byte first, then low byte
3. **Type 0x02 packets** (State Request, Play/Stop) use different/static bytes - CRC algorithm may differ or not be validated
4. The magic header `AA 55` is NOT included in the CRC calculation

---

## Unknown Fields

The following fields are **not yet fully understood** and require further analysis:

### Bytes 8-9 in Response Packets

**Observations**:
- These bytes change with every response packet from the device
- May contain timing/timestamp information
- Not critical for command functionality

---

### Bytes 10-63 (Config Data)

**Observations**:
- Contains repeating 8-byte structures
- Pattern: `[index] [subindex] [param] [param] [value] [flags] [flags] [flags]`
- Many records have value `0x6E` (110 decimal) or `0x64` (100 decimal)

**Example Pattern**:
```hex
09 03 04 6E 00 04 00 00  ← Record 1
00 04 04 6E 00 08 00 07  ← Record 2
09 03 04 6E 00 04 00 07  ← Record 3
```

**Hypothesis**: These could encode:
- Genre and pattern selection
- Time signature information
- Effect settings (reverb, etc.)
- Drum kit selection
- Individual drum voice parameters

**Further Investigation Needed**:
- Capture while changing GENRE knob → identify genre byte
- Capture while changing PATTERN knob → identify pattern byte
- Compare packets from different time signatures (4/4 vs 3/4 vs 6/8)
- Look for bytes that increment with beat position

---

### Beat Position / Bar Counter

**Not Yet Identified**

**What to Look For**:
- Byte that increments periodically while pattern is running
- Resets every N beats (where N = beats per bar)
- Likely in the first 10 bytes or in config data section

**Hypotheses**:
1. **Byte 9**: Appears to change frequently, could be beat counter
2. **Frame counter (byte 5)**: Might correlate with beat position
3. **Config data**: Could contain beat/bar info in one of the 8-byte records

**Further Investigation Needed**:
- Capture long running pattern (several bars)
- Analyze byte changes that repeat periodically
- Compare 4/4 pattern (resets every 4 beats) vs 3/4 (resets every 3 beats)

---

### Genre Selection

**IDENTIFIED**: Byte 5 of Type 0x03 packets with mode 0x93

**Encoding**:
- Value range: 0-10 (stored as 0x00-0x0A, representing 11 genres)
- Location: Packet type 0x03, byte 4 = 0x93, **byte 5 = genre**

**Genre Mapping** (device order):
```
0x00 (0)  → Pop
0x01 (1)  → Funk
0x02 (2)  → Blues
0x03 (3)  → Rock
0x04 (4)  → Metal
0x05 (5)  → Jazz
0x06 (6)  → Fusion
0x07 (7)  → Punk
0x08 (8)  → Latin
0x09 (9)  → Country
0x0A (10) → Reggae
```

**Example**: Genre change to Funk (0x01), Pattern 5 (0x04):
```hex
AA 55 03 00 93 01 04 26 C1 ...
            ^^ ^^
            |  Pattern=0x04 (displays as Pattern 5)
            Genre=Funk (0x01)
```

---

### Pattern Selection

**IDENTIFIED**: Byte 6 of Type 0x03 packets with mode 0x93

**Encoding**:
- Value range: 0-10 (stored as 0x00-0x0A, representing Patterns 1-11)
- Location: Packet type 0x03, byte 4 = 0x93, byte 5 = genre, **byte 6 = pattern**

**Pattern Numbers** (0-indexed in protocol, display as 1-11):
```
0x00 (0)  → Pattern 1
0x01 (1)  → Pattern 2
0x02 (2)  → Pattern 3
0x03 (3)  → Pattern 4
0x04 (4)  → Pattern 5
0x05 (5)  → Pattern 6
0x06 (6)  → Pattern 7
0x07 (7)  → Pattern 8
0x08 (8)  → Pattern 9
0x09 (9)  → Pattern 10
0x0A (10) → Pattern 11
```

**Example**: Pattern 5 (0x04) in Rock genre (0x01):
```hex
AA 55 03 00 93 01 04 26 C1 ...
            ^^ ^^
            |  Pattern=0x04 (displays as Pattern 5)
            Genre=Rock (0x01)
```

**Note**: Each pattern has a specific time signature (stored in pattern metadata, not changeable independently)

---

### Time Signature

**SOLUTION**: Use hardcoded lookup table based on genre + pattern combination.

The USB protocol byte 8 encoding cannot reliably identify time signatures (multiple time signatures share the same encoding). The only reliable method is to use the official lookup table from the DRUMMER X2 manual.

**Lookup Table** (from DRUMMER X2 Manual pages 22-27):

See `drummer_timesig.py` for the complete implementation.

| Genre | Patterns 1-8 | Pattern 9 | Pattern 10 | Pattern 11 |
|-------|--------------|-----------|------------|------------|
| **Pop** | 4/4 | 3/4 | 6/8 | 6/8 |
| **Funk** | 4/4 | 4/4 | 3/4 | 6/8 |
| **Blues** | 4/4 | 4/4 | 6/8 | 6/8 |
| **Rock** | 4/4 | 4/4 | 4/4 | 6/8 |
| **Metal** | 4/4 | 4/4 | 3/4 | 6/8 |
| **Jazz** | 4/4 | 4/4 | 4/4 | 2/4 |
| **Fusion** | 4/4 | 4/4 | 3/4 | 7/8 |
| **Punk** | 4/4 | 4/4 | 3/4 | 3/4 |
| **Latin** | 4/4 | 4/4 | 4/4 | 6/8 |
| **Country** | 4/4 | 4/4 | 3/4 | 6/8 |
| **Reggae** | 4/4 | 4/4 | 4/4 | 2/4 |

**Time Signatures Used**:
- **4/4**: Most patterns (99 of 121)
- **3/4**: Pop-9, Funk-10, Metal-10, Fusion-10, Punk-10, Punk-11, Country-10
- **6/8**: Pop-10, Pop-11, Funk-11, Blues-10, Blues-11, Rock-11, Metal-11, Latin-11, Country-11
- **7/8**: Fusion-11 (only one pattern!)
- **2/4**: Jazz-11, Reggae-11

**Usage**:
```python
from drummer_timesig import get_time_signature

# Get time signature for genre 6 (Fusion), pattern 10 (11th pattern, 0-indexed)
time_sig = get_time_signature(6, 10)  # Returns "7/8"
```

**Byte 8 Note**:
- The upper 2 bits of byte 8 still encode **bar length** (see [Bar Length Encoding](#bar-length-encoding))
- The lower 6 bits are NOT reliable for time signature identification
- Use the lookup table instead of parsing byte 8 for time signature

---

### Bank/Slot Selection

**CORRECTED (v1.0)**: Bank and slot are both in the same packet! Device has **11 banks**, not 7!

**Encoding**:
- Location: Packet type 0x03, mode byte = 0x91
- **Byte 5**: Bank number (0-10, representing Banks 1-11)
- **Byte 6**: Slot number (0-6, representing Slots 1-7)

**Packet Structure**:
```
AA 55 03 00 91 <bank> <slot> <crc_hi> <crc_lo> 00 00 ... (64 bytes)
```

**Bank Numbers** (0-indexed in protocol, display as 1-11):
```
0x00 (0)  → Bank 1
0x01 (1)  → Bank 2
0x02 (2)  → Bank 3
0x03 (3)  → Bank 4
0x04 (4)  → Bank 5
0x05 (5)  → Bank 6
0x06 (6)  → Bank 7
0x07 (7)  → Bank 8
0x08 (8)  → Bank 9
0x09 (9)  → Bank 10
0x0A (10) → Bank 11
```

**Slot Numbers** (0-indexed in protocol, display as 1-7):
```
0x00 (0)  → Slot 1
0x01 (1)  → Slot 2
0x02 (2)  → Slot 3
0x03 (3)  → Slot 4
0x04 (4)  → Slot 5
0x05 (5)  → Slot 6
0x06 (6)  → Slot 7
```

**Example**: Change to Bank 5, Slot 2:
```hex
AA 55 03 00 91 04 01 82 C1 00 00 ...
            ^^ ^^ ^^ ^^^^^
            |  |  |  CRC=0x82C1
            |  |  Slot=0x01 (displays as Slot 2)
            |  Bank=0x04 (displays as Bank 5)
            Mode=BANK_CHANGE (0x91)
```

**CRC Calculation**:
```python
# CRC input: [0x03, 0x00, 0x91, bank, slot]
crc = crc16_genibus([0x03, 0x00, 0x91, 0x04, 0x01])  # = 0x82C1
```

**Important Notes**:
- Device has exactly **11 banks** and **7 slots** (77 total presets)
- Bank indices 0x00-0x0A confirmed via Type 0x69 extended status packet analysis
- Both bank AND slot are sent in the same packet
- Each slot remembers its own genre/pattern selection
- When switching slots, the device recalls that slot's genre/pattern
- No explicit genre/pattern info is sent during slot switch (device just recalls stored values)

---

### Slot Change Modes (Immediate vs Graceful)

**IMPORTANT**: There is **NO protocol-level difference** between immediate and graceful slot changes!

Both modes use the exact same packet structure:
```
AA 55 03 00 91 <bank> <slot> <crc_hi> <crc_lo>
```

The difference between "immediate" and "graceful/wait" slot change is implemented at the **application level** by the MOOER Studio software:

| Mode | Behavior | Implementation |
|------|----------|----------------|
| **Immediate** | Slot changes instantly | Send packet immediately |
| **Graceful/Wait** | Slot changes at next bar boundary | Wait for bar end, then send packet |

**Implementation for Graceful Slot Change**:

1. Monitor beat position packets (Type 0x02, byte 5)
2. Detect bar boundary (beat position wraps from high to low)
3. Send bank/slot change packet at the boundary

```typescript
// Example: Wait for bar boundary, then change slot
async function changeSlotGraceful(bank: number, slot: number): Promise<void> {
  // Wait for beat position to wrap (bar boundary)
  await waitForBarBoundary();
  // Send the standard bank/slot change packet
  await sendBankSlotChange(bank, slot);
}
```

**Note**: The device does NOT support a "queue next slot" command. The timing must be handled by the host application.

---

### Tempo Mode (Global vs Parts)

**FULLY DECODED (v1.2)**: The device supports two tempo modes:

| Mode | Description |
|------|-------------|
| **Global** | Single BPM applies to all 77 slots |
| **Parts** | Each slot can have its own independent BPM |

#### Tempo Mode Packet Structure (CONFIRMED - Same for Status AND Command!)

**Type 0x02, Mode 0x9A** - Used for BOTH reading status AND setting the mode!

The device uses a "write-to-read" pattern where sending a status-format packet with a mode value actually SETS that value.

```
Offset  0   1   2   3   4   5   6   7   8+
        ┌───┬───┬───┬───┬───┬───┬───┬───┬────────────────
Bytes   │AA │55 │02 │00 │9A │MD │CH │CL │ Padding (zeros)
        └───┴───┴───┴───┴───┴───┴───┴───┴────────────────
Field   │ Magic │Typ│Res│Mod│TM │ CRC    │
```

**Fields**:
- **Bytes 0-1**: Magic header `0xAA 0x55`
- **Byte 2**: Packet type `0x02`
- **Byte 3**: Reserved `0x00`
- **Byte 4**: Mode byte `0x9A` (Tempo Mode)
- **Byte 5**: Tempo Mode value (`0x00` = Global, `0x01` = Parts)
- **Bytes 6-7**: CRC-16/GENIBUS checksum (big-endian)
- **Bytes 8-63**: Padding (zeros)

**Byte 5 (Tempo Mode)**:
| Value | Mode |
|-------|------|
| `0x00` | **Global** - Single BPM for all slots |
| `0x01` | **Parts** - Per-slot independent BPM |

#### CRC Calculation

CRC is calculated over bytes 2-5: `[0x02, 0x00, 0x9A, mode]`

| Mode | CRC Input | CRC Result | Full Packet (first 8 bytes) |
|------|-----------|------------|----------------------------|
| Global (0x00) | `02 00 9A 00` | `E5 B7` | `AA 55 02 00 9A 00 E5 B7` |
| Parts (0x01) | `02 00 9A 01` | `F5 96` | `AA 55 02 00 9A 01 F5 96` |

#### Example Packets

**Set/Status Global Mode**:
```hex
AA 55 02 00 9A 00 E5 B7 00 00 00 00 ... (64 bytes, padded with zeros)
            ^^ ^^ ^^^^^
            |  |  CRC = 0xE5B7
            |  Tempo Mode = Global (0x00)
            Mode byte = 0x9A
```

**Set/Status Parts Mode**:
```hex
AA 55 02 00 9A 01 F5 96 00 00 00 00 ... (64 bytes, padded with zeros)
            ^^ ^^ ^^^^^
            |  |  CRC = 0xF596
            |  Tempo Mode = Parts (0x01)
            Mode byte = 0x9A
```

#### Usage

**To SET tempo mode**: Send the packet with desired mode value. Device will respond with confirmation.

**To READ tempo mode**: Monitor incoming packets for Type 0x02, Mode 0x9A responses.

```python
# Python example - Set Parts mode
SET_PARTS_MODE = bytes([0xAA, 0x55, 0x02, 0x00, 0x9A, 0x01, 0xF5, 0x96])
packet = SET_PARTS_MODE + bytes(64 - len(SET_PARTS_MODE))  # Pad to 64 bytes
device.write(packet)

# Set Global mode
SET_GLOBAL_MODE = bytes([0xAA, 0x55, 0x02, 0x00, 0x9A, 0x00, 0xE5, 0xB7])
packet = SET_GLOBAL_MODE + bytes(64 - len(SET_GLOBAL_MODE))
device.write(packet)
```

```typescript
// TypeScript example - Set Parts mode
const SET_PARTS = new Uint8Array(64);
SET_PARTS.set([0xAA, 0x55, 0x02, 0x00, 0x9A, 0x01, 0xF5, 0x96]);
await device.sendReport(0, SET_PARTS);
```

**Implementation Note**: When in Parts mode, the device stores per-slot tempo in the Type 0x69 extended status packet (8 bytes per slot, byte 7 = tempo).

---

### Fill Active State

**Possibly Not Transmitted**

**Observation**: 
- FILL button (footswitch) triggers drum fill variation
- Left LED turns RED when fill is active
- **No packet changes observed when FILL is pressed**

**Hypothesis**:
- Fill may be processed entirely on-device
- Fill state may not be transmitted over USB
- Or: Fill state is encoded in an undiscovered bit flag

**Further Investigation Needed**:
- More careful capture while repeatedly pressing FILL
- Check bit-level changes in state byte or flags

---

## Config Data Structure

The config data section (bytes 10-63) contains **54 bytes** which appear to be organized as **8-byte records**.

### Record Structure Hypothesis

Each 8-byte record may follow this pattern:

```
Byte 0: Category/Section ID
Byte 1: Parameter ID within category
Byte 2-3: Parameter type or flags
Byte 4: Value byte 1
Byte 5: Value byte 2
Byte 6-7: Flags or padding
```

### Example Records

From captured data:
```hex
Offset 10: 09 03 04 6E 00 04 00 00
Offset 18: 00 04 04 6E 00 08 00 07
Offset 26: 09 03 04 6E 00 04 00 07
Offset 34: 03 04 04 6E 00 08 00 07
```

**Common Values Observed**:
- `0x6E` (110 decimal) appears very frequently in byte 3 of records
- `0x64` (100 decimal) also appears frequently
- Could be default values or parameter identifiers

**Further Investigation Needed**:
- Parse config section as array of 8-byte structs
- Track which records change when genre/pattern/time-sig changes
- Look for ASCII encoding (unlikely but possible)

---

## Capture Examples

### Example 1: START Event

**Before** (STOPPED):
```hex
AA 55 02 00 95 00 1E 17 FB 06 ...
            ^^ ^^
            |  Frame = 0
            STOPPED
```

**After** (RUNNING):
```hex
AA 55 02 00 92 00 3A 21 8C 12 ...
            ^^ ^^
            |  Frame = 0 (reset)
            RUNNING
```

**Observations**:
- State byte changes: `0x95` → `0x92`
- Frame counter resets to 0
- Bytes 6-9 (CRC/timing) change completely

---

### Example 2: BPM Change (120 → 127)

**Before** (120 BPM):
```hex
AA 55 03 00 96 78 00 5A 44 06 ...
               ^^
               120 (0x78)
```

**After** (127 BPM):
```hex
AA 55 03 00 96 7F 00 C3 D3 06 ...
               ^^
               127 (0x7F)
```

**Observations**:
- Value byte changes: `0x78` → `0x7F`
- CRC bytes (6-8) change: `00 5A 44` → `00 C3 D3`

---

### Example 3: BPM Wrap-Around (254 → 260)

**Before** (254 BPM):
```hex
AA 55 03 00 96 FE 00 XX XX XX ...
               ^^
               254 (0xFE)
```

**After** (260 BPM):
```hex
AA 55 03 00 96 04 00 XX XX XX ...
               ^^
               4 (0x04) → Should be decoded as 260
```

**Observations**:
- Value byte wraps: `0xFE` (254) → `0x04` (4)
- Large negative delta (-250) indicates wrap-around
- Corrected BPM: 4 + 256 = 260

---

## Tools

### `drummer_monitor.py`
**Purpose**: Real-time monitor displaying all device state information  
**Usage**: `sudo python3 drummer_monitor.py`  
**Features**:
- **Connect request on startup**: Sends Type 0x01 + Type 0x02 to get initial state
- **Device info display**: Shows device name and firmware version
- Play/Stop state (RUNNING/STOPPED)
- BPM with real-time updates and wrap-around handling
- Beat position with real-time progress bar
- Genre name (decoded from device codes)
- Pattern number (1-11)
- Time signature (4/4, 3/4, 6/8, etc.)
- Bar length (1, 2, 4, or 8 bars)
- Bank number (1-7)
- Clean, formatted display with box drawing characters


### `drummer_timesig.py`
**Purpose**: Time signature lookup table for all 121 patterns  
**Usage**: `from drummer_timesig import get_time_signature`  
**Features**:
- Complete mapping of all 11 genres x 11 patterns to time signatures
- Data extracted from DRUMMER X2 Manual (pages 22-27)
- Provides `get_time_signature(genre, pattern)` function
- Only reliable method to determine time signature (byte 8 encoding is ambiguous)

---

## Methodology

This protocol documentation was created through:

1. **USB Device Enumeration**: Identified VID/PID using `lsusb`
2. **Raw Capture**: Used Python to read `/dev/hidraw7` continuously
3. **Pattern Analysis**: Compared packets during different actions (start, stop, tempo change)
4. **Correlation**: Matched byte changes to physical actions on the device
5. **Validation**: Confirmed findings by reproducing behavior

---

## Future Work

### High Priority
- [x] Identify **genre selection** byte(s) - COMPLETE (byte 5, mode 0x93)
- [x] Identify **pattern selection** byte(s) - COMPLETE (byte 6, mode 0x93)
- [x] Identify **time signature** - COMPLETE (lookup table from manual, see `drummer_timesig.py`)
- [ ] Identify **beat position** within bar
- [ ] Document config data structure fully (bytes 10-63)

### Medium Priority
- [x] Reverse-engineer CRC/checksum algorithm - COMPLETE (CRC-16/GENIBUS, see [CRC-16 Checksum Algorithm](#crc-16-checksum-algorithm))
- [ ] Determine if fill state is transmitted
- [x] Test bi-directional communication (send commands to device) - COMPLETE
- [x] Document all 121 patterns with their time signatures - COMPLETE (see `drummer_timesig.py`)
- [ ] Verify all genre names and order match device exactly

### Low Priority
- [ ] Create MIDI bridge (convert DRUMMER X2 packets → MIDI clock)
- [ ] Create visualization tool showing real-time beat position
- [ ] Investigate audio over USB (if device supports it)
- [ ] Map config data section to understand 8-byte record structure

---

## Contributing

This is a reverse-engineering effort and likely incomplete. If you discover additional protocol details:

1. Capture raw packets with timestamps
2. Document exactly what action caused the packets
3. Identify byte-level changes compared to baseline
4. Add findings to this document with examples

---

## Legal Notice

This documentation is the result of independent reverse engineering for interoperability purposes. It is not affiliated with, endorsed by, or supported by MOOER Audio. The DRUMMER X2 is a trademark of MOOER Audio.

**Disclaimer**: Use this information at your own risk. Sending arbitrary commands to the device could potentially damage it. The author(s) are not responsible for any damage resulting from use of this information.

---

## Changelog

### v1.3 - 2026-02-02 (Current)
- **MAJOR DISCOVERY**: Type 0x69 contains the COMPLETE 77-slot grid!
  - All 77 slots (11 banks × 7 slots) in bank-major order
  - Each 8-byte record: bar length, genre, pattern, time sig, tempo
  - Record index = `(bank × 7) + slot` (0-indexed)
  - **No more enumeration needed!** Grid loads instantly on connect
- Removed obsolete "Slot Enumeration for Grid Population" section
- Updated Type 0x69 documentation with complete slot grid format
- Added TypeScript implementation example for parsing slot grid
- Web interface now loads all slots instantly instead of ~8 second enumeration

### v1.2 - 2026-02-02
- **MAJOR DISCOVERY**: Tempo Mode SET command fully decoded!
  - Uses **same packet format** as status: Type 0x02, Mode 0x9A
  - "Write-to-read" pattern: sending status packet WITH a value SETS that value
  - **Set Global**: `AA 55 02 00 9A 00 E5 B7` (CRC verified)
  - **Set Parts**: `AA 55 02 00 9A 01 F5 96` (CRC verified)
- Removed incorrect `TEMPO_MODE_CMD` (0x9C) reference - that mode byte is for something else
- Updated state values table: 0x9A now documented as bidirectional (GET/SET)
- Added complete Python and TypeScript code examples for tempo mode control
- Web interface tempo mode toggle button now functional!

### v1.1 - 2026-02-02
- **CONFIRMED**: Tempo Mode Status packet fully decoded!
  - Type 0x02, Mode 0x9A contains tempo mode in byte 5
  - Byte 5 = 0x00 → Global mode (single BPM for all slots)
  - Byte 5 = 0x01 → Parts mode (per-slot BPM)
- Added `TEMPO_MODE_STATUS` (0x9A) and `TEMPO_MODE_CMD` (0x9C) to state values table
- Updated Tempo Mode section with confirmed status packet structure and examples

### v1.0 - 2026-02-02
- **MAJOR DISCOVERY**: Device has **11 banks**, not 7!
  - Bank indices 0x00-0x0A confirmed in Type 0x69 packet analysis
  - Total slots: 11 banks × 7 slots = **77 presets**
- **NEW**: Documented Tempo Mode (Global vs Parts)
  - Type 0x01 packet with mode byte 0x9C
  - Global mode: single BPM for all slots
  - Parts mode: per-slot independent BPM
- **EXPANDED**: Type 0x69 Extended Status packet documentation
  - Contains full 77-slot grid data (616 bytes)
  - 8-byte records per slot with bar length, bank, time sig, tempo
  - Records are NOT in sequential order
- Created `REVERSE_ENGINEERING_NOTES.md` for ongoing analysis
- Updated bank/slot documentation with correct 11-bank count

### v0.9 - 2026-02-01
- **MAJOR DISCOVERY**: BPM is 16-bit little-endian, NOT single byte with wrap-around!
  - Byte 5 = BPM low byte, Byte 6 = BPM high byte
  - Formula: `BPM = byte5 + (byte6 * 256)`
- **EXTENDED BPM RANGE DISCOVERED**: Device accepts **10-360+ BPM**!
  - Official manual/app limits: 40-260 BPM
  - Actual tested working range: 10-360+ BPM
  - This extended range is NOT available in MOOER Studio app
- **CORRECTED**: Bank/Slot change packet structure
  - Byte 5 = Bank (0-6), Byte 6 = Slot (0-6)
  - Both sent in same packet (not separate as previously documented)
- **DOCUMENTED**: Slot change modes (immediate vs graceful)
  - No protocol-level difference - both use same packet
  - "Graceful" mode is application-level timing (wait for bar boundary)
- Updated BPM Encoding section with correct 16-bit encoding
- Added CRC examples for BPM change packets
- Removed obsolete wrap-around documentation

### v0.8 - 2026-02-01
- **MAJOR DISCOVERY**: Reverse-engineered CRC-16 checksum algorithm!
- **Algorithm**: CRC-16/GENIBUS (poly=0x1021, init=0x0000, xor_out=0xFFFF)
- CRC is calculated over: `[0x03, 0x00, mode, param1, param2, ...]`
- CRC bytes are appended as big-endian (high byte first)
- **CRITICAL**: Type 0x03 commands are IGNORED without valid CRC!
- Added complete CRC documentation with Python and TypeScript implementations
- Added verified examples for bank/slot and genre/pattern changes
- Created `drummer_bank_test.py` for testing bank/slot changes with CRC
- Updated `drummer_crc_crack.py` with CRC analysis tools
- Web interface now correctly changes banks/slots using CRC

### v0.7 - 2026-01-24
- **SOLUTION**: Implemented hardcoded time signature lookup table from manual
- Created `drummer_timesig.py` with complete 11x11 genre/pattern to time signature mapping
- Time signature is now derived from genre + pattern, NOT from byte 8
- Documented all 121 patterns with their time signatures (from manual pages 22-27)
- Corrected manual typos: Rock pattern 8 is 4/4 (not 4/8), Reggae pattern 11 is 2/4 (not 2/8)
- Removed unreliable byte 8 time signature decoding from monitor
- Added lookup table to protocol documentation

### v0.6 - 2026-01-24
- **CRITICAL UPDATE**: Corrected time signature encoding documentation
- **DISCOVERY**: Time signature uses lower 6 bits of byte 8, but some values are AMBIGUOUS
- Documented that 3/4 and 6/8 share same encoding (0x2d) - cannot be distinguished!
- Documented that 2/4 and 7/8 share same encoding (0x00) - cannot be distinguished!
- Added complete observed byte 8 values table with actual captures
- Added decoding algorithm for time signature with ambiguity handling
- Updated monitor script to display "3/4|6/8" or "2/4|7/8" for ambiguous cases
- Removed incorrect time signature mappings (0x30, 0x38, 0x24 were never observed)
- Added new observed values: 0x91 (4/4, 1-bar), 0xb5 (4/4, 1-bar), 0xe6 (4/4, 2-bar)

### v0.5 - 2026-01-24
- **MAJOR DISCOVERY**: Bidirectional communication confirmed and documented!
- **NEW**: Added Request Packets section (Host → Device)
  - Type 0x01 - Connect Request (device info query)
  - Type 0x02 - State Request (full state dump)
- **NEW**: Added Response Packets section (Device → Host)
  - Type 0x31 - Device Info Response (name, firmware)
  - Type 0x69 - Extended Status Response
- Updated Communication Pattern to reflect bidirectional protocol
- Added new state values: 0x90 (STATE_REQUEST), 0x98 (EXTENDED_STATUS), 0x9a (TRANSITION)
- Added `drummer_test_comm.py` tool documentation
- Updated `drummer_monitor.py` to send connect request on startup
- Monitor now displays device name and firmware version

### v0.4 - 2026-01-24
- **MAJOR DISCOVERY**: Identified bar length encoding (upper 2 bits of byte 8)
- **NEW**: Added complete Bar Length Encoding section
- Documented compound nature of byte 8 (time signature + bar length)
- Added bar length decoding algorithm and examples
- Updated Time Signature section to note compound encoding
- Clarified that bar length is pattern-dependent (not separately settable)
- Added Table of Contents entry for Bar Length Encoding
- Updated monitor script to display bar length in real-time

### v0.3 - 2026-01-24
- **CRITICAL FIX**: Corrected state byte values (0x95=RUNNING, 0x92=STOPPED - was inverted!)
- **CRITICAL FIX**: Corrected bank change parsing (byte 6, not byte 5; 7 banks not 11)
- **MAJOR DISCOVERY**: Identified byte 5 as beat position counter (not frame counter)
- **NEW**: Added complete bank selection documentation (mode 0x91: byte 5=0x00, byte 6=bank 0-6)
- Added beat position tracking and real-time progress calculation (updates every packet)
- Corrected genre order to match device (Pop, Funk, Blues, Rock, Metal, Jazz, Fusion, Punk, Latin, Country, Reggae)
- Fixed pattern display to show 1-11 instead of 0-10
- Fixed bank display to show 1-7 instead of 1-11 (device has 7 banks)
- Clarified that banks remember genre/pattern (not sent in bank change packets)
- Updated all example packets with correct field annotations

### v0.2 - 2026-01-24
- **MAJOR UPDATE**: Identified all primary protocol fields
- Added complete genre mapping (byte 5 of mode 0x93 packets)
- Added complete pattern mapping (byte 6 of mode 0x93 packets)
- Added time signature encoding (byte 8 of STATUS packets)
- Documented all Type 0x03 mode bytes (0x91, 0x93, 0x94, 0x96, 0x97)
- Added bank change detection (mode 0x91)
- Expanded state/mode byte table with all discovered values
- Updated packet structure diagrams with identified fields

### v0.1 - 2026-01-24
- Initial documentation
- Identified packet types 0x02 and 0x03
- Documented state values (0x92 RUNNING, 0x95 STOPPED, 0x96 TEMPO)
- Documented BPM encoding and wrap-around behavior
- Identified frame counter behavior
- Documented burst pattern and timing
- Listed unknown fields for future investigation

---

**Document Version**: 1.0  
**Last Updated**: February 2, 2026  
**Status**: 11 banks confirmed, tempo mode (Global/Parts) identified!
