// MOOER DRUMMER X2 - USB HID Packet Handlers
// Parses incoming packets and updates device state

import { deviceStore, getDeviceState } from "../stores/deviceStore";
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
} from "./config";
import { addOutput } from "./uiHelpers";
import {
  onDrummerStateChange,
  onDrummerBpmChange,
  sendMIDISongPosition,
} from "./midiSync";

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

/**
 * Handle Type 0x02: Status packet
 * Contains running state, beat position, time signature, bar length
 */
function handleStatusPacket(packet: Uint8Array): void {
  if (packet.length < 9) return;

  const state = getDeviceState();
  const midiState = getMidiState();

  const stateByte = packet[4];
  const beatPos = packet[5];
  const timeSigByte = packet[8];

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
      const delta = oldBpm ? bpm - oldBpm : 0;
      const deltaStr = oldBpm ? ` (${delta > 0 ? "+" : ""}${delta})` : "";
      addOutput(`BPM changed: ${bpm}${deltaStr}`, "BPM_CHANGE");

      // Only trigger MIDI sync after connection complete
      if (state.connectionComplete) {
        onDrummerBpmChange(bpm);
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
      addOutput(
        `Genre/Pattern changed: ${genre} / Pattern ${pattern + 1}`,
        "SETTINGS_CHANGE"
      );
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
  // Modes 0x94, 0x97: Confirmation packets (silent)
}

/**
 * Handle Type 0x69: Extended status packet
 * Contains additional BPM information
 */
function handleExtendedStatus(packet: Uint8Array): void {
  if (packet.length < 6) return;

  const state = getDeviceState();
  const bpm = packet[5];

  if (bpm >= 40 && bpm <= 260 && state.currentBpm === null) {
    deviceStore.getState().setBpm(bpm);
    addOutput(`BPM: ${bpm}`, "INFO");

    // Only trigger MIDI sync after connection complete
    if (state.connectionComplete) {
      onDrummerBpmChange(bpm);
    }
  }
}
