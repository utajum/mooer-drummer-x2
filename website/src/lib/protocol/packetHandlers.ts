// MOOER DRUMMER X2 - USB HID Packet Handlers
// Parses incoming packets and updates device state
// NOTE: This module has NO UI imports - all UI updates happen via store subscriptions

import {
  deviceStore,
  getDeviceState,
  type SlotInfo,
  type DeviceStateSnapshot,
} from "../../stores/deviceStore";
import { getMidiState } from "../../stores/midiStore";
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
  MIN_BPM,
  MAX_BPM,
  MAX_GENRE_INDEX,
  MAX_PATTERN_INDEX,
} from "./constants";
import { syncDrummerToMidiOut, sendMIDISongPosition } from "../midi/midiClock";
import { getMaxBeat } from "./patternLengths";

// Re-export the pure parser for use in other modules
export {
  parsePacket,
  hasValidHeader,
  getPacketType,
  isPacketType,
  isDeviceInfo,
  isStatus,
  isBpmChange,
  isGenrePattern,
  isBankSlot,
  isSlotGrid,
  isTempoMode,
  isUnknown,
} from "./parser";

export type { ParsedPacket, SlotRecord } from "../types";

// Buffer for accumulating Type 0x69 slot grid data across multiple packets
let slotGridDataBuffer: number[] = [];

// Flag to track if we've parsed the slot grid from Type 0x69
let slotGridParsed = false;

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
  const name = String.fromCodePoint(...nameBytes).split("\0")[0];

  // Extract firmware version (look for "V" pattern)
  let firmware = "Unknown";
  const versionRegex = /^V\d+\.\d+\.\d+/;
  for (let i = 0; i < packet.length - 7; i++) {
    if (
      packet[i] === 0x56 &&
      (packet[i + 1] === 0x31 || packet[i + 1] === 0x32)
    ) {
      // "V1" or "V2"
      const fwBytes = packet.slice(i, i + 8);
      const extracted = String.fromCodePoint(...fwBytes).split("\0")[0];
      if (versionRegex.exec(extracted)) {
        firmware = extracted;
        break;
      }
    }
  }

  deviceStore.getState().setDeviceInfo(name || "Unknown", firmware);
}

// Tempo mode status mode byte (Type 0x02, Mode 0x9A)
const STATE_TEMPO_MODE_STATUS = 0x9a;

/**
 * Handle tempo mode status packet (Mode 0x9A)
 * Returns true if this was a tempo mode packet (caller should return early)
 */
function handleTempoModeStatus(packet: Uint8Array, stateByte: number): boolean {
  if (stateByte !== STATE_TEMPO_MODE_STATUS) {
    return false;
  }

  const tempoModeValue = packet[5];
  const newMode = tempoModeValue === 0x01 ? "parts" : "global";

  // Update store (will trigger subscribers to update UI)
  deviceStore.getState().setTempoMode(newMode);

  return true;
}

/**
 * Handle initial state during device connection
 */
function handleInitialState(stateByte: number): void {
  const state = getDeviceState();

  if (state.currentState !== null) {
    return; // State already set
  }

  if (stateByte === STATE_STOPPED) {
    deviceStore.getState().setState("STOPPED");
  } else if (stateByte === STATE_RUNNING) {
    deviceStore.getState().setState("RUNNING");
  }
}

/**
 * Handle state changes after connection is complete
 * Returns true if the packet should be ignored (stale packet)
 * 
 * BEAT-JUMP APPROACH:
 * - STOPPED: If pending slot exists, this is a Bank/Slot (0x91) stop-start cycle — 
 *   don't clear, wait for RUNNING to resume and beat-jump to complete transition
 * - STOPPED: If no pending slot, this is a real stop — clear everything
 * - RUNNING: If pending slot exists (resuming after 0x91 stop), let beat-jump handle it
 * - RUNNING: If no pending slot, this is a fresh start — set playing/progress to selected slot
 */
function handleStateChange(stateByte: number, beatPos: number): boolean {
  const state = getDeviceState();

  // Handle STOPPED state (0x92)
  if (stateByte === STATE_STOPPED && state.currentState === "RUNNING") {
    deviceStore.getState().setState("STOPPED");
    
    // If there's a pending slot, this STOP is from a Bank/Slot (0x91) change
    // Don't clear anything — device will auto-resume and beat-jump will complete the transition
    if (state.pendingPlayingBank !== null && state.pendingPlayingSlot !== null) {
      console.log(`[Progress] STOP with pending slot (0x91 transition) - waiting for resume`);
      syncDrummerToMidiOut();
      return false;
    }
    
    // Real stop (no pending slot) - clear everything
    console.log(`[Progress] Real stop - clearing all`);
    deviceStore.getState().setPlayingBankSlot(null, null);
    deviceStore.getState().clearPendingPlayingBankSlot();
    deviceStore.getState().clearProgress();
    
    syncDrummerToMidiOut();
    return false;
  }

  // Handle RUNNING state (0x95)
  if (stateByte === STATE_RUNNING && state.currentState === "STOPPED") {
    const prevBeatPos = state.beatPosition ?? 0;
    const isReallyPlaying = beatPos > 0 || beatPos > prevBeatPos;

    if (isReallyPlaying) {
      deviceStore.getState().setState("RUNNING");

      // If there's a pending slot, this is the resume after a 0x91 stop-start cycle
      // Don't change playing/progress — beat-jump detection will complete the transition
      if (state.pendingPlayingBank !== null && state.pendingPlayingSlot !== null) {
        console.log(`[Progress] Resume with pending slot (0x91 transition) - waiting for beat-jump`);
        syncDrummerToMidiOut();
        return false;
      }
      
      // Fresh play start (no pending slot)
      // Set playing and progress to the selected slot
      const playBank = state.selectedBank ?? state.currentBank;
      const playSlot = state.selectedSlot ?? state.currentSlot ?? 0;
      
      if (playBank !== null) {
        console.log(`[Progress] Fresh start - Bank ${playBank + 1} Slot ${playSlot + 1}`);
        deviceStore.getState().setPlayingBankSlot(playBank, playSlot);
        deviceStore.getState().setProgressSlot(playBank, playSlot);
      }

      syncDrummerToMidiOut();
    } else {
      // Stale 0x95 packet with beatPos=0, ignore it
      return true;
    }
  }

  return false;
}

/**
 * Handle beat position update
 * 
 * BEAT-JUMP TRANSITION APPROACH:
 * - During normal playback: update progress based on beat position
 * - When beat counter jumps back (prevBeat > 10, beatPos < 5) AND pending slot exists:
 *   → complete transition (switch playing+progress to pending slot)
 * - This works for both Genre/Pattern (0x93) seamless changes and Bank/Slot (0x91) stop-start changes
 */
function handleBeatPositionUpdate(beatPos: number): void {
  const state = getDeviceState();
  const midiState = getMidiState();
  const prevBeatPos = state.beatPosition;

  // Detect beat position discontinuity (pattern loop / transition boundary)
  const beatJumpedBack = prevBeatPos !== null && prevBeatPos > 10 && beatPos < 5;

  if (beatJumpedBack) {
    if (state.pendingPlayingBank !== null && state.pendingPlayingSlot !== null) {
      // Beat jumped back with pending slot → complete the transition
      console.log(`[Progress] Beat jump detected (${prevBeatPos} → ${beatPos}) with pending slot — completing transition`);
      deviceStore.getState().completeTransition();
    } else if (state.progressBank !== null && prevBeatPos !== null) {
      // Beat jumped back with no pending slot → normal pattern loop
      // Calibrate progressMaxBeat from the observed wrap point
      // This auto-corrects any wrong lookup table values after one full cycle
      const calibratedMax = prevBeatPos + 1;
      if (calibratedMax !== state.progressMaxBeat) {
        console.log(`[Progress] Calibrated maxBeat: ${state.progressMaxBeat} → ${calibratedMax}`);
        deviceStore.getState().setProgressMaxBeat(calibratedMax);
      }
    }
  }

  // Ensure progress slot is set if we're playing but don't have one
  // This handles: reconnection while playing, connect-while-playing, page refresh mid-playback
  // Falls back to currentBank/currentSlot when playingBank hasn't been set yet
  const currentState = getDeviceState();
  if (currentState.isPlaying && currentState.progressBank === null) {
    const bank = currentState.playingBank ?? currentState.currentBank;
    const slot = currentState.playingSlot ?? currentState.currentSlot;
    if (bank !== null && slot !== null) {
      // Also initialize playing slot if not set (connect-while-playing scenario)
      if (currentState.playingBank === null) {
        console.log(`[Progress] Init playing slot from device state: Bank ${bank + 1} Slot ${slot + 1}`);
        deviceStore.getState().setPlayingBankSlot(bank, slot);
      }
      console.log(`[Progress] Setting progress slot: Bank ${bank + 1} Slot ${slot + 1}`);
      deviceStore.getState().setProgressSlot(bank, slot);
    }
  }

  // Update beat position in store (calculates progress percentage)
  deviceStore.getState().setBeatPosition(beatPos);

  // Send SPP(0) to resync external MIDI gear on beat jump
  if (beatJumpedBack && midiState.isSyncing) {
    sendMIDISongPosition(0);
  }
}

// NOTE: parseCurrentBankSlots() was REMOVED - STATUS packet bytes 9-63 are unreliable.
// The device firmware has buffer management issues causing garbage data (e.g., device name remnants).
// Use Type 0x69 packet and Mode 0x93/0x94/0x97 confirmation packets instead.
// See DRUMMER_X2_PROTOCOL.md "STATUS Packet Bank Array" section for details.

/**
 * Handle Type 0x02: Status packet
 * Contains running state, beat position, time signature, bar length
 * Also handles Mode 0x9A for tempo mode status
 */
function handleStatusPacket(packet: Uint8Array): void {
  if (packet.length < 9) return;

  const stateByte = packet[4];
  const beatPos = packet[5];
  const timeSigByte = packet[8];

  // Check for tempo mode status packet (Mode 0x9A) - handled by helper
  if (handleTempoModeStatus(packet, stateByte)) {
    return;
  }

  const state = getDeviceState();

  // Parse state: 0x92 = STOPPED, 0x95 = RUNNING
  if (state.connectionComplete) {
    // After init complete: handle actual state changes
    const shouldIgnore = handleStateChange(stateByte, beatPos);
    if (shouldIgnore) return;
  } else {
    // During init: only set state once
    handleInitialState(stateByte);
  }

  // Update beat position and detect pattern loop for MIDI resync
  handleBeatPositionUpdate(beatPos);

  // Extract bar length (upper 2 bits of byte 8)
  // Only read bar length if we haven't set it yet
  if (state.currentBarLength === null) {
    const barCode = (timeSigByte >> 6) & 0x03;
    deviceStore.getState().setBarLength(BAR_LENGTHS[barCode]);
  }

  // NOTE: STATUS packet bytes 9-63 slot parsing is DISABLED due to unreliable firmware data.
  // Slot grid data comes from Type 0x69 packet and Mode 0x93/0x94/0x97 confirmation packets.
}

/**
 * Handle Mode 0x96: BPM change
 */
function handleBpmChange(packet: Uint8Array, state: DeviceStateSnapshot): void {
  const bpmLo = packet[5];
  const bpmHi = packet[6];
  const bpm = bpmLo + bpmHi * 256;

  if (bpm === state.currentBpm) return;

  deviceStore.getState().setBpm(bpm);

  // Only trigger MIDI sync after connection complete
  if (state.connectionComplete) {
    syncDrummerToMidiOut();
  }

  // Update the current slot's tempo in the grid
  updateCurrentSlotProperty(state, "tempo", bpm);
}

/**
 * Generic helper to update a single property on the current slot.
 * 
 * GUARD: Skip during playback. slotGrid is saved data only.
 * During seamless playback (0x93 path), currentBank/currentSlot still points
 * to the OLD slot — so property confirmations for the new pattern would
 * corrupt the old slot's grid entry. Only write when stopped, where
 * currentBank/currentSlot is always correct (set by 0x91).
 */
function updateCurrentSlotProperty<K extends keyof SlotInfo>(
  state: DeviceStateSnapshot,
  property: K,
  value: SlotInfo[K]
): void {
  if (state.isPlaying) return;
  if (state.currentBank === null || state.currentSlot === null) return;

  const existingSlot = state.slotGrid[state.currentBank]?.[state.currentSlot];
  if (existingSlot) {
    deviceStore.getState().setSlotInfo(state.currentBank, state.currentSlot, {
      ...existingSlot,
      [property]: value,
    });
  }
}

/**
 * Handle Mode 0x93: Genre/Pattern change
 */
function handleGenrePatternChange(
  packet: Uint8Array,
  state: DeviceStateSnapshot
): void {
  const genreNum = packet[5];
  const pattern = packet[6];
  const genre = GENRES[genreNum] || "Unknown";

  if (genreNum !== state.currentGenreNum || pattern !== state.currentPattern) {
    const currentTimeSig = state.currentTimeSig ?? "?/?";
    deviceStore
      .getState()
      .setGenrePattern(genreNum, genre, pattern, currentTimeSig);

    // If playing, update progressMaxBeat for the new genre/pattern immediately
    // This handles pattern changes from physical device knobs
    if (state.isPlaying && state.progressBank !== null) {
      const newMax = getMaxBeat(genreNum, pattern);
      console.log(`[Progress] Genre/pattern changed during playback → maxBeat: ${state.progressMaxBeat} → ${newMax}`);
      deviceStore.getState().setProgressMaxBeat(newMax);
    }
  }

  // DERIVED DISPLAY PATTERN: Do NOT update slotGrid here.
  // slotGrid is read-only during playback. The playing slot's displayed name
  // is derived from live state (currentGenre/currentPattern) in transportPanel.ts.
  // Property confirmations (timeSig, barLength, tempo) still update slotGrid
  // via updateCurrentSlotProperty() in their respective handlers.
}

/**
 * Handle Mode 0x91: Bank/Slot change
 *
 * SIMPLIFIED APPROACH:
 * - Always update selection immediately (so UI feels responsive)
 * - If playing and different from current progress slot: queue as pending (yellow indicator)
 * - Beat-jump detection in handleBeatPositionUpdate() will handle the actual switch
 */
function handleBankSlotChange(
  packet: Uint8Array,
  state: DeviceStateSnapshot
): void {
  const bank = packet[5];
  const slot = packet[6];

  const bankChanged = bank !== state.currentBank;
  const slotChanged = slot !== state.currentSlot;

  if (!bankChanged && !slotChanged) return;

  // Update device's notion of bank/slot only.
  // Do NOT override selectedBank/selectedSlot — the user may have already
  // clicked a different slot, and this echo is from a stale/previous click.
  // UI selection is set directly by the click handlers in transportPanel.ts.
  deviceStore.getState().setDeviceBankSlot(bank, slot);

  // If playing, check if this is a different slot than current progress slot
  // If so, queue as pending — beat-jump detection will complete the transition
  if (state.isPlaying) {
    const isDifferentFromProgress =
      bank !== state.progressBank || slot !== state.progressSlot;

    if (isDifferentFromProgress) {
      console.log(`[Progress] Queuing transition to Bank ${bank + 1} Slot ${slot + 1}`);
      deviceStore.getState().setPendingPlayingBankSlot(bank, slot);
    }
  }
}

/**
 * Handle Mode 0x94: Time Signature Confirmation
 */
function handleTimeSigConfirm(
  packet: Uint8Array,
  state: DeviceStateSnapshot
): void {
  const tsNum = packet[5];
  const tsDen = packet[6];
  const timeSig = `${tsNum}/${tsDen}`;

  if (timeSig !== state.currentTimeSig) {
    deviceStore.getState().setTimeSig(timeSig);
  }

  // Update slot grid with confirmed time signature
  updateCurrentSlotProperty(state, "timeSig", timeSig);
}

/**
 * Handle Mode 0x97: Bar Length Confirmation
 */
function handleBarLengthConfirm(
  packet: Uint8Array,
  state: DeviceStateSnapshot
): void {
  const barCode = packet[5];
  const barLength = BAR_CODE_MAP[barCode] ?? 4;

  if (barLength !== state.currentBarLength) {
    deviceStore.getState().setBarLength(barLength);
  }

  // Update slot grid with confirmed bar length
  updateCurrentSlotProperty(state, "barLength", barLength);
}

/**
 * Handle Type 0x03: Settings packet
 * Contains BPM, genre/pattern, bank changes
 */
function handleSettingsPacket(packet: Uint8Array): void {
  if (packet.length < 7) return;

  const state = getDeviceState();
  const mode = packet[4];

  switch (mode) {
    case STATE_BPM_CHANGE:
      handleBpmChange(packet, state);
      break;
    case STATE_GENRE_PATTERN:
      handleGenrePatternChange(packet, state);
      break;
    case STATE_BANK_CHANGE:
      handleBankSlotChange(packet, state);
      break;
    case STATE_TIME_SIG_CONFIRM:
      handleTimeSigConfirm(packet, state);
      break;
    case STATE_BAR_LENGTH_CONFIRM:
      handleBarLengthConfirm(packet, state);
      break;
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
  if (
    globalBpm >= MIN_BPM &&
    globalBpm <= MAX_BPM &&
    state.currentBpm === null
  ) {
    deviceStore.getState().setBpm(globalBpm);

    // Only trigger MIDI sync after connection complete
    if (state.connectionComplete) {
      syncDrummerToMidiOut();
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
  // Default slot for invalid/unreadable records
  // IMPORTANT: Always push a slot for each record to maintain grid alignment
  const defaultSlot: SlotInfo = {
    genreNum: -1,
    patternNum: -1,
    genreName: "",
    timeSig: "?/?",
    barLength: 0,
    tempo: 0,
    isLoaded: false,
  };

  const slots: SlotInfo[] = [];

  for (
    let i = 0;
    i + 7 < data.length && slots.length < NUM_BANKS * NUM_SLOTS;
    i += 8
  ) {
    const b0 = data[i];
    const barCode = data[i + 1];
    const b2 = data[i + 2];
    const genreNum = data[i + 3];
    const patternNum = data[i + 4];
    const timeSigNum = data[i + 5];
    const timeSigDenom = data[i + 6];
    const tempo = data[i + 7];

    // Calculate which bank/slot this record represents for debug logging
    const recordIndex = slots.length;
    const debugBank = Math.floor(recordIndex / NUM_SLOTS) + 1;
    const debugSlot = (recordIndex % NUM_SLOTS) + 1;

    // Check for invalid records - push placeholder to maintain alignment
    // NOTE: b0 is NOT always 0x00 - firmware uses it for flags (e.g., b0=1 for modified slots)
    // Only check b2 which appears to be truly reserved
    if (b2 !== 0x00) {
      console.debug(`[SlotGrid] Bank ${debugBank} Slot ${debugSlot}: Invalid reserved byte (b2=${b2})`);
      slots.push({ ...defaultSlot });
      continue;
    }

    // Check for invalid bar codes - push placeholder to maintain alignment
    if (!(barCode in BAR_CODE_MAP)) {
      console.debug(`[SlotGrid] Bank ${debugBank} Slot ${debugSlot}: Invalid bar code (${barCode})`);
      slots.push({ ...defaultSlot });
      continue;
    }

    // Validate genre, pattern indices and tempo using constants
    // Push placeholder for invalid data to maintain alignment
    if (
      genreNum > MAX_GENRE_INDEX ||
      patternNum > MAX_PATTERN_INDEX ||
      tempo < MIN_BPM ||
      tempo > MAX_BPM
    ) {
      console.debug(`[SlotGrid] Bank ${debugBank} Slot ${debugSlot}: Invalid data (genre=${genreNum}, pattern=${patternNum}, tempo=${tempo})`);
      slots.push({ ...defaultSlot });
      continue;
    }

    const barLength = BAR_CODE_MAP[barCode];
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
    // UI updates happen via store subscriptions in transportControl
    // NOTE: Set progress BEFORE state to avoid race condition in subscribers
    deviceStore.getState().populateSlotGrid(grid);
    deviceStore.getState().setEnumerationProgress(NUM_BANKS * NUM_SLOTS);
    deviceStore.getState().setEnumerationState("complete"); // Triggers subscribers

    slotGridParsed = true;
  } else if (slots.length > 0) {
    // Partial data - update progress but keep waiting for more
    deviceStore.getState().setEnumerationState("running");
    deviceStore.getState().setEnumerationProgress(slots.length);
  }
}
