# MOOER DRUMMER X2 Firmware Analysis

## Overview

- **Firmware File**: `drummer_x2_app_audio.mr`
- **File Size**: 191,365,248 bytes (182.50 MB)
- **Format**: Proprietary MOOER container with ARM executable + audio data

---

## Hardware (from PCB image)

| Component | Part Number | Description |
|-----------|-------------|-------------|
| **MCU** | NXP MIMXRT1052 | ARM Cortex-M7 @ 600MHz |
| **RAM** | Winbond W9825G6KH-6 | 256Mbit (32MB) SDRAM |
| **Board Revision** | C052_V05 | Dated 2022-11-30 |
| **Debug Interface** | JTAG/SWD | Exposed header: 3V3, GND, TMS, TCK, RST, RX |

---

## Firmware Structure

### File Layout

```
Offset        Size        Description
─────────────────────────────────────────────────────────
0x00000000    128 bytes   Header 1: Device identification
0x00000080    512 bytes   Header 2: Firmware section info
0x00000280    203,776 B   Code section (ARM Cortex-M7 Thumb-2)
0x00031E80    128 bytes   Header 3: Audio section header
0x00032000    ~2 KB       Groove index table (121 entries)
0x00035000    ~182 MB     Raw PCM audio data
```

### Header Format

All headers use the magic string `Mooer_TAG` (9 bytes).

**Header 1 (0x0000)** - Device Identification:
```
Offset  Size  Description
0x00    9     Magic: "Mooer_TAG"
0x09    23    Device name: "drummer x2"
0x28    8     Version/flags
```

**Header 2 (0x0080)** - Firmware Section:
```
Offset  Size  Description
0x00    9     Magic: "Mooer_TAG"
0x09    1     Type: 0x81
0x0C    4     Code size (little-endian)
0x10    4     Audio offset (little-endian)
```

**Header 3 (0x31E80)** - Audio Section:
```
Offset  Size  Description
0x00    9     Magic: "Mooer_TAG"
0x09    1     Type: 0x81
0x0C    4     Audio data size
```

---

## Code Section

| Property | Value |
|----------|-------|
| **Start Address** | 0x00000280 |
| **End Address** | 0x00031E80 |
| **Size** | 203,776 bytes (~199 KB) |
| **Architecture** | ARM Cortex-M7 (Thumb-2 instruction set) |
| **Load Address** | 0x60000000 (i.MX RT flash base) |

### Vector Table (at 0x280)

| Index | Vector | Address |
|-------|--------|---------|
| 0 | Initial SP | 0x20050000 |
| 1 | Reset | 0x600104D1 |
| 2 | NMI | 0x0000088D |
| 3 | HardFault | 0x0000088F |
| 4 | MemManage | 0x00000891 |
| 5 | BusFault | 0x00000893 |
| 6 | UsageFault | 0x00000895 |
| 11 | SVCall | 0x00000897 |
| 12 | Debug | 0x00000899 |
| 14 | PendSV | 0x0000089B |
| 15 | SysTick | 0x00009299 |

### Code Statistics

- **Function entries** (PUSH.W): ~122
- **Function calls** (BL): ~3,720
- **SDK**: NXP MCUXpresso SDK (fsl_* drivers detected)

### Detected Source Files (from strings)

```
Source\Drivers\fsl_adc.c
Source\Drivers\fsl_adc.h
Source\Drivers\fsl_clock.c
Source\Drivers\fsl_clock.h
```

---

## Audio Section

### Format Specifications

| Property | Value |
|----------|-------|
| **Sample Rate** | 44,100 Hz |
| **Bit Depth** | 16-bit signed |
| **Channels** | Mono |
| **Byte Order** | Little-endian |
| **Total Audio Data** | ~68.46 MB |

### Groove Index Table (0x32000)

Each entry is 16 bytes:

```c
struct GrooveEntry {
    uint32_t main_id;      // Main pattern identifier
    uint32_t main_size;    // Main pattern size in bytes
    uint32_t fill_id;      // Fill pattern identifier
    uint32_t fill_size;    // Fill pattern size in bytes
};
```

- **Total entries**: 121 grooves (11 genres x 11 patterns)
- **First 8 entries**: Reserved/empty

### Audio Data by Genre

| Genre | Main (MB) | Fill (MB) | Total (MB) |
|-------|-----------|-----------|------------|
| Pop | 1.98 | 1.99 | 3.97 |
| Funk | 3.93 | 3.83 | 7.76 |
| Blues | 4.15 | 4.05 | 8.20 |
| Rock | 1.88 | 1.62 | 3.50 |
| Metal | 2.05 | 2.23 | 4.28 |
| Jazz | 4.64 | 4.26 | 8.90 |
| Fusion | 1.51 | 1.63 | 3.14 |
| Punk | 3.48 | 3.31 | 6.79 |
| Latin | 4.91 | 4.95 | 9.86 |
| Country | 2.52 | 2.67 | 5.19 |
| Reggae | 3.60 | 3.28 | 6.88 |
| **Total** | **34.65** | **33.82** | **68.46** |

### Sample Duration Examples (Genre 1 - Pop)

| Pattern | Main | Fill |
|---------|------|------|
| 2 | 2.50s | 2.39s |
| 3 | 2.17s | 2.44s |
| 4 | 0.49s | 0.57s |
| 5 | 0.88s | 0.90s |
| 6 | 1.16s | 0.93s |
| 7 | 1.20s | 1.57s |
| 8 | 1.56s | 1.43s |
| 9 | 4.53s | 3.99s |
| 10 | 4.38s | 4.49s |
| 11 | 4.68s | 2.63s |

---

## Time Signatures Supported

| Time Sig | Genres |
|----------|--------|
| **4/4** | All genres (most patterns) |
| **3/4** | Pop, Funk, Metal, Fusion, Punk, Country |
| **6/8** | Pop, Blues, Rock, Metal, Latin, Country |
| **7/8** | Fusion |
| **2/4** | Jazz, Reggae |

---

## Extracting Audio Samples

To extract raw PCM audio from the firmware:

```python
import wave

with open('drummer_x2_app_audio.mr', 'rb') as f:
    # Seek to audio data area
    f.seek(0x9C000)  # Example offset with loud audio
    
    # Read 5 seconds of audio
    audio_data = f.read(44100 * 2 * 5)
    
    # Save as WAV
    with wave.open('sample.wav', 'wb') as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(44100)
        wav.writeframes(audio_data)
```

---

## Disassembly Notes

The firmware can be disassembled using:

- **Ghidra**: Load as ARM Cortex-M, base address 0x60000000
- **IDA Pro**: ARM Little-endian, Thumb-2 mode
- **Capstone**: `CS_ARCH_ARM, CS_MODE_THUMB`

Example using Capstone (Python):

```python
from capstone import *

with open('drummer_x2_code.bin', 'rb') as f:
    code = f.read()

md = Cs(CS_ARCH_ARM, CS_MODE_THUMB)
for insn in md.disasm(code[0x400:], 0x60000680):
    print(f"0x{insn.address:08x}: {insn.mnemonic} {insn.op_str}")
```

---

## Debug Interface

The PCB exposes a JTAG/SWD debug header:

| Pin | Signal |
|-----|--------|
| 1 | 3V3 |
| 2 | GND |
| 3 | TMS/SWDIO |
| 4 | TCK/SWCLK |
| 5 | RST |
| 6 | RX (UART?) |

Compatible debug probes:
- J-Link
- ST-Link (SWD mode)
- CMSIS-DAP

---

## References

- [NXP i.MX RT1050 Reference Manual](https://www.nxp.com/docs/en/reference-manual/IMXRT1050RM.pdf)
- [ARM Cortex-M7 Technical Reference](https://developer.arm.com/documentation/ddi0489/latest)
- [MOOER Official Website](https://www.mooeraudio.com)
