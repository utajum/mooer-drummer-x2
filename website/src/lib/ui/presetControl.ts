// MOOER DRUMMER X2 - Preset Import/Export UI Control
// Handles the preset import and export buttons in the slot control bar

import {
  subscribeDevice,
  isFullyConnected,
  type DeviceStateSnapshot,
} from "../../stores/deviceStore";
import { addOutput } from "./log";
import { exportBankToPreset } from "../preset/presetExport";
import { openImportDialog, isImportInProgress } from "../preset/presetImport";

/**
 * Initialize the preset control UI
 * Binds event handlers to import/export buttons
 */
export function initPresetControl(): void {
  const importBtn = document.getElementById("presetImportBtn");
  const exportBtn = document.getElementById("presetExportBtn");

  if (importBtn) {
    importBtn.addEventListener("click", handleImportClick);
  }

  if (exportBtn) {
    exportBtn.addEventListener("click", handleExportClick);
  }

  // Set initial button states (disabled until connected)
  updateButtonStates(false);
}

/**
 * Handle import button click
 */
function handleImportClick(): void {
  if (!isFullyConnected()) {
    addOutput("Cannot import: Device not connected", "ERROR");
    return;
  }

  if (isImportInProgress()) {
    addOutput("Import already in progress", "WARN");
    return;
  }

  openImportDialog();
}

/**
 * Handle export button click
 */
function handleExportClick(): void {
  if (!isFullyConnected()) {
    addOutput("Cannot export: Device not connected", "ERROR");
    return;
  }

  // Export the current bank
  exportBankToPreset();
}

/**
 * Update import/export button states based on connection
 */
function updateButtonStates(enabled: boolean): void {
  const importBtn = document.getElementById(
    "presetImportBtn"
  ) as HTMLButtonElement;
  const exportBtn = document.getElementById(
    "presetExportBtn"
  ) as HTMLButtonElement;

  if (importBtn) {
    importBtn.disabled = !enabled;
  }

  if (exportBtn) {
    exportBtn.disabled = !enabled;
  }
}

/**
 * Handle connection state changes
 */
function handleConnectionChange(connected: boolean): void {
  updateButtonStates(connected);

  if (connected) {
    addOutput("Preset import/export available", "INFO");
  }
}

/**
 * Subscribe to device store and update button states
 */
export function subscribePresetControl(): void {
  let wasConnected = isFullyConnected();

  subscribeDevice((state: DeviceStateSnapshot, prevState: DeviceStateSnapshot) => {
    const connected = isFullyConnected();

    // Connection state changed
    if (connected !== wasConnected) {
      handleConnectionChange(connected);
      wasConnected = connected;
    }

    // Update button states based on enumeration state
    // Only enable export when slot grid is fully loaded
    if (
      state.enumerationState !== prevState.enumerationState &&
      state.enumerationState === "complete"
    ) {
      updateButtonStates(connected);
    }
  });
}
