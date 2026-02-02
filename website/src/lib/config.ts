// MOOER DRUMMER X2 - Device Configuration and Constants
// Ported from pedal2web/config.js

// USB Device identifiers
export const DRUMMER_X2 = {
  vendorId: 0x0483, // STMicroelectronics
  productId: 0x5703,
} as const;

// Time Signature Lookup Table
// Maps [genre][pattern] to time signature string
// From reverse-engineered protocol documentation
export const TIME_SIGNATURES: Record<number, Record<number, string>> = {
  0: {
    0: "4/4",
    1: "4/4",
    2: "4/4",
    3: "4/4",
    4: "4/4",
    5: "4/4",
    6: "4/4",
    7: "4/4",
    8: "3/4",
    9: "6/8",
    10: "6/8",
  },
  1: {
    0: "4/4",
    1: "4/4",
    2: "4/4",
    3: "4/4",
    4: "4/4",
    5: "4/4",
    6: "4/4",
    7: "4/4",
    8: "4/4",
    9: "3/4",
    10: "6/8",
  },
  2: {
    0: "4/4",
    1: "4/4",
    2: "4/4",
    3: "4/4",
    4: "4/4",
    5: "4/4",
    6: "4/4",
    7: "4/4",
    8: "4/4",
    9: "6/8",
    10: "6/8",
  },
  3: {
    0: "4/4",
    1: "4/4",
    2: "4/4",
    3: "4/4",
    4: "4/4",
    5: "4/4",
    6: "4/4",
    7: "4/4",
    8: "4/4",
    9: "4/4",
    10: "6/8",
  },
  4: {
    0: "4/4",
    1: "4/4",
    2: "4/4",
    3: "4/4",
    4: "4/4",
    5: "4/4",
    6: "4/4",
    7: "4/4",
    8: "4/4",
    9: "3/4",
    10: "6/8",
  },
  5: {
    0: "4/4",
    1: "4/4",
    2: "4/4",
    3: "4/4",
    4: "4/4",
    5: "4/4",
    6: "4/4",
    7: "4/4",
    8: "4/4",
    9: "4/4",
    10: "2/4",
  },
  6: {
    0: "4/4",
    1: "4/4",
    2: "4/4",
    3: "4/4",
    4: "4/4",
    5: "4/4",
    6: "4/4",
    7: "4/4",
    8: "4/4",
    9: "3/4",
    10: "7/8",
  },
  7: {
    0: "4/4",
    1: "4/4",
    2: "4/4",
    3: "4/4",
    4: "4/4",
    5: "4/4",
    6: "4/4",
    7: "4/4",
    8: "4/4",
    9: "3/4",
    10: "3/4",
  },
  8: {
    0: "4/4",
    1: "4/4",
    2: "4/4",
    3: "4/4",
    4: "4/4",
    5: "4/4",
    6: "4/4",
    7: "4/4",
    8: "4/4",
    9: "4/4",
    10: "6/8",
  },
  9: {
    0: "4/4",
    1: "4/4",
    2: "4/4",
    3: "4/4",
    4: "4/4",
    5: "4/4",
    6: "4/4",
    7: "4/4",
    8: "4/4",
    9: "3/4",
    10: "6/8",
  },
  10: {
    0: "4/4",
    1: "4/4",
    2: "4/4",
    3: "4/4",
    4: "4/4",
    5: "4/4",
    6: "4/4",
    7: "4/4",
    8: "4/4",
    9: "4/4",
    10: "2/4",
  },
};

// Bar length encoding (upper 2 bits of byte 8)
// Index 0 = 0b00, Index 1 = 0b01, etc.
export const BAR_LENGTHS = [8, 4, 1, 2] as const;

// Genre names (index matches protocol genre number)
export const GENRES = [
  "Pop",
  "Funk",
  "Blues",
  "Rock",
  "Metal",
  "Jazz",
  "Fusion",
  "Punk",
  "Latin",
  "Country",
  "Reggae",
] as const;

// MIDI System Real-Time message constants
// These are channel-less (global) messages
export const MIDI_CLOCK = 0xf8; // Timing Clock (24 PPQ)
export const MIDI_START = 0xfa; // Start - begin playback from beginning
export const MIDI_CONTINUE = 0xfb; // Continue - resume from current position
export const MIDI_STOP = 0xfc; // Stop - stop playback
export const MIDI_SONG_POSITION = 0xf2; // Song Position Pointer (SPP)

// MIDI Clock pulses per quarter note
export const PPQ = 24;

// Protocol state bytes (responses from device)
export const STATE_STOPPED = 0x92;
export const STATE_RUNNING = 0x95;
export const STATE_BPM_CHANGE = 0x96;
export const STATE_GENRE_PATTERN = 0x93;
export const STATE_BANK_CHANGE = 0x91;
export const STATE_BAR_LENGTH = 0x97; // Bar length / time signature update

// Beat position resolution (subdivisions per beat)
// Formula: maxBeatPosition = barLength × beatsPerBar × BEAT_RESOLUTION
// Example: 4-bar 4/4 pattern = 4 × 4 × 3 = 48
export const BEAT_RESOLUTION = 3;

// Command modes (for sending to device)
export const CMD_MODE_BANK_SLOT = 0x91; // Select bank/slot
export const CMD_MODE_PLAY_STOP = 0x92; // Play/Stop control
export const CMD_MODE_PATTERN = 0x93; // Change pattern for current slot
export const CMD_MODE_BPM = 0x96; // Change tempo

// Tempo mode (Global vs Parts) - Type 0x02 packet with Mode 0x9A
// CONFIRMED: Same packet format for both read and write!
// Set Global: AA 55 02 00 9A 00 E5 B7
// Set Parts:  AA 55 02 00 9A 01 F5 96
// Response: Device sends BPM packet (Type 0x03, Mode 0x96) showing new effective BPM
export const STATE_TEMPO_MODE = 0x9a; // Tempo mode status/command byte

// Play/Stop command bytes
export const CMD_PLAY = 0x01;
export const CMD_STOP = 0x00;

// BPM constraints
// Protocol uses 16-bit little-endian encoding: byte5=low, byte6=high
// Official manual states 40-260, but device actually accepts wider range!
// Tested working: 10-360+ BPM (beyond official MOOER Studio app limits)
export const MIN_BPM = 10;
export const MAX_BPM = 360;

// Grid dimensions
// CORRECTED: Device has 11 banks (confirmed via Type 0x69 packet analysis)
// Bank indices 0x00-0x0A visible in extended status packets
export const NUM_BANKS = 11;
export const NUM_SLOTS = 7;
export const NUM_PATTERNS = 11;
export const NUM_GENRES = 11;

/**
 * Get time signature for a given genre and pattern
 */
export function getTimeSignature(
  genre: number | null,
  pattern: number | null
): string {
  if (genre !== null && pattern !== null && TIME_SIGNATURES[genre]?.[pattern]) {
    return TIME_SIGNATURES[genre][pattern];
  }
  return "?/?";
}

/**
 * Get genre name from genre number
 */
export function getGenreName(genreNum: number | null): string {
  if (genreNum !== null && genreNum >= 0 && genreNum < GENRES.length) {
    return GENRES[genreNum];
  }
  return "Unknown";
}

/**
 * Get beats per bar from time signature string
 * @param timeSig - Time signature string like "4/4", "3/4", "6/8"
 * @returns Number of beats per bar (numerator of time signature)
 */
export function getBeatsPerBar(timeSig: string): number {
  const match = timeSig.match(/^(\d+)\//);
  if (match) {
    return parseInt(match[1], 10);
  }
  return 4; // Default to 4/4
}

/**
 * Calculate max beat position for a pattern
 * @param barLength - Number of bars in the pattern (1, 2, 4, or 8)
 * @param timeSig - Time signature string like "4/4"
 * @returns Maximum beat position value
 */
export function calculateMaxBeatPosition(
  barLength: number,
  timeSig: string
): number {
  const beatsPerBar = getBeatsPerBar(timeSig);
  return barLength * beatsPerBar * BEAT_RESOLUTION;
}

/**
 * Calculate CRC-16/GENIBUS checksum for DRUMMER X2 commands
 * Algorithm: poly=0x1021, init=0x0000, xor_out=0xFFFF, no reflection
 *
 * @param data - Array of bytes to calculate CRC over
 * @returns 16-bit CRC value
 */
export function calculateCRC16(data: number[]): number {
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

/**
 * Internal: Create a 64-byte packet with magic header and type
 * Not exported - use the dedicated packet creation functions instead
 */
function buildPacket(type: number, data: number[]): Uint8Array {
  const packet = new Uint8Array(64);
  packet[0] = 0xaa; // Magic byte 1
  packet[1] = 0x55; // Magic byte 2
  packet[2] = type; // Packet type
  for (let i = 0; i < data.length && i + 3 < 64; i++) {
    packet[3 + i] = data[i];
  }
  return packet;
}

/**
 * Create a Type 0x01 Connect Request packet
 * Used for initial connection to query device info and trigger state dump
 * Structure: AA 55 01 00 00 C8 CF 00 ... (64 bytes)
 */
export function createConnectPacket(): Uint8Array {
  return buildPacket(0x01, [0x00, 0x00, 0xc8, 0xcf]);
}

/**
 * Create a Type 0x02 State Request packet
 * Requests full device state dump (BPM, genre, pattern, bank, time signature)
 * Structure: AA 55 02 00 90 00 0A 7C 00 ... (64 bytes)
 */
export function createStateRequestPacket(): Uint8Array {
  return buildPacket(0x02, [0x00, 0x90, 0x00, 0x0a, 0x7c]);
}

/**
 * Create a Type 0x02 Play/Stop control packet
 * Structure: AA 55 02 00 92 <play/stop> <extra bytes>
 */
export function createPlayStopPacket(isPlay: boolean): Uint8Array {
  if (isPlay) {
    // Play packet: AA 55 02 00 92 01 7C 3F 00 00 00 00
    return buildPacket(0x02, [
      0x00,
      CMD_MODE_PLAY_STOP,
      CMD_PLAY,
      0x7c,
      0x3f,
      0x00,
      0x00,
      0x00,
      0x00,
    ]);
  } else {
    // Stop packet: AA 55 02 00 92 00 6C 1E 10 3D DB 68
    return buildPacket(0x02, [
      0x00,
      CMD_MODE_PLAY_STOP,
      CMD_STOP,
      0x6c,
      0x1e,
      0x10,
      0x3d,
      0xdb,
      0x68,
    ]);
  }
}

/**
 * Create a Type 0x03 Settings Command packet with CRC checksum
 * Structure: AA 55 03 00 <mode> <param1> <param2> <crc_hi> <crc_lo>
 * CRC is calculated over: [0x03, 0x00, mode, param1, param2, ...]
 *
 * IMPORTANT: Requires valid CRC-16/GENIBUS checksum!
 */
export function createSettingsPacket(
  mode: number,
  params: number[]
): Uint8Array {
  // Data to calculate CRC over: packet type (0x03) + 0x00 + mode + params
  const crcData = [0x03, 0x00, mode, ...params];
  const crc = calculateCRC16(crcData);
  const crcHi = (crc >> 8) & 0xff;
  const crcLo = crc & 0xff;

  // Build packet: 0x00, mode, params..., crc_hi, crc_lo
  return buildPacket(0x03, [0x00, mode, ...params, crcHi, crcLo]);
}

/**
 * Create a BPM change packet (Type 0x03, Mode 0x96)
 * BPM is encoded as 16-bit little-endian: [bpm_lo, bpm_hi]
 * Range: 40-260 BPM
 *
 * Structure: AA 55 03 00 96 <bpm_lo> <bpm_hi> <crc_hi> <crc_lo>
 */
export function createBpmPacket(bpm: number): Uint8Array {
  const clampedBpm = Math.max(MIN_BPM, Math.min(MAX_BPM, bpm));
  const bpmLo = clampedBpm & 0xff;
  const bpmHi = (clampedBpm >> 8) & 0xff;
  return createSettingsPacket(CMD_MODE_BPM, [bpmLo, bpmHi]);
}

/**
 * Create a Bank/Slot change packet (Type 0x03, Mode 0x91)
 * Used to select a specific slot in the 11×7 grid
 *
 * Structure: AA 55 03 00 91 <bank> <slot> <crc_hi> <crc_lo>
 *
 * @param bank Bank index (0-10, displayed as Bank 1-11)
 * @param slot Slot index (0-6, displayed as Slot 1-7)
 */
export function createBankSlotPacket(bank: number, slot: number): Uint8Array {
  const clampedBank = Math.max(0, Math.min(NUM_BANKS - 1, bank));
  const clampedSlot = Math.max(0, Math.min(NUM_SLOTS - 1, slot));
  return createSettingsPacket(CMD_MODE_BANK_SLOT, [clampedBank, clampedSlot]);
}

/**
 * Create a Genre/Pattern change packet (Type 0x03, Mode 0x93)
 * Changes the pattern assigned to the current slot
 *
 * Structure: AA 55 03 00 93 <genre> <pattern> <crc_hi> <crc_lo>
 *
 * @param genre Genre index (0-10)
 * @param pattern Pattern index (0-10, displayed as Pattern 1-11)
 */
export function createGenrePatternPacket(genre: number, pattern: number): Uint8Array {
  const clampedGenre = Math.max(0, Math.min(NUM_GENRES - 1, genre));
  const clampedPattern = Math.max(0, Math.min(NUM_PATTERNS - 1, pattern));
  return createSettingsPacket(CMD_MODE_PATTERN, [clampedGenre, clampedPattern]);
}
