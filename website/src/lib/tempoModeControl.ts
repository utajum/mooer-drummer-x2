// MOOER DRUMMER X2 - Tempo Mode Control (Global vs Parts)
// Handles tempo mode switching and save commands

import { deviceStore, getDeviceState, subscribeDevice } from "../stores/deviceStore";
import { createSettingsPacket, CMD_MODE_GLOBAL_PARTS } from "./config";
import { addOutput } from "./uiHelpers";

/**
 * Send a tempo mode change command to the device (Global or Parts)
 * Mode 0x9A with byte5: 0x00 = Global, 0x01 = Parts
 */
export async function sendTempoModeCommand(mode: "Global" | "Parts"): Promise<void> {
  const state = getDeviceState();
  if (!state.device || !state.device.opened) {
    addOutput("Device not connected", "ERROR");
    return;
  }

  try {
    // Create packet: Type 0x03, Mode 0x9A, byte5 = 0x00 (Global) or 0x01 (Parts)
    const modeValue = mode === "Global" ? 0x00 : 0x01;
    const packet = createSettingsPacket(CMD_MODE_GLOBAL_PARTS, [modeValue, 0x00]);
    
    await state.device.sendReport(0, packet as BufferSource);
    
    addOutput(
      `Sent tempo mode change: ${mode} (0x9A byte5=${modeValue})`,
      "SETTINGS_CHANGE",
      packet
    );
    
    // Update UI immediately (will be confirmed by device response)
    deviceStore.getState().setTempoMode(mode);

    // Request state update to verify device accepted the change
    const stateRequestPacket = new Uint8Array(64);
    stateRequestPacket[0] = 0xaa;
    stateRequestPacket[1] = 0x55;
    stateRequestPacket[2] = 0x01; // Type 0x01 = Connect/State Request
    stateRequestPacket[3] = 0x00;
    stateRequestPacket[4] = 0x00;
    
    await new Promise((resolve) => setTimeout(resolve, 200));
    await state.device.sendReport(0, stateRequestPacket as BufferSource);
  } catch (err) {
    console.error("Tempo mode send error:", err);
    addOutput(`Tempo mode change failed: ${err}`, "ERROR");
  }
}

/**
 * Send a save command to persist current slot settings to device memory
 * Type 0x01, Mode 0x9C
 */
export async function sendSaveCommand(): Promise<void> {
  const state = getDeviceState();
  if (!state.device || !state.device.opened) {
    addOutput("Device not connected", "ERROR");
    return;
  }

  try {
    // Create save packet: Type 0x01, Mode 0x9C
    const packet = new Uint8Array(64);
    packet[0] = 0xaa;
    packet[1] = 0x55;
    packet[2] = 0x01; // Type 0x01
    packet[3] = 0x00;
    packet[4] = 0x9c; // Mode 0x9C = Save command
    
    await state.device.sendReport(0, packet as BufferSource);
    
    addOutput(
      `Sent save command for current slot (Type 0x01 Mode 0x9C)`,
      "SETTINGS_CHANGE",
      packet
    );
  } catch (err) {
    console.error("Save command error:", err);
    addOutput(`Save command failed: ${err}`, "ERROR");
  }
}

/**
 * Toggle between Global and Parts tempo modes
 */
export async function toggleTempoMode(): Promise<void> {
  const state = getDeviceState();
  const newMode = state.tempoMode === "Global" ? "Parts" : "Global";
  await sendTempoModeCommand(newMode);
}

/**
 * Initialize UI elements and attach event handlers
 */
export function initTempoModeControl(): void {
  const toggleBtn = document.getElementById("tempoModeToggleBtn") as HTMLButtonElement;
  const saveBtn = document.getElementById("saveSlotBtn") as HTMLButtonElement;

  if (toggleBtn) {
    toggleBtn.addEventListener("click", () => toggleTempoMode());
  }

  if (saveBtn) {
    saveBtn.addEventListener("click", () => sendSaveCommand());
  }
}

/**
 * Subscribe to device store and update UI
 */
export function subscribeTempoModeControl(): void {
  subscribeDevice((state, prevState) => {
    // Update tempo mode display
    if (state.tempoMode !== prevState.tempoMode) {
      const modeDisplay = document.getElementById("tempoModeDisplay");
      if (modeDisplay) {
        modeDisplay.textContent = state.tempoMode;
        modeDisplay.className = state.tempoMode === "Global" 
          ? "status-value mode-global" 
          : "status-value mode-parts";
      }
    }

    // Enable/disable buttons based on connection
    if (state.device !== prevState.device) {
      const toggleBtn = document.getElementById("tempoModeToggleBtn") as HTMLButtonElement;
      const saveBtn = document.getElementById("saveSlotBtn") as HTMLButtonElement;
      
      const isConnected = state.device && state.device.opened;
      if (toggleBtn) toggleBtn.disabled = !isConnected;
      if (saveBtn) saveBtn.disabled = !isConnected;
    }
  });
}
