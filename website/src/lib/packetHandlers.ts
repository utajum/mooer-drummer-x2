// MOOER DRUMMER X2 - USB HID Packet Handlers
// Parses incoming packets and updates device state

import { deviceStore, getDeviceState, type SlotInfo, type PatternMetadata } from "../stores/deviceStore";
import { getMidiState } from "../stores/midiStore";
import {
  BAR_LENGTHS,
  BAR_CODE_MAP,
  GENRES,
  STATE_STOPPED,
  STATE_RUNNING,
  STATE_BPM_CHANGE,
  STATE_GENRE_PATTERN,
  STATE_BANK_CHANGE,
  STATE_TIME_SIG_CONFIRM,
  STATE_BAR_LENGTH_CONFIRM,
  NUM_BANKS,
  NUM_SLOTS,
} from "./config";
import { addOutput } from "./uiHelpers";
import {
  onDrummerStateChange,
  onDrummerBpmChange,
  sendMIDISongPosition,
} from "./midiSync";
import { updateAllSlotDisplays } from "./transportControl";

// Buffer for accumulating Type 0x69 slot grid data across multiple packets
let slotGridDataBuffer: number[] = [];

// Flag to track if we've parsed the slot grid from Type 0x69
let slotGridParsed = false;

// BAR_CODE_MAP is now imported from config.ts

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
  // Reset slot grid buffer on new connection
  slotGridDataBuffer = [];
  slotGridParsed = false;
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
 * Parse the 7 slot records from a STATUS packet (bytes 9-63)
 * 
 * NEW DISCOVERY (v1.5): STATUS packets contain ALL 7 slot configs for the current bank!
 * This enables real-time bank display updates without querying.
 * 
 * Slot record format (8 bytes, slot 7 is truncated to 7 bytes):
 * [genre, pattern, ts_num, ts_den, tempo, reserved(0x00), bar_code, reserved(0x00)]
 * 
 * NOTE: This format differs from Type 0x69!
 * - STATUS: [genre, pattern, ts_num, ts_den, tempo, 0, bar_code, 0]
 * - Type 0x69: [0, bar_code, 0, genre, pattern, ts_num, ts_den, tempo]
 * 
 * @returns Array of 7 SlotInfo objects, or null if data is invalid
 */
function parseCurrentBankSlots(packet: Uint8Array): import("../stores/deviceStore").SlotInfo[] | null {
  if (packet.length < 64) return null;
  
  const slots: import("../stores/deviceStore").SlotInfo[] = [];
  const offsets = [9, 17, 25, 33, 41, 49, 57];
  
  for (let i = 0; i < offsets.length; i++) {
    const off = offsets[i];
    // Slot 7 (index 6) only has 7 bytes available (bytes 57-63)
    const recLen = (i === 6) ? 7 : 8;
    
    if (off + recLen > packet.length) break;
    
    const genreNum = packet[off];
    const patternNum = packet[off + 1];
    const tsNum = packet[off + 2];
    const tsDen = packet[off + 3];
    const tempo = packet[off + 4];
    // Byte 5 is reserved (always 0x00)
    const barCode = packet[off + 6];
    // Byte 7 is reserved (always 0x00) - not present for slot 7
    
    // Validate: genre 0-10, pattern 0-10, valid tempo range
    if (genreNum > 10 || patternNum > 10 || tempo < 10 || tempo > 260) {
      // Invalid data - likely a packet type that doesn't contain slot data
      return null;
    }
    
    const barLength = BAR_CODE_MAP[barCode] ?? 4;
    const genreName = GENRES[genreNum] || `Genre ${genreNum}`;
    const timeSig = `${tsNum}/${tsDen}`;
    
    slots.push({
      genreNum,
      patternNum,
      genreName,
      timeSig,
      barLength,
      tempo,
      isLoaded: true,
    });
  }
  
  // Must have all 7 slots for valid data
  return slots.length === 7 ? slots : null;
}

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
        ? "tempo-mode-value mode-global" 
        : "tempo-mode-value mode-parts";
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
  
  // Real-time bank slot parsing from STATUS packets - DISABLED
  // 
  // This feature was intended to detect external changes (from MOOER Studio app),
  // but the STATUS packet slot data appears to be incorrect/stale and was
  // overwriting correct data set by Mode 0x93/0x94/0x97 confirmation packets.
  //
  // Slot grid data now comes from:
  // - Type 0x69 packet (initial full grid load on connect)
  // - Mode 0x93/0x94/0x97 packets (slot change confirmations)
  //
  // TODO: Investigate STATUS packet slot data format if external sync is needed.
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
      
      const delta = oldBpm ? bpm - oldBpm : 0;
      const deltaStr = oldBpm ? ` (${delta > 0 ? "+" : ""}${delta})` : "";
      addOutput(`BPM changed: ${bpm}${deltaStr}`, "BPM_CHANGE");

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
  // NOTE: Time signature is NOT set here - wait for Mode 0x94 confirmation packet
  else if (mode === STATE_GENRE_PATTERN) {
    const genreNum = packet[5];
    const pattern = packet[6];
    const genre = GENRES[genreNum] || "Unknown";

    if (
      genreNum !== state.currentGenreNum ||
      pattern !== state.currentPattern
    ) {
      // Use current time sig or placeholder - actual value comes from Mode 0x94
      const currentTimeSig = state.currentTimeSig ?? "?/?";
      deviceStore.getState().setGenrePattern(genreNum, genre, pattern, currentTimeSig);
      
      addOutput(
        `Genre/Pattern changed: ${genre} / Pattern ${pattern + 1}`,
        "SETTINGS_CHANGE"
      );
    }
    
    // Update the slot grid with this slot's genre/pattern info
    if (state.currentBank !== null && state.currentSlot !== null) {
      // Get existing slot data from grid (already loaded from Type 0x69)
      const existingSlot = state.slotGrid[state.currentBank]?.[state.currentSlot];
      // Preserve existing time sig - actual value comes from Mode 0x94 packet
      const timeSig = existingSlot?.timeSig ?? state.currentTimeSig ?? "?/?";
      
      const slotInfo: SlotInfo = {
        genreNum,
        patternNum: pattern,
        genreName: genre,
        timeSig,
        barLength: existingSlot?.barLength ?? 4,
        tempo: state.currentBpm ?? existingSlot?.tempo ?? 110,
        isLoaded: true,
      };
      
      deviceStore.getState().setSlotInfo(state.currentBank, state.currentSlot, slotInfo);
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
      
      if (bankChanged && slotChanged) {
        addOutput(`Bank/Slot changed: Bank ${bank + 1}, Slot ${slot + 1}`, "SETTINGS_CHANGE");
      } else if (bankChanged) {
        addOutput(`Bank changed: ${bank + 1}`, "SETTINGS_CHANGE");
      } else {
        addOutput(`Slot changed: ${slot + 1}`, "SETTINGS_CHANGE");
      }
      
      // If we're playing, update the playing slot
      if (state.isPlaying) {
        deviceStore.getState().setPlayingBankSlot(bank, slot);
      }
    }
  }
  // Mode 0x94: Time Signature Confirmation
  // Packet format: AA 55 03 00 94 <numerator> <denominator> <crc_hi> <crc_lo>
  else if (mode === STATE_TIME_SIG_CONFIRM) {
    const tsNum = packet[5];
    const tsDen = packet[6];
    const timeSig = `${tsNum}/${tsDen}`;
    
    if (timeSig !== state.currentTimeSig) {
      deviceStore.getState().setTimeSig(timeSig);
      addOutput(`Time signature confirmed: ${timeSig}`, "SETTINGS_CHANGE");
    }
    
    // Update slot grid with confirmed time signature
    if (state.currentBank !== null && state.currentSlot !== null) {
      const existingSlot = state.slotGrid[state.currentBank]?.[state.currentSlot];
      if (existingSlot) {
        deviceStore.getState().setSlotInfo(state.currentBank, state.currentSlot, {
          ...existingSlot,
          timeSig,
        });
      }
    }
  }
  // Mode 0x97: Bar Length Confirmation
  // Packet format: AA 55 03 00 97 <bar_code> 00 <crc_hi> <crc_lo>
  else if (mode === STATE_BAR_LENGTH_CONFIRM) {
    const barCode = packet[5];
    const barLength = BAR_CODE_MAP[barCode] ?? 4;
    
    if (barLength !== state.currentBarLength) {
      deviceStore.getState().setBarLength(barLength);
      addOutput(`Bar length confirmed: ${barLength} bars`, "SETTINGS_CHANGE");
    }
    
    // Update slot grid with confirmed bar length
    if (state.currentBank !== null && state.currentSlot !== null) {
      const existingSlot = state.slotGrid[state.currentBank]?.[state.currentSlot];
      if (existingSlot) {
        deviceStore.getState().setSlotInfo(state.currentBank, state.currentSlot, {
          ...existingSlot,
          barLength,
        });
      }
    }
  }
}

/**
 * Handle Type 0x69: Extended status packet
 * 
 * CORRECTED (v1.3): This packet contains the COMPLETE SLOT GRID DATA!
 * All 77 slots (11 banks × 7 slots) are sent in one burst in bank-major order.
 * 
 * Header: AA 55 69 02 98 <global_bpm> <slot_data...>
 * 
 * Slot record structure (8 bytes each, 77 records total):
 * [0]: Reserved (0x00)
 * [1]: Bar code (0x01=2bar, 0x02=1bar, 0x04=4bar, 0x08=8bar)
 * [2]: Reserved (0x00)  
 * [3]: Genre index (0-10)
 * [4]: Pattern index (0-10)
 * [5]: Time sig numerator (3, 4, 6, 7)
 * [6]: Time sig denominator (4, 8)
 * [7]: Tempo (BPM for this slot)
 * 
 * Record index mapping: index = (bank) * 7 + slot (0-indexed)
 * - Records 0-6 = Bank 1, Slots 1-7
 * - Records 7-13 = Bank 2, Slots 1-7
 * - ...
 * - Records 70-76 = Bank 11, Slots 1-7
 * 
 * This allows loading the entire slot grid in ONE packet instead of 77 queries!
 */
function handleExtendedStatus(packet: Uint8Array): void {
  if (packet.length < 6) return;

  const state = getDeviceState();
  const globalBpm = packet[5];

  // Set global BPM if not already set
  if (globalBpm >= 10 && globalBpm <= 260 && state.currentBpm === null) {
    deviceStore.getState().setBpm(globalBpm);
    addOutput(`Global BPM: ${globalBpm}`, "INFO");

    // Only trigger MIDI sync after connection complete
    if (state.connectionComplete) {
      onDrummerBpmChange(globalBpm);
    }
  }

  // Extract slot data (starts at byte 6)
  // In a 64-byte packet with 6-byte header, we have 58 bytes of slot data
  const slotData = packet.slice(6);
  if (slotData.length > 0) {
    // Accumulate slot data in buffer
    slotGridDataBuffer.push(...Array.from(slotData));
    
    // Try to parse the complete slot grid (need at least 77 * 8 = 616 bytes)
    // But the data may span multiple USB HID reports
    if (slotGridDataBuffer.length >= 8 && !slotGridParsed) {
      parseAndStoreSlotGrid(slotGridDataBuffer);
    }
  }
}

/**
 * Reset the slot grid data buffer (call on disconnect or reconnect)
 */
export function resetSlotGridBuffer(): void {
  slotGridDataBuffer = [];
  slotGridParsed = false;
}

/**
 * Parse accumulated Type 0x69 data and populate the slot grid
 * 
 * MAJOR DISCOVERY: Type 0x69 contains the COMPLETE 77-slot grid in bank-major order!
 * Record index = bank * 7 + slot (0-indexed)
 * 
 * This eliminates the need to enumerate slots individually - we get all data at once!
 */
function parseAndStoreSlotGrid(data: number[]): void {
  // Bar code to bar length mapping (confirmed from analysis)
  const barCodeMap: Record<number, number> = {
    0x01: 2,
    0x02: 1,
    0x04: 4,
    0x08: 8,
  };

  const slots: SlotInfo[] = [];
  
  for (let i = 0; i + 7 < data.length && slots.length < NUM_BANKS * NUM_SLOTS; i += 8) {
    const b0 = data[i];
    const barCode = data[i + 1];
    const b2 = data[i + 2];
    const genreNum = data[i + 3];
    const patternNum = data[i + 4];
    const timeSigNum = data[i + 5];
    const timeSigDenom = data[i + 6];
    const tempo = data[i + 7];

    // Skip invalid records (must have reserved bytes = 0x00)
    if (b0 !== 0x00 || b2 !== 0x00) {
      continue;
    }
    
    // Skip invalid bar codes
    if (!(barCode in barCodeMap)) {
      continue;
    }
    
    // Validate genre and pattern indices (0-10 each) and tempo (valid range 10-260)
    if (genreNum > 10 || patternNum > 10 || tempo < 10) {
      continue;
    }

    const barLength = barCodeMap[barCode];
    const timeSig = `${timeSigNum}/${timeSigDenom}`;
    const genreName = GENRES[genreNum] || `Genre ${genreNum}`;
    
    slots.push({
      genreNum,
      patternNum,
      genreName,
      timeSig,
      barLength,
      tempo,
      isLoaded: true,
    });
  }

  // We need exactly 77 slots for a complete grid
  if (slots.length >= NUM_BANKS * NUM_SLOTS) {
    // Build the 2D grid from flat array (bank-major order)
    const grid: SlotInfo[][] = [];
    for (let bank = 0; bank < NUM_BANKS; bank++) {
      const bankSlots: SlotInfo[] = [];
      for (let slot = 0; slot < NUM_SLOTS; slot++) {
        const idx = bank * NUM_SLOTS + slot;
        bankSlots.push(slots[idx]);
      }
      grid.push(bankSlots);
    }
    
    // Populate the store with the complete grid
    deviceStore.getState().populateSlotGrid(grid);
    deviceStore.getState().setEnumerationState("complete");
    deviceStore.getState().setEnumerationProgress(NUM_BANKS * NUM_SLOTS);
    
    slotGridParsed = true;
    addOutput(`Loaded complete slot grid (${slots.length} slots) from Type 0x69 packet!`, "INFO");
    
    // Immediately update all slot displays in the UI
    // Use setTimeout to allow the store state to propagate first
    setTimeout(() => {
      updateAllSlotDisplays();
    }, 50);
  } else if (slots.length > 0) {
    // Partial data - update progress but keep waiting for more
    deviceStore.getState().setEnumerationState("running");
    deviceStore.getState().setEnumerationProgress(slots.length);
    addOutput(`Parsed ${slots.length}/${NUM_BANKS * NUM_SLOTS} slots from Type 0x69 (waiting for more data...)`, "INFO");
  }
}

/**
 * Check if slot grid has been parsed from Type 0x69
 */
export function isSlotGridParsed(): boolean {
  return slotGridParsed;
}
