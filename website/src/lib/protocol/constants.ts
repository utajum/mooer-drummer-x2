// MOOER DRUMMER X2 - Device Configuration and Constants
// Ported from pedal2web/config.js
//
// =============================================================================
// IMPORTANT: Numeric constants are defined FIRST (before type imports)
// This allows types.ts to import these constants without circular dependencies
// =============================================================================

// USB Device identifiers
export const DRUMMER_X2 = {
  vendorId: 0x0483, // STMicroelectronics
  productId: 0x5703,
} as const;

// Protocol magic header
export const MAGIC_HEADER = [0xaa, 0x55] as const;

// =============================================================================
// GRID DIMENSIONS
// =============================================================================
// Device has 11 banks x 7 slots = 77 total slots
// Each slot can have one of 11 genres x 11 patterns = 121 pattern choices
export const NUM_BANKS = 11;
export const NUM_SLOTS = 7;
export const NUM_PATTERNS = 11;
export const NUM_GENRES = 11;

// Derived: Maximum valid indices (0-indexed)
export const MAX_BANK_INDEX = NUM_BANKS - 1; // 10
export const MAX_SLOT_INDEX = NUM_SLOTS - 1; // 6
export const MAX_GENRE_INDEX = NUM_GENRES - 1; // 10
export const MAX_PATTERN_INDEX = NUM_PATTERNS - 1; // 10

// =============================================================================
// BPM CONSTRAINTS
// =============================================================================
// Protocol uses 16-bit little-endian encoding: byte5=low, byte6=high
// Official manual states 40-260, but device actually accepts wider range!
// Tested working: 10-360+ BPM (beyond official MOOER Studio app limits)
export const MIN_BPM = 10;
export const MAX_BPM = 360;

// =============================================================================
// BAR LENGTHS
// =============================================================================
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

// Valid bar lengths for validation
export const VALID_BAR_LENGTHS = [1, 2, 4, 8] as const;

// =============================================================================
// GENRE NAMES
// =============================================================================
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

// =============================================================================
// MIDI CONSTANTS
// =============================================================================
// MIDI System Real-Time message constants (channel-less global messages)
export const MIDI_CLOCK = 0xf8; // Timing Clock (24 PPQ)
export const MIDI_START = 0xfa; // Start - begin playback from beginning
export const MIDI_CONTINUE = 0xfb; // Continue - resume from current position
export const MIDI_STOP = 0xfc; // Stop - stop playback
export const MIDI_SONG_POSITION = 0xf2; // Song Position Pointer (SPP)

// MIDI Clock pulses per quarter note
export const PPQ = 24;

// =============================================================================
// PACKET TYPE BYTES (byte 2 of every packet)
// =============================================================================
export const PacketType = {
  /** Host -> Device: Initial connection request */
  ConnectRequest: 0x01,
  /** Bidirectional: Status packets (state, beat position) */
  Status: 0x02,
  /** Bidirectional: Settings changes (BPM, genre, bank) */
  Settings: 0x03,
  /** Device -> Host: Device info (name, firmware) */
  DeviceInfo: 0x31,
  /** Device -> Host: Extended status with full slot grid */
  ExtendedStatus: 0x69,
} as const;

export type PacketType = (typeof PacketType)[keyof typeof PacketType];

// =============================================================================
// MODE BYTES (byte 4 of Type 0x02/0x03 packets)
// =============================================================================
export const ModeCode = {
  // Status modes (Type 0x02)
  StateRequest: 0x90,
  Stopped: 0x92,
  Running: 0x95,
  TempoModeStatus: 0x9a,
  ExtendedStatusMode: 0x98,

  // Settings modes (Type 0x03)
  BankSlot: 0x91,
  GenrePattern: 0x93,
  TimeSigConfirm: 0x94,
  BpmChange: 0x96,
  BarLengthConfirm: 0x97,
  SaveConfirm: 0x9c, // Device -> Host confirmation after SAVE (Type 0x01 Mode 0x9C)
} as const;

export type ModeCode = (typeof ModeCode)[keyof typeof ModeCode];

// Legacy aliases for backward compatibility
export const STATE_STOPPED = ModeCode.Stopped;
export const STATE_RUNNING = ModeCode.Running;
export const STATE_BPM_CHANGE = ModeCode.BpmChange;
export const STATE_GENRE_PATTERN = ModeCode.GenrePattern;
export const STATE_BANK_CHANGE = ModeCode.BankSlot;
export const STATE_TIME_SIG_CONFIRM = ModeCode.TimeSigConfirm;
export const STATE_BAR_LENGTH_CONFIRM = ModeCode.BarLengthConfirm;

// Beat position resolution (subdivisions per beat)
// Formula: maxBeatPosition = barLength × beatsPerBar × BEAT_RESOLUTION
// Example: 4-bar 4/4 pattern = 4 × 4 × 3 = 48
export const BEAT_RESOLUTION = 3;

// Command modes (for sending to device)
// Note: These reuse ModeCode values - same byte, different direction
export const CMD_MODE_BANK_SLOT = ModeCode.BankSlot;
export const CMD_MODE_PLAY_STOP = ModeCode.Stopped; // 0x92 used for play/stop commands
export const CMD_MODE_PATTERN = ModeCode.GenrePattern;
export const CMD_MODE_BPM = ModeCode.BpmChange;

// Play/Stop command bytes (byte 5 when mode is 0x92)
export const CMD_PLAY = 0x01;
export const CMD_STOP = 0x00;

// =============================================================================
// RE-EXPORT TYPES (after all constants are defined)
// =============================================================================
// Re-export core types for convenience
export type {
  BankIndex,
  SlotIndex,
  GenreIndex,
  PatternIndex,
  Bpm,
  BarLength,
  BeatPosition,
  ParsedPacket,
  SlotRecord,
  DeviceError,
  MidiError,
  Result,
} from "../types";

export {
  bankIndex,
  slotIndex,
  genreIndex,
  patternIndex,
  bpm,
  barLength,
  beatPosition,
  unsafe,
  Ok,
  Err,
  unwrap,
  unwrapOr,
  deviceError,
  midiError,
} from "../types";

// =============================================================================
// HELPER FUNCTIONS
// =============================================================================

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
 * Check if a BPM value is valid
 */
export function isValidBpm(value: number): boolean {
  return Number.isInteger(value) && value >= MIN_BPM && value <= MAX_BPM;
}

/**
 * Check if a bank index is valid
 */
export function isValidBankIndex(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= MAX_BANK_INDEX;
}

/**
 * Check if a slot index is valid
 */
export function isValidSlotIndex(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= MAX_SLOT_INDEX;
}

/**
 * Check if a genre index is valid
 */
export function isValidGenreIndex(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= MAX_GENRE_INDEX;
}

/**
 * Check if a pattern index is valid
 */
export function isValidPatternIndex(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= MAX_PATTERN_INDEX;
}
