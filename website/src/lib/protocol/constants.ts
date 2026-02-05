// MOOER DRUMMER X2 - Device Configuration and Constants
// Ported from pedal2web/config.js

// USB Device identifiers
export const DRUMMER_X2 = {
  vendorId: 0x0483, // STMicroelectronics
  productId: 0x5703,
} as const;

// NOTE: Time signatures are now loaded directly from the device via Type 0x69 packet
// which contains the complete 77-slot grid with per-slot time signature data.
// No static lookup table needed!

// Bar length encoding (upper 2 bits of byte 8)
// Index 0 = 0b00, Index 1 = 0b01, etc.
export const BAR_LENGTHS = [8, 4, 1, 2] as const;

// Bar code to bar length mapping (used in Mode 0x97 and Type 0x69 parsing)
// Bar code is sent in confirmation packets (Mode 0x97) and slot records
export const BAR_CODE_MAP: Record<number, number> = {
  0x01: 2, // 2 bars
  0x02: 1, // 1 bar
  0x04: 4, // 4 bars
  0x08: 8, // 8 bars
};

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
export const STATE_TIME_SIG_CONFIRM = 0x94; // Time signature confirmation (byte5=num, byte6=den)
export const STATE_BAR_LENGTH_CONFIRM = 0x97; // Bar length confirmation (byte5=bar_code)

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
 * @deprecated Time signatures now come from Type 0x69 device packet directly
 * This function returns a fallback only - real data is in the slotGrid
 */
export function getTimeSignature(
  _genre: number | null,
  _pattern: number | null
): string {
  // Time signatures are now loaded from device via Type 0x69 packet
  // Return fallback - actual value comes from slotGrid[bank][slot].timeSig
  return "4/4";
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
  const match = /^(\d+)\//.exec(timeSig);
  if (match) {
    return Number.parseInt(match[1], 10);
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
