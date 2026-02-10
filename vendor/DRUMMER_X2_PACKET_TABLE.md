# MOOER DRUMMER X2 - Packet Table Quick Reference

**Version**: 1.1 | **Date**: February 6, 2026 | **Protocol**: USB HID

---

## Device Info

| Property | Value |
|----------|-------|
| Vendor ID | `0x0483` (STMicroelectronics) |
| Product ID | `0x5703` |
| Interface | USB HID (NOT MIDI) |
| Packet Size | 64 bytes (fixed) |
| Magic Header | `0xAA 0x55` |
| Endianness | Little-endian |
| Linux Device | `/dev/hidrawN` |

---

## Packet Type Summary

| Type | Mode | Dir | Name | Purpose |
|------|------|:---:|------|---------|
| `0x01` | — | H→D | CONNECT | Initialize connection, get device info |
| `0x01` | `0x98` | H→D | EXT_REQ | ⚠️ Extended status request (untested) |
| `0x01` | `0x9C` | H→D | SAVE | Persist all pending settings to flash |
| `0x02` | — | D→H | STATUS | Running state, beat position, current slot |
| `0x02` | `0x90` | H→D | STATE_REQ | Request full state dump |
| `0x02` | `0x9A` | ↔ | TEMPO_MODE | Get/Set Global or Parts tempo mode |
| `0x02` | `0x9B` | H→D | UNKNOWN | ⚠️ Undocumented - found in binary (see below) |
| `0x03` | `0x91` | ↔ | BANK_SLOT | Change or confirm bank/slot selection |
| `0x03` | `0x93` | ↔ | GENRE_PAT | Change or confirm genre/pattern |
| `0x03` | `0x94` | D→H | TIMESIG | Time signature confirmation |
| `0x03` | `0x96` | ↔ | BPM | Change or confirm tempo |
| `0x03` | `0x97` | D→H | BAR_LEN | Bar length confirmation |
| `0x31` | — | D→H | DEV_INFO | Device name and firmware version |
| `0x69` | `0x98` | D→H | GRID | Complete 77-slot grid (11 banks × 7 slots) |

**Direction Key**: H→D = Host to Device, D→H = Device to Host, ↔ = Bidirectional

### ⚠️ Undocumented Commands (Binary Analysis)

These commands were discovered via reverse engineering `MooerDrummerX2.exe` but have NOT been observed in USB traffic captures. They exist in the application binary but may be unused or for specific features not captured.

| Type | Mode | Dir | Name | Binary Addr | Notes |
|------|------|:---:|------|-------------|-------|
| `0x02` | `0x9B` | H→D | UNKNOWN_9B | 0x4320d0 | Fixed param=0x01. Possibly slot change mode toggle? |
| `0x01` | `0x98` | H→D | EXT_REQ | 0x432362 | May trigger Type 0x69 extended status response |

**Pre-calculated Test Packets**:
```
Type 0x02 Mode 0x9B (param=0x01): AA 55 02 00 9B 01 A7 C6 00... (CRC=0xC6A7)
Type 0x02 Mode 0x9B (param=0x00): AA 55 02 00 9B 00 86 D6 00... (CRC=0xD686)
Type 0x01 Mode 0x98:              AA 55 01 00 98 7E CA 00... (CRC=0xCA7E)
```

**Note**: These require device testing to confirm purpose. Not found in any USB captures.

---

## Packet Structures by Function

### 1. Connection & Device Info

#### CONNECT Request (Type `0x01`)
```
Byte:   0    1    2    3    4    5    6    7    8-63
      ┌────┬────┬────┬────┬────┬────┬────┬────┬──────┐
      │ AA │ 55 │ 01 │ 00 │ 00 │ C8 │ CF │ 00 │ 00.. │
      └────┴────┴────┴────┴────┴────┴────┴────┴──────┘
Field: Magic     Type Res  ----optional----   Padding
```
**Response**: DEV_INFO (`0x31`) + STATUS packets

#### DEV_INFO Response (Type `0x31`)
```
Byte:   0    1    2    3    4    5-20              21   22-36
      ┌────┬────┬────┬────┬────┬──────────────────┬────┬───────────┐
      │ AA │ 55 │ 31 │ 00 │ 00 │ "drummer x2"     │ 00 │ "V1.2.1"  │
      └────┴────┴────┴────┴────┴──────────────────┴────┴───────────┘
Field: Magic     Type Res  Res  Device Name (ASCII) NUL  Firmware
```

---

### 2. State & Status

#### STATE_REQ Request (Type `0x02`, Mode `0x90`)
```
Byte:   0    1    2    3    4    5    6    7    8    9    10-63
      ┌────┬────┬────┬────┬────┬────┬────┬────┬────┬────┬──────┐
      │ AA │ 55 │ 02 │ 00 │ 90 │ 00 │ 0A │ 7C │ 00 │ 00 │ 00.. │
      └────┴────┴────┴────┴────┴────┴────┴────┴────┴────┴──────┘
Field: Magic     Type Res  Mode ----params----        Padding
```
**Response**: GRID (`0x69`) + multiple STATUS packets

#### STATUS Response (Type `0x02`)
```
Byte:   0    1    2    3    4    5    6    7    8    9-16       17-63
      ┌────┬────┬────┬────┬────┬────┬────┬────┬────┬───────────┬──────┐
      │ AA │ 55 │ 02 │ 00 │ ST │ BP │ CR │ CR │ TB │ SlotCfg   │ ...  │
      └────┴────┴────┴────┴────┴────┴────┴────┴────┴───────────┴──────┘
Field: Magic     Type Res  State Beat CRC-16   T/B  Current Slot
```

| Field | Byte | Description |
|-------|------|-------------|
| State | 4 | `0x92` = STOPPED, `0x95` = RUNNING |
| Beat | 5 | Beat position (0-99), increments during playback |
| CRC | 6-7 | CRC-16/GENIBUS of `[0x02, 0x00, state, beat]` |
| T/B | 8 | Time signature + bar length encoded (see below) |
| SlotCfg | 9-16 | Current slot: `[genre, pat, ts_n, ts_d, tempo, 0, bar, 0]` |

**Byte 8 Decoding**:
- Upper 2 bits → Bar length: `00`=8bar, `01`=4bar, `10`=1bar, `11`=2bar
- Full byte → Time sig lookup (use genre+pattern table for reliability)

---

### 3. Bank & Slot Selection (Type `0x03`, Mode `0x91`)

```
Byte:   0    1    2    3    4    5    6    7    8    9-63
      ┌────┬────┬────┬────┬────┬────┬────┬────┬────┬──────┐
      │ AA │ 55 │ 03 │ 00 │ 91 │ BK │ SL │ CH │ CL │ 00.. │
      └────┴────┴────┴────┴────┴────┴────┴────┴────┴──────┘
Field: Magic     Type Res  Mode Bank Slot CRC-Hi CRC-Lo
```

| Field | Byte | Range | Display As |
|-------|------|-------|------------|
| Bank | 5 | 0-10 | 1-11 |
| Slot | 6 | 0-6 | 1-7 |
| CRC | 7-8 | — | CRC-16/GENIBUS of `[0x03, 0x00, 0x91, bank, slot]` |

---

### 4. Genre & Pattern (Type `0x03`, Mode `0x93`)

```
Byte:   0    1    2    3    4    5    6    7    8    9-63
      ┌────┬────┬────┬────┬────┬────┬────┬────┬────┬──────┐
      │ AA │ 55 │ 03 │ 00 │ 93 │ GN │ PT │ CH │ CL │ 00.. │
      └────┴────┴────┴────┴────┴────┴────┴────┴────┴──────┘
Field: Magic     Type Res  Mode Genre Pat  CRC-Hi CRC-Lo
```

| Field | Byte | Range | Display As |
|-------|------|-------|------------|
| Genre | 5 | 0-10 | See genre table |
| Pattern | 6 | 0-10 | 1-11 |
| CRC | 7-8 | — | CRC-16/GENIBUS of `[0x03, 0x00, 0x93, genre, pattern]` |

---

### 5. BPM / Tempo (Type `0x03`, Mode `0x96`)

```
Byte:   0    1    2    3    4    5    6    7    8    9-63
      ┌────┬────┬────┬────┬────┬────┬────┬────┬────┬──────┐
      │ AA │ 55 │ 03 │ 00 │ 96 │ LO │ HI │ CH │ CL │ 00.. │
      └────┴────┴────┴────┴────┴────┴────┴────┴────┴──────┘
Field: Magic     Type Res  Mode BPM-Lo BPM-Hi CRC-Hi CRC-Lo
```

| Field | Byte | Formula |
|-------|------|---------|
| BPM | 5-6 | `BPM = byte5 + (byte6 × 256)` |
| CRC | 7-8 | CRC-16/GENIBUS of `[0x03, 0x00, 0x96, bpm_lo, bpm_hi]` |

**Range**: Official 40-260, Extended 10-360+ (tested working)

---

### 6. Tempo Mode (Type `0x02`, Mode `0x9A`)

```
Byte:   0    1    2    3    4    5    6    7    8-63
      ┌────┬────┬────┬────┬────┬────┬────┬────┬──────┐
      │ AA │ 55 │ 02 │ 00 │ 9A │ TM │ CH │ CL │ 00.. │
      └────┴────┴────┴────┴────┴────┴────┴────┴──────┘
Field: Magic     Type Res  Mode TMode CRC-Hi CRC-Lo
```

| Field | Byte | Values |
|-------|------|--------|
| TMode | 5 | `0x00` = Global (single BPM), `0x01` = Parts (per-slot BPM) |
| CRC | 6-7 | CRC-16/GENIBUS of `[0x02, 0x00, 0x9A, tmode]` |

**Note**: Same packet format for GET and SET (bidirectional)

---

### 7. SAVE Command (Type `0x01`, Mode `0x9C`)

```
Byte:   0    1    2    3    4    5    6    7-63
      ┌────┬────┬────┬────┬────┬────┬────┬──────┐
      │ AA │ 55 │ 01 │ 00 │ 9C │ 8A │ FA │ 00.. │
      └────┴────┴────┴────┴────┴────┴────┴──────┘
Field: Magic     Type Res  Mode CRC-Lo CRC-Hi Padding
```

**Fixed packet** - No parameters, CRC always `0xFA8A` (little-endian in bytes 5-6)

---

### 8. Confirmation Packets (Device → Host)

#### Time Signature Confirm (Type `0x03`, Mode `0x94`)
```
Byte 5: Numerator (3, 4, 6, 7)
Byte 6: Denominator (4, 8)
```

#### Bar Length Confirm (Type `0x03`, Mode `0x97`)
```
Byte 5: Bar code (0x01=2bar, 0x02=1bar, 0x04=4bar, 0x08=8bar)
Byte 6: Always 0x00
```

---

### 9. Full Slot Grid (Type `0x69`, Mode `0x98`)

```
Byte:   0    1    2    3    4    5    6+
      ┌────┬────┬────┬────┬────┬────┬─────────────────────────────┐
      │ AA │ 55 │ 69 │ 02 │ 98 │ GB │ 77 × 8-byte slot records... │
      └────┴────┴────┴────┴────┴────┴─────────────────────────────┘
Field: Magic     Type Sub  Mode GBPM Slot Records (616 bytes)
```

| Field | Byte | Description |
|-------|------|-------------|
| GBPM | 5 | Global BPM value |
| Records | 6+ | 77 slots × 8 bytes = 616 bytes |

#### Slot Record Structure (8 bytes each)
```
Byte:   0    1    2    3    4    5    6    7
      ┌────┬────┬────┬────┬────┬────┬────┬────┐
      │MOD │ BR │ 00 │ GN │ PT │ TN │ TD │ TP │
      └────┴────┴────┴────┴────┴────┴────┴────┘
Field: Mod  Bar  Res  Genre Pat  TSig-N TSig-D Tempo
```

| Field | Byte | Description |
|-------|------|-------------|
| Modified | 0 | Slot modified flag: `0x00`=default/factory, `0x01`=user-saved |
| Bar | 1 | Bar code: `0x01`=2bar, `0x02`=1bar, `0x04`=4bar, `0x08`=8bar |
| Genre | 3 | Genre index (0-10) |
| Pattern | 4 | Pattern index (0-10) |
| TSig-N | 5 | Time signature numerator (3, 4, 6, 7) |
| TSig-D | 6 | Time signature denominator (4, 8) |
| Tempo | 7 | Slot BPM (10-360, extended range works) |

#### Slot Index Formula
```
Record Index = (Bank × 7) + Slot    (all 0-indexed)

Bank  1 (idx 0): Records  0-6
Bank  2 (idx 1): Records  7-13
Bank  3 (idx 2): Records 14-20
Bank  4 (idx 3): Records 21-27
Bank  5 (idx 4): Records 28-34
Bank  6 (idx 5): Records 35-41
Bank  7 (idx 6): Records 42-48
Bank  8 (idx 7): Records 49-55
Bank  9 (idx 8): Records 56-62
Bank 10 (idx 9): Records 63-69
Bank 11 (idx10): Records 70-76
```

---

## Value Encoding Tables

### States (Byte 4 in STATUS packets)

| Value | State | Description |
|-------|-------|-------------|
| `0x92` | STOPPED | Pattern not playing |
| `0x95` | RUNNING | Pattern playing |

### Genres (0-10)

| Index | Genre |
|:-----:|-------|
| 0 | Pop |
| 1 | Funk |
| 2 | Blues |
| 3 | Rock |
| 4 | Metal |
| 5 | Jazz |
| 6 | Fusion |
| 7 | Punk |
| 8 | Latin |
| 9 | Country |
| 10 | Reggae |

### Patterns (0-10)

| Index | Display |
|:-----:|:-------:|
| 0 | Pattern 1 |
| 1 | Pattern 2 |
| 2 | Pattern 3 |
| 3 | Pattern 4 |
| 4 | Pattern 5 |
| 5 | Pattern 6 |
| 6 | Pattern 7 |
| 7 | Pattern 8 |
| 8 | Pattern 9 |
| 9 | Pattern 10 |
| 10 | Pattern 11 |

### Banks (0-10) & Slots (0-6)

| Bank Index | Display | Slot Index | Display |
|:----------:|:-------:|:----------:|:-------:|
| 0 | Bank 1 | 0 | Slot 1 |
| 1 | Bank 2 | 1 | Slot 2 |
| 2 | Bank 3 | 2 | Slot 3 |
| 3 | Bank 4 | 3 | Slot 4 |
| 4 | Bank 5 | 4 | Slot 5 |
| 5 | Bank 6 | 5 | Slot 6 |
| 6 | Bank 7 | 6 | Slot 7 |
| 7 | Bank 8 | | |
| 8 | Bank 9 | | |
| 9 | Bank 10 | | |
| 10 | Bank 11 | | |

### Bar Length Codes

| Code | Bars | Notes |
|:----:|:----:|-------|
| `0x01` | 2 | |
| `0x02` | 1 | |
| `0x04` | 4 | Most common |
| `0x08` | 8 | |

### Time Signatures

| Numerator | Denominator | Display |
|:---------:|:-----------:|:-------:|
| 3 | 4 | 3/4 |
| 4 | 4 | 4/4 |
| 6 | 8 | 6/8 |
| 7 | 8 | 7/8 |
| 2 | 4 | 2/4 |

### Tempo Mode

| Value | Mode | Description |
|:-----:|------|-------------|
| `0x00` | Global | Single BPM for all 77 slots |
| `0x01` | Parts | Each slot has independent BPM |

---

## CRC-16/GENIBUS Algorithm

### Parameters
| Parameter | Value |
|-----------|-------|
| Polynomial | `0x1021` |
| Initial | `0x0000` |
| XOR Out | `0xFFFF` |
| Reflect In | No |
| Reflect Out | No |

### Input Data
CRC is calculated over bytes **starting from byte 2** (packet type), NOT including magic header.

### Implementation

```python
def crc16_genibus(data: bytes) -> int:
    crc = 0x0000
    for byte in data:
        crc ^= byte << 8
        for _ in range(8):
            if crc & 0x8000:
                crc = ((crc << 1) ^ 0x1021) & 0xFFFF
            else:
                crc = (crc << 1) & 0xFFFF
    return crc ^ 0xFFFF
```

```typescript
function crc16Genibus(data: number[]): number {
  let crc = 0x0000;
  for (const byte of data) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) {
      crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc ^ 0xffff;
}
```

---

## Pre-Built Packets

### Fixed Packets (No CRC Calculation Needed)

| Command | Hex (first 8+ bytes) | Full 64-byte |
|---------|----------------------|--------------|
| CONNECT | `AA 55 01 00 00 00 00 00` | Pad with `00` |
| STATE_REQ | `AA 55 02 00 90 00 0A 7C` | Pad with `00` |
| SAVE | `AA 55 01 00 9C 8A FA 00` | Pad with `00` |
| TEMPO_GLOBAL | `AA 55 02 00 9A 00 E5 B7` | Pad with `00` |
| TEMPO_PARTS | `AA 55 02 00 9A 01 F5 96` | Pad with `00` |

---

## Pre-Calculated CRC Tables

### Bank/Slot Change (Mode `0x91`)

All 77 combinations: `CRC([0x03, 0x00, 0x91, bank, slot])`

| Bank | Slot 0 | Slot 1 | Slot 2 | Slot 3 | Slot 4 | Slot 5 | Slot 6 |
|:----:|:------:|:------:|:------:|:------:|:------:|:------:|:------:|
| **0** | `5E24` | `4E05` | `7E66` | `6E47` | `1EA0` | `0E81` | `3EE2` |
| **1** | `6D15` | `7D34` | `4D57` | `5D76` | `2D91` | `3DB0` | `0DD3` |
| **2** | `3846` | `2867` | `1804` | `0825` | `78C2` | `68E3` | `5880` |
| **3** | `0B77` | `1B56` | `2B35` | `3B14` | `4BF3` | `5BD2` | `6BB1` |
| **4** | `92E0` | `82C1` | `B2A2` | `A283` | `D264` | `C245` | `F226` |
| **5** | `A1D1` | `B1F0` | `8193` | `91B2` | `E155` | `F174` | `C117` |
| **6** | `F482` | `E4A3` | `D4C0` | `C4E1` | `B406` | `A427` | `9444` |
| **7** | `C7B3` | `D792` | `E7F1` | `F7D0` | `8737` | `9716` | `A775` |
| **8** | `D78D` | `C7AC` | `F7CF` | `E7EE` | `9709` | `8728` | `B74B` |
| **9** | `E4BC` | `F49D` | `C4FE` | `D4DF` | `A438` | `B419` | `847A` |
| **10** | `B1EF` | `A1CE` | `91AD` | `818C` | `F16B` | `E14A` | `D129` |

**Packet format**: `AA 55 03 00 91 <bank> <slot> <CRC-Hi> <CRC-Lo> 00...`

Example: Bank 3, Slot 2 → CRC `2B35` → `AA 55 03 00 91 03 02 2B 35 00...`

---

### Genre/Pattern Change (Mode `0x93`)

All 121 combinations: `CRC([0x03, 0x00, 0x93, genre, pattern])`

| Genre | Pat 0 | Pat 1 | Pat 2 | Pat 3 | Pat 4 | Pat 5 | Pat 6 | Pat 7 | Pat 8 | Pat 9 | Pat 10 |
|:-----:|:-----:|:-----:|:-----:|:-----:|:-----:|:-----:|:-----:|:-----:|:-----:|:-----:|:------:|
| **0** | `3044` | `2065` | `1006` | `0027` | `70C0` | `60E1` | `5082` | `40A3` | `B14C` | `A16D` | `910E` |
| **1** | `0375` | `1354` | `2337` | `3316` | `43F1` | `53D0` | `63B3` | `7392` | `827D` | `925C` | `A23F` |
| **2** | `5626` | `4607` | `7664` | `6645` | `16A2` | `0683` | `36E0` | `26C1` | `D72E` | `C70F` | `F76C` |
| **3** | `6517` | `7536` | `4555` | `5574` | `2593` | `35B2` | `05D1` | `15F0` | `E41F` | `F43E` | `C45D` |
| **4** | `FC80` | `ECA1` | `DCC2` | `CCE3` | `BC04` | `AC25` | `9C46` | `8C67` | `7D88` | `6DA9` | `5DCA` |
| **5** | `CFB1` | `DF90` | `EFF3` | `FFD2` | `8F35` | `9F14` | `AF77` | `BF56` | `4EB9` | `5E98` | `6EFB` |
| **6** | `9AE2` | `8AC3` | `BAA0` | `AA81` | `DA66` | `CA47` | `FA24` | `EA05` | `1BEA` | `0BCB` | `3BA8` |
| **7** | `A9D3` | `B9F2` | `8991` | `99B0` | `E957` | `F976` | `C915` | `D934` | `28DB` | `38FA` | `0899` |
| **8** | `B9ED` | `A9CC` | `99AF` | `898E` | `F969` | `E948` | `D92B` | `C90A` | `38E5` | `28C4` | `18A7` |
| **9** | `8ADC` | `9AFD` | `AA9E` | `BABF` | `CA58` | `DA79` | `EA1A` | `FA3B` | `0BD4` | `1BF5` | `2B96` |
| **10** | `DF8F` | `CFAE` | `FFCD` | `EFEC` | `9F0B` | `8F2A` | `BF49` | `AF68` | `5E87` | `4EA6` | `7EC5` |

**Packet format**: `AA 55 03 00 93 <genre> <pattern> <CRC-Hi> <CRC-Lo> 00...`

Example: Blues (2), Pattern 5 → CRC `0683` → `AA 55 03 00 93 02 05 06 83 00...`

---

### BPM Change (Mode `0x96`)

Common BPM values: `CRC([0x03, 0x00, 0x96, bpm_lo, bpm_hi])`

| BPM | Lo | Hi | CRC | Packet (bytes 0-8) |
|:---:|:--:|:--:|:---:|-------------------|
| 40 | `28` | `00` | `54FB` | `AA 55 03 00 96 28 00 54 FB` |
| 60 | `3C` | `00` | `9B4C` | `AA 55 03 00 96 3C 00 9B 4C` |
| 80 | `50` | `00` | `D50B` | `AA 55 03 00 96 50 00 D5 0B` |
| 100 | `64` | `00` | `1C5A` | `AA 55 03 00 96 64 00 1C 5A` |
| 110 | `6E` | `00` | `F391` | `AA 55 03 00 96 6E 00 F3 91` |
| 120 | `78` | `00` | `5A44` | `AA 55 03 00 96 78 00 5A 44` |
| 130 | `82` | `00` | `A64E` | `AA 55 03 00 96 82 00 A6 4E` |
| 140 | `8C` | `00` | `8541` | `AA 55 03 00 96 8C 00 85 41` |
| 150 | `96` | `00` | `69F9` | `AA 55 03 00 96 96 00 69 F9` |
| 160 | `A0` | `00` | `C6CA` | `AA 55 03 00 96 A0 00 C6 CA` |
| 180 | `B4` | `00` | `097D` | `AA 55 03 00 96 B4 00 09 7D` |
| 200 | `C8` | `00` | `4449` | `AA 55 03 00 96 C8 00 44 49` |
| 220 | `DC` | `00` | `8BFE` | `AA 55 03 00 96 DC 00 8B FE` |
| 240 | `F0` | `00` | `C875` | `AA 55 03 00 96 F0 00 C8 75` |
| 260 | `04` | `01` | `0751` | `AA 55 03 00 96 04 01 07 51` |

---

### STATUS Packet CRC (Bytes 6-7)

Formula: `CRC([0x02, 0x00, state, beat_position])`

#### RUNNING State (`0x95`)

| Beat | CRC | | Beat | CRC | | Beat | CRC |
|:----:|:---:|---|:----:|:---:|---|:----:|:---:|
| 0 | `F589` | | 34 | `F1A9` | | 68 | `FDC9` |
| 1 | `E5A8` | | 35 | `E188` | | 69 | `EDE8` |
| 2 | `D5CB` | | 36 | `916F` | | 70 | `DD8B` |
| 3 | `C5EA` | | 37 | `814E` | | 71 | `CDAA` |
| 4 | `B50D` | | 38 | `B12D` | | 72 | `3C45` |
| 5 | `A52C` | | 39 | `A10C` | | 73 | `2C64` |
| 6 | `954F` | | 40 | `50E3` | | 74 | `1C07` |
| 7 | `856E` | | 41 | `40C2` | | 75 | `0C26` |
| 8 | `7481` | | 42 | `70A1` | | 76 | `7CC1` |
| 9 | `64A0` | | 43 | `6080` | | 77 | `6CE0` |
| 10 | `54C3` | | 44 | `1067` | | 78 | `5C83` |
| 11 | `44E2` | | 45 | `0046` | | 79 | `4CA2` |
| 12 | `3405` | | 46 | `3025` | | 80 | `AF7C` |
| 13 | `2424` | | 47 | `2004` | | 81 | `BF5D` |
| 14 | `1447` | | 48 | `C3DA` | | 82 | `8F3E` |
| 15 | `0466` | | 49 | `D3FB` | | 83 | `9F1F` |
| 16 | `E7B8` | | 50 | `E398` | | 84 | `EFF8` |
| 17 | `F799` | | 51 | `F3B9` | | 85 | `FFD9` |
| 18 | `C7FA` | | 52 | `835E` | | 86 | `CFBA` |
| 19 | `D7DB` | | 53 | `937F` | | 87 | `DF9B` |
| 20 | `A73C` | | 54 | `A31C` | | 88 | `2E74` |
| 21 | `B71D` | | 55 | `B33D` | | 89 | `3E55` |
| 22 | `877E` | | 56 | `42D2` | | 90 | `0E36` |
| 23 | `975F` | | 57 | `52F3` | | 91 | `1E17` |
| 24 | `66B0` | | 58 | `6290` | | 92 | `6EF0` |
| 25 | `7691` | | 59 | `72B1` | | 93 | `7ED1` |
| 26 | `46F2` | | 60 | `0256` | | 94 | `4EB2` |
| 27 | `56D3` | | 61 | `1277` | | 95 | `5E93` |
| 28 | `2634` | | 62 | `2214` | | 96 | `992F` |
| 29 | `3615` | | 63 | `3235` | | 97 | `890E` |
| 30 | `0676` | | 64 | `BD4D` | | 98 | `B96D` |
| 31 | `1657` | | 65 | `AD6C` | | 99 | `A94C` |
| 32 | `D1EB` | | 66 | `9D0F` | | | |
| 33 | `C1CA` | | 67 | `8D2E` | | | |

#### STOPPED State (`0x92`)

| Frame | CRC |
|:-----:|:---:|
| 0 | `6C1E` |
| 1 | `7C3F` |
| 2 | `4C5C` |
| 3 | `5C7D` |

---

## Quick Command Reference

### Python

```python
def build_packet(data: bytes) -> bytes:
    """Pad to 64 bytes"""
    return data + bytes(64 - len(data))

def crc16_genibus(data: bytes) -> int:
    crc = 0x0000
    for byte in data:
        crc ^= byte << 8
        for _ in range(8):
            crc = ((crc << 1) ^ 0x1021) & 0xFFFF if crc & 0x8000 else (crc << 1) & 0xFFFF
    return crc ^ 0xFFFF

# Fixed packets
CONNECT = build_packet(bytes([0xAA, 0x55, 0x01, 0x00]))
SAVE = build_packet(bytes([0xAA, 0x55, 0x01, 0x00, 0x9C, 0x8A, 0xFA]))
TEMPO_GLOBAL = build_packet(bytes([0xAA, 0x55, 0x02, 0x00, 0x9A, 0x00, 0xE5, 0xB7]))
TEMPO_PARTS = build_packet(bytes([0xAA, 0x55, 0x02, 0x00, 0x9A, 0x01, 0xF5, 0x96]))

def build_bank_slot(bank: int, slot: int) -> bytes:
    crc = crc16_genibus(bytes([0x03, 0x00, 0x91, bank, slot]))
    return build_packet(bytes([0xAA, 0x55, 0x03, 0x00, 0x91, bank, slot, crc >> 8, crc & 0xFF]))

def build_genre_pattern(genre: int, pattern: int) -> bytes:
    crc = crc16_genibus(bytes([0x03, 0x00, 0x93, genre, pattern]))
    return build_packet(bytes([0xAA, 0x55, 0x03, 0x00, 0x93, genre, pattern, crc >> 8, crc & 0xFF]))

def build_bpm(bpm: int) -> bytes:
    lo, hi = bpm & 0xFF, (bpm >> 8) & 0xFF
    crc = crc16_genibus(bytes([0x03, 0x00, 0x96, lo, hi]))
    return build_packet(bytes([0xAA, 0x55, 0x03, 0x00, 0x96, lo, hi, crc >> 8, crc & 0xFF]))
```

### TypeScript

```typescript
function buildPacket(data: number[]): Uint8Array {
  const packet = new Uint8Array(64);
  packet.set(data);
  return packet;
}

function crc16Genibus(data: number[]): number {
  let crc = 0x0000;
  for (const byte of data) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) {
      crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc ^ 0xffff;
}

// Fixed packets
const CONNECT = buildPacket([0xAA, 0x55, 0x01, 0x00]);
const SAVE = buildPacket([0xAA, 0x55, 0x01, 0x00, 0x9C, 0x8A, 0xFA]);
const TEMPO_GLOBAL = buildPacket([0xAA, 0x55, 0x02, 0x00, 0x9A, 0x00, 0xE5, 0xB7]);
const TEMPO_PARTS = buildPacket([0xAA, 0x55, 0x02, 0x00, 0x9A, 0x01, 0xF5, 0x96]);

function buildBankSlot(bank: number, slot: number): Uint8Array {
  const crc = crc16Genibus([0x03, 0x00, 0x91, bank, slot]);
  return buildPacket([0xAA, 0x55, 0x03, 0x00, 0x91, bank, slot, crc >> 8, crc & 0xFF]);
}

function buildGenrePattern(genre: number, pattern: number): Uint8Array {
  const crc = crc16Genibus([0x03, 0x00, 0x93, genre, pattern]);
  return buildPacket([0xAA, 0x55, 0x03, 0x00, 0x93, genre, pattern, crc >> 8, crc & 0xFF]);
}

function buildBpm(bpm: number): Uint8Array {
  const lo = bpm & 0xFF, hi = (bpm >> 8) & 0xFF;
  const crc = crc16Genibus([0x03, 0x00, 0x96, lo, hi]);
  return buildPacket([0xAA, 0x55, 0x03, 0x00, 0x96, lo, hi, crc >> 8, crc & 0xFF]);
}
```

---

## Notes

1. **CRC is REQUIRED** for Type `0x03` commands - packets without valid CRC are silently ignored
2. **Fill button** is hardware-only - no USB packets sent
3. **Graceful slot change** is app-level timing, not protocol-level
4. **Extended BPM range** (10-360) works but isn't in official app
5. **Type 0x69 slot grid** eliminates need for slot enumeration

---

**Document Version**: 1.1  
**Generated**: February 6, 2026  
**Source**: DRUMMER_X2_PROTOCOL.md v1.6
