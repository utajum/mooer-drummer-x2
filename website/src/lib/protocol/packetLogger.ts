// MOOER DRUMMER X2 - Protocol Event Logger
// Subscribes to store changes and logs protocol-related events
// This keeps packetHandlers.ts as a pure data layer

import { subscribeDevice } from "../../stores/deviceStore";
import { addOutput } from "../ui/log";
import { GENRES } from "./constants";

/**
 * Initialize protocol event logging
 * Call once during app initialization
 */
export function initProtocolLogger(): void {
  subscribeDevice((state, prevState) => {
    // Device info received (on connect)
    if (state.deviceName !== prevState.deviceName && state.deviceName) {
      addOutput(
        `Device: ${state.deviceName}, Firmware: ${state.firmwareVersion || "Unknown"}`,
        "INFO"
      );
    }

    // State change (STOPPED/RUNNING)
    if (state.currentState !== prevState.currentState && state.currentState) {
      if (prevState.currentState === null) {
        addOutput(`Initial state: ${state.currentState}`, "STATE_CHANGE");
      } else {
        addOutput(`State changed: ${state.currentState}`, "STATE_CHANGE");
      }
    }

    // BPM change (with delta)
    if (state.currentBpm !== prevState.currentBpm && state.currentBpm !== null) {
      const delta = prevState.currentBpm
        ? state.currentBpm - prevState.currentBpm
        : 0;
      const sign = delta > 0 ? "+" : "";
      const deltaStr = prevState.currentBpm ? ` (${sign}${delta})` : "";
      addOutput(`BPM changed: ${state.currentBpm}${deltaStr}`, "BPM_CHANGE");
    }

    // Tempo mode change
    if (state.tempoMode !== prevState.tempoMode) {
      const modeLabel = state.tempoMode === "global" ? "Global" : "Parts";
      addOutput(`Tempo Mode: ${modeLabel}`, "SETTINGS_CHANGE");
    }

    // Genre/Pattern change
    const genreChanged = state.currentGenreNum !== prevState.currentGenreNum;
    const patternChanged = state.currentPattern !== prevState.currentPattern;
    if (
      (genreChanged || patternChanged) &&
      state.currentGenreNum !== null &&
      state.currentPattern !== null
    ) {
      const genre = GENRES[state.currentGenreNum] || `Genre ${state.currentGenreNum}`;
      addOutput(
        `Genre/Pattern changed: ${genre} / Pattern ${state.currentPattern + 1}`,
        "SETTINGS_CHANGE"
      );
    }

    // Bank/Slot change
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

    // Time signature change
    if (
      state.currentTimeSig !== prevState.currentTimeSig &&
      state.currentTimeSig
    ) {
      addOutput(`Time signature: ${state.currentTimeSig}`, "SETTINGS_CHANGE");
    }

    // Bar length change
    if (
      state.currentBarLength !== prevState.currentBarLength &&
      state.currentBarLength
    ) {
      addOutput(
        `Bar length: ${state.currentBarLength} bars`,
        "SETTINGS_CHANGE"
      );
    }

    // Slot grid enumeration progress
    if (
      state.enumerationState === "complete" &&
      prevState.enumerationState !== "complete"
    ) {
      addOutput(
        `Loaded complete slot grid (${state.enumerationProgress} slots) from device`,
        "SUCCESS"
      );
    }
  });
}
