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

// Command modes (for sending to device)
export const CMD_MODE_BANK_SLOT = 0x91;     // Select bank/slot
export const CMD_MODE_PLAY_STOP = 0x92;     // Play/Stop control
export const CMD_MODE_PATTERN = 0x93;       // Change pattern for current slot
export const CMD_MODE_BPM = 0x96;           // Change tempo

// Play/Stop command bytes
export const CMD_PLAY = 0x01;
export const CMD_STOP = 0x00;

// Grid dimensions
export const NUM_BANKS = 7;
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
 * Create a 64-byte request packet for the DRUMMER X2
 */
export function createRequestPacket(type: number, data?: number[]): Uint8Array {
  const packet = new Uint8Array(64);
  packet[0] = 0xaa; // Magic byte 1
  packet[1] = 0x55; // Magic byte 2
  packet[2] = type; // Packet type
  if (data) {
    for (let i = 0; i < data.length && i + 3 < 64; i++) {
      packet[3 + i] = data[i];
    }
  }
  return packet;
}

/**
 * Create a Type 0x03 settings command packet with CRC checksum
 * Structure: aa 55 03 00 <mode> <param1> <param2> <crc_hi> <crc_lo>
 * CRC is calculated over: [0x03, 0x00, mode, param1, param2, ...]
 */
export function createSettingsPacket(mode: number, params: number[]): Uint8Array {
  // Data to calculate CRC over: packet type (0x03) + 0x00 + mode + params
  const crcData = [0x03, 0x00, mode, ...params];
  const crc = calculateCRC16(crcData);
  const crcHi = (crc >> 8) & 0xff;
  const crcLo = crc & 0xff;
  
  // Build packet: 0x00, mode, params..., crc_hi, crc_lo
  return createRequestPacket(0x03, [0x00, mode, ...params, crcHi, crcLo]);
}

/**
 * Create a Type 0x02 control command packet (for play/stop)
 * Structure: aa 55 02 00 92 <play/stop> <extra bytes>
 */
export function createPlayStopPacket(isPlay: boolean): Uint8Array {
  if (isPlay) {
    // Play packet: aa 55 02 00 92 01 7c 3f 00 00 00 00
    return createRequestPacket(0x02, [0x00, CMD_MODE_PLAY_STOP, CMD_PLAY, 0x7c, 0x3f, 0x00, 0x00, 0x00, 0x00]);
  } else {
    // Stop packet: aa 55 02 00 92 00 6c 1e 10 3d db 68
    return createRequestPacket(0x02, [0x00, CMD_MODE_PLAY_STOP, CMD_STOP, 0x6c, 0x1e, 0x10, 0x3d, 0xdb, 0x68]);
  }
}
