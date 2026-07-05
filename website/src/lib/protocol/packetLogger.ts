// MOOER DRUMMER X2 - Protocol Event Logger
// Subscribes to store changes and logs protocol-related events
// This keeps packetHandlers.ts as a pure data layer

import {
  subscribeDevice,
  type DeviceStateSnapshot,
} from "../../stores/deviceStore";
import { addOutput } from "../ui/log";
import { GENRES } from "./constants";

/**
 * Log device info changes (on connect)
 */
function logDeviceInfo(
  state: DeviceStateSnapshot,
  prevState: DeviceStateSnapshot
): void {
  if (state.deviceName !== prevState.deviceName && state.deviceName) {
    addOutput(
      `Device: ${state.deviceName}, Firmware: ${state.firmwareVersion || "Unknown"}`,
      "INFO"
    );
  }
}

/**
 * Log state changes (STOPPED/RUNNING)
 */
function logStateChange(
  state: DeviceStateSnapshot,
  prevState: DeviceStateSnapshot
): void {
  if (state.currentState !== prevState.currentState && state.currentState) {
    const message =
      prevState.currentState === null
        ? `Initial state: ${state.currentState}`
        : `State changed: ${state.currentState}`;
    addOutput(message, "STATE_CHANGE");
  }
}

/**
 * Log BPM changes with delta
 */
function logBpmChange(
  state: DeviceStateSnapshot,
  prevState: DeviceStateSnapshot
): void {
  if (state.currentBpm !== prevState.currentBpm && state.currentBpm !== null) {
    const delta = prevState.currentBpm
      ? state.currentBpm - prevState.currentBpm
      : 0;
    const sign = delta > 0 ? "+" : "";
    const deltaStr = prevState.currentBpm ? ` (${sign}${delta})` : "";
    addOutput(`BPM changed: ${state.currentBpm}${deltaStr}`, "BPM_CHANGE");
  }
}

/**
 * Log tempo mode changes
 */
function logTempoModeChange(
  state: DeviceStateSnapshot,
  prevState: DeviceStateSnapshot
): void {
  if (state.tempoMode !== prevState.tempoMode) {
    const modeLabel = state.tempoMode === "global" ? "Global" : "Parts";
    addOutput(`Tempo Mode: ${modeLabel}`, "SETTINGS_CHANGE");
  }
}

/**
 * Log genre/pattern changes
 */
function logGenrePatternChange(
  state: DeviceStateSnapshot,
  prevState: DeviceStateSnapshot
): void {
  const genreChanged = state.currentGenreNum !== prevState.currentGenreNum;
  const patternChanged = state.currentPattern !== prevState.currentPattern;

  if (
    (genreChanged || patternChanged) &&
    state.currentGenreNum !== null &&
    state.currentPattern !== null
  ) {
    const genre =
      GENRES[state.currentGenreNum] || `Genre ${state.currentGenreNum}`;
    addOutput(
      `Genre/Pattern changed: ${genre} / Pattern ${state.currentPattern + 1}`,
      "SETTINGS_CHANGE"
    );
  }
}

/**
 * Log bank/slot changes
 */
function logBankSlotChange(
  state: DeviceStateSnapshot,
  prevState: DeviceStateSnapshot
): void {
  const bankChanged = state.currentBank !== prevState.currentBank;
  const slotChanged = state.currentSlot !== prevState.currentSlot;

  if ((bankChanged || slotChanged) && state.currentBank !== null) {
    const slot = state.currentSlot ?? 0;
    if (bankChanged && slotChanged) {
      addOutput(
        `Bank/Slot changed: Bank ${state.currentBank + 1}, Slot ${slot + 1}`,
        "SETTINGS_CHANGE"
      );
    } else if (bankChanged) {
      addOutput(`Bank changed: ${state.currentBank + 1}`, "SETTINGS_CHANGE");
    } else {
      addOutput(`Slot changed: ${slot + 1}`, "SETTINGS_CHANGE");
    }
  }
}

/**
 * Log time signature changes
 */
function logTimeSigChange(
  state: DeviceStateSnapshot,
  prevState: DeviceStateSnapshot
): void {
  if (
    state.currentTimeSig !== prevState.currentTimeSig &&
    state.currentTimeSig
  ) {
    addOutput(`Time signature: ${state.currentTimeSig}`, "SETTINGS_CHANGE");
  }
}

/**
 * Log bar length changes
 */
function logBarLengthChange(
  state: DeviceStateSnapshot,
  prevState: DeviceStateSnapshot
): void {
  if (
    state.currentBarLength !== prevState.currentBarLength &&
    state.currentBarLength
  ) {
    addOutput(`Bar length: ${state.currentBarLength} bars`, "SETTINGS_CHANGE");
  }
}

/**
 * Log SAVE command lifecycle transitions
 * (packetHandlers sets saveStatus - it has no UI imports by design)
 */
function logSaveStatus(
  state: DeviceStateSnapshot,
  prevState: DeviceStateSnapshot
): void {
  if (state.saveStatus === prevState.saveStatus) return;

  if (state.saveStatus === "saved") {
    addOutput("SAVE confirmed - device reports the saved values", "SUCCESS");
  } else if (state.saveStatus === "failed") {
    addOutput(
      "SAVE could not be verified - device state does not match the saved values (or no response)",
      "ERROR"
    );
  }
}

/**
 * Log slot grid enumeration completion
 */
function logEnumerationComplete(
  state: DeviceStateSnapshot,
  prevState: DeviceStateSnapshot
): void {
  if (
    state.enumerationState === "complete" &&
    prevState.enumerationState !== "complete"
  ) {
    addOutput(
      `Loaded complete slot grid (${state.enumerationProgress} slots) from device`,
      "SUCCESS"
    );
  }
}

/**
 * Initialize protocol event logging
 * Call once during app initialization
 */
export function initProtocolLogger(): void {
  subscribeDevice((state, prevState) => {
    logDeviceInfo(state, prevState);
    logStateChange(state, prevState);
    logBpmChange(state, prevState);
    logTempoModeChange(state, prevState);
    logGenrePatternChange(state, prevState);
    logBankSlotChange(state, prevState);
    logTimeSigChange(state, prevState);
    logBarLengthChange(state, prevState);
    logSaveStatus(state, prevState);
    logEnumerationComplete(state, prevState);
  });
}
