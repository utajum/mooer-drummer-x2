// MOOER DRUMMER X2 - Pure Packet Parser
// Parses raw USB HID packets into typed ParsedPacket union
// This module is PURE - no side effects, no store updates, no UI

import {
  type ParsedPacket,
  type SlotRecord,
  type DeviceState,
  type TempoMode,
  unsafe,
} from "../types";

import {
  MAGIC_HEADER,
  PacketType,
  ModeCode,
  BAR_LENGTHS,
  BAR_CODE_MAP,
  NUM_BANKS,
  NUM_SLOTS,
  MIN_BPM,
  MAX_BPM,
  MAX_GENRE_INDEX,
  MAX_PATTERN_INDEX,
} from "./constants";

// =============================================================================
// MAIN PARSER
// =============================================================================

/**
 * Parse a raw USB HID packet into a typed ParsedPacket
 *
 * This is a PURE function - no side effects.
 * All state updates and UI changes should happen in the caller.
 *
 * @param data - Raw 64-byte packet from device
 * @returns Typed ParsedPacket discriminated union
 */
export function parsePacket(data: Uint8Array): ParsedPacket {
  // Minimum packet length check
  if (data.length < 4) {
    return { type: "unknown", packetType: 0, raw: data };
  }

  // Verify magic header
  if (data[0] !== MAGIC_HEADER[0] || data[1] !== MAGIC_HEADER[1]) {
    return { type: "unknown", packetType: 0, raw: data };
  }

  const packetType = data[2];

  switch (packetType) {
    case PacketType.DeviceInfo:
      return parseDeviceInfo(data);
    case PacketType.Status:
      return parseStatus(data);
    case PacketType.Settings:
      return parseSettings(data);
    case PacketType.ExtendedStatus:
      return parseExtendedStatus(data);
    default:
      return { type: "unknown", packetType, raw: data };
  }
}

// =============================================================================
// PACKET TYPE PARSERS
// =============================================================================

/**
 * Parse Type 0x31: Device Info packet
 */
function parseDeviceInfo(data: Uint8Array): ParsedPacket {
  // Extract device name (bytes 5-20, null-terminated ASCII)
  const nameBytes = data.slice(5, 21);
  const name = String.fromCodePoint(...nameBytes).split("\0")[0] || "Unknown";

  // Extract firmware version (look for "V1.x.x" or "V2.x.x" pattern)
  let firmware = "Unknown";
  const versionRegex = /^V\d+\.\d+\.\d+/;

  for (let i = 0; i < data.length - 7; i++) {
    // Look for 'V' followed by '1' or '2' (ASCII 0x56, 0x31/0x32)
    if (data[i] === 0x56 && (data[i + 1] === 0x31 || data[i + 1] === 0x32)) {
      const fwBytes = data.slice(i, i + 8);
      const extracted = String.fromCodePoint(...fwBytes).split("\0")[0];
      if (versionRegex.exec(extracted)) {
        firmware = extracted;
        break;
      }
    }
  }

  return { type: "device_info", name, firmware };
}

/**
 * Parse Type 0x02: Status packet
 *
 * Mode 0x95 = beat-position record (only sent while RUNNING, byte5 = beat)
 * Mode 0x92 = TRANSPORT record with the play flag in byte5:
 *   byte5 = 0x01 -> RUNNING, byte5 = 0x00 -> STOPPED
 *
 * The 0x92 record uses the protocol's write-to-read pattern (like 0x9A):
 * the PLAY command is literally [02 00 92 01 7C 3F] and STOP is
 * [02 00 92 00 6C 1E] - the same record the device dumps as status.
 * Treating every 0x92 as STOPPED caused STOPPED->RUNNING flapping on every
 * state request during playback (and MIDI Stop/Start storms downstream).
 */
function parseStatus(data: Uint8Array): ParsedPacket {
  if (data.length < 9) {
    return { type: "unknown", packetType: PacketType.Status, raw: data };
  }

  const modeByte = data[4];
  const byte5 = data[5];
  const timeSigByte = data[8];

  // Check for tempo mode status (Mode 0x9A)
  if (modeByte === ModeCode.TempoModeStatus) {
    const mode: TempoMode = byte5 === 0x01 ? "parts" : "global";
    return { type: "tempo_mode", mode };
  }

  // Regular status packet (running/stopped state)
  let state: DeviceState;
  let beatValue: number;
  if (modeByte === ModeCode.Running) {
    // Beat-position record: byte5 is the beat counter
    state = "RUNNING";
    beatValue = byte5;
  } else if (modeByte === ModeCode.Stopped) {
    // Transport record: byte5 is the play flag, NOT a beat position
    state = byte5 === 0x01 ? "RUNNING" : "STOPPED";
    beatValue = 0;
  } else {
    // Unknown mode byte - treat as unknown packet
    return { type: "unknown", packetType: PacketType.Status, raw: data };
  }

  const beatPosition = unsafe.beatPosition(beatValue);

  // Extract bar length (upper 2 bits of byte 8)
  const barCode = (timeSigByte >> 6) & 0x03;
  const barLengthValue = BAR_LENGTHS[barCode];
  const barLength = barLengthValue ? unsafe.barLength(barLengthValue) : null;

  return { type: "status", state, beatPosition, barLength };
}

/**
 * Parse Type 0x03: Settings packet
 */
function parseSettings(data: Uint8Array): ParsedPacket {
  if (data.length < 7) {
    return { type: "unknown", packetType: PacketType.Settings, raw: data };
  }

  const mode = data[4];
  const byte5 = data[5];
  const byte6 = data[6];

  switch (mode) {
    case ModeCode.BpmChange: {
      // BPM is 16-bit little-endian
      const bpmValue = byte5 + byte6 * 256;
      return { type: "bpm_change", bpm: unsafe.bpm(bpmValue) };
    }

    case ModeCode.GenrePattern: {
      return {
        type: "genre_pattern",
        genre: unsafe.genreIndex(byte5),
        pattern: unsafe.patternIndex(byte6),
      };
    }

    case ModeCode.BankSlot: {
      return {
        type: "bank_slot",
        bank: unsafe.bankIndex(byte5),
        slot: unsafe.slotIndex(byte6),
      };
    }

    case ModeCode.TimeSigConfirm: {
      const numerator = byte5;
      const denominator = byte6;
      const timeSig = `${numerator}/${denominator}`;
      return { type: "time_sig_confirm", numerator, denominator, timeSig };
    }

    case ModeCode.BarLengthConfirm: {
      const barLengthValue = BAR_CODE_MAP[byte5] ?? 4;
      return {
        type: "bar_length_confirm",
        barLength: unsafe.barLength(barLengthValue),
      };
    }

    default:
      return { type: "unknown", packetType: PacketType.Settings, raw: data };
  }
}

/**
 * Parse Type 0x69: Extended Status packet
 * Contains the complete 77-slot grid (11 banks x 7 slots)
 */
function parseExtendedStatus(data: Uint8Array): ParsedPacket {
  if (data.length < 6) {
    return {
      type: "unknown",
      packetType: PacketType.ExtendedStatus,
      raw: data,
    };
  }

  // Global BPM at byte 5
  const globalBpmValue = data[5];
  const globalBpm =
    globalBpmValue >= MIN_BPM && globalBpmValue <= MAX_BPM
      ? unsafe.bpm(globalBpmValue)
      : null;

  // Parse slot records starting at byte 6
  // Each record is 8 bytes, up to 77 records total
  const slots: SlotRecord[] = [];
  const slotData = data.slice(6);

  for (
    let i = 0;
    i + 7 < slotData.length && slots.length < NUM_BANKS * NUM_SLOTS;
    i += 8
  ) {
    const record = parseSlotRecord(slotData, i);
    if (record) {
      slots.push(record);
    }
  }

  return { type: "slot_grid", globalBpm, slots };
}

/**
 * Parse a single slot record from Type 0x69 data
 *
 * Record format (8 bytes):
 * [0]: Reserved (0x00)
 * [1]: Bar code (0x01=2bar, 0x02=1bar, 0x04=4bar, 0x08=8bar)
 * [2]: Reserved (0x00)
 * [3]: Genre index (0-10)
 * [4]: Pattern index (0-10)
 * [5]: Time sig numerator (3, 4, 6, 7)
 * [6]: Time sig denominator (4, 8)
 * [7]: Tempo (BPM)
 */
function parseSlotRecord(data: Uint8Array, offset: number): SlotRecord | null {
  const b0 = data[offset];
  const barCode = data[offset + 1];
  const b2 = data[offset + 2];
  const genreNum = data[offset + 3];
  const patternNum = data[offset + 4];
  const timeSigNum = data[offset + 5];
  const timeSigDenom = data[offset + 6];
  const tempo = data[offset + 7];

  // Validate reserved bytes
  // NOTE: b0 is NOT always 0x00 - firmware uses it for flags (e.g., b0=1 for modified/saved slots)
  // Only check b2 which appears to be truly reserved
  if (b2 !== 0x00) {
    return null;
  }

  // Validate bar code
  if (!(barCode in BAR_CODE_MAP)) {
    return null;
  }

  // Validate genre, pattern, and tempo using constants
  if (
    genreNum > MAX_GENRE_INDEX ||
    patternNum > MAX_PATTERN_INDEX ||
    tempo < MIN_BPM ||
    tempo > MAX_BPM
  ) {
    return null;
  }

  return {
    genreIndex: unsafe.genreIndex(genreNum),
    patternIndex: unsafe.patternIndex(patternNum),
    timeSig: `${timeSigNum}/${timeSigDenom}`,
    barLength: unsafe.barLength(BAR_CODE_MAP[barCode]),
    tempo: unsafe.bpm(tempo),
  };
}

// =============================================================================
// HELPER FUNCTIONS
// =============================================================================

/**
 * Check if a packet has valid magic header
 */
export function hasValidHeader(data: Uint8Array): boolean {
  return (
    data.length >= 2 &&
    data[0] === MAGIC_HEADER[0] &&
    data[1] === MAGIC_HEADER[1]
  );
}

/**
 * Get the packet type from raw data
 */
export function getPacketType(data: Uint8Array): number | null {
  if (data.length < 3) return null;
  if (!hasValidHeader(data)) return null;
  return data[2];
}

/**
 * Check if packet is a specific type
 */
export function isPacketType(data: Uint8Array, type: PacketType): boolean {
  return getPacketType(data) === type;
}

// =============================================================================
// TYPE GUARDS FOR PARSED PACKETS
// =============================================================================

export function isDeviceInfo(
  packet: ParsedPacket
): packet is ParsedPacket & { type: "device_info" } {
  return packet.type === "device_info";
}

export function isStatus(
  packet: ParsedPacket
): packet is ParsedPacket & { type: "status" } {
  return packet.type === "status";
}

export function isBpmChange(
  packet: ParsedPacket
): packet is ParsedPacket & { type: "bpm_change" } {
  return packet.type === "bpm_change";
}

export function isGenrePattern(
  packet: ParsedPacket
): packet is ParsedPacket & { type: "genre_pattern" } {
  return packet.type === "genre_pattern";
}

export function isBankSlot(
  packet: ParsedPacket
): packet is ParsedPacket & { type: "bank_slot" } {
  return packet.type === "bank_slot";
}

export function isSlotGrid(
  packet: ParsedPacket
): packet is ParsedPacket & { type: "slot_grid" } {
  return packet.type === "slot_grid";
}

export function isTempoMode(
  packet: ParsedPacket
): packet is ParsedPacket & { type: "tempo_mode" } {
  return packet.type === "tempo_mode";
}

export function isUnknown(
  packet: ParsedPacket
): packet is ParsedPacket & { type: "unknown" } {
  return packet.type === "unknown";
}
