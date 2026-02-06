// MOOER DRUMMER X2 - Packet Builders
// CRC-16 checksum and packet construction for device commands

import {
  CMD_MODE_PLAY_STOP,
  CMD_MODE_BPM,
  CMD_MODE_BANK_SLOT,
  CMD_MODE_PATTERN,
  CMD_PLAY,
  CMD_STOP,
  MIN_BPM,
  MAX_BPM,
  NUM_BANKS,
  NUM_SLOTS,
  NUM_GENRES,
  NUM_PATTERNS,
  MAGIC_HEADER,
  PacketType,
  ModeCode,
  type BankIndex,
  type SlotIndex,
  type GenreIndex,
  type PatternIndex,
  type Bpm,
} from "./constants";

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

/** Packet size in bytes (USB HID report size) */
export const PACKET_SIZE = 64;

/**
 * Internal: Create a 64-byte packet with magic header and type
 * Not exported - use the dedicated packet creation functions instead
 */
function buildPacket(type: PacketType | number, data: number[]): Uint8Array {
  const packet = new Uint8Array(PACKET_SIZE);
  packet[0] = MAGIC_HEADER[0];
  packet[1] = MAGIC_HEADER[1];
  packet[2] = type;
  for (let i = 0; i < data.length && i + 3 < PACKET_SIZE; i++) {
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
  return buildPacket(PacketType.ConnectRequest, [0x00, 0x00, 0xc8, 0xcf]);
}

/**
 * Create a Type 0x02 State Request packet
 * Requests full device state dump (BPM, genre, pattern, bank, time signature)
 * Structure: AA 55 02 00 90 00 0A 7C 00 ... (64 bytes)
 */
export function createStateRequestPacket(): Uint8Array {
  return buildPacket(PacketType.Status, [0x00, ModeCode.StateRequest, 0x00, 0x0a, 0x7c]);
}

/**
 * Create a Type 0x02 Play control packet
 * Structure: AA 55 02 00 92 01 7C 3F 00 00 00 00
 */
export function createPlayPacket(): Uint8Array {
  return buildPacket(PacketType.Status, [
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
}

/**
 * Create a Type 0x02 Stop control packet
 * Structure: AA 55 02 00 92 00 6C 1E 10 3D DB 68
 */
export function createStopPacket(): Uint8Array {
  return buildPacket(PacketType.Status, [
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

/**
 * Create a Type 0x03 Settings Command packet with CRC checksum
 * Structure: AA 55 03 00 <mode> <param1> <param2> <crc_hi> <crc_lo>
 * CRC is calculated over: [0x03, 0x00, mode, param1, param2, ...]
 *
 * IMPORTANT: Requires valid CRC-16/GENIBUS checksum!
 */
export function createSettingsPacket(
  mode: ModeCode | number,
  params: number[]
): Uint8Array {
  // Data to calculate CRC over: packet type (0x03) + 0x00 + mode + params
  const crcData = [PacketType.Settings, 0x00, mode, ...params];
  const crc = calculateCRC16(crcData);
  const crcHi = (crc >> 8) & 0xff;
  const crcLo = crc & 0xff;

  // Build packet: 0x00, mode, params..., crc_hi, crc_lo
  return buildPacket(PacketType.Settings, [0x00, mode, ...params, crcHi, crcLo]);
}

/**
 * Create a BPM change packet (Type 0x03, Mode 0x96)
 * BPM is encoded as 16-bit little-endian: [bpm_lo, bpm_hi]
 * Range: 10-360 BPM (extended beyond official 40-260)
 *
 * Structure: AA 55 03 00 96 <bpm_lo> <bpm_hi> <crc_hi> <crc_lo>
 *
 * @param value - BPM value (Bpm branded type or raw number)
 */
export function createBpmPacket(value: Bpm | number): Uint8Array {
  const clampedBpm = Math.max(MIN_BPM, Math.min(MAX_BPM, value));
  const bpmLo = clampedBpm & 0xff;
  const bpmHi = (clampedBpm >> 8) & 0xff;
  return createSettingsPacket(ModeCode.BpmChange, [bpmLo, bpmHi]);
}

/**
 * Create a Bank/Slot change packet (Type 0x03, Mode 0x91)
 * Used to select a specific slot in the 11x7 grid
 *
 * Structure: AA 55 03 00 91 <bank> <slot> <crc_hi> <crc_lo>
 *
 * @param bank - Bank index (BankIndex branded type or 0-10)
 * @param slot - Slot index (SlotIndex branded type or 0-6)
 */
export function createBankSlotPacket(
  bank: BankIndex | number,
  slot: SlotIndex | number
): Uint8Array {
  const clampedBank = Math.max(0, Math.min(NUM_BANKS - 1, bank));
  const clampedSlot = Math.max(0, Math.min(NUM_SLOTS - 1, slot));
  return createSettingsPacket(ModeCode.BankSlot, [clampedBank, clampedSlot]);
}

/**
 * Create a Genre/Pattern change packet (Type 0x03, Mode 0x93)
 * Changes the pattern assigned to the current slot
 *
 * Structure: AA 55 03 00 93 <genre> <pattern> <crc_hi> <crc_lo>
 *
 * @param genre - Genre index (GenreIndex branded type or 0-10)
 * @param pattern - Pattern index (PatternIndex branded type or 0-10)
 */
export function createGenrePatternPacket(
  genre: GenreIndex | number,
  pattern: PatternIndex | number
): Uint8Array {
  const clampedGenre = Math.max(0, Math.min(NUM_GENRES - 1, genre));
  const clampedPattern = Math.max(0, Math.min(NUM_PATTERNS - 1, pattern));
  return createSettingsPacket(ModeCode.GenrePattern, [clampedGenre, clampedPattern]);
}

// =============================================================================
// TYPE-SAFE PACKET BUILDERS (require branded types)
// =============================================================================
// These versions require branded types and won't accept raw numbers.
// Use these when you want compile-time validation.

/**
 * Type-safe BPM packet - requires Bpm branded type
 */
export function bpmPacket(value: Bpm): Uint8Array {
  return createBpmPacket(value);
}

/**
 * Type-safe Bank/Slot packet - requires branded types
 */
export function bankSlotPacket(bank: BankIndex, slot: SlotIndex): Uint8Array {
  return createBankSlotPacket(bank, slot);
}

/**
 * Type-safe Genre/Pattern packet - requires branded types
 */
export function genrePatternPacket(
  genre: GenreIndex,
  pattern: PatternIndex
): Uint8Array {
  return createGenrePatternPacket(genre, pattern);
}
