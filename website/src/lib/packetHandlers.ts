// MOOER DRUMMER X2 - USB HID Packet Handlers
// Parses incoming packets and updates device state

import { deviceStore, getDeviceState, type SlotInfo, type PatternMetadata } from "../stores/deviceStore";
import { getMidiState } from "../stores/midiStore";
import {
  BAR_LENGTHS,
  GENRES,
  getTimeSignature,
  STATE_STOPPED,
  STATE_RUNNING,
  STATE_BPM_CHANGE,
  STATE_GENRE_PATTERN,
  STATE_BANK_CHANGE,
  NUM_BANKS,
  NUM_SLOTS,
} from "./config";
import { addOutput } from "./uiHelpers";
import {
  onDrummerStateChange,
  onDrummerBpmChange,
  sendMIDISongPosition,
} from "./midiSync";

// Buffer for accumulating Type 0x69 pattern metadata across multiple packets
let patternDataBuffer: number[] = [];

// Flag to track if we're in enumeration mode (querying all slots)
let isEnumeratingSlots = false;
let enumerationCallback: (() => void) | null = null;

/**
 * Handle incoming HID input report
 */
export function handleInputReport(event: HIDInputReportEvent): void {
  const data = new Uint8Array(event.data.buffer);
  handlePacket(data);
}

/**
 * Main packet dispatcher
 */
export function handlePacket(packet: Uint8Array): void {
  if (packet.length < 4) return;

  // Verify magic header
  if (packet[0] !== 0xaa || packet[1] !== 0x55) {
    return;
  }

  const type = packet[2];
  const typeHex = `0x${type.toString(16).toUpperCase().padStart(2, "0")}`;

  addOutput(`Received packet type ${typeHex}`, "PACKET", packet);

  switch (type) {
    case 0x31:
      handleDeviceInfo(packet);
      break;
    case 0x02:
      handleStatusPacket(packet);
      break;
    case 0x03:
      handleSettingsPacket(packet);
      break;
    case 0x69:
      handleExtendedStatus(packet);
      break;
  }
}

/**
 * Handle Type 0x31: Device Info packet
 * Contains device name and firmware version
 */
function handleDeviceInfo(packet: Uint8Array): void {
  // Reset pattern data buffer and enumeration state on new connection
  patternDataBuffer = [];
  isEnumeratingSlots = false;
  enumerationCallback = null;
  deviceStore.getState().setEnumerationState("idle");
  deviceStore.getState().setEnumerationProgress(0);
  
  // Extract device name (bytes 5-20)
  const nameBytes = packet.slice(5, 21);
  const name = String.fromCharCode(...nameBytes).split("\0")[0];

  // Extract firmware version (look for "V" pattern)
  let firmware = "Unknown";
  for (let i = 0; i < packet.length - 7; i++) {
    if (
      packet[i] === 0x56 &&
      (packet[i + 1] === 0x31 || packet[i + 1] === 0x32)
    ) {
      // "V1" or "V2"
      const fwBytes = packet.slice(i, i + 8);
      const extracted = String.fromCharCode(...fwBytes).split("\0")[0];
      if (extracted.match(/^V\d+\.\d+\.\d+/)) {
        firmware = extracted;
        break;
      }
    }
  }

  deviceStore.getState().setDeviceInfo(name || "Unknown", firmware);
  addOutput(`Device: ${name || "Unknown"}, Firmware: ${firmware}`, "INFO");
}

// Tempo mode status mode byte (Type 0x02, Mode 0x9A)
const STATE_TEMPO_MODE_STATUS = 0x9a;

/**
 * Handle Type 0x02: Status packet
 * Contains running state, beat position, time signature, bar length
 * Also handles Mode 0x9A for tempo mode status
 */
function handleStatusPacket(packet: Uint8Array): void {
  if (packet.length < 9) return;

  const state = getDeviceState();
  const midiState = getMidiState();

  const stateByte = packet[4];
  const beatPos = packet[5];
  const timeSigByte = packet[8];

  // Check for tempo mode status packet (Mode 0x9A)
  // Byte 5 indicates: 0x00 = Global, 0x01 = Parts
  if (stateByte === STATE_TEMPO_MODE_STATUS) {
    const tempoModeValue = packet[5];
    const newMode = tempoModeValue === 0x01 ? "parts" : "global";
    
    // Log the mode
    if (state.tempoMode !== newMode) {
      addOutput(`Tempo Mode changed: ${newMode === "global" ? "Global" : "Parts"}`, "SETTINGS_CHANGE");
    } else {
      addOutput(`Tempo Mode: ${newMode === "global" ? "Global" : "Parts"}`, "INFO");
    }
    
    // Update store (will trigger subscribers only if value changed)
    deviceStore.getState().setTempoMode(newMode);
    
    // Also directly update the UI element (in case store value didn't change)
    const tempoModeEl = document.getElementById("tempoModeDisplay");
    if (tempoModeEl) {
      const displayText = newMode === "global" ? "Global" : "Parts";
      tempoModeEl.textContent = displayText;
      tempoModeEl.className = newMode === "global" 
        ? "data-value mode-global" 
        : "data-value mode-parts";
    }
    
    return; // This is a separate packet type, don't continue with state parsing
  }

  // Parse state: 0x92 = STOPPED, 0x95 = RUNNING
  if (!state.connectionComplete) {
    // During init: only set state once, don't trigger callbacks
    if (state.currentState === null) {
      if (stateByte === STATE_STOPPED) {
        deviceStore.getState().setState("STOPPED");
        addOutput("Initial state: STOPPED", "STATE_CHANGE");
      } else if (stateByte === STATE_RUNNING) {
        deviceStore.getState().setState("RUNNING");
        addOutput("Initial state: RUNNING", "STATE_CHANGE");
      }
    }
  } else {
    // After init complete: handle actual state changes
    // STOPPED state (0x92) is always trusted
    if (stateByte === STATE_STOPPED && state.currentState === "RUNNING") {
      deviceStore.getState().setState("STOPPED");
      deviceStore.getState().setPlayingBankSlot(null, null);
      addOutput("State changed: STOPPED", "STATE_CHANGE");
      onDrummerStateChange("STOPPED");
    } else if (
      stateByte === STATE_RUNNING &&
      state.currentState === "STOPPED"
    ) {
      // RUNNING state (0x95) requires beat position verification
      // When truly playing, beat position advances. Stale packets have beatPos=0
      const prevBeatPos = state.beatPosition ?? 0;
      const isReallyPlaying = beatPos > 0 || beatPos > prevBeatPos;
      
      if (!isReallyPlaying) {
        // Stale 0x95 packet with beatPos=0, ignore it
        return;
      }
      
      deviceStore.getState().setState("RUNNING");
      // Set the playing slot to the currently selected slot
      if (state.selectedBank !== null && state.selectedSlot !== null) {
        deviceStore.getState().setPlayingBankSlot(state.selectedBank, state.selectedSlot);
      } else if (state.currentBank !== null) {
        const slot = state.currentSlot !== null ? state.currentSlot : 0;
        deviceStore.getState().setPlayingBankSlot(state.currentBank, slot);
      }
      addOutput("State changed: RUNNING", "STATE_CHANGE");
      onDrummerStateChange("RUNNING");
    }
  }

  // Update beat position and detect pattern loop for MIDI resync
  const prevBeatPos = state.beatPosition;
  deviceStore.getState().setBeatPosition(beatPos);

  // Detect pattern loop (beat position wrapped from high to low)
  // Send SPP(0) to resync external MIDI gear
  if (
    midiState.isSyncing &&
    prevBeatPos !== null &&
    prevBeatPos > 10 &&
    beatPos < 5
  ) {
    sendMIDISongPosition(0);
  }

  // Extract bar length (upper 2 bits of byte 8)
  // Only read bar length if we haven't set it yet
  if (state.currentBarLength === null) {
    const barCode = (timeSigByte >> 6) & 0x03;
    deviceStore.getState().setBarLength(BAR_LENGTHS[barCode]);
  }
}

/**
 * Handle Type 0x03: Settings packet
 * Contains BPM, genre/pattern, bank changes
 */
function handleSettingsPacket(packet: Uint8Array): void {
  if (packet.length < 7) return;

  const state = getDeviceState();
  const mode = packet[4];

  // Mode 0x96: BPM change
  // BPM is encoded as 16-bit little-endian: byte5=low, byte6=high
  if (mode === STATE_BPM_CHANGE) {
    const bpmLo = packet[5];
    const bpmHi = packet[6];
    const bpm = bpmLo + (bpmHi * 256);
    
    if (bpm !== state.currentBpm) {
      const oldBpm = state.currentBpm;
      deviceStore.getState().setBpm(bpm);
      
      // Only log if not in enumeration mode (to avoid log spam)
      if (!isEnumeratingSlots) {
        const delta = oldBpm ? bpm - oldBpm : 0;
        const deltaStr = oldBpm ? ` (${delta > 0 ? "+" : ""}${delta})` : "";
        addOutput(`BPM changed: ${bpm}${deltaStr}`, "BPM_CHANGE");
      }

      // Only trigger MIDI sync after connection complete
      if (state.connectionComplete) {
        onDrummerBpmChange(bpm);
      }
      
      // Update the current slot's tempo in the grid
      if (state.currentBank !== null && state.currentSlot !== null) {
        const existingSlot = state.slotGrid[state.currentBank]?.[state.currentSlot];
        if (existingSlot) {
          deviceStore.getState().setSlotInfo(state.currentBank, state.currentSlot, {
            ...existingSlot,
            tempo: bpm,
          });
        }
      }
    }
  }
  // Mode 0x93: Genre/Pattern change
  else if (mode === STATE_GENRE_PATTERN) {
    const genreNum = packet[5];
    const pattern = packet[6];
    const genre = GENRES[genreNum] || "Unknown";

    if (
      genreNum !== state.currentGenreNum ||
      pattern !== state.currentPattern
    ) {
      const timeSig = getTimeSignature(genreNum, pattern);
      deviceStore.getState().setGenrePattern(genreNum, genre, pattern, timeSig);
      
      // Only log if not in enumeration mode (to avoid log spam)
      if (!isEnumeratingSlots) {
        addOutput(
          `Genre/Pattern changed: ${genre} / Pattern ${pattern + 1}`,
          "SETTINGS_CHANGE"
        );
      }
    }
    
    // Update the slot grid with this slot's genre/pattern info
    // This works both during enumeration and normal use
    if (state.currentBank !== null && state.currentSlot !== null) {
      const timeSig = getTimeSignature(genreNum, pattern);
      const patternMeta = deviceStore.getState().getPatternMetadata(genreNum, pattern);
      
      const slotInfo: SlotInfo = {
        genreNum,
        patternNum: pattern,
        genreName: genre,
        timeSig,
        barLength: patternMeta?.barLength ?? 4,
        tempo: state.currentBpm ?? patternMeta?.tempo ?? 110,
        isLoaded: true,
      };
      
      deviceStore.getState().setSlotInfo(state.currentBank, state.currentSlot, slotInfo);
      
      // Increment enumeration progress if in enumeration mode
      if (isEnumeratingSlots) {
        deviceStore.getState().incrementEnumerationProgress();
      }
    }
  }
  // Mode 0x91: Bank/Slot change
  else if (mode === STATE_BANK_CHANGE) {
    const bank = packet[5];
    const slot = packet[6];
    
    const bankChanged = bank !== state.currentBank;
    const slotChanged = slot !== state.currentSlot;
    
    if (bankChanged || slotChanged) {
      deviceStore.getState().setBankSlot(bank, slot);
      
      // Only log if not in enumeration mode (to avoid log spam)
      if (!isEnumeratingSlots) {
        if (bankChanged && slotChanged) {
          addOutput(`Bank/Slot changed: Bank ${bank + 1}, Slot ${slot + 1}`, "SETTINGS_CHANGE");
        } else if (bankChanged) {
          addOutput(`Bank changed: ${bank + 1}`, "SETTINGS_CHANGE");
        } else {
          addOutput(`Slot changed: ${slot + 1}`, "SETTINGS_CHANGE");
        }
      }
      
      // If we're playing, update the playing slot
      if (state.isPlaying) {
        deviceStore.getState().setPlayingBankSlot(bank, slot);
      }
    }
  }
  // Modes 0x94, 0x97: Confirmation packets (silent)
}

/**
 * Handle Type 0x69: Extended status packet
 * 
 * CORRECTED: This packet contains PATTERN METADATA, not slot grid assignments.
 * Each record stores per-pattern settings (tempo, time sig, bar length) for
 * a specific genre/pattern combination.
 * 
 * Header: AA 55 69 02 98 <bpm> <pattern_data...>
 * 
 * Pattern record structure (8 bytes each):
 * [0]: Reserved (0x00)
 * [1]: Bar code (0x01=2bar, 0x02=1bar, 0x04=4bar, 0x08=8bar)
 * [2]: Reserved (0x00)  
 * [3]: Genre index (0-10)
 * [4]: Pattern index (0-10)
 * [5]: Time sig numerator (3, 4, 6, 7)
 * [6]: Time sig denominator (4, 8)
 * [7]: Tempo (BPM)
 * 
 * NOTE: To get actual slot assignments, use slot enumeration (query each slot).
 */
function handleExtendedStatus(packet: Uint8Array): void {
  if (packet.length < 6) return;

  const state = getDeviceState();
  const bpm = packet[5];

  // Set global BPM if not already set
  if (bpm >= 10 && bpm <= 260 && state.currentBpm === null) {
    deviceStore.getState().setBpm(bpm);
    addOutput(`Global BPM: ${bpm}`, "INFO");

    // Only trigger MIDI sync after connection complete
    if (state.connectionComplete) {
      onDrummerBpmChange(bpm);
    }
  }

  // Extract pattern data (starts at byte 6)
  // In a 64-byte packet with 6-byte header, we have 58 bytes of pattern data
  const patternData = packet.slice(6);
  if (patternData.length > 0) {
    // Accumulate pattern data in buffer
    patternDataBuffer.push(...Array.from(patternData));
    
    // Parse what we have so far
    if (patternDataBuffer.length >= 8) {
      parseAndStorePatternMetadata(patternDataBuffer);
      // Don't reset buffer - we may get more packets
      // Buffer will be reset on next device info (new connection)
    }
  }
}

/**
 * Reset the pattern data buffer (call on disconnect or reconnect)
 */
export function resetPatternDataBuffer(): void {
  patternDataBuffer = [];
  deviceStore.getState().clearPatternMetadata();
}

/**
 * Parse accumulated pattern data and store as pattern metadata
 * This data provides per-pattern defaults (tempo, time sig, bar length)
 */
function parseAndStorePatternMetadata(data: number[]): void {
  // Bar code to bar length mapping (confirmed from analysis)
  const barCodeMap: Record<number, number> = {
    0x01: 2,
    0x02: 1,
    0x04: 4,
    0x08: 8,
  };

  let parsedCount = 0;
  
  for (let i = 0; i + 7 < data.length; i += 8) {
    const b0 = data[i];
    const barCode = data[i + 1];
    const b2 = data[i + 2];
    const genreNum = data[i + 3];
    const patternNum = data[i + 4];
    const timeSigNum = data[i + 5];
    const timeSigDenom = data[i + 6];
    const tempo = data[i + 7];

    // Stop if we hit zero padding or invalid data
    if (b0 !== 0x00 || b2 !== 0x00 || tempo === 0) {
      continue;
    }

    // Validate genre and pattern indices (0-10 each)
    if (genreNum >= 0 && genreNum <= 10 && patternNum >= 0 && patternNum <= 10) {
      const barLength = barCodeMap[barCode] ?? 4;
      const timeSig = `${timeSigNum}/${timeSigDenom}`;
      
      // Store pattern metadata
      deviceStore.getState().setPatternMetadata(genreNum, patternNum, {
        timeSig,
        barLength,
        tempo,
      });
      parsedCount++;
    }
  }

  if (parsedCount > 0) {
    addOutput(`Parsed ${parsedCount} pattern metadata records from Type 0x69`, "INFO");
  }
}

/**
 * Set enumeration mode for slot querying
 * When enabled, the packet handler will track slot data during enumeration
 */
export function setEnumerationMode(enabled: boolean, callback?: () => void): void {
  isEnumeratingSlots = enabled;
  enumerationCallback = callback || null;
}

/**
 * Check if we're currently enumerating slots
 */
export function isInEnumerationMode(): boolean {
  return isEnumeratingSlots;
}
