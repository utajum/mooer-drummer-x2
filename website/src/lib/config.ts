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

// Protocol state bytes
export const STATE_STOPPED = 0x92;
export const STATE_RUNNING = 0x95;
export const STATE_BPM_CHANGE = 0x96;
export const STATE_GENRE_PATTERN = 0x93;
export const STATE_BANK_CHANGE = 0x91;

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
