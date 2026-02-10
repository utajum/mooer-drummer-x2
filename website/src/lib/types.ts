// MOOER DRUMMER X2 - Core Type Definitions
// Branded types for type-safe protocol values + Result type for error handling

// Import constants for validation bounds
// NOTE: These imports are safe because constants.ts defines numeric constants
// BEFORE importing from this file, avoiding circular dependencies.
import {
  MIN_BPM,
  MAX_BPM,
  MAX_BANK_INDEX,
  MAX_SLOT_INDEX,
  MAX_GENRE_INDEX,
  MAX_PATTERN_INDEX,
  VALID_BAR_LENGTHS,
} from "./protocol/constants";

// =============================================================================
// BRANDED TYPES
// =============================================================================
// Branded types prevent accidentally mixing up similar number values.
// e.g., you can't pass a BankIndex where a SlotIndex is expected.

declare const __brand: unique symbol;
type Brand<T, B extends string> = T & { [__brand]: B };

// Protocol index types (all 0-indexed internally)
export type BankIndex = Brand<number, "BankIndex">; // 0-10 (11 banks)
export type SlotIndex = Brand<number, "SlotIndex">; // 0-6  (7 slots per bank)
export type GenreIndex = Brand<number, "GenreIndex">; // 0-10 (11 genres)
export type PatternIndex = Brand<number, "PatternIndex">; // 0-10 (11 patterns per genre)

// Value types
export type Bpm = Brand<number, "Bpm">; // MIN_BPM to MAX_BPM
export type BarLength = Brand<number, "BarLength">; // 1, 2, 4, or 8
export type BeatPosition = Brand<number, "BeatPosition">; // 0-99

// =============================================================================
// BRANDED TYPE CONSTRUCTORS
// =============================================================================
// These validate and create branded types. Returns null if invalid.
// Uses constants from constants.ts for validation bounds.

export function bankIndex(value: number): BankIndex | null {
  if (Number.isInteger(value) && value >= 0 && value <= MAX_BANK_INDEX) {
    return value as BankIndex;
  }
  return null;
}

export function slotIndex(value: number): SlotIndex | null {
  if (Number.isInteger(value) && value >= 0 && value <= MAX_SLOT_INDEX) {
    return value as SlotIndex;
  }
  return null;
}

export function genreIndex(value: number): GenreIndex | null {
  if (Number.isInteger(value) && value >= 0 && value <= MAX_GENRE_INDEX) {
    return value as GenreIndex;
  }
  return null;
}

export function patternIndex(value: number): PatternIndex | null {
  if (Number.isInteger(value) && value >= 0 && value <= MAX_PATTERN_INDEX) {
    return value as PatternIndex;
  }
  return null;
}

export function bpm(value: number): Bpm | null {
  if (Number.isInteger(value) && value >= MIN_BPM && value <= MAX_BPM) {
    return value as Bpm;
  }
  return null;
}

export function barLength(value: number): BarLength | null {
  if ((VALID_BAR_LENGTHS as readonly number[]).includes(value)) {
    return value as BarLength;
  }
  return null;
}

export function beatPosition(value: number): BeatPosition | null {
  if (Number.isInteger(value) && value >= 0 && value <= 99) {
    return value as BeatPosition;
  }
  return null;
}

// =============================================================================
// UNSAFE CONSTRUCTORS (for trusted internal use)
// =============================================================================
// Use these only when you've already validated the value or it comes from
// a trusted source (e.g., device response that's already been validated).

export const unsafe = {
  bankIndex: (v: number) => v as BankIndex,
  slotIndex: (v: number) => v as SlotIndex,
  genreIndex: (v: number) => v as GenreIndex,
  patternIndex: (v: number) => v as PatternIndex,
  bpm: (v: number) => v as Bpm,
  barLength: (v: number) => v as BarLength,
  beatPosition: (v: number) => v as BeatPosition,
};

// =============================================================================
// RESULT TYPE
// =============================================================================
// Explicit error handling without exceptions. Forces callers to handle errors.

export type Result<T, E = Error> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };

export const Ok = <T>(value: T): Result<T, never> => ({
  ok: true,
  value,
});

export const Err = <E>(error: E): Result<never, E> => ({
  ok: false,
  error,
});

// Helper to unwrap or throw (use sparingly, defeats the purpose)
export function unwrap<T, E>(result: Result<T, E>): T {
  if (result.ok) return result.value;
  throw result.error;
}

// Helper to unwrap with default value
export function unwrapOr<T, E>(result: Result<T, E>, defaultValue: T): T {
  return result.ok ? result.value : defaultValue;
}

// Helper to map over successful result
export function mapResult<T, U, E>(
  result: Result<T, E>,
  fn: (value: T) => U
): Result<U, E> {
  if (result.ok) return Ok(fn(result.value));
  return result;
}

// =============================================================================
// DEVICE ERROR TYPES
// =============================================================================

export type DeviceErrorCode =
  | "WEBHID_NOT_SUPPORTED"
  | "NO_DEVICE_SELECTED"
  | "DEVICE_NOT_FOUND"
  | "DEVICE_OPEN_FAILED"
  | "DEVICE_NOT_CONNECTED"
  | "SEND_FAILED"
  | "PERMISSION_DENIED"
  | "MIDI_INPUT_CONTROLLING";

export type DeviceError = {
  readonly code: DeviceErrorCode;
  readonly message: string;
  readonly cause?: unknown;
};

export function deviceError(
  code: DeviceErrorCode,
  message: string,
  cause?: unknown
): DeviceError {
  return { code, message, cause };
}

// =============================================================================
// MIDI ERROR TYPES
// =============================================================================

export type MidiErrorCode =
  | "WEBMIDI_NOT_SUPPORTED"
  | "MIDI_ACCESS_DENIED"
  | "NO_OUTPUT_SELECTED"
  | "OUTPUT_NOT_FOUND"
  | "NO_INPUT_SELECTED"
  | "INPUT_NOT_FOUND"
  | "SEND_FAILED";

export type MidiError = {
  readonly code: MidiErrorCode;
  readonly message: string;
  readonly cause?: unknown;
};

export function midiError(
  code: MidiErrorCode,
  message: string,
  cause?: unknown
): MidiError {
  return { code, message, cause };
}

// =============================================================================
// DISCRIMINATED UNION FOR PARSED PACKETS
// =============================================================================
// Type-safe representation of all packet types the device can send.

export type DeviceState = "RUNNING" | "STOPPED";
export type TempoMode = "global" | "parts";

export type ParsedPacket =
  | {
      readonly type: "device_info";
      readonly name: string;
      readonly firmware: string;
    }
  | {
      readonly type: "status";
      readonly state: DeviceState;
      readonly beatPosition: BeatPosition;
      readonly barLength: BarLength | null;
    }
  | {
      readonly type: "tempo_mode";
      readonly mode: TempoMode;
    }
  | {
      readonly type: "bpm_change";
      readonly bpm: Bpm;
    }
  | {
      readonly type: "genre_pattern";
      readonly genre: GenreIndex;
      readonly pattern: PatternIndex;
    }
  | {
      readonly type: "bank_slot";
      readonly bank: BankIndex;
      readonly slot: SlotIndex;
    }
  | {
      readonly type: "time_sig_confirm";
      readonly numerator: number;
      readonly denominator: number;
      readonly timeSig: string;
    }
  | {
      readonly type: "bar_length_confirm";
      readonly barLength: BarLength;
    }
  | {
      readonly type: "slot_grid";
      readonly globalBpm: Bpm | null;
      readonly slots: SlotRecord[];
    }
  | {
      readonly type: "unknown";
      readonly packetType: number;
      readonly raw: Uint8Array;
    };

// Slot record from Type 0x69 packet
export type SlotRecord = {
  readonly genreIndex: GenreIndex;
  readonly patternIndex: PatternIndex;
  readonly timeSig: string;
  readonly barLength: BarLength;
  readonly tempo: Bpm;
};

// =============================================================================
// TYPE GUARDS
// =============================================================================

export function isRunning(packet: ParsedPacket): packet is ParsedPacket & { type: "status"; state: "RUNNING" } {
  return packet.type === "status" && packet.state === "RUNNING";
}

export function isStopped(packet: ParsedPacket): packet is ParsedPacket & { type: "status"; state: "STOPPED" } {
  return packet.type === "status" && packet.state === "STOPPED";
}
